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
  QuizResult,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import {
  setAiProviderForTests,
  type AiProvider,
} from "../../src/modules/ai/index.ts";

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
  const submitted = await client.post<QuizResult>(
    `/v1/quiz-attempts/${attempt.id}/submit`,
    {},
  );
  assert.equal(submitted.status, 200, failure(submitted));
  return { attempt, chosen, result: submitted.body.data! };
}

async function submitAttempt(client: FlowClient, attemptId: string) {
  const submitted = await client.post<QuizResult>(
    `/v1/quiz-attempts/${attemptId}/submit`,
    {},
  );
  assert.equal(submitted.status, 200, failure(submitted));
  return submitted.body.data!;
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
  const {
    attempt: first,
    chosen,
    result: result1,
  } = await takeQuiz(learner, assignmentId, FIRST_TRY);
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

  // The result names the try it is compared with, now and when read again.
  const result2 = await submitAttempt(learner, second.id);
  assert.equal(result2.passPercentage, 70);
  assert.deepEqual(result2.previousAttempt, {
    attemptNumber: 1,
    scoreObtained: 10,
    maxScore: 15,
    scorePercentage: result1.percentage,
    sameQuizVersion: true,
  });
  const read = await learner.get<QuizResult>(
    `/v1/quiz-attempts/${second.id}/result`,
  );
  assert.deepEqual(read.body.data!.previousAttempt, result2.previousAttempt);
  const one = await learner.get<QuizResult>(
    `/v1/quiz-attempts/${first.id}/result`,
  );
  assert.equal(one.body.data!.previousAttempt, null);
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
  // With nothing to compare with, the result has no previous try either.
  const result2 = await submitAttempt(learner, second.id);
  assert.equal(result2.previousAttempt, null);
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
  // The compared try is try 1, the last one with a score: not the empty try 2.
  const result3 = await submitAttempt(learner, third.id);
  assert.equal(result3.previousAttempt?.attemptNumber, 1);
});

