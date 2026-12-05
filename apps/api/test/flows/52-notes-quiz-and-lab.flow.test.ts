/**
 * A quiz inside a lesson's notes through the real API: whoever may open the
 * lesson reads the quiz without its answer key and checks one question at a
 * time, with nothing stored. A quiz that is not in the published note, that
 * a lesson later took for grading, or that staff hid again is refused, and
 * the reasons staff write on options reach authors and graded results.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { grantPlatformRole } from "@veolms/database";
import type {
  NoteQuiz,
  NoteQuizCheckResponse,
  Quiz,
  QuizResult,
} from "@veolms/contracts";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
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

await test("a learner gets a note quiz's options shuffled, the same way every time", async () => {
  const { course, learner } = await courseWithLearner();
  // Eight options: a shuffle that leaves them in saved order is 1 in 40,320.
  const texts = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const created = ok(
    await admin.post<Quiz>("/v1/quizzes/complete", {
      title: "Shuffled",
      questions: [
        {
          questionType: "single_choice",
          prompt: "Pick c",
          points: 1,
          options: texts.map((text) => ({ text, isCorrect: text === "c" })),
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
  const { quiz } = await publishQuiz(created.id);
  await publishNoteWithQuizzes(course, [quiz.id]);
  const first = ok(await readQuiz(learner, course, quiz.id));
  const second = ok(await readQuiz(learner, course, quiz.id));
  const order = (read: NoteQuiz) =>
    read.questions[0]!.options.map((option) => option.text);
  assert.deepEqual(order(second), order(first), "the same order on every load");
  assert.deepEqual(
    [...order(first)].sort(),
    texts,
    "every option exactly once",
  );
  assert.notDeepEqual(order(first), texts, "not the saved order");
  assert.deepEqual(
    first.questions[1]!.options.map((option) => option.text),
    ["True", "False"],
    "true or false keeps its order",
  );
  const single = first.questions[0]!;
  assert.equal(
    ok(
      await check(learner, course, quiz.id, single.id, [optionId(single, "c")]),
    ).correct,
    true,
    "an answer picked by id is graded right",
  );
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
      optionId(question, "4"),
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
      optionId(question, "4"),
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
    await check(learner, course, quiz.id, old.id, [optionId(old, "4")]),
    409,
    "NOTE_QUIZ_CHANGED",
  );
  // The reloaded quiz checks fine.
  const fresh = after.questions[0]!;
  ok(await check(learner, course, quiz.id, fresh.id, [optionId(fresh, "4")]));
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

// ---- Publish checks and the staff link routes ----

interface LinkOptions {
  quizzes: { quizId: string; title: string; questionCount: number }[];
  labs: {
    assignmentId: string;
    title: string;
    kind: string;
    estimatedMinutes: number | null;
  }[];
}
interface Links {
  quizzes: {
    quizId: string;
    title: string | null;
    questionCount: number | null;
    problem: string | null;
    canOpenInBuilder: boolean;
  }[];
  labs: {
    assignmentId: string;
    title: string | null;
    kind: string | null;
    problem: string | null;
  }[];
}

const SUM_LAB = {
  statement: "Write `sum(a, b)`.",
  starterFiles: [{ path: "index.js", content: "function sum(a, b) {\n}\n" }],
  solutionFiles: [
    {
      path: "index.js",
      content: "function sum(a, b) {\n  return a + b;\n}\n",
    },
  ],
  entry: { file: "index.js", name: "sum" },
  tests: {
    format: "cases",
    cases: [
      {
        id: "t1",
        name: "Adds",
        args: [2, 3],
        expected: 5,
        compare: "deepEqual",
        hidden: false,
      },
    ],
  },
};

/** A lab on a lesson of the course; published unless `draft`. Returns its assignment id. */
async function makeLab(
  course: FlowCourse,
  lessonIndex: number,
  options: { draft?: boolean; title?: string } = {},
) {
  const lessonId = course.lessons[lessonIndex]!.id;
  const created = ok(
    await admin.post<{ id: string }>(
      `/v1/courses/${course.id}/coding-exercises`,
      {
        lessonId,
        title: options.title ?? "Add two numbers",
        kind: "function",
      },
    ),
    201,
  );
  if (!options.draft) {
    const written = ok(
      await admin.patch<{ editable: { suiteHash: string } }>(
        `/v1/coding-exercises/${created.id}`,
        SUM_LAB,
      ),
    );
    ok(
      await admin.post(`/v1/coding-exercises/${created.id}/publish`, {
        suiteHash: written.editable.suiteHash,
        solutionPassed: true,
        starterFailed: true,
      }),
    );
  }
  const list = ok(
    await admin.get<{ items: { assignmentId: string }[] }>(
      `/v1/courses/${course.id}/lessons/${lessonId}/practice`,
    ),
  );
  return list.items[list.items.length - 1]!.assignmentId;
}

