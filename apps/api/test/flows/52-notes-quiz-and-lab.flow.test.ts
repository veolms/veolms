/**
 * A quiz inside a lesson's notes through the real API: whoever may open the
 * lesson reads the quiz without its answer key and checks one question at a
 * time, with nothing stored. A quiz that is not in the published note, that
 * a lesson later took for grading, or that staff hid again is refused, and
 * the reasons staff write on options reach authors and graded results.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  NoteQuiz,
  NoteQuizCheckResponse,
  Quiz,
  QuizResult,
} from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import {
  createCourse,
  enrollForFree,
  type FlowCourse,
} from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

const WRONG_REASON = "Two plus two is not five.";

function ok<T>(
  response: { status: number; body: { data?: T; error?: unknown } },
  status = 200,
): T {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

function failsWith(
  response: { status: number; body: { error?: { code?: string } } },
  status: number,
  code?: string,
) {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  if (code) assert.equal(response.body.error?.code, code);
}

const notesPath = (course: FlowCourse, index = 0) =>
  `/v1/courses/${course.id}/lessons/${course.lessons[index]!.id}/notes`;
const quizPath = (course: FlowCourse, quizId: string, index = 0) =>
  `${notesPath(course, index)}/quizzes/${quizId}`;

/** A free course with an enrolled learner. */
async function courseWithLearner() {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, {}],
  });
  const { client } = await signedUpLearner(flow, "notequizlearner");
  const enrolled = await enrollForFree(client, course);
  assert.equal(enrolled.status, 200, JSON.stringify(enrolled.body));
  return { course, learner: client };
}

async function publishQuiz(quizId: string) {
  const published = ok(
    await admin.post<Quiz>(`/v1/quizzes/${quizId}/publish`, {}),
  );
  const newest = published.versions
    .filter((version) => version.publishedAt)
    .sort((a, b) => b.versionNumber - a.versionNumber)[0];
  assert.ok(newest, "the questions are frozen as a version");
  return { quiz: published, versionId: newest.id };
}

/** A published quiz no lesson uses: single choice, multiple choice, true/false. */
async function noteQuiz(title = "Note quiz") {
  const created = ok(
    await admin.post<Quiz>("/v1/quizzes/complete", {
      title,
      questions: [
        {
          questionType: "single_choice",
          prompt: "2 + 2 = ?",
          points: 1,
          explanation: "Adding two and two gives four.",
          options: [
            { text: "4", isCorrect: true },
            { text: "5", isCorrect: false, feedback: WRONG_REASON },
            { text: "6", isCorrect: false },
          ],
        },
        {
          questionType: "multiple_choice",
          prompt: "Which are even?",
          points: 1,
          options: [
            { text: "2", isCorrect: true },
            { text: "4", isCorrect: true },
            { text: "7", isCorrect: false },
          ],
        },
        {
          questionType: "true_false",
          prompt: "Water is wet.",
          points: 1,
          options: [
            { text: "True", isCorrect: true },
            { text: "False", isCorrect: false },
          ],
        },
      ],
    }),
    201,
  );
  return await publishQuiz(created.id);
}

function putDraft(course: FlowCourse, quizIds: string[], index = 0) {
  return admin.request("PUT", `${notesPath(course, index)}/draft`, {
    doc: {
      schemaVersion: 1,
      blocks: quizIds.map((quizId) => ({ type: "quiz", quizId })),
    },
  });
}

/** Saves and publishes the lesson's notes with one quiz block per id. */
async function publishNoteWithQuizzes(
  course: FlowCourse,
  quizIds: string[],
  index = 0,
) {
  ok(await putDraft(course, quizIds, index));
  ok(await admin.post(`${notesPath(course, index)}/publish`, {}));
}

function readQuiz(
  client: FlowClient,
  course: FlowCourse,
  quizId: string,
  index = 0,
) {
  return client.get<NoteQuiz>(quizPath(course, quizId, index));
}

function check(
  client: FlowClient,
  course: FlowCourse,
  quizId: string,
  questionId: string,
  optionIds: string[],
  index = 0,
) {
  return client.post<NoteQuizCheckResponse>(
    `${quizPath(course, quizId, index)}/check`,
    { questionId, optionIds },
  );
}

type NoteQuestion = NoteQuiz["questions"][number];
const optionId = (question: NoteQuestion, text: string) =>
  question.options.find((option) => option.text === text)!.id;

