/**
 * A new quiz try starts with the learner's last try filled in (owner,
 * 19 Dec 2026). The saved answers are the last scored try's, they can be
 * changed like any answer, and the attempt says which ones were wrong. Only a
 * newly created try is filled: an open try is never refilled.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  LearnerQuizAttempt,
  Quiz,
  QuizAssignment,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

function failure(response: { status: number; body: unknown }) {
  return `answered ${response.status}: ${JSON.stringify(response.body)}`;
}

const QUESTIONS = [
  {
    questionType: "single_choice",
    prompt: "Which runs first?",
    points: 5,
    options: [
      { text: "Synchronous code", isCorrect: true },
      { text: "Timers", isCorrect: false },
    ],
  },
  {
    questionType: "multiple_choice",
    prompt: "Which are even?",
    points: 5,
    options: [
      { text: "2", isCorrect: true },
      { text: "4", isCorrect: true },
      { text: "7", isCorrect: false },
    ],
  },
  {
    questionType: "true_false",
    prompt: "Water is wet.",
    points: 5,
    options: [
      { text: "True", isCorrect: true },
      { text: "False", isCorrect: false },
    ],
  },
];

async function publishedQuiz(
  title: string,
): Promise<{ quizId: string; versionId: string }> {
  const created = await admin.post<Quiz>("/v1/quizzes/complete", {
    title,
    questions: QUESTIONS,
  });
  assert.equal(created.status, 201, failure(created));
  const published = await admin.post<Quiz>(
    `/v1/quizzes/${created.body.data!.id}/publish`,
    {},
  );
  assert.equal(published.status, 200, failure(published));
  const version = published.body
    .data!.versions.filter((v) => v.publishedAt)
    .sort((a, b) => b.versionNumber - a.versionNumber)[0]!;
  return { quizId: created.body.data!.id, versionId: version.id };
}

async function assignQuiz(
  course: Awaited<ReturnType<typeof quizCourse>>,
  versionId: string,
  maxAttempts: number,
  feedbackMode: "after_submit" | "after_attempt" | "never",
) {
  const assigned = await admin.post<QuizAssignment>(
    `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/quiz-assignment`,
    { quizVersionId: versionId, maxAttempts, feedbackMode },
  );
  assert.equal(assigned.status, 201, failure(assigned));
  return assigned.body.data!.id;
}

async function startAttempt(client: FlowClient, assignmentId: string) {
  const started = await client.post<LearnerQuizAttempt>(
    `/v1/quiz-assignments/${assignmentId}/attempts`,
    {},
  );
  assert.ok(started.status === 200 || started.status === 201, failure(started));
  return started.body.data!;
}

/** The ids of the options with these texts, per question prompt. */
function choose(
  attempt: LearnerQuizAttempt,
  picks: Record<string, string[]>,
): Record<string, string[]> {
  return Object.fromEntries(
    Object.entries(picks).map(([prompt, texts]) => {
      const question = attempt.questions.find((q) => q.prompt === prompt)!;
      return [
        question.id,
        texts.map((text) => question.options.find((o) => o.text === text)!.id),
      ];
    }),
  );
}

const questionId = (attempt: LearnerQuizAttempt, prompt: string) =>
  attempt.questions.find((q) => q.prompt === prompt)!.id;

function answerBody(picks: Record<string, string[]>) {
  return {
    answers: Object.entries(picks).map(([questionId, selectedOptionIds]) => ({
      questionId,
      responseValue: { selectedOptionIds },
    })),
  };
}

async function saveAnswers(
  client: FlowClient,
  attemptId: string,
  picks: Record<string, string[]>,
) {
  const saved = await client.put(
    `/v1/quiz-attempts/${attemptId}/answers`,
    answerBody(picks),
  );
  assert.equal(saved.status, 200, failure(saved));
}

/** Starts, answers and hands in one try. Returns it as started, and what it answered. */
async function takeQuiz(
  client: FlowClient,
  assignmentId: string,
  picks: Record<string, string[]>,
) {
  const attempt = await startAttempt(client, assignmentId);
  const chosen = choose(attempt, picks);
  await saveAnswers(client, attempt.id, chosen);
  const submitted = await client.post(
    `/v1/quiz-attempts/${attempt.id}/submit`,
    {},
  );
  assert.equal(submitted.status, 200, failure(submitted));
  return { attempt, chosen };
}

/** A free course whose second lesson is a quiz lesson, as the editor leaves it. */
async function quizCourse() {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, { video: "none" }, {}],
  });
  await flow.database
    .updateTable("course_lessons")
    .set({ content_type: "quiz" })
    .where("id", "=", course.lessons[1]!.id)
    .execute();
  return course;
}

