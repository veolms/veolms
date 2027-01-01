/**
 * A quiz of a downloaded course is answered without internet and handed in
 * later, through the real API: the copy holds the questions and never the
 * answers, taking one uses up no try, handing in twice is one try, and the
 * server still decides who may hand in what.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import type {
  LearnerQuizAttempt,
  Quiz,
  QuizAssignment,
  QuizCopy,
  QuizResult,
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

const failure = (response: { status: number; body: unknown }) =>
  `answered ${response.status}: ${JSON.stringify(response.body)}`;

const question = (prompt: string) => ({
  questionType: "single_choice",
  prompt,
  points: 1,
  options: [
    { text: "4", isCorrect: true, feedback: "Secret feedback" },
    { text: "5", isCorrect: false },
  ],
});

async function quizInCourse(settings: object = {}) {
  const course = await createCourse(flow, { pricing: "free" });
  const created = await admin.post<Quiz>("/v1/quizzes/complete", {
    title: "Tunnel quiz",
    questions: [question("2 + 2 = ?")],
  });
  assert.equal(created.status, 201, failure(created));
  const quizId = created.body.data!.id;
  const versionId = await publish(quizId);
  const assigned = await admin.post<QuizAssignment>(
    `/v1/courses/${course.id}/lessons/${course.lessons[0]!.id}/quiz-assignment`,
    { quizVersionId: versionId, maxAttempts: 2, ...settings },
  );
  assert.equal(assigned.status, 201, failure(assigned));
  const { client } = await signedUpLearner(flow);
  const enrolled = await enrollForFree(client, course);
  assert.equal(enrolled.status, 200, failure(enrolled));
  return { course, quizId, learner: client, id: assigned.body.data!.id };
}

async function publish(quizId: string) {
  const answer = await admin.post<Quiz>(`/v1/quizzes/${quizId}/publish`, {});
  assert.equal(answer.status, 200, failure(answer));
  return answer.body
    .data!.versions.filter((version) => version.publishedAt)
    .sort((a, b) => b.versionNumber - a.versionNumber)[0]!.id;
}

async function takeCopy(client: FlowClient, id: string) {
  const answer = await client.get<QuizCopy>(`/v1/quiz-assignments/${id}/copy`);
  assert.equal(answer.status, 200, failure(answer));
  return answer.body.data!;
}

const answersOf = (attempt: LearnerQuizAttempt, text: string) =>
  attempt.questions.map((item) => ({
    questionId: item.id,
    responseValue: {
      selectedOptionIds: [item.options.find((o) => o.text === text)!.id],
    },
  }));

const handIn = (
  client: FlowClient,
  id: string,
  copy: QuizCopy,
  text = "4",
  more: object = {},
) =>
  client.post<QuizResult>(`/v1/quiz-assignments/${id}/offline-attempts`, {
    attemptId: copy.attempt!.id,
    quizVersionId: copy.quizVersionId,
    answers: answersOf(copy.attempt!, text),
    ...more,
  });

const triesOf = (id: string) =>
  flow.database
    .selectFrom("quiz_attempts")
    .select(["id", "status", "attempt_number"])
    .where("assignment_id", "=", id)
    .execute();

const code = (answer: { body: { error?: unknown } }) =>
  (answer.body.error as { code?: string } | undefined)?.code;

await test("a copy holds the questions without the answers and uses up no try", async () => {
  const { learner, id } = await quizInCourse();
  const copy = await takeCopy(learner, id);
  assert.equal(copy.attempt!.questions[0]!.prompt, "2 + 2 = ?");
  assert.equal(copy.attempt!.attemptNumber, 1);
  assert.doesNotMatch(JSON.stringify(copy), /isCorrect|Secret feedback/u);
  assert.deepEqual(await triesOf(id), []);
});

await test("handed in later it is graded, and handed in again it is the same try", async () => {
  const { learner, id } = await quizInCourse();
  const copy = await takeCopy(learner, id);
  const first = await handIn(learner, id, copy);
  assert.equal(first.status, 200, failure(first));
  assert.equal(first.body.data!.passed, true);
  // No answer came, so the app sends it again; other words change nothing.
  const again = await handIn(learner, id, copy, "5");
  assert.equal(again.status, 200, failure(again));
  assert.equal(again.body.data!.passed, true);
  assert.deepEqual(await triesOf(id), [
    { id: copy.attempt!.id, status: "graded", attempt_number: 1 },
  ]);
});

await test("two at the same moment are one try", async () => {
  const { learner, id } = await quizInCourse();
  const copy = await takeCopy(learner, id);
  await Promise.all([handIn(learner, id, copy), handIn(learner, id, copy)]);
  const settled = await handIn(learner, id, copy);
  assert.equal(settled.status, 200, failure(settled));
  assert.equal((await triesOf(id)).length, 1);
});

await test("a try that is already open goes into the copy, and is the one handed in", async () => {
  const { learner, id } = await quizInCourse();
  const started = await learner.post<LearnerQuizAttempt>(
    `/v1/quiz-assignments/${id}/attempts`,
    {},
  );
  const copy = await takeCopy(learner, id);
  assert.equal(copy.attempt!.id, started.body.data!.id);
  const answer = await handIn(learner, id, copy);
  assert.equal(answer.status, 200, failure(answer));
  assert.equal((await triesOf(id)).length, 1);
});

await test("a second copy has the last answers filled in, as a second try has", async () => {
  const { learner, id } = await quizInCourse();
  const first = await takeCopy(learner, id);
  await handIn(learner, id, first, "5");
  const second = await takeCopy(learner, id);
  assert.notEqual(second.attempt!.id, first.attempt!.id);
  assert.equal(second.attempt!.attemptNumber, 2);
  assert.equal(second.attempt!.lastTry!.attemptNumber, 1);
  assert.deepEqual(second.attempt!.answers, second.attempt!.lastTry!.answers);
});

await test("the questions the learner was given are the ones graded, also after a new version", async () => {
  const { learner, id, quizId } = await quizInCourse();
  const copy = await takeCopy(learner, id);
  const added = await admin.post(
    `/v1/quizzes/${quizId}/questions`,
    question("3 + 1 = ?"),
  );
  assert.equal(added.status, 200, failure(added));
  const moved = await admin.patch(`/v1/quiz-assignments/${id}`, {
    quizVersionId: await publish(quizId),
  });
  assert.equal(moved.status, 200, failure(moved));
  const answer = await handIn(learner, id, copy);
  assert.equal(answer.status, 200, failure(answer));
  assert.equal(answer.body.data!.passed, true);
});

await test("a quiz with a time limit is not given out, and not taken back", async () => {
  const { learner, id } = await quizInCourse({ timeLimitSeconds: 600 });
  const copy = await takeCopy(learner, id);
  assert.equal(copy.timeLimitSeconds, 600);
  assert.equal(copy.attempt, null);
  const answer = await learner.post(
    `/v1/quiz-assignments/${id}/offline-attempts`,
    { attemptId: randomUUID(), quizVersionId: copy.quizVersionId, answers: [] },
  );
  assert.equal(answer.status, 409, failure(answer));
  assert.equal(code(answer), "QUIZ_NEEDS_INTERNET");
  assert.deepEqual(await triesOf(id), []);
});

await test("the server still says no, with the reason", async () => {
  const { learner, id, course } = await quizInCourse({ maxAttempts: 1 });
  const copy = await takeCopy(learner, id);

  // Someone without the course, and someone who has it but not this try.
  const { client: stranger } = await signedUpLearner(flow);
  await enrollForFree(stranger, course);
  const used = await handIn(learner, id, copy);
  assert.equal(used.status, 200, failure(used));
  const stolen = await handIn(stranger, id, copy);
  assert.equal(stolen.status, 404, failure(stolen));
  assert.equal(code(stolen), "ATTEMPT_NOT_FOUND");

  // The only try was used, on another device for example.
  const late = await handIn(learner, id, {
    ...copy,
    attempt: { ...copy.attempt!, id: randomUUID() },
  });
  assert.equal(late.status, 409, failure(late));
  assert.equal(code(late), "MAX_ATTEMPTS_REACHED");
  const noCopy = await learner.get(`/v1/quiz-assignments/${id}/copy`);
  assert.equal(code(noCopy), "MAX_ATTEMPTS_REACHED");
});

await test("a try open on another device is not thrown away", async () => {
  const { learner, id } = await quizInCourse();
  const copy = await takeCopy(learner, id);
  const elsewhere = await learner.post<LearnerQuizAttempt>(
    `/v1/quiz-assignments/${id}/attempts`,
    {},
  );
  const answer = await handIn(learner, id, copy);
  assert.equal(answer.status, 409, failure(answer));
  assert.equal(code(answer), "QUIZ_OPEN_ELSEWHERE");
  assert.deepEqual(
    (await triesOf(id)).map((row) => [row.id, row.status]),
    [[elsewhere.body.data!.id, "in_progress"]],
  );
});

await test("a version of another quiz is not accepted", async () => {
  const { learner, id } = await quizInCourse();
  const other = await quizInCourse();
  const copy = await takeCopy(learner, id);
  const foreign = await takeCopy(other.learner, other.id);
  const answer = await handIn(learner, id, {
    ...copy,
    quizVersionId: foreign.quizVersionId,
  });
  assert.equal(answer.status, 409, failure(answer));
  assert.equal(code(answer), "QUIZ_VERSION_NOT_PUBLISHED");
  assert.deepEqual(await triesOf(id), []);
});

await flow.close();