await test("a learner reads a note quiz with no answer key", async () => {
  const { course, learner } = await courseWithLearner();
  const { quiz } = await noteQuiz();
  await publishNoteWithQuizzes(course, [quiz.id]);

  const read = ok(await readQuiz(learner, course, quiz.id));
  assert.equal(read.quizId, quiz.id);
  assert.deepEqual(
    read.questions.map((question) => [question.type, question.prompt]),
    [
      ["single_choice", "2 + 2 = ?"],
      ["multiple_choice", "Which are even?"],
      ["true_false", "Water is wet."],
    ],
  );
  for (const question of read.questions) {
    for (const option of question.options) {
      assert.deepEqual(
        Object.keys(option).sort(),
        ["id", "text"],
        "an option is only an id and its text",
      );
    }
  }
  const text = JSON.stringify(read);
  assert.ok(!text.includes(WRONG_REASON));
  assert.ok(!text.includes("Adding two and two"));
  assert.ok(!text.includes("isCorrect"));
});

await test("checking a wrong option gives its reason, the right one gives the explanation", async () => {
  const { course, learner } = await courseWithLearner();
  const { quiz } = await noteQuiz();
  await publishNoteWithQuizzes(course, [quiz.id]);
  const read = ok(await readQuiz(learner, course, quiz.id));
  const single = read.questions[0]!;
  const multiple = read.questions[1]!;
  const attemptsBefore = await flow.database
    .selectFrom("quiz_attempts")
    .select("id")
    .execute();

  // A wrong option with a reason gives that reason.
  assert.deepEqual(
    ok(
      await check(learner, course, quiz.id, single.id, [optionId(single, "5")]),
    ),
    { correct: false, reason: WRONG_REASON, missedRight: false },
  );

  // A wrong option without one gives none: the page says "Not quite."
  const noReason = ok(
    await check(learner, course, quiz.id, single.id, [optionId(single, "6")]),
  );
  assert.equal(noReason.correct, false);
  assert.equal(noReason.reason, null);

  // The right option gives the question's explanation.
  assert.deepEqual(
    ok(
      await check(learner, course, quiz.id, single.id, [optionId(single, "4")]),
    ),
    {
      correct: true,
      reason: "Adding two and two gives four.",
      missedRight: false,
    },
  );

  // Only some of the right options: wrong, and a right one is missing.
  const partial = ok(
    await check(learner, course, quiz.id, multiple.id, [
      optionId(multiple, "2"),
    ]),
  );
  assert.equal(partial.correct, false);
  assert.equal(partial.missedRight, true);

  // An option of another question is not an answer to this one.
  failsWith(
    await check(learner, course, quiz.id, single.id, [optionId(multiple, "2")]),
    400,
    "NOTE_QUIZ_INVALID_ANSWER",
  );

  // Nothing was stored.
  const attemptsAfter = await flow.database
    .selectFrom("quiz_attempts")
    .select("id")
    .execute();
  assert.equal(attemptsAfter.length, attemptsBefore.length);
});

await test("a learner without access to the lesson gets 403", async () => {
  const course = await createCourse(flow, {
    pricing: "paid",
    price: 499,
    lessons: [{ preview: true }, {}],
  });
  const { quiz } = await noteQuiz();
  await publishNoteWithQuizzes(course, [quiz.id], 1);
  const { client: outsider } = await signedUpLearner(flow, "notequizoutsider");

  failsWith(await readQuiz(outsider, course, quiz.id, 1), 403);
  failsWith(
    await check(
      outsider,
      course,
      quiz.id,
      crypto.randomUUID(),
      [crypto.randomUUID()],
      1,
    ),
    403,
  );
  failsWith(await readQuiz(flow.visitor(), course, quiz.id, 1), 401);
});

await test("a quiz not linked in the published note gives 404", async () => {
  const { course, learner } = await courseWithLearner();
  const linked = await noteQuiz("Linked");
  const stranger = await noteQuiz("Stranger");
  await publishNoteWithQuizzes(course, [linked.quiz.id]);

  failsWith(
    await readQuiz(learner, course, stranger.quiz.id),
    404,
    "NOTE_QUIZ_NOT_FOUND",
  );
  failsWith(
    await check(learner, course, stranger.quiz.id, crypto.randomUUID(), [
      crypto.randomUUID(),
    ]),
    404,
    "NOTE_QUIZ_NOT_FOUND",
  );

  // A draft that names the stranger is not the published note.
  ok(await putDraft(course, [linked.quiz.id, stranger.quiz.id]));
  failsWith(
    await readQuiz(learner, course, stranger.quiz.id),
    404,
    "NOTE_QUIZ_NOT_FOUND",
  );

  // A lesson with no published note has no quizzes at all.
  failsWith(
    await readQuiz(learner, course, linked.quiz.id, 1),
    404,
    "NOTE_QUIZ_NOT_FOUND",
  );
});

