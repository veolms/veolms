/**
 * Quiz question stars, categories and written-answer limits (owner, 26 and
 * 27 Nov 2026): each question can be rated 1 to 5 stars (how often it comes
 * up in interviews and real work) and have one category ("core",
 * "important", "optional": how much the course builds on it); the quiz
 * itself has no rating. A written answer has a shortest and longest length,
 * counted in characters as a reader sees them. A learner cannot submit an
 * answer that is too short or too long, unless they choose "Submit anyway",
 * which scores blank and too-short answers 0; when time runs out, a
 * too-short answer is kept and earns nothing. Questions published before
 * limits existed accept any answer that is not blank, until their author
 * republishes them.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient, FlowResponse } from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

/** 59 characters as a reader counts them, but 116 UTF-16 units. */
const DEVANAGARI_59 = "नमस्ते".repeat(19) + "अ".repeat(2);
const DEVANAGARI_60 = DEVANAGARI_59 + "अ";

interface AnswerLimits {
  minLength: number;
  maxLength: number;
}

interface Quiz {
  id: string;
  versions: { id: string; versionNumber: number; publishedAt: string | null }[];
  editableVersion: {
    id: string;
    questions: {
      id: string;
      questionType: string;
      importance?: number | null;
      category?: string | null;
      answerLimits?: AnswerLimits | null;
      options: { id: string; text: string; isCorrect: boolean }[];
    }[];
  } | null;
}

interface Attempt {
  id: string;
  questions: {
    id: string;
    questionType: string;
    importance?: number | null;
    category?: string | null;
    answerLimits?: AnswerLimits | null;
    options: { id: string; text: string }[];
  }[];
  answers: Record<string, unknown>;
}

interface Result {
  status: string;
  score: number;
  answers?: {
    questionId: string;
    textResponse?: string | null;
    isCorrect: boolean;
    pointsAwarded: number;
    importance?: number | null;
    category?: string | null;
    incompleteReason?: string | null;
  }[];
}

/** The issues an error names, each question by its path. */
const issuesOf = (res: FlowResponse) =>
  (
    res.body.error as
      { issues?: { path: string; message: string }[] } | undefined
  )?.issues;

async function freeCourseWithLearner() {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}],
  });
  const { client } = await signedUpLearner(flow, "starslearner");
  const enrolled = await enrollForFree(client, course);
  assert.equal(enrolled.status, 200, JSON.stringify(enrolled.body));
  return { course, learner: client };
}

