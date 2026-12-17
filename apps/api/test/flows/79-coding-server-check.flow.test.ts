/**
 * Coding submissions carry a check status: old rows mean "checked, from the
 * website", and one editor attempt id is stored once.
 */
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  insertCheckingSubmission,
  findSubmissionByAttempt,
} from "../../src/modules/coding-practice/shared/coding.repository.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { createLab } from "./setup/flow-labs.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

async function labAndLearner() {
  const course = await createCourse(flow, { pricing: "free" });
  const { assignmentId } = await createLab(
    flow,
    admin,
    course,
    course.lessons[1]!.id,
  );
  const { userId } = await signedUpLearner(flow);
  const version = await flow.database
    .selectFrom("coding_assignments as a")
    .innerJoin(
      "coding_exercise_versions as v",
      "v.exercise_id",
      "a.exercise_id",
    )
    .select(["v.id", "v.suite_hash"])
    .where("a.id", "=", assignmentId)
    .executeTakeFirstOrThrow();
  return { assignmentId, userId, version };
}

await test("the migration gives old submissions status checked from the website", async () => {
  const { assignmentId, userId, version } = await labAndLearner();
  const id = crypto.randomUUID();
  await flow.database
    .insertInto("coding_submissions")
    .values({
      id,
      user_id: userId,
      assignment_id: assignmentId,
      exercise_version_id: version.id,
      suite_hash: version.suite_hash,
      passed: true,
      passed_count: 2,
      total_count: 2,
      failed_test_ids: [],
    })
    .execute();
  const row = await flow.database
    .selectFrom("coding_submissions")
    .select(["status", "source", "attempt_id", "check_tries"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  assert.equal(row.status, "checked");
  assert.equal(row.source, "website");
  assert.equal(row.attempt_id, null);
  assert.equal(row.check_tries, 0);
});

await test("inserting the same attempt id twice keeps one row", async () => {
  const { assignmentId, userId, version } = await labAndLearner();
  const attemptId = crypto.randomUUID();
  const input = (id: string) => ({
    id,
    userId,
    assignmentId,
    versionId: version.id,
    suiteHash: version.suite_hash,
    attemptId,
    source: "editor" as const,
    files: [{ path: "index.js", content: "x" }],
    clientPassed: true,
    clientResults: [],
    durationMs: 5,
    solveSeconds: 9,
    now: new Date(),
  });
  const first = await insertCheckingSubmission(
    flow.database,
    input(crypto.randomUUID()),
  );
  const second = await insertCheckingSubmission(
    flow.database,
    input(crypto.randomUUID()),
  );
  assert.equal(first?.inserted, true);
  assert.equal(second?.inserted, false);
  assert.equal(second?.id, first?.id);
  const found = await findSubmissionByAttempt(flow.database, {
    userId,
    attemptId,
  });
  assert.equal(found?.id, first?.id);
  assert.equal(found?.status, "checking");
  const rows = await flow.database
    .selectFrom("coding_submissions")
    .select("id")
    .where("attempt_id", "=", attemptId)
    .execute();
  assert.equal(rows.length, 1);
});

await test("an attempt id already used by another learner is not handed back", async () => {
  const { assignmentId, userId, version } = await labAndLearner();
  const other = await signedUpLearner(flow);
  const attemptId = crypto.randomUUID();
  const input = (who: string) => ({
    id: crypto.randomUUID(),
    userId: who,
    assignmentId,
    versionId: version.id,
    suiteHash: version.suite_hash,
    attemptId,
    source: "editor" as const,
    files: [],
    clientPassed: true,
    clientResults: [],
    durationMs: null,
    solveSeconds: null,
    now: new Date(),
  });
  const mine = await insertCheckingSubmission(flow.database, input(userId));
  assert.equal(mine?.inserted, true);
  const theirs = await insertCheckingSubmission(
    flow.database,
    input(other.userId),
  );
  assert.equal(theirs, null);
  const rows = await flow.database
    .selectFrom("coding_submissions")
    .select(["id", "user_id"])
    .where("attempt_id", "=", attemptId)
    .execute();
  assert.deepEqual(rows, [{ id: mine!.id, user_id: userId }]);
});

await flow.close();