await test("an untouched retry still submits, uses a try and scores the same", async () => {
  const { assignmentId, learner } = await freshAssignment("tryagain13", 3);
  const { result: result1 } = await takeQuiz(learner, assignmentId, FIRST_TRY);
  const attemptCount = async () => {
    const mine = await learner.get<{
      assignments: { id: string; attemptCount: number }[];
    }>("/v1/me/quizzes");
    return mine.body.data!.assignments.find((a) => a.id === assignmentId)!
      .attemptCount;
  };
  assert.equal(await attemptCount(), 1);

  const second = await startAttempt(learner, assignmentId);
  const result2 = await submitAttempt(learner, second.id); // no edits
  assert.equal(result2.status, "graded");
  assert.equal(result2.score, result1.score);
  assert.equal(result2.previousAttempt?.scoreObtained, result2.score);
  assert.equal(await attemptCount(), 2);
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

// ---- Written answers: an unchanged one keeps its earlier AI score --------

/** Jev's next verdicts (score 0-4 and confidence); the default is full marks. */
let jevReplies: { score: number; confidence: number }[] = [];
const jevCalls: string[] = [];

setAiProviderForTests((): AiProvider => ({
  async generateJson() {
    throw new Error("the chat model should not be asked in this flow");
  },
  async score(request) {
    jevCalls.push(request.state);
    const next = jevReplies.shift() ?? { score: 4, confidence: 0.95 };
    return {
      ...next,
      model: request.model,
      usage: {
        inputTokens: 600,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
    };
  },
}));

let aiIsOn = false;

/** AI on with Jev scoring written answers (as flow 51 sets it up). */
async function aiOn() {
  jevReplies = [];
  if (aiIsOn) return;
  const saved = await admin.patch("/v1/platform/ai-settings", {
    enabled: true,
    apiKey: "sk-ant-flow-test-key-000000008383",
    monthlyBudgetUsd: null,
  });
  assert.equal(saved.status, 200, failure(saved));
  const jev = await admin.put("/v1/platform/ai-providers/typesafe", {
    apiKey: "ts-flow-test-key-00000000000008383",
  });
  assert.equal(jev.status, 200, failure(jev));
  const model = await admin.patch("/v1/platform/ai-settings", {
    gradingModel: "jev-1.14.0",
  });
  assert.equal(model.status, 200, failure(model));
  aiIsOn = true;
}

async function aiOff() {
  aiIsOn = false;
  const saved = await admin.patch("/v1/platform/ai-settings", {
    enabled: false,
  });
  assert.equal(saved.status, 200, failure(saved));
}

interface WrittenResult {
  status: string;
  score: number;
  answers?: {
    questionId: string;
    pointsAwarded: number;
    isCorrect: boolean;
    writtenGrade?: { score: number; label: string; source: string } | null;
  }[];
}

const POINTS = { written: 4, choice: 5 } as const;

/** One written question (4 points) and one single choice (5 points). */
async function writtenAssignment(
  label: string,
  options: { timeLimitSeconds?: number; extraWritten?: boolean } = {},
) {
  const course = await quizCourse();
  const created = await admin.post<Quiz>("/v1/quizzes/complete", {
    title: `Try again written quiz ${label}`,
    questions: [
      {
        questionType: "single_choice",
        prompt: "Which runs first?",
        points: POINTS.choice,
        options: [
          { text: "Synchronous code", isCorrect: true },
          { text: "Timers", isCorrect: false },
        ],
      },
      {
        questionType: "short_answer",
        prompt: "How do you wait for async work?",
        points: POINTS.written,
        options: [],
      },
      ...(options.extraWritten
        ? [
            {
              questionType: "short_answer",
              prompt: "How do you catch an error?",
              points: 2,
              options: [],
            },
          ]
        : []),
    ],
  });
  assert.equal(created.status, 201, failure(created));
  const published = await admin.post<Quiz>(
    `/v1/quizzes/${created.body.data!.id}/publish`,
    {},
  );
  assert.equal(published.status, 200, failure(published));
  const versionId = published.body
    .data!.versions.filter((v) => v.publishedAt)
    .sort((a, b) => b.versionNumber - a.versionNumber)[0]!.id;
  const assigned = await admin.post<QuizAssignment>(
    `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/quiz-assignment`,
    {
      quizVersionId: versionId,
      maxAttempts: 3,
      feedbackMode: "after_submit",
      ...(options.timeLimitSeconds
        ? { timeLimitSeconds: options.timeLimitSeconds }
        : {}),
    },
  );
  assert.equal(assigned.status, 201, failure(assigned));
  const signedUp = await signedUpLearner(flow, label);
  const enrolled = await enrollForFree(signedUp.client, course);
  assert.equal(enrolled.status, 200, failure(enrolled));
  return { assignmentId: assigned.body.data!.id, learner: signedUp.client };
}

/** Saves the picks and written texts (by prompt) on an attempt and submits it. */
async function answerWritten(
  learner: FlowClient,
  attempt: LearnerQuizAttempt,
  input: { choice: string; written: Record<string, string> },
) {
  const choice = attempt.questions.find(
    (q) => q.prompt === "Which runs first?",
  )!;
  const answers = [
    {
      questionId: choice.id,
      responseValue: {
        selectedOptionIds: [
          choice.options.find((o) => o.text === input.choice)!.id,
        ],
      },
    },
    ...Object.entries(input.written).map(([prompt, textResponse]) => ({
      questionId: attempt.questions.find((q) => q.prompt === prompt)!.id,
      responseValue: { selectedOptionIds: [], textResponse },
    })),
  ];
  const saved = await learner.put(`/v1/quiz-attempts/${attempt.id}/answers`, {
    answers,
  });
  assert.equal(saved.status, 200, failure(saved));
  const submitted = await learner.post<WrittenResult>(
    `/v1/quiz-attempts/${attempt.id}/submit`,
    {},
  );
  assert.equal(submitted.status, 200, failure(submitted));
  return submitted.body.data!;
}

const WAIT = "How do you wait for async work?";
const CATCH = "How do you catch an error?";
const writtenIn = (
  result: WrittenResult,
  attempt: LearnerQuizAttempt,
  prompt: string,
) =>
  result.answers!.find(
    (a) =>
      a.questionId === attempt.questions.find((q) => q.prompt === prompt)!.id,
  )!;

await test("an unchanged written answer keeps its score without asking the AI again", async () => {
  await aiOn();
  const { assignmentId, learner } = await writtenAssignment("tryagain8");
  jevReplies = [{ score: 2, confidence: 0.9 }]; // 50%
  const first = await startAttempt(learner, assignmentId);
  const one = await answerWritten(learner, first, {
    choice: "Synchronous code",
    written: { [WAIT]: "Use a Promise" },
  });
  assert.equal(one.status, "graded");
  assert.equal(writtenIn(one, first, WAIT).pointsAwarded, 2);
  const callsBefore = jevCalls.length;

  // Try 2 opens filled in; the learner changes only the choice.
  const second = await startAttempt(learner, assignmentId);
  const two = await answerWritten(learner, second, {
    choice: "Timers",
    written: { [WAIT]: "Use a Promise" },
  });
  assert.equal(jevCalls.length, callsBefore, "the AI was not asked again");
  assert.equal(two.status, "graded");
  const written = writtenIn(two, second, WAIT);
  assert.equal(written.pointsAwarded, 2);
  assert.equal(written.isCorrect, false);
  assert.deepEqual(
    written.writtenGrade,
    writtenIn(one, first, WAIT).writtenGrade,
  );
  assert.equal(two.score, 2, "the wrong choice earns 0, the kept answer 2");

  const row = async (attemptId: string) =>
    await flow.database
      .selectFrom("quiz_attempt_answers as a")
      .innerJoin("quiz_questions as q", "q.id", "a.question_id")
      .select([
        "a.grade_source",
        "a.ai_score",
        "a.ai_confidence",
        "a.ai_unsure",
      ])
      .where("a.attempt_id", "=", attemptId)
      .where("q.question_type", "=", "short_answer")
      .executeTakeFirstOrThrow();
  assert.deepEqual(await row(second.id), await row(first.id));
  assert.equal((await row(second.id)).grade_source, "ai");
});

await test("an edited written answer is scored again", async () => {
  await aiOn();
  const { assignmentId, learner } = await writtenAssignment("tryagain9");
  jevReplies = [{ score: 2, confidence: 0.9 }];
  const first = await startAttempt(learner, assignmentId);
  await answerWritten(learner, first, {
    choice: "Synchronous code",
    written: { [WAIT]: "Use a Promise" },
  });
  const callsBefore = jevCalls.length;

  jevReplies = [{ score: 4, confidence: 0.95 }];
  const second = await startAttempt(learner, assignmentId);
  const two = await answerWritten(learner, second, {
    choice: "Synchronous code",
    written: { [WAIT]: "Use a Promise and await it inside an async function" },
  });
  assert.equal(jevCalls.length, callsBefore + 1, "the new text was scored");
  assert.equal(writtenIn(two, second, WAIT).pointsAwarded, POINTS.written);
  assert.equal(two.score, POINTS.choice + POINTS.written);
});

await test("with two written answers only the edited one is scored again", async () => {
  await aiOn();
  const { assignmentId, learner } = await writtenAssignment("tryagain10", {
    extraWritten: true,
  });
  jevReplies = [
    { score: 2, confidence: 0.9 },
    { score: 2, confidence: 0.9 },
  ];
  const first = await startAttempt(learner, assignmentId);
  await answerWritten(learner, first, {
    choice: "Synchronous code",
    written: { [WAIT]: "Use a Promise", [CATCH]: "try and catch" },
  });
  const callsBefore = jevCalls.length;

  jevReplies = [{ score: 4, confidence: 0.95 }];
  const second = await startAttempt(learner, assignmentId);
  const two = await answerWritten(learner, second, {
    choice: "Synchronous code",
    written: {
      [WAIT]: "Use a Promise",
      [CATCH]: "wrap it in try and catch, then rethrow",
    },
  });
  assert.equal(jevCalls.length, callsBefore + 1, "one answer was scored");
  assert.equal(two.status, "graded");
  assert.equal(writtenIn(two, second, WAIT).pointsAwarded, 2, "kept");
  assert.equal(writtenIn(two, second, CATCH).pointsAwarded, 2, "scored anew");
  assert.equal(two.score, POINTS.choice + 2 + 2);
});

await test("an untouched retry that runs out of time expires", async () => {
  await aiOn();
  const { assignmentId, learner } = await writtenAssignment("tryagain11", {
    timeLimitSeconds: 60,
  });
  jevReplies = [{ score: 2, confidence: 0.9 }];
  const first = await startAttempt(learner, assignmentId);
  await answerWritten(learner, first, {
    choice: "Synchronous code",
    written: { [WAIT]: "Use a Promise" },
  });

  // Try 2 opens filled in and is left alone until its time is over.
  const second = await startAttempt(learner, assignmentId);
  assert.ok(Object.keys(second.answers).length > 0);
  const callsBefore = jevCalls.length;
  const back = new Date(Date.now() - 2 * 60_000);
  await flow.database
    .updateTable("quiz_attempts")
    .set({ started_at: back, expires_at: new Date(back.getTime() + 60_000) })
    .where("id", "=", second.id)
    .execute();

  const third = await startAttempt(learner, assignmentId); // closes try 2 first
  const row2 = await flow.database
    .selectFrom("quiz_attempts")
    .select(["status", "score_obtained"])
    .where("id", "=", second.id)
    .executeTakeFirstOrThrow();
  assert.deepEqual(row2, { status: "expired", score_obtained: null });
  assert.equal(jevCalls.length, callsBefore, "no AI call for a copy");
  assert.equal(third.lastTry?.attemptNumber, 1, "filled from try 1, not try 2");
});

await test("a retry with a changed answer that runs out of time is still graded", async () => {
  await aiOn();
  const { assignmentId, learner } = await writtenAssignment("tryagain12", {
    timeLimitSeconds: 60,
  });
  jevReplies = [{ score: 2, confidence: 0.9 }];
  const first = await startAttempt(learner, assignmentId);
  await answerWritten(learner, first, {
    choice: "Synchronous code",
    written: { [WAIT]: "Use a Promise" },
  });

  const second = await startAttempt(learner, assignmentId);
  const choice = choose(second, { "Which runs first?": ["Timers"] });
  await saveAnswers(learner, second.id, choice);
  const back = new Date(Date.now() - 2 * 60_000);
  await flow.database
    .updateTable("quiz_attempts")
    .set({ started_at: back, expires_at: new Date(back.getTime() + 60_000) })
    .where("id", "=", second.id)
    .execute();

  await startAttempt(learner, assignmentId); // closes try 2 first
  const row2 = await flow.database
    .selectFrom("quiz_attempts")
    .select(["status"])
    .where("id", "=", second.id)
    .executeTakeFirstOrThrow();
  assert.notEqual(row2.status, "expired");
  assert.notEqual(row2.status, "in_progress");
});

await test("try 1 is unchanged after try 2 is submitted", async () => {
  const { assignmentId, learner } = await freshAssignment("tryagain14", 3);
  const first = await takeQuiz(learner, assignmentId, FIRST_TRY);
  const snapshot = async () => ({
    attempt: await flow.database
      .selectFrom("quiz_attempts")
      .select(["score_obtained", "is_passed", "submitted_at"])
      .where("id", "=", first.attempt.id)
      .executeTakeFirstOrThrow(),
    answers: await flow.database
      .selectFrom("quiz_attempt_answers")
      .select([
        "question_id",
        "response_value",
        "is_correct",
        "points_awarded",
        "grade_source",
      ])
      .where("attempt_id", "=", first.attempt.id)
      .orderBy("question_id")
      .execute(),
  });
  const before = await snapshot();
  assert.equal(before.answers.length, 3);

  const second = await startAttempt(learner, assignmentId);
  await saveAnswers(
    learner,
    second.id,
    choose(second, { "Which runs first?": ["Synchronous code"] }),
  );
  await submitAttempt(learner, second.id);

  assert.deepEqual(await snapshot(), before);
});

await test("starting after the last try gives 409 MAX_ATTEMPTS_REACHED", async () => {
  const { assignmentId, learner } = await freshAssignment("tryagain15", 2);
  await takeQuiz(learner, assignmentId, FIRST_TRY);
  await takeQuiz(learner, assignmentId, FIRST_TRY);
  const third = await learner.post<unknown>(
    `/v1/quiz-assignments/${assignmentId}/attempts`,
    {},
  );
  assert.equal(third.status, 409, failure(third));
  assert.equal(third.body.error?.code, "MAX_ATTEMPTS_REACHED");
});

await test("a new quiz version copies only matched questions and options", async () => {
  await aiOn();
  jevReplies = [{ score: 2, confidence: 0.9 }]; // "Use a Promise": 2 of 4
  const NEW = "A brand new question.";
  const course = await quizCourse();
  const created = await admin.post<Quiz>("/v1/quizzes/complete", {
    title: "Try again versions quiz",
    questions: [
      {
        ...QUESTIONS[0]!,
        options: [
          { text: "Synchronous code", isCorrect: true },
          { text: "setTimeout", isCorrect: false },
        ],
      },
      QUESTIONS[1]!,
      QUESTIONS[2]!,
      { questionType: "short_answer", prompt: WAIT, points: 4, options: [] },
    ],
  });
  assert.equal(created.status, 201, failure(created));
  const quizId = created.body.data!.id;
  const newestVersion = async () => {
    const published = await admin.post<Quiz>(
      `/v1/quizzes/${quizId}/publish`,
      {},
    );
    assert.equal(published.status, 200, failure(published));
    return published.body
      .data!.versions.filter((v) => v.publishedAt)
      .sort((a, b) => b.versionNumber - a.versionNumber)[0]!.id;
  };
  const assignmentId = await assignQuiz(
    course,
    await newestVersion(),
    3,
    "after_submit",
  );
  const signedUp = await signedUpLearner(flow, "tryagain16");
  const enrolled = await enrollForFree(signedUp.client, course);
  assert.equal(enrolled.status, 200, failure(enrolled));
  const learner = signedUp.client;
  const moveTo = async (versionId: string) => {
    const moved = await admin.patch(`/v1/quiz-assignments/${assignmentId}`, {
      quizVersionId: versionId,
    });
    assert.equal(moved.status, 200, failure(moved));
  };
  const submitWith = (attemptId: string) =>
    learner.post<WrittenResult & Pick<QuizResult, "previousAttempt">>(
      `/v1/quiz-attempts/${attemptId}/submit`,
      {},
    );

  // Try 1 on version 1: the first two wrong, the true/false right, w written.
  const first = await startAttempt(learner, assignmentId);
  const picked = choose(first, {
    "Which runs first?": ["setTimeout"],
    "Which are even?": ["2", "7"],
    "Water is wet.": ["True"],
  });
  const saved = await learner.put(`/v1/quiz-attempts/${first.id}/answers`, {
    answers: [
      ...Object.entries(picked).map(([id, selectedOptionIds]) => ({
        questionId: id,
        responseValue: { selectedOptionIds },
      })),
      {
        questionId: questionId(first, WAIT),
        responseValue: { selectedOptionIds: [], textResponse: "Use a Promise" },
      },
    ],
  });
  assert.equal(saved.status, 200, failure(saved));
  const one = await submitWith(first.id);
  assert.equal(one.status, 200, failure(one));
  assert.equal(one.body.data!.status, "graded");
  const callsBefore = jevCalls.length;

  // Version 2: q1's wrong option is reworded, q2's options all read "Yes",
  // and a question is added. q3 and w are untouched.
  const q1Edit = await admin.patch(
    `/v1/quizzes/${quizId}/questions/${questionId(first, "Which runs first?")}`,
    {
      options: [
        { text: "Synchronous code", isCorrect: true },
        { text: "setTimeout(fn, 0)", isCorrect: false },
      ],
    },
  );
  assert.equal(q1Edit.status, 200, failure(q1Edit));
  const q2Edit = await admin.patch(
    `/v1/quizzes/${quizId}/questions/${questionId(first, "Which are even?")}`,
    {
      options: [
        { text: "Yes", isCorrect: true },
        { text: "Yes", isCorrect: false },
      ],
    },
  );
  assert.equal(q2Edit.status, 200, failure(q2Edit));
  const added = await admin.post(`/v1/quizzes/${quizId}/questions`, {
    questionType: "true_false",
    prompt: NEW,
    points: 5,
    options: [
      { text: "True", isCorrect: true },
      { text: "False", isCorrect: false },
    ],
  });
  assert.equal(added.status, 200, failure(added));
  await moveTo(await newestVersion());

  const second = await startAttempt(learner, assignmentId);
  assert.equal(second.attemptNumber, 2);
  const v2q1 = questionId(second, "Which runs first?");
  const v2q2 = questionId(second, "Which are even?");
  const v2q3 = questionId(second, "Water is wet.");
  const v2q4 = questionId(second, NEW);
  const v2w = questionId(second, WAIT);
  assert.equal(
    second.answers[v2q1],
    undefined,
    "the picked option was reworded",
  );
  assert.deepEqual(second.answers[v2q3], {
    selectedOptionIds: choose(second, { "Water is wet.": ["True"] })[v2q3],
  });
  assert.equal(second.answers[v2q2], undefined, "two options read the same");
  assert.equal(second.answers[v2q4], undefined, "a new question");
  assert.deepEqual(second.answers[v2w], {
    selectedOptionIds: [],
    textResponse: "Use a Promise",
  });
  const wrong = second.lastTry!.wrongQuestionIds!;
  assert.ok(
    wrong.includes(v2q1) && wrong.includes(v2q2),
    "listed though blank",
  );
  assert.ok(!wrong.includes(v2q4));

  // The learner fills the blanks and leaves w as it was.
  const firstOptionOf = (attempt: LearnerQuizAttempt, id: string) =>
    attempt.questions.find((q) => q.id === id)!.options[0]!.id;
  await saveAnswers(learner, second.id, {
    ...choose(second, {
      "Which runs first?": ["Synchronous code"],
      [NEW]: ["True"],
    }),
    [v2q2]: [firstOptionOf(second, v2q2)],
  });
  const two = await submitWith(second.id);
  assert.equal(two.status, 200, failure(two));
  assert.equal(two.body.data!.status, "graded", "never stuck at submitted");
  assert.equal(
    writtenIn(two.body.data!, second, WAIT).pointsAwarded,
    2,
    "kept through the lineage",
  );
  assert.equal(jevCalls.length, callsBefore, "no new AI call");
  assert.equal(two.body.data!.previousAttempt?.sameQuizVersion, false);

  // Version 3: w's maximum is shorter than the answer it already holds.
  const limited = await admin.patch(`/v1/quizzes/${quizId}/questions/${v2w}`, {
    answerLimits: { minLength: 0, maxLength: 5 },
  });
  assert.equal(limited.status, 200, failure(limited));
  await moveTo(await newestVersion());
  const third = await startAttempt(learner, assignmentId); // start succeeds
  assert.equal(third.attemptNumber, 3);
  const v3w = questionId(third, WAIT);
  assert.equal(third.answers[v3w]?.textResponse, "Use a Promise");
  const v3q2 = questionId(third, "Which are even?");
  await saveAnswers(learner, third.id, {
    [v3q2]: [firstOptionOf(third, v3q2)],
  });
  const refused = await submitWith(third.id);
  assert.equal(refused.status, 400, failure(refused));
  assert.equal(refused.body.error?.code, "ANSWER_TOO_LONG");
  const issues = (
    refused.body.error as { issues?: { path: string }[] } | undefined
  )?.issues;
  assert.deepEqual(
    issues?.map((issue) => issue.path),
    [`/questions/${v3w}`],
  );
  await aiOff();
});

await test("a rewritten written question is graded again, not given its old score", async () => {
  await aiOn();
  const REWRITTEN = "How do you wait for a promise to finish?";
  const TEXT = "Use a Promise";
  const course = await quizCourse();
  const created = await admin.post<Quiz>("/v1/quizzes/complete", {
    title: "Try again rewritten written quiz",
    questions: [
      {
        questionType: "short_answer",
        prompt: WAIT,
        explanation: "Use await.",
        points: 4,
        options: [],
      },
    ],
  });
  assert.equal(created.status, 201, failure(created));
  const quizId = created.body.data!.id;
  const newestVersion = async () => {
    const published = await admin.post<Quiz>(
      `/v1/quizzes/${quizId}/publish`,
      {},
    );
    assert.equal(published.status, 200, failure(published));
    return published.body
      .data!.versions.filter((v) => v.publishedAt)
      .sort((a, b) => b.versionNumber - a.versionNumber)[0]!.id;
  };
  const assignmentId = await assignQuiz(
    course,
    await newestVersion(),
    3,
    "after_submit",
  );
  const signedUp = await signedUpLearner(flow, "tryagain17");
  const enrolled = await enrollForFree(signedUp.client, course);
  assert.equal(enrolled.status, 200, failure(enrolled));
  const learner = signedUp.client;
  const moveTo = async (versionId: string) => {
    const moved = await admin.patch(`/v1/quiz-assignments/${assignmentId}`, {
      quizVersionId: versionId,
    });
    assert.equal(moved.status, 200, failure(moved));
  };
  /** Hands in the try with the written text as it is (or as given). */
  const submitWritten = async (
    attempt: LearnerQuizAttempt,
    prompt: string,
    text?: string,
  ) => {
    if (text !== undefined) {
      const saved = await learner.put(
        `/v1/quiz-attempts/${attempt.id}/answers`,
        {
          answers: [
            {
              questionId: questionId(attempt, prompt),
              responseValue: { selectedOptionIds: [], textResponse: text },
            },
          ],
        },
      );
      assert.equal(saved.status, 200, failure(saved));
    }
    const done = await learner.post<WrittenResult>(
      `/v1/quiz-attempts/${attempt.id}/submit`,
      {},
    );
    assert.equal(done.status, 200, failure(done));
    return writtenIn(done.body.data!, attempt, prompt);
  };

  // Try 1 on version 1: the AI gives 2 of 4.
  jevReplies = [{ score: 2, confidence: 0.9 }];
  const first = await startAttempt(learner, assignmentId);
  assert.equal((await submitWritten(first, WAIT, TEXT)).pointsAwarded, 2);

  // Version 2: the teacher rewrites the prompt. The text is copied in, but
  // the old score belongs to another question: the AI is asked again.
  const promptEdit = await admin.patch(
    `/v1/quizzes/${quizId}/questions/${questionId(first, WAIT)}`,
    { prompt: REWRITTEN },
  );
  assert.equal(promptEdit.status, 200, failure(promptEdit));
  await moveTo(await newestVersion());
  const second = await startAttempt(learner, assignmentId);
  assert.equal(
    second.answers[questionId(second, REWRITTEN)]?.textResponse,
    TEXT,
  );
  let callsBefore = jevCalls.length;
  jevReplies = [{ score: 4, confidence: 0.95 }];
  const two = await submitWritten(second, REWRITTEN);
  assert.equal(jevCalls.length, callsBefore + 1, "the AI was asked again");
  assert.equal(two.pointsAwarded, 4, "the new AI reply, not the old kept one");

  // Version 3: only the explanation (the AI's reference answer) changes.
  const explanationEdit = await admin.patch(
    `/v1/quizzes/${quizId}/questions/${questionId(second, REWRITTEN)}`,
    { explanation: "Use await inside an async function." },
  );
  assert.equal(explanationEdit.status, 200, failure(explanationEdit));
  await moveTo(await newestVersion());
  const third = await startAttempt(learner, assignmentId);
  callsBefore = jevCalls.length;
  jevReplies = [{ score: 1, confidence: 0.9 }];
  const three = await submitWritten(third, REWRITTEN);
  assert.equal(
    jevCalls.length,
    callsBefore + 1,
    "asked again for a new explanation",
  );
  assert.equal(three.pointsAwarded, 1);
  await aiOff();
});

/** A quiz with a one-minute limit, for the cases where time runs out. */
async function timedAssignment(label: string) {
  const course = await quizCourse();
  const { versionId } = await publishedQuiz(`Try again timed quiz ${label}`);
  const assigned = await admin.post<QuizAssignment>(
    `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/quiz-assignment`,
    {
      quizVersionId: versionId,
      maxAttempts: 4,
      feedbackMode: "after_submit",
      timeLimitSeconds: 60,
    },
  );
  assert.equal(assigned.status, 201, failure(assigned));
  const signedUp = await signedUpLearner(flow, label);
  const enrolled = await enrollForFree(signedUp.client, course);
  assert.equal(enrolled.status, 200, failure(enrolled));
  return {
    assignmentId: assigned.body.data!.id,
    learner: signedUp.client,
    userId: signedUp.userId,
  };
}

/** Moves an open try's clock back so its time is over. */
async function runOutOfTime(attemptId: string) {
  const back = new Date(Date.now() - 2 * 60_000);
  await flow.database
    .updateTable("quiz_attempts")
    .set({ started_at: back, expires_at: new Date(back.getTime() + 60_000) })
    .where("id", "=", attemptId)
    .execute();
}

const savedAnswerCount = async (attemptId: string) =>
  (
    await flow.database
      .selectFrom("quiz_attempt_answers")
      .select("id")
      .where("attempt_id", "=", attemptId)
      .execute()
  ).length;

await test("an untouched retry that times out on submit leaves no answers behind", async () => {
  const { assignmentId, learner, userId } = await timedAssignment("tryagain20");
  await takeQuiz(learner, assignmentId, FIRST_TRY);
  const second = await startAttempt(learner, assignmentId);
  assert.equal(await savedAnswerCount(second.id), 3, "opened filled in");
  await runOutOfTime(second.id);

  const submitted = await submitAttempt(learner, second.id);
  assert.equal(submitted.status, "expired");
  assert.deepEqual(submitted.answers ?? [], [], "the submit shows no review");
  assert.equal(await savedAnswerCount(second.id), 0, "copied rows are gone");

  const read = await learner.get<QuizResult>(
    `/v1/quiz-attempts/${second.id}/result`,
  );
  assert.equal(read.status, 200, failure(read));
  assert.equal(read.body.data!.status, "expired");
  assert.deepEqual(read.body.data!.answers ?? [], [], "reopening shows none");

  const staff = await admin.get<{
    attempt: {
      status: string;
      answeredCount: number;
      correctCount: number | null;
      questions: {
        answered: boolean;
        isCorrect: boolean | null;
        pointsAwarded: number | null;
        textResponse: string | null;
        options: { selected: boolean }[];
      }[];
    };
  }>(
    `/v1/quiz-assignments/${assignmentId}/students/${userId}/submission?attemptId=${second.id}`,
  );
  assert.equal(staff.status, 200, failure(staff));
  const seen = staff.body.data!.attempt;
  assert.equal(seen.status, "expired");
  assert.equal(seen.answeredCount, 0);
  assert.equal(seen.correctCount, 0);
  for (const question of seen.questions) {
    // As a blank expired try reads: nothing answered, no mark.
    assert.equal(question.answered, false);
    assert.equal(question.isCorrect, false);
    assert.equal(question.pointsAwarded, 0);
    assert.equal(question.textResponse, null);
    assert.ok(question.options.every((option) => !option.selected));
  }
});

await test("an untouched retry closed by the next start leaves no answers behind", async () => {
  const { assignmentId, learner } = await timedAssignment("tryagain21");
  await takeQuiz(learner, assignmentId, FIRST_TRY);
  const second = await startAttempt(learner, assignmentId);
  await runOutOfTime(second.id);

  const third = await startAttempt(learner, assignmentId); // closes try 2 first
  assert.equal(await savedAnswerCount(second.id), 0);
  const row = await flow.database
    .selectFrom("quiz_attempts")
    .select(["status", "score_obtained"])
    .where("id", "=", second.id)
    .executeTakeFirstOrThrow();
  assert.deepEqual(row, { status: "expired", score_obtained: null });
  assert.equal(third.lastTry?.attemptNumber, 1, "still filled from try 1");
  assert.equal(await savedAnswerCount(third.id), 3);
});

await test("a result keeps the pass mark that applied when it was graded", async () => {
  const { assignmentId, learner } = await freshAssignment("tryagain22", 4);
  const { result: one } = await takeQuiz(learner, assignmentId, FIRST_TRY);
  assert.equal(one.passed, false);
  assert.equal(one.passPercentage, 70);

  // The teacher lowers the pass mark below this try's score afterwards.
  const lowered = await admin.patch(`/v1/quiz-assignments/${assignmentId}`, {
    passPercentage: 60,
  });
  assert.equal(lowered.status, 200, failure(lowered));
  const read = await learner.get<QuizResult>(
    `/v1/quiz-attempts/${one.attemptId}/result`,
  );
  assert.equal(read.body.data!.passPercentage, 70, "the mark it was graded by");
  assert.equal(read.body.data!.passed, false);

  // A try graded after the change records the new mark.
  const second = await startAttempt(learner, assignmentId);
  const two = await submitAttempt(learner, second.id);
  assert.equal(two.passPercentage, 60);
  assert.equal(two.passed, true);
  const rows = await flow.database
    .selectFrom("quiz_attempts")
    .select(["attempt_number", "pass_percentage"])
    .where("assignment_id", "=", assignmentId)
    .orderBy("attempt_number")
    .execute();
  assert.deepEqual(
    rows.map((row) => Number(row.pass_percentage)),
    [70, 60],
  );
});

await test("a try the AI finishes scoring also records the pass mark", async () => {
  await aiOn();
  const { assignmentId, learner } = await writtenAssignment("tryagain23");
  jevReplies = [{ score: 2, confidence: 0.9 }];
  const first = await startAttempt(learner, assignmentId);
  const one = await answerWritten(learner, first, {
    choice: "Synchronous code",
    written: { [WAIT]: "Use a Promise" },
  });
  assert.equal(one.status, "graded");
  const row = await flow.database
    .selectFrom("quiz_attempts")
    .select(["pass_percentage", "is_passed"])
    .where("id", "=", first.id)
    .executeTakeFirstOrThrow();
  assert.equal(Number(row.pass_percentage), 70);
  assert.equal(row.is_passed, true);
  await aiOff();
});

await aiOff();

await flow.close();