function putBlocks(
  course: FlowCourse,
  blocks: unknown[],
  client: FlowClient = admin,
  index = 0,
) {
  return client.request("PUT", `${notesPath(course, index)}/draft`, {
    doc: { schemaVersion: 1, blocks },
  });
}

async function shortAnswerQuiz() {
  const created = ok(
    await admin.post<Quiz>("/v1/quizzes/complete", {
      title: "Short answer quiz",
      questions: [
        {
          questionType: "short_answer",
          prompt: "Say why.",
          points: 1,
          options: [],
        },
      ],
    }),
    201,
  );
  return await publishQuiz(created.id);
}

async function gradedQuiz(course: FlowCourse) {
  const made = await noteQuiz("Graded quiz");
  ok(
    await admin.post(
      `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/quiz-assignment`,
      { quizVersionId: made.versionId, feedbackMode: "after_submit" },
    ),
    201,
  );
  return made.quiz;
}

type Issues = { error?: { issues?: { path: string; message: string }[] } };

await test("publish refuses a graded quiz, a short-answer quiz and another lesson's lab", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }, {}] });
  const graded = await gradedQuiz(course);
  const shortAnswer = (await shortAnswerQuiz()).quiz;
  const otherLab = await makeLab(course, 1);
  ok(
    await putBlocks(course, [
      { type: "quiz", quizId: graded.id },
      { type: "quiz", quizId: shortAnswer.id },
      { type: "lab", assignmentId: otherLab },
    ]),
  );
  const refused = await admin.post(`${notesPath(course)}/publish`, {});
  failsWith(refused, 400, "NOTE_LINK_INVALID");
  assert.deepEqual((refused.body as Issues).error?.issues, [
    { path: "/blocks/0", message: "graded" },
    { path: "/blocks/1", message: "short_answer" },
    { path: "/blocks/2", message: "other_lesson" },
  ]);
});

await test("publish refuses the same lab twice with duplicate", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const lab = await makeLab(course, 0);
  const { quiz } = await noteQuiz("Twice quiz");
  ok(
    await putBlocks(course, [
      { type: "lab", assignmentId: lab },
      { type: "quiz", quizId: quiz.id },
      { type: "lab", assignmentId: lab },
      { type: "quiz", quizId: quiz.id },
    ]),
  );
  const refused = await admin.post(`${notesPath(course)}/publish`, {});
  failsWith(refused, 400, "NOTE_LINK_INVALID");
  assert.deepEqual((refused.body as Issues).error?.issues, [
    { path: "/blocks/2", message: "duplicate" },
    { path: "/blocks/3", message: "duplicate" },
  ]);
});