/** The shared quiz: a choice question and a written answer, rated and with a category. */
async function categoriesAndLimitsQuiz(): Promise<Quiz> {
  const created = await admin.post<Quiz>("/v1/quizzes/complete", {
    title: "Categories and limits quiz",
    questions: [
      {
        questionType: "single_choice",
        prompt: "2 + 2 = ?",
        points: 1,
        importance: 2,
        category: "important",
        options: [
          { text: "4", isCorrect: true },
          { text: "5", isCorrect: false },
        ],
      },
      {
        questionType: "short_answer",
        prompt: "Explain your answer.",
        points: 2,
        importance: 5,
        category: "core",
        options: [],
      },
    ],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  return created.body.data!;
}

/** Publishes the quiz; returns it and its newest published version's id. */
async function publish(quizId: string) {
  const published = await admin.post<Quiz>(`/v1/quizzes/${quizId}/publish`, {});
  assert.equal(published.status, 200, JSON.stringify(published.body));
  const newest = published.body
    .data!.versions.filter((version) => version.publishedAt)
    .sort((a, b) => b.versionNumber - a.versionNumber)[0];
  assert.ok(newest, "the questions are frozen as a version");
  return { quiz: published.body.data!, versionId: newest.id };
}

async function attach(course: FlowCourse, versionId: string) {
  const attached = await admin.post<{ id: string }>(
    `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/quiz-assignment`,
    { quizVersionId: versionId, feedbackMode: "after_submit" },
  );
  assert.equal(attached.status, 201, JSON.stringify(attached.body));
  return attached.body.data!.id;
}

async function startAttempt(learner: FlowClient, assignmentId: string) {
  const started = await learner.post<Attempt>(
    `/v1/quiz-assignments/${assignmentId}/attempts`,
    {},
  );
  assert.ok(
    started.status === 200 || started.status === 201,
    JSON.stringify(started.body),
  );
  return started.body.data!;
}

/** A course with a learner on an attempt of the shared quiz. */
async function attemptOnCategoriesAndLimitsQuiz() {
  const { course, learner } = await freeCourseWithLearner();
  const quiz = await categoriesAndLimitsQuiz();
  const { versionId } = await publish(quiz.id);
  const assignmentId = await attach(course, versionId);
  const attempt = await startAttempt(learner, assignmentId);
  const choice = attempt.questions.find(
    (question) => question.questionType === "single_choice",
  )!;
  const written = attempt.questions.find(
    (question) => question.questionType === "short_answer",
  )!;
  const correct = choice.options.find((option) => option.text === "4")!;
  return {
    course,
    learner,
    quiz,
    assignmentId,
    attempt,
    choiceId: choice.id,
    correctOptionId: correct.id,
    writtenId: written.id,
  };
}

function saveAnswers(
  learner: FlowClient,
  attemptId: string,
  answers: {
    questionId: string;
    selectedOptionIds?: string[];
    textResponse?: string;
  }[],
) {
  return learner.put(`/v1/quiz-attempts/${attemptId}/answers`, {
    answers: answers.map(({ questionId, selectedOptionIds, textResponse }) => ({
      questionId,
      responseValue: {
        selectedOptionIds: selectedOptionIds ?? [],
        ...(textResponse === undefined ? {} : { textResponse }),
      },
    })),
  });
}

function submit(
  learner: FlowClient,
  attemptId: string,
  body: { allowIncomplete?: boolean } = {},
) {
  return learner.post<Result>(`/v1/quiz-attempts/${attemptId}/submit`, body);
}

async function storedConfiguration(questionId: string) {
  const row = await flow.database
    .selectFrom("quiz_questions")
    .select(["configuration", "importance", "category"])
    .where("id", "=", questionId)
    .executeTakeFirstOrThrow();
  return {
    configuration: row.configuration as Record<string, unknown>,
    importance: row.importance,
    category: row.category,
  };
}

await test("stars, categories and answer limits reach the author and the learner", async () => {
  const { course, learner } = await freeCourseWithLearner();
  const quiz = await categoriesAndLimitsQuiz();

  const authored = await admin.get<Quiz>(`/v1/quizzes/${quiz.id}`);
  assert.equal(authored.status, 200, JSON.stringify(authored.body));
  const questions = authored.body.data!.editableVersion!.questions;
  assert.deepEqual(
    questions.map((question) => question.importance),
    [2, 5],
  );
  assert.deepEqual(
    questions.map((question) => question.category),
    ["important", "core"],
  );
  assert.deepEqual(
    questions.map((question) => question.answerLimits),
    [null, { minLength: 60, maxLength: 1000 }],
  );

  const { versionId } = await publish(quiz.id);
  const assignmentId = await attach(course, versionId);
  const attempt = await startAttempt(learner, assignmentId);
  const choice = attempt.questions.find(
    (question) => question.questionType === "single_choice",
  )!;
  const written = attempt.questions.find(
    (question) => question.questionType === "short_answer",
  )!;
  assert.equal(choice.importance, 2);
  assert.equal(choice.category, "important");
  assert.equal(choice.answerLimits, null);
  assert.equal(written.importance, 5);
  assert.equal(written.category, "core");
  assert.deepEqual(written.answerLimits, { minLength: 60, maxLength: 1000 });
});

await test("a category outside the three is refused", async () => {
  const refused = await admin.post("/v1/quizzes/complete", {
    title: "Wrong category quiz",
    questions: [
      {
        questionType: "short_answer",
        prompt: "Explain hoisting.",
        points: 1,
        category: "interview",
        options: [],
      },
    ],
  });
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
});

await test("a written answer with a maximum of 0 is refused: nobody could answer it", async () => {
  const refused = await admin.post("/v1/quizzes/complete", {
    title: "Maximum zero quiz",
    questions: [
      {
        questionType: "short_answer",
        prompt: "Explain hoisting.",
        points: 1,
        answerLimits: { minLength: 0, maxLength: 0 },
        options: [],
      },
    ],
  });
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.ok(
    issuesOf(refused)?.some((issue) => issue.path.includes("maxLength")),
    JSON.stringify(refused.body),
  );
});

await test("a written answer counted in characters, not UTF-16 units, blocks the submit until it is long enough", async () => {
  assert.equal(DEVANAGARI_59.length, 116, "116 UTF-16 units");
  const { learner, attempt, choiceId, correctOptionId, writtenId } =
    await attemptOnCategoriesAndLimitsQuiz();

  // Only the written answer: the choice question is still blank.
  let saved = await saveAnswers(learner, attempt.id, [
    { questionId: writtenId, textResponse: DEVANAGARI_59 },
  ]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  let submitted = await submit(learner, attempt.id);
  assert.equal(submitted.status, 400, JSON.stringify(submitted.body));
  assert.equal(submitted.body.error?.code, "ALL_QUESTIONS_REQUIRED");

  // Both answered, but 59 characters is one short of 60.
  saved = await saveAnswers(learner, attempt.id, [
    { questionId: choiceId, selectedOptionIds: [correctOptionId] },
    { questionId: writtenId, textResponse: DEVANAGARI_59 },
  ]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  submitted = await submit(learner, attempt.id);
  assert.equal(submitted.status, 400, JSON.stringify(submitted.body));
  assert.equal(submitted.body.error?.code, "ANSWER_TOO_SHORT");
  assert.deepEqual(issuesOf(submitted), [
    { path: `/questions/${writtenId}`, message: "Too short" },
  ]);

  // One more character and it is long enough.
  saved = await saveAnswers(learner, attempt.id, [
    { questionId: writtenId, textResponse: DEVANAGARI_60 },
  ]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  submitted = await submit(learner, attempt.id);
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  assert.equal(submitted.body.data!.status, "graded");
  assert.equal(submitted.body.data!.score, 3);
  assert.deepEqual(
    submitted.body.data!.answers!.map((answer) => answer.importance),
    [2, 5],
  );
  assert.deepEqual(
    submitted.body.data!.answers!.map((answer) => answer.category),
    ["important", "core"],
  );
});

await test("a new assignment shuffles options; submit anyway scores a blank and a too-short answer 0 and grades the rest", async () => {
  const { course, learner } = await freeCourseWithLearner();
  const created = await admin.post<Quiz>("/v1/quizzes/complete", {
    title: "Submit anyway quiz",
    questions: [
      {
        questionType: "single_choice",
        prompt: "2 + 2 = ?",
        points: 1,
        category: "core",
        options: [
          { text: "4", isCorrect: true },
          { text: "5", isCorrect: false },
        ],
      },
      {
        questionType: "true_false",
        prompt: "JavaScript has a null value.",
        points: 1,
        category: "important",
        options: [
          { text: "True", isCorrect: true },
          { text: "False", isCorrect: false },
        ],
      },
      {
        questionType: "short_answer",
        prompt: "Explain your answer.",
        points: 2,
        category: "optional",
        options: [],
      },
    ],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const { versionId } = await publish(created.body.data!.id);
  // A new assignment shuffles the answer options unless told otherwise.
  const attached = await admin.post<{ id: string; shuffleOptions: boolean }>(
    `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/quiz-assignment`,
    { quizVersionId: versionId, feedbackMode: "after_submit" },
  );
  assert.equal(attached.status, 201, JSON.stringify(attached.body));
  assert.equal(attached.body.data!.shuffleOptions, true);
  const assignmentId = attached.body.data!.id;
  const attempt = await startAttempt(learner, assignmentId);
  const byType = (type: string) =>
    attempt.questions.find((question) => question.questionType === type)!;
  const choice = byType("single_choice");
  const blank = byType("true_false");
  const written = byType("short_answer");
  // True/false is never shuffled: "False / True" reads oddly.
  assert.deepEqual(
    blank.options.map((option) => option.text),
    ["True", "False"],
  );

  // The true/false question is left blank; the written answer is too short.
  const saved = await saveAnswers(learner, attempt.id, [
    {
      questionId: choice.id,
      selectedOptionIds: [
        choice.options.find((option) => option.text === "4")!.id,
      ],
    },
    { questionId: written.id, textResponse: "Too short." },
  ]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));

  // A plain submit is refused as before.
  let submitted = await submit(learner, attempt.id);
  assert.equal(submitted.status, 400, JSON.stringify(submitted.body));
  assert.equal(submitted.body.error?.code, "ALL_QUESTIONS_REQUIRED");
  submitted = await submit(learner, attempt.id, { allowIncomplete: false });
  assert.equal(submitted.status, 400, JSON.stringify(submitted.body));
  assert.equal(submitted.body.error?.code, "ALL_QUESTIONS_REQUIRED");

  submitted = await submit(learner, attempt.id, { allowIncomplete: true });
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  const result = submitted.body.data!;
  assert.equal(result.status, "graded");
  assert.equal(result.score, 1);
  assert.deepEqual(
    result.answers!.map((answer) => ({
      questionId: answer.questionId,
      pointsAwarded: answer.pointsAwarded,
      isCorrect: answer.isCorrect,
      category: answer.category,
      incompleteReason: answer.incompleteReason,
    })),
    [
      {
        questionId: choice.id,
        pointsAwarded: 1,
        isCorrect: true,
        category: "core",
        incompleteReason: null,
      },
      {
        questionId: blank.id,
        pointsAwarded: 0,
        isCorrect: false,
        category: "important",
        incompleteReason: "not_answered",
      },
      {
        questionId: written.id,
        pointsAwarded: 0,
        isCorrect: false,
        category: "optional",
        incompleteReason: "too_short",
      },
    ],
  );

  // Reading the result later says the same.
  const reread = await learner.get<Result>(
    `/v1/quiz-attempts/${attempt.id}/result`,
  );
  assert.equal(reread.status, 200, JSON.stringify(reread.body));
  assert.deepEqual(reread.body.data!.answers, result.answers);
});

await test("submit anyway with every question blank lists each one as not answered", async () => {
  const { learner, attempt, choiceId, writtenId } =
    await attemptOnCategoriesAndLimitsQuiz();

  const submitted = await submit(learner, attempt.id, {
    allowIncomplete: true,
  });
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  assert.equal(submitted.body.data!.status, "graded");
  assert.equal(submitted.body.data!.score, 0);
  const listed = (result: Result) =>
    result.answers!.map((answer) => ({
      questionId: answer.questionId,
      pointsAwarded: answer.pointsAwarded,
      incompleteReason: answer.incompleteReason,
    }));
  const expected = [
    {
      questionId: choiceId,
      pointsAwarded: 0,
      incompleteReason: "not_answered",
    },
    {
      questionId: writtenId,
      pointsAwarded: 0,
      incompleteReason: "not_answered",
    },
  ];
  assert.deepEqual(listed(submitted.body.data!), expected);

  // Read again later, the result still lists them.
  const reread = await learner.get<Result>(
    `/v1/quiz-attempts/${attempt.id}/result`,
  );
  assert.equal(reread.status, 200, JSON.stringify(reread.body));
  assert.deepEqual(listed(reread.body.data!), expected);
});

await test("a submit body other than allowIncomplete true or false is refused", async () => {
  const { learner, attempt, choiceId, correctOptionId, writtenId } =
    await attemptOnCategoriesAndLimitsQuiz();
  const saved = await saveAnswers(learner, attempt.id, [
    { questionId: choiceId, selectedOptionIds: [correctOptionId] },
    { questionId: writtenId, textResponse: "a".repeat(60) },
  ]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));

  for (const body of [{ allowIncomplete: "yes" }, { other: true }]) {
    const refused = await learner.post(
      `/v1/quiz-attempts/${attempt.id}/submit`,
      body,
    );
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
  }
  // Only the body was wrong: the same attempt then submits.
  const submitted = await submit(learner, attempt.id);
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  assert.equal(submitted.body.data!.score, 3);
});

await test("saving an answer over the maximum is refused and nothing in that save is kept", async () => {
  const { learner, attempt, choiceId, correctOptionId, writtenId } =
    await attemptOnCategoriesAndLimitsQuiz();

  const saved = await saveAnswers(learner, attempt.id, [
    { questionId: choiceId, selectedOptionIds: [correctOptionId] },
    { questionId: writtenId, textResponse: "a".repeat(1001) },
  ]);
  assert.equal(saved.status, 400, JSON.stringify(saved.body));
  assert.equal(saved.body.error?.code, "ANSWER_TOO_LONG");
  assert.deepEqual(
    issuesOf(saved)?.map((issue) => issue.path),
    [`/questions/${writtenId}`],
  );

  const reloaded = await learner.get<Attempt>(
    `/v1/quiz-attempts/${attempt.id}`,
  );
  assert.equal(reloaded.status, 200, JSON.stringify(reloaded.body));
  assert.deepEqual(reloaded.body.data!.answers, {});
});

await test("when time runs out, a too-short answer is graded as zero and kept", async () => {
  const { learner, attempt, choiceId, correctOptionId, writtenId } =
    await attemptOnCategoriesAndLimitsQuiz();

  const saved = await saveAnswers(learner, attempt.id, [
    { questionId: choiceId, selectedOptionIds: [correctOptionId] },
    { questionId: writtenId, textResponse: "short" },
  ]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  await flow.database
    .updateTable("quiz_attempts")
    .set({ expires_at: new Date(Date.now() - 60_000) })
    .where("id", "=", attempt.id)
    .execute();

  const submitted = await submit(learner, attempt.id);
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  assert.equal(submitted.body.data!.status, "graded");
  assert.equal(submitted.body.data!.score, 1);
  const written = submitted.body.data!.answers!.find(
    (answer) => answer.questionId === writtenId,
  );
  assert.ok(written, JSON.stringify(submitted.body));
  assert.equal(written.isCorrect, false);
  assert.equal(written.pointsAwarded, 0);
  assert.equal(written.textResponse, "short");
});

await test("a quiz version published without limits still takes a 10-character answer", async () => {
  const { course, learner } = await freeCourseWithLearner();
  const academy = await flow.database
    .selectFrom("academy")
    .select("id")
    .executeTakeFirstOrThrow();
  const quizId = crypto.randomUUID();
  const versionId = crypto.randomUUID();
  const questionId = crypto.randomUUID();
  const assignmentId = crypto.randomUUID();
  await flow.database
    .insertInto("quizzes")
    .values({
      id: quizId,
      academy_id: academy.id,
      creator_id: FLOW_ADMIN.id,
      title: "Quiz from before limits",
      description: null,
      status: "published",
      deleted_at: null,
    })
    .execute();
  await flow.database
    .insertInto("quiz_versions")
    .values({
      id: versionId,
      quiz_id: quizId,
      version_number: 1,
      instructions: null,
      published_at: new Date(),
    })
    .execute();
  // As written before limits, stars and categories existed.
  await flow.database
    .insertInto("quiz_questions")
    .values({
      id: questionId,
      quiz_version_id: versionId,
      question_type: "short_answer",
      prompt: "Explain hoisting.",
      points: 2,
      position: 0,
      configuration: {},
      explanation: null,
      deleted_at: null,
    })
    .execute();
  await flow.database
    .insertInto("quiz_assignments")
    .values({
      id: assignmentId,
      quiz_id: quizId,
      quiz_version_id: versionId,
      course_id: course.id,
      lesson_id: course.lessons[1]!.id,
      required: false,
      pass_percentage: 50,
      max_attempts: 3,
      time_limit_seconds: null,
      shuffle_questions: false,
      shuffle_options: false,
      feedback_mode: "after_submit",
      available_from: null,
      available_until: null,
    })
    .execute();

  const attempt = await startAttempt(learner, assignmentId);
  assert.equal(attempt.questions.length, 1);
  assert.equal(attempt.questions[0]!.answerLimits, null);
  assert.equal(attempt.questions[0]!.importance, null);
  assert.equal(attempt.questions[0]!.category, null);

  const saved = await saveAnswers(learner, attempt.id, [
    { questionId, textResponse: "ten chars!" },
  ]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const submitted = await submit(learner, attempt.id);
  assert.equal(submitted.status, 200, JSON.stringify(submitted.body));
  assert.equal(submitted.body.data!.score, 2);
});

await test("editing a published question keeps where it came from, its stars and its category, through a republish", async () => {
  const { course, learner } = await freeCourseWithLearner();
  const created = await admin.post<Quiz>("/v1/quizzes/complete", {
    title: "Republish quiz",
    questions: [
      {
        questionType: "short_answer",
        prompt: "Explain closures.",
        points: 2,
        importance: 5,
        category: "important",
        options: [],
      },
    ],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const quizId = created.body.data!.id;
  const { quiz: published } = await publish(quizId);
  const publishedId = published.editableVersion!.questions[0]!.id;

  // Editing a published question makes a draft copy of it.
  const edited = await admin.patch<Quiz>(
    `/v1/quizzes/${quizId}/questions/${publishedId}`,
    { prompt: "Edited?" },
  );
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  const draft = edited.body.data!.editableVersion!.questions[0]!;
  assert.notEqual(draft.id, publishedId, "the draft is a new question");
  assert.equal(draft.importance, 5);
  assert.equal(draft.category, "important");

  // Now the draft itself is edited.
  const limited = await admin.patch<Quiz>(
    `/v1/quizzes/${quizId}/questions/${draft.id}`,
    { answerLimits: { minLength: 80, maxLength: 500 } },
  );
  assert.equal(limited.status, 200, JSON.stringify(limited.body));
  const stored = await storedConfiguration(draft.id);
  assert.deepEqual(stored.configuration, {
    sourceQuestionId: publishedId,
    answerLimits: { minLength: 80, maxLength: 500 },
  });
  assert.equal(stored.importance, 5);
  assert.equal(stored.category, "important");

  const { versionId } = await publish(quizId);
  const assignmentId = await attach(course, versionId);
  const attempt = await startAttempt(learner, assignmentId);
  assert.equal(attempt.questions.length, 1);
  assert.equal(attempt.questions[0]!.importance, 5);
  assert.equal(attempt.questions[0]!.category, "important");
  assert.deepEqual(attempt.questions[0]!.answerLimits, {
    minLength: 80,
    maxLength: 500,
  });
});

await test("a question's category changes on the draft; the published version keeps its own", async () => {
  const quiz = await categoriesAndLimitsQuiz();
  const { quiz: published } = await publish(quiz.id);
  const publishedWritten = published.editableVersion!.questions.find(
    (question) => question.questionType === "short_answer",
  )!;

  const edited = await admin.patch<Quiz>(
    `/v1/quizzes/${quiz.id}/questions/${publishedWritten.id}`,
    { category: "optional" },
  );
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  const draft = edited.body.data!.editableVersion!.questions.find(
    (question) => question.questionType === "short_answer",
  )!;
  assert.notEqual(draft.id, publishedWritten.id, "the draft is a new question");
  assert.equal(draft.category, "optional");
  assert.equal(
    (await storedConfiguration(publishedWritten.id)).category,
    "core",
  );

  // Null clears it; leaving it out keeps what is stored.
  const cleared = await admin.patch<Quiz>(
    `/v1/quizzes/${quiz.id}/questions/${draft.id}`,
    { category: null },
  );
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.equal((await storedConfiguration(draft.id)).category, null);
  const renamed = await admin.patch<Quiz>(
    `/v1/quizzes/${quiz.id}/questions/${draft.id}`,
    { prompt: "Explain your answer in full." },
  );
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.equal((await storedConfiguration(draft.id)).category, null);
});

await test("changing a question's type keeps answer limits only on written answers", async () => {
  const quiz = await categoriesAndLimitsQuiz();
  const [choice, written] = quiz.editableVersion!.questions;
  assert.equal(choice!.questionType, "single_choice");
  assert.equal(written!.questionType, "short_answer");

  // Limits on a choice question are refused, checked against its stored type.
  const refused = await admin.patch(
    `/v1/quizzes/${quiz.id}/questions/${choice!.id}`,
    { answerLimits: { minLength: 0, maxLength: 10 } },
  );
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.equal(refused.body.error?.code, "ANSWER_LIMITS_ONLY_SHORT_ANSWER");

  // A written answer that becomes a choice question loses its limits.
  const toChoice = await admin.patch(
    `/v1/quizzes/${quiz.id}/questions/${written!.id}`,
    {
      questionType: "single_choice",
      options: [
        { text: "yes", isCorrect: true },
        { text: "no", isCorrect: false },
      ],
    },
  );
  assert.equal(toChoice.status, 200, JSON.stringify(toChoice.body));
  const withoutLimits = await storedConfiguration(written!.id);
  assert.equal(
    Object.hasOwn(withoutLimits.configuration, "answerLimits"),
    false,
    JSON.stringify(withoutLimits.configuration),
  );

  // A choice question that becomes a written answer gets the default limits.
  const toWritten = await admin.patch(
    `/v1/quizzes/${quiz.id}/questions/${choice!.id}`,
    { questionType: "short_answer" },
  );
  assert.equal(toWritten.status, 200, JSON.stringify(toWritten.body));
  const withLimits = await storedConfiguration(choice!.id);
  assert.deepEqual(withLimits.configuration.answerLimits, {
    minLength: 60,
    maxLength: 1000,
  });
});

await flow.close();
