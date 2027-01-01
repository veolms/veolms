/**
 * A pass or fail notice that is still waiting to be sent is dropped when the
 * quiz is removed (owner follow-up, 17 Dec 2026). Before, a learner could be
 * told about a result on a quiz that no longer existed for them.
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
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

function failure(response: { status: number; body: unknown }) {
  return `answered ${response.status}: ${JSON.stringify(response.body)}`;
}

/** A course with a quiz on its second lesson and a learner who passed it. */
async function passedQuiz(label: string) {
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
    title: `Notice quiz ${label}`,
    questions: [
      {
        questionType: "single_choice",
        prompt: "2 + 2 = ?",
        points: 1,
        options: [
          { text: "4", isCorrect: true },
          { text: "5", isCorrect: false },
        ],
      },
    ],
  });
  assert.equal(created.status, 201, failure(created));
  const quizId = created.body.data!.id;
  const published = await admin.post<Quiz>(`/v1/quizzes/${quizId}/publish`, {});
  assert.equal(published.status, 200, failure(published));
  const version = published.body
    .data!.versions.filter((v) => v.publishedAt)
    .sort((a, b) => b.versionNumber - a.versionNumber)[0]!;
  const assigned = await admin.post<QuizAssignment>(
    `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}/quiz-assignment`,
    { quizVersionId: version.id, maxAttempts: 3 },
  );
  assert.equal(assigned.status, 201, failure(assigned));
  const learner = await signedUpLearner(flow, `notice${label}`);
  const enrolled = await enrollForFree(learner.client, course);
  assert.equal(enrolled.status, 200, failure(enrolled));
  const started = await learner.client.post<LearnerQuizAttempt>(
    `/v1/quiz-assignments/${assigned.body.data!.id}/attempts`,
    {},
  );
  assert.ok(started.status === 200 || started.status === 201, failure(started));
  const attempt = started.body.data!;
  const choice = attempt.questions[0]!;
  const right = choice.options.find((o) => o.text === "4")!;
  const saved = await learner.client.put(
    `/v1/quiz-attempts/${attempt.id}/answers`,
    {
      answers: [
        {
          questionId: choice.id,
          responseValue: { selectedOptionIds: [right.id] },
        },
      ],
    },
  );
  assert.equal(saved.status, 200, failure(saved));
  const submitted = await learner.client.post(
    `/v1/quiz-attempts/${attempt.id}/submit`,
    {},
  );
  assert.equal(submitted.status, 200, failure(submitted));
  return {
    quizId,
    assignmentId: assigned.body.data!.id,
    attemptId: attempt.id,
  };
}

const queued = (attemptId: string) =>
  flow.database
    .selectFrom("outbox_events")
    .select("status")
    .where("dedupe_key", "=", `quiz:passed:${attemptId}`)
    .execute();

await test("deleting a quiz drops its waiting result notices and leaves other quizzes' alone", async () => {
  const gone = await passedQuiz("a");
  const kept = await passedQuiz("b");
  assert.equal((await queued(gone.attemptId)).length, 1, "a notice is queued");
  assert.equal((await queued(kept.attemptId)).length, 1);

  const deleted = await admin.delete(`/v1/quizzes/${gone.quizId}`);
  assert.equal(deleted.status, 200, failure(deleted));

  assert.deepEqual(await queued(gone.attemptId), [], "its notice is dropped");
  assert.equal((await queued(kept.attemptId)).length, 1, "the other stays");
});

await test("taking a quiz off its lesson drops the waiting notices of that link", async () => {
  const taken = await passedQuiz("c");
  assert.equal((await queued(taken.attemptId)).length, 1);
  assert.equal(
    (
      await flow.database
        .selectFrom("outbox_events")
        .select("id")
        .where("dedupe_key", "=", `quiz:assigned:${taken.assignmentId}`)
        .execute()
    ).length,
    1,
    "a new-quiz notice is queued",
  );
  const removed = await admin.delete(
    `/v1/quiz-assignments/${taken.assignmentId}`,
  );
  assert.equal(removed.status, 200, failure(removed));
  assert.deepEqual(await queued(taken.attemptId), []);
  const assignedNotice = (
    await flow.database
      .selectFrom("outbox_events")
      .select("id")
      .where("dedupe_key", "=", `quiz:assigned:${taken.assignmentId}`)
      .execute()
  ).length;
  assert.equal(assignedNotice, 0, "the waiting new-quiz notice is dropped too");
});

await flow.close();