await test("a draft may point at an unpublished quiz; publish then refuses it as unpublished", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  const draftQuiz = ok(
    await admin.post<Quiz>("/v1/quizzes/complete", {
      title: "Not yet",
      questions: [
        {
          questionType: "true_false",
          prompt: "Sky is blue.",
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
  const draftLab = await makeLab(course, 0, { draft: true });
  ok(
    await putBlocks(course, [
      { type: "quiz", quizId: draftQuiz.id },
      { type: "lab", assignmentId: draftLab },
    ]),
  );
  const refused = await admin.post(`${notesPath(course)}/publish`, {});
  failsWith(refused, 400, "NOTE_LINK_INVALID");
  assert.deepEqual((refused.body as Issues).error?.issues, [
    { path: "/blocks/0", message: "unpublished" },
    { path: "/blocks/1", message: "unpublished" },
  ]);
  ok(await putBlocks(course, []));
  ok(await admin.post(`${notesPath(course)}/publish`, {}));
});

await test("a course editor who did not make the quiz sees it in link-options and links", async () => {
  const account = await signedUpLearner(flow, "notelinkeditor");
  await grantPlatformRole(flow.database, {
    userId: account.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  const editor = flow.visitor();
  ok(await editor.signIn(account.learner.email));
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: account.userId })
    .where("id", "=", course.id)
    .execute();
  const { quiz } = await noteQuiz("Made by admin");
  const lab = await makeLab(course, 0);

  const query = `quizIds=${quiz.id}&assignmentIds=${lab}`;
  const options = ok(
    await editor.get<LinkOptions>(`${notesPath(course)}/link-options`),
  );
  assert.deepEqual(
    options.quizzes.find((row) => row.quizId === quiz.id),
    { quizId: quiz.id, title: "Made by admin", questionCount: 3 },
  );
  const theirs = ok(
    await editor.get<Links>(`${notesPath(course)}/links?${query}`),
  );
  assert.equal(theirs.quizzes[0]!.title, "Made by admin");
  assert.equal(theirs.quizzes[0]!.questionCount, 3);
  assert.equal(theirs.quizzes[0]!.problem, null);
  assert.equal(theirs.quizzes[0]!.canOpenInBuilder, false);
  assert.equal(theirs.labs[0]!.problem, null);
  assert.equal(theirs.labs[0]!.kind, "function");

  const mine = ok(
    await admin.get<Links>(`${notesPath(course)}/links?${query}`),
  );
  assert.equal(mine.quizzes[0]!.canOpenInBuilder, true);
});

await test("links names a problem per id, and a repeated id is a duplicate", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }, {}] });
  const graded = await gradedQuiz(course);
  const { quiz } = await noteQuiz("Fine quiz");
  const missing = crypto.randomUUID();
  const links = ok(
    await admin.get<Links>(
      `${notesPath(course)}/links?quizIds=${graded.id},${quiz.id},${quiz.id},${missing}&assignmentIds=${missing}`,
    ),
  );
  assert.deepEqual(
    links.quizzes.map((row) => row.problem),
    ["graded", null, "duplicate", "deleted"],
  );
  assert.equal(links.quizzes[3]!.title, null);
  assert.deepEqual(links.labs, [
    { assignmentId: missing, title: null, kind: null, problem: "deleted" },
  ]);
  const tooMany = Array.from({ length: 11 }, () => crypto.randomUUID());
  failsWith(
    await admin.get(`${notesPath(course)}/links?quizIds=${tooMany.join(",")}`),
    400,
  );
});

await test("link-options lists this lesson's published labs only", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }, {}] });
  const here = await makeLab(course, 0, { title: "Here" });
  await makeLab(course, 0, { title: "Unpublished here", draft: true });
  await makeLab(course, 1, { title: "Elsewhere" });
  const options = ok(
    await admin.get<LinkOptions>(`${notesPath(course)}/link-options`),
  );
  assert.deepEqual(
    options.labs.map((lab) => [lab.assignmentId, lab.title, lab.kind]),
    [[here, "Here", "function"]],
  );
});

await test("links does not show the title of another lesson's lab", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }, {}] });
  const elsewhere = await makeLab(course, 1, { title: "Elsewhere secret" });
  const links = ok(
    await admin.get<Links>(
      `${notesPath(course)}/links?assignmentIds=${elsewhere}`,
    ),
  );
  assert.deepEqual(links.labs, [
    {
      assignmentId: elsewhere,
      title: null,
      kind: null,
      problem: "other_lesson",
    },
  ]);
});

await test("a learner gets 403 on link-options and links", async () => {
  const { course, learner } = await courseWithLearner();
  failsWith(await learner.get(`${notesPath(course)}/link-options`), 403);
  failsWith(await learner.get(`${notesPath(course)}/links`), 403);
});

// ---- Fix round 1: builder access and the usable-quiz query ----

/** A team member whose custom role holds just `permissionKeys`, on a course they created. */
async function teamEditorWith(permissionKeys: string[], label: string) {
  const account = await signedUpLearner(flow, label);
  const roleId = crypto.randomUUID();
  await flow.database
    .insertInto("roles")
    .values({ id: roleId, name: `${label}_${Date.now()}` })
    .execute();
  for (const key of permissionKeys) {
    const permission = await flow.database
      .selectFrom("permissions")
      .select("id")
      .where("permission_key", "=", key)
      .executeTakeFirstOrThrow();
    await flow.database
      .insertInto("role_permissions")
      .values({
        role_id: roleId,
        permission_id: permission.id,
        effect: "allow",
      })
      .execute();
  }
  await flow.database
    .insertInto("user_roles")
    .values({ user_id: account.userId, role_id: roleId })
    .execute();
  const client = flow.visitor();
  ok(await client.signIn(account.learner.email));
  const course = await createCourse(flow, { lessons: [{ preview: true }] });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: account.userId })
    .where("id", "=", course.id)
    .execute();
  return { client, course };
}