/** Its own course, quiz, assignment and learner, so a case never shares attempts. */
async function freshAssignment(
  label: string,
  maxAttempts: number,
  feedbackMode: "after_submit" | "after_attempt" | "never" = "after_submit",
) {
  const course = await quizCourse();
  const { versionId } = await publishedQuiz(`Try again quiz ${label}`);
  const assignmentId = await assignQuiz(
    course,
    versionId,
    maxAttempts,
    feedbackMode,
  );
  const signedUp = await signedUpLearner(flow, label);
  const enrolled = await enrollForFree(signedUp.client, course);
  assert.equal(enrolled.status, 200, failure(enrolled));
  return { assignmentId, learner: signedUp.client };
}

/** Try 1 as the cases need it: the single choice wrong, the other two right. */
const FIRST_TRY = {
  "Which runs first?": ["Timers"],
  "Which are even?": ["2", "4"],
  "Water is wet.": ["True"],
};

await test("try 2 starts with try 1's answers saved and editable", async () => {
  const { assignmentId, learner } = await freshAssignment("tryagain1", 3);
  const { attempt: first, chosen } = await takeQuiz(
    learner,
    assignmentId,
    FIRST_TRY,
  );
  const q1 = questionId(first, "Which runs first?");
  const q2 = questionId(first, "Which are even?");
  const q3 = questionId(first, "Water is wet.");

  const second = await startAttempt(learner, assignmentId);
  assert.notEqual(second.id, first.id);
  assert.equal(second.attemptNumber, 2);
  assert.deepEqual(second.answers, {
    [q1]: { selectedOptionIds: chosen[q1] },
    [q2]: { selectedOptionIds: chosen[q2] },
    [q3]: { selectedOptionIds: chosen[q3] },
  });
  assert.equal(second.lastTry?.attemptNumber, 1);
  assert.deepEqual(second.lastTry?.wrongQuestionIds, [q1]);
  assert.deepEqual(second.lastTry?.answers, second.answers);

  // The copies are only saved answers: nothing is graded until a submit.
  const rows = await flow.database
    .selectFrom("quiz_attempt_answers")
    .select(["is_correct", "points_awarded", "grade_source"])
    .where("attempt_id", "=", second.id)
    .execute();
  assert.equal(rows.length, 3);
  for (const row of rows) {
    assert.equal(row.is_correct, null);
    assert.equal(row.points_awarded, null);
    assert.equal(row.grade_source, null);
  }

  // The learner changes the wrong answer; the last try stays as it was.
  const right = choose(second, { "Which runs first?": ["Synchronous code"] });
  await saveAnswers(learner, second.id, right);
  const reread = await learner.get<LearnerQuizAttempt>(
    `/v1/quiz-attempts/${second.id}`,
  );
  assert.equal(reread.status, 200, failure(reread));
  assert.deepEqual(reread.body.data!.answers[q1], {
    selectedOptionIds: right[q1],
  });
  assert.deepEqual(reread.body.data!.lastTry?.answers[q1], {
    selectedOptionIds: chosen[q1],
  });
  assert.deepEqual(reread.body.data!.lastTry?.wrongQuestionIds, [q1]);
});

await test("feedback never fills in but marks nothing", async () => {
  const { assignmentId, learner } = await freshAssignment(
    "tryagain2",
    3,
    "never",
  );
  const { attempt: first, chosen } = await takeQuiz(
    learner,
    assignmentId,
    FIRST_TRY,
  );
  const q1 = questionId(first, "Which runs first?");

  const second = await startAttempt(learner, assignmentId);
  assert.deepEqual(second.answers[q1], { selectedOptionIds: chosen[q1] });
  assert.equal(second.lastTry?.attemptNumber, 1);
  assert.equal(second.lastTry?.wrongQuestionIds, null);
});

await test("an open try is not refilled", async () => {
  const { assignmentId, learner } = await freshAssignment("tryagain3", 3);
  const { attempt: first } = await takeQuiz(learner, assignmentId, FIRST_TRY);
  const q1 = questionId(first, "Which runs first?");

  const second = await startAttempt(learner, assignmentId);
  const right = choose(second, { "Which runs first?": ["Synchronous code"] });
  await saveAnswers(learner, second.id, right);

  const again = await startAttempt(learner, assignmentId);
  assert.equal(again.id, second.id);
  assert.deepEqual(again.answers[q1], { selectedOptionIds: right[q1] });
});