await test("a quiz assigned to a lesson after publish gives 409 NOTE_QUIZ_GRADED on read and check", async () => {
  const { course, learner } = await courseWithLearner();
  const { quiz, versionId } = await noteQuiz();
  await publishNoteWithQuizzes(course, [quiz.id]);
  const before = ok(await readQuiz(learner, course, quiz.id));

  ok(
    await admin.post(
      `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/quiz-assignment`,
      { quizVersionId: versionId, feedbackMode: "after_submit" },
    ),
    201,
  );

  failsWith(await readQuiz(learner, course, quiz.id), 409, "NOTE_QUIZ_GRADED");
  const question = before.questions[0]!;
  failsWith(
    await check(learner, course, quiz.id, question.id, [
      question.options[0]!.id,
    ]),
    409,
    "NOTE_QUIZ_GRADED",
  );
});

await test("a quiz archived after publish gives 404", async () => {
  const { course, learner } = await courseWithLearner();
  const { quiz } = await noteQuiz();
  await publishNoteWithQuizzes(course, [quiz.id]);
  const before = ok(await readQuiz(learner, course, quiz.id));

  ok(
    await admin.patch<Quiz>(`/v1/quizzes/${quiz.id}/status`, {
      status: "draft",
    }),
  );

  failsWith(
    await readQuiz(learner, course, quiz.id),
    404,
    "NOTE_QUIZ_NOT_FOUND",
  );
  const question = before.questions[0]!;
  failsWith(
    await check(learner, course, quiz.id, question.id, [
      question.options[0]!.id,
    ]),
    404,
    "NOTE_QUIZ_NOT_FOUND",
  );
});

await test("an old question id after the quiz is republished gives 409 NOTE_QUIZ_CHANGED", async () => {
  const { course, learner } = await courseWithLearner();
  const { quiz } = await noteQuiz();
  await publishNoteWithQuizzes(course, [quiz.id]);
  const old = ok(await readQuiz(learner, course, quiz.id)).questions[0]!;

  // Staff add a question and publish again: the quiz is a new version.
  ok(
    await admin.post<Quiz>(`/v1/quizzes/${quiz.id}/questions`, {
      questionType: "true_false",
      prompt: "Fire is cold.",
      points: 1,
      options: [
        { text: "True", isCorrect: false },
        { text: "False", isCorrect: true },
      ],
    }),
  );
  await publishQuiz(quiz.id);

  const after = ok(await readQuiz(learner, course, quiz.id));
  assert.equal(after.questions.length, 4);
  failsWith(
    await check(learner, course, quiz.id, old.id, [old.options[0]!.id]),
    409,
    "NOTE_QUIZ_CHANGED",
  );
  // The reloaded quiz checks fine.
  const fresh = after.questions[0]!;
  ok(await check(learner, course, quiz.id, fresh.id, [fresh.options[0]!.id]));
});

await test("option feedback saved by staff comes back in the authoring view and in a graded result", async () => {
  const { course, learner } = await courseWithLearner();
  const { quiz, versionId } = await noteQuiz("Graded with reasons");

  const authored = ok(await admin.get<Quiz>(`/v1/quizzes/${quiz.id}`));
  const reasons = authored
    .editableVersion!.questions.flatMap((question) => question.options)
    .flatMap((option) => (option.feedback ? [option.feedback] : []));
  assert.deepEqual(reasons, [WRONG_REASON]);

  const assignment = ok(
    await admin.post<{ id: string }>(
      `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/quiz-assignment`,
      { quizVersionId: versionId, feedbackMode: "after_submit" },
    ),
    201,
  );
  const started = await learner.post<{
    id: string;
    questions: {
      id: string;
      questionType: string;
      options: { id: string; text: string }[];
    }[];
  }>(`/v1/quiz-assignments/${assignment.id}/attempts`, {});
  assert.ok(started.status === 200 || started.status === 201);
  const attempt = started.body.data!;
  const single = attempt.questions.find(
    (question) => question.questionType === "single_choice",
  )!;
  const wrong = single.options.find((option) => option.text === "5")!;
  ok(
    await learner.put(`/v1/quiz-attempts/${attempt.id}/answers`, {
      answers: attempt.questions.map((question) => ({
        questionId: question.id,
        responseValue: {
          selectedOptionIds:
            question.id === single.id ? [wrong.id] : [question.options[0]!.id],
        },
      })),
    }),
  );
  const result = ok(
    await learner.post<QuizResult>(
      `/v1/quiz-attempts/${attempt.id}/submit`,
      {},
    ),
  );
  const answer = result.answers!.find((row) => row.questionId === single.id)!;
  assert.deepEqual(answer.pickedOptionFeedback, [
    { optionId: wrong.id, text: WRONG_REASON },
  ]);
});

await flow.close();