await test("a read-only quiz role cannot open another's quiz in the builder; a quiz manager can", async () => {
  const { quiz } = await noteQuiz("Someone else's quiz");
  const readOnly = await teamEditorWith(
    ["lesson.content.update", "quiz.read"],
    "quizreadonly",
  );
  const manager = await teamEditorWith(
    ["lesson.content.update", "quiz.read", "quiz.questions.manage"],
    "quizmanager",
  );
  const query = `quizIds=${quiz.id}`;
  const asReadOnly = ok(
    await readOnly.client.get<Links>(
      `${notesPath(readOnly.course)}/links?${query}`,
    ),
  );
  assert.equal(asReadOnly.quizzes[0]!.title, "Someone else's quiz");
  assert.equal(asReadOnly.quizzes[0]!.canOpenInBuilder, false);
  const asManager = ok(
    await manager.client.get<Links>(
      `${notesPath(manager.course)}/links?${query}`,
    ),
  );
  assert.equal(asManager.quizzes[0]!.canOpenInBuilder, true);
});

await test("link-options lists exactly the usable quizzes of this academy", async () => {
  const course = await createCourse(flow, { lessons: [{ preview: true }, {}] });
  const usable = (await noteQuiz("Usable first")).quiz;
  // All newer than the usable one.
  const graded = await gradedQuiz(course);
  const shortAnswer = (await shortAnswerQuiz()).quiz;
  const sixQuestions = ok(
    await admin.post<Quiz>("/v1/quizzes/complete", {
      title: "Six questions",
      questions: Array.from({ length: 6 }, (_, index) => ({
        questionType: "true_false",
        prompt: `Statement ${index}`,
        points: 1,
        options: [
          { text: "True", isCorrect: true },
          { text: "False", isCorrect: false },
        ],
      })),
    }),
    201,
  );
  await publishQuiz(sixQuestions.id);
  const unpublished = ok(
    await admin.post<Quiz>("/v1/quizzes/complete", {
      title: "Still a draft",
      questions: [
        {
          questionType: "true_false",
          prompt: "Draft?",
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
  const foreign = (await noteQuiz("Another academy's quiz")).quiz;
  const otherAcademyId = crypto.randomUUID();
  await flow.database
    .insertInto("academy")
    .values({
      id: otherAcademyId,
      name: "Another Academy",
      logo_url: null,
      custom_domain: null,
      setup_completed: true,
    })
    .execute();
  const originalAcademy = (
    await flow.database
      .selectFrom("quizzes")
      .select("academy_id")
      .where("id", "=", foreign.id)
      .executeTakeFirstOrThrow()
  ).academy_id;
  await flow.database
    .updateTable("quizzes")
    .set({ academy_id: otherAcademyId })
    .where("id", "=", foreign.id)
    .execute();
  try {
    const options = ok(
      await admin.get<LinkOptions>(`${notesPath(course)}/link-options`),
    );
    const ids = options.quizzes.map((row) => row.quizId);
    assert.ok(ids.includes(usable.id), "the usable quiz is offered");
    for (const hidden of [
      graded.id,
      shortAnswer.id,
      sixQuestions.id,
      unpublished.id,
      foreign.id,
    ]) {
      assert.ok(!ids.includes(hidden), `${hidden} is not offered`);
    }
    // What is offered agrees with what links calls a problem.
    const links = ok(
      await admin.get<Links>(
        `${notesPath(course)}/links?quizIds=${[...ids.slice(0, 10), foreign.id]
          .slice(0, 10)
          .join(",")}`,
      ),
    );
    for (const link of links.quizzes) {
      if (link.quizId === foreign.id) {
        assert.equal(link.problem, "deleted", "a foreign quiz is missing");
      } else {
        assert.equal(link.problem, null);
      }
    }
  } finally {
    await flow.database
      .updateTable("quizzes")
      .set({ academy_id: originalAcademy })
      .where("id", "=", foreign.id)
      .execute();
    await flow.database
      .deleteFrom("academy")
      .where("id", "=", otherAcademyId)
      .execute();
  }
});

await flow.close();
