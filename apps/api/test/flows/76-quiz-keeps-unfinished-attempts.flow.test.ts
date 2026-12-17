/**
 * A learner's unfinished quiz attempt is kept when staff move the quiz to a
 * newer version (owner, 17 Dec 2026). Before, the half-done attempt was
 * deleted and the learner started again. Now they finish what they began,
 * on the questions they were given, and it is graded on those.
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

const question = (prompt: string) => ({
  questionType: "single_choice",
  prompt,
  points: 1,
  options: [
    { text: "4", isCorrect: true },
    { text: "5", isCorrect: false },
  ],
});

const newestPublished = (quiz: Quiz) =>
  quiz.versions
    .filter((v) => v.publishedAt)
    .sort((a, b) => b.versionNumber - a.versionNumber)[0]!;

await test("an unfinished attempt survives a move to a new version and is graded on its own questions", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{ preview: true }, { video: "none" }, {}],
  });
  await flow.database
    .updateTable("course_lessons")
    .set({ content_type: "quiz" })
    .where("id", "=", course.lessons[1]!.id)
    .execute();

  const created = await admin.post<Quiz>("/v1/quizzes/complete", {
    title: "Moving quiz",
    questions: [question("2 + 2 = ?")],
  });
  assert.equal(created.status, 201, failure(created));
  const quizId = created.body.data!.id;
  const first = await admin.post<Quiz>(`/v1/quizzes/${quizId}/publish`, {});
  assert.equal(first.status, 200, failure(first));
  const v1 = newestPublished(first.body.data!);
  const assigned = await admin.post<QuizAssignment>(
    `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/quiz-assignment`,
    { quizVersionId: v1.id, maxAttempts: 3 },
  );
  assert.equal(assigned.status, 201, failure(assigned));
  const assignmentId = assigned.body.data!.id;

  const signedUp = await signedUpLearner(flow, "keepattempt");
  const enrolled = await enrollForFree(signedUp.client, course);
  assert.equal(enrolled.status, 200, failure(enrolled));
  const learner: FlowClient = signedUp.client;
  const started = await learner.post<LearnerQuizAttempt>(
    `/v1/quiz-assignments/${assignmentId}/attempts`,
    {},
  );
  assert.ok(started.status === 200 || started.status === 201, failure(started));
  const attempt = started.body.data!;

  // Staff add a question, publish version 2 and move the lesson to it.
  const added = await admin.post(
    `/v1/quizzes/${quizId}/questions`,
    question("3 + 3 = ?"),
  );
  assert.equal(added.status, 200, failure(added));
  const second = await admin.post<Quiz>(`/v1/quizzes/${quizId}/publish`, {});
  assert.equal(second.status, 200, failure(second));
  const v2 = newestPublished(second.body.data!);
  assert.notEqual(v2.id, v1.id);
  const moved = await admin.patch(`/v1/quiz-assignments/${assignmentId}`, {
    quizVersionId: v2.id,
  });
  assert.equal(moved.status, 200, failure(moved));

  const kept = await flow.database
    .selectFrom("quiz_attempts")
    .select(["id", "status", "quiz_version_id"])
    .where("assignment_id", "=", assignmentId)
    .execute();
  assert.deepEqual(
    kept.map((row) => [row.id, row.status, row.quiz_version_id]),
    [[attempt.id, "in_progress", v1.id]],
    "the half-done attempt is still there, on version 1",
  );

  // Opening the quiz again gives the same attempt back, not a fresh one.
  const reopened = await learner.post<LearnerQuizAttempt>(
    `/v1/quiz-assignments/${assignmentId}/attempts`,
    {},
  );
  assert.ok(
    reopened.status === 200 || reopened.status === 201,
    failure(reopened),
  );
  assert.equal(reopened.body.data!.id, attempt.id);

  // They finish it: graded on the one question they were given.
  const choice = attempt.questions[0]!;
  const right = choice.options.find((o) => o.text === "4")!;
  const saved = await learner.put(`/v1/quiz-attempts/${attempt.id}/answers`, {
    answers: [
      {
        questionId: choice.id,
        responseValue: { selectedOptionIds: [right.id] },
      },
    ],
  });
  assert.equal(saved.status, 200, failure(saved));
  const submitted = await learner.post(
    `/v1/quiz-attempts/${attempt.id}/submit`,
    {},
  );
  assert.equal(submitted.status, 200, failure(submitted));
  const graded = await flow.database
    .selectFrom("quiz_attempts")
    .select(["status", "is_passed"])
    .where("id", "=", attempt.id)
    .executeTakeFirstOrThrow();
  assert.equal(graded.status, "graded");
  assert.equal(graded.is_passed, true);
});

await flow.close();
