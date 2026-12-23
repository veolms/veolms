/**
 * When a learner's access to each course ends, as the course cards say it:
 * a date to come, no end, or the day it ended. A learner is told only of
 * their own courses, and a course taken back early is not one that ended.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const DAY = 24 * 60 * 60 * 1000;

interface CourseLists {
  courses: { courseId: string; accessExpiresAt?: string | null }[];
  endedCourses?: { courseId: string; accessExpiresAt: string }[];
}

test.after(async () => {
  await flow.close();
});

async function lists(client: FlowClient, path = "/v1/enrollments/courses") {
  const response = await client.get<CourseLists>(path);
  assert.equal(response.status, 200);
  return response.body.data!;
}

async function give(userId: string, validUntil?: Date) {
  const course = await createCourse(flow);
  const grant = await admin.post("/v1/access/grants", {
    userId,
    courseId: course.id,
    ...(validUntil ? { validUntil: validUntil.toISOString() } : {}),
  });
  assert.equal(grant.status, 201);
  return course;
}

/** The access period runs out, on the grant and the enrolment. */
async function runOut(userId: string, courseId: string, ended: Date) {
  await flow.database
    .updateTable("access_grants")
    .set({ valid_until: ended })
    .where("user_id", "=", userId)
    .where("course_id", "=", courseId)
    .execute();
  await flow.database
    .updateTable("enrollments")
    .set({ access_expires_at: ended })
    .where("user_id", "=", userId)
    .where("course_id", "=", courseId)
    .execute();
}

test("each course says when access ends, that it does not, or when it did", async () => {
  const { client, userId } = await signedUpLearner(flow, "enddates");
  const ends = new Date(Date.now() + 24 * DAY);
  const ended = new Date(Date.now() - 8 * DAY);
  const ending = await give(userId, ends);
  const lifetime = await give(userId);
  const over = await give(userId, ends);
  await runOut(userId, over.id, ended);

  // The home's answer fills the same list in the browser, so it says the same.
  for (const path of ["/v1/enrollments/courses", "/v1/home/learner"]) {
    const { courses, endedCourses } = await lists(client, path);
    assert.deepEqual(
      new Map(courses.map((c) => [c.courseId, c.accessExpiresAt])),
      new Map([
        [ending.id, ends.toISOString()],
        [lifetime.id, null],
      ]),
      path,
    );
    assert.deepEqual(
      endedCourses,
      [{ courseId: over.id, accessExpiresAt: ended.toISOString() }],
      path,
    );
  }
});

test("a learner is told nothing of another learner's courses", async () => {
  const holder = await signedUpLearner(flow, "holder");
  const other = await signedUpLearner(flow, "other");
  await give(holder.userId, new Date(Date.now() + 24 * DAY));
  const over = await give(holder.userId, new Date(Date.now() + 24 * DAY));
  await runOut(holder.userId, over.id, new Date(Date.now() - DAY));

  assert.deepEqual(await lists(other.client), {
    courses: [],
    endedCourses: [],
  });
});

test("a course taken back before its end date is not listed as ended", async () => {
  const { client, userId } = await signedUpLearner(flow, "takenback");
  const revoked = await give(userId, new Date(Date.now() + 24 * DAY));
  const revoke = await admin.delete(
    `/v1/access/users/${userId}/courses/${revoked.id}`,
  );
  assert.equal(revoke.status, 200);
  await runOut(userId, revoked.id, new Date(Date.now() - DAY));

  // A linked course closes as "expired" when its parent is refunded.
  const closedEarly = await give(userId, new Date(Date.now() + 24 * DAY));
  await runOut(userId, closedEarly.id, new Date(Date.now() - DAY));
  await flow.database
    .updateTable("enrollments")
    .set({ status: "expired", updated_at: new Date(Date.now() - 5 * DAY) })
    .where("user_id", "=", userId)
    .where("course_id", "=", closedEarly.id)
    .execute();

  assert.deepEqual(await lists(client), { courses: [], endedCourses: [] });
});