await test("the first try has no last try", async () => {
  const { assignmentId, learner } = await freshAssignment("tryagain4", 3);
  const first = await startAttempt(learner, assignmentId);
  assert.equal(first.lastTry, null);
  assert.deepEqual(first.answers, {});
});

await test("a try 2 from before this feature has no last try", async () => {
  const { assignmentId, learner } = await freshAssignment("tryagain5", 3);
  await takeQuiz(learner, assignmentId, FIRST_TRY);
  const second = await startAttempt(learner, assignmentId);
  assert.notEqual(second.lastTry, null);
  // Flows 06 and 69 write quiz_attempts directly, as a try from before this
  // feature was: it never recorded where it was filled from.
  await flow.database
    .updateTable("quiz_attempts")
    .set({ prefilled_from_attempt_id: null })
    .where("id", "=", second.id)
    .execute();
  const reread = await learner.get<LearnerQuizAttempt>(
    `/v1/quiz-attempts/${second.id}`,
  );
  assert.equal(reread.status, 200, failure(reread));
  assert.equal(reread.body.data!.lastTry, null);
  // The answers it was given stay, untouched.
  assert.deepEqual(reread.body.data!.answers, second.answers);
});

await test("an empty closed try is skipped as the last try", async () => {
  const { assignmentId, learner } = await freshAssignment("tryagain6", 3);
  const { attempt: first, chosen } = await takeQuiz(
    learner,
    assignmentId,
    FIRST_TRY,
  );
  // Try 2 is opened and then closed with no score, as a timeout does.
  const second = await startAttempt(learner, assignmentId);
  await flow.database
    .updateTable("quiz_attempts")
    .set({ status: "expired" })
    .where("id", "=", second.id)
    .execute();

  const third = await startAttempt(learner, assignmentId);
  assert.equal(third.attemptNumber, 3);
  assert.deepEqual(third.answers, {
    [questionId(first, "Which runs first?")]: {
      selectedOptionIds: chosen[questionId(first, "Which runs first?")],
    },
    [questionId(first, "Which are even?")]: {
      selectedOptionIds: chosen[questionId(first, "Which are even?")],
    },
    [questionId(first, "Water is wet.")]: {
      selectedOptionIds: chosen[questionId(first, "Water is wet.")],
    },
  });
  assert.equal(third.lastTry?.attemptNumber, 1);
});

await test("a try on a newer quiz version keeps the answers that still fit", async () => {
  const course = await quizCourse();
  const { quizId, versionId } = await publishedQuiz("Try again moving quiz");
  const assignmentId = await assignQuiz(course, versionId, 3, "after_submit");
  const signedUp = await signedUpLearner(flow, "tryagain7");
  const enrolled = await enrollForFree(signedUp.client, course);
  assert.equal(enrolled.status, 200, failure(enrolled));
  const learner = signedUp.client;
  const { attempt: first } = await takeQuiz(learner, assignmentId, FIRST_TRY);
  const firstQ1 = questionId(first, "Which runs first?");

  // Staff add a question, publish version 2 and move the lesson to it.
  const added = await admin.post(`/v1/quizzes/${quizId}/questions`, {
    questionType: "true_false",
    prompt: "A brand new question.",
    points: 5,
    options: [
      { text: "True", isCorrect: true },
      { text: "False", isCorrect: false },
    ],
  });
  assert.equal(added.status, 200, failure(added));
  const published = await admin.post<Quiz>(`/v1/quizzes/${quizId}/publish`, {});
  assert.equal(published.status, 200, failure(published));
  const v2 = published.body
    .data!.versions.filter((v) => v.publishedAt)
    .sort((a, b) => b.versionNumber - a.versionNumber)[0]!;
  assert.notEqual(v2.id, versionId);
  const moved = await admin.patch(`/v1/quiz-assignments/${assignmentId}`, {
    quizVersionId: v2.id,
  });
  assert.equal(moved.status, 200, failure(moved));

  const second = await startAttempt(learner, assignmentId);
  const newQ1 = questionId(second, "Which runs first?");
  assert.notEqual(newQ1, firstQ1, "version 2 has its own question rows");
  const expected = Object.fromEntries(
    Object.entries(choose(second, FIRST_TRY)).map(([id, selectedOptionIds]) => [
      id,
      { selectedOptionIds },
    ]),
  );
  assert.deepEqual(
    second.answers,
    expected,
    "the new question is blank; the old ones are matched by text",
  );
  assert.deepEqual(second.lastTry?.wrongQuestionIds, [newQ1]);
});

await flow.close();
