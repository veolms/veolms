/**
 * `course.completed`: once ever for a learner and a course, kept in
 * `course_completions`, which is also written while no webhook exists and is
 * filled once with the courses finished before it.
 */
import "./setup/webhooks-env.ts";

import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { sql } from "kysely";

import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import {
  createCourse,
  enrollForFree,
  type FlowCourse,
} from "./setup/flow-courses.ts";
import {
  addEndpoint,
  clearWebhooks,
  recordedEvents,
  whileRecordingFails,
} from "./setup/flow-webhooks.ts";

const { fillCourseCompletions, noteCourseCompletion } =
  await import("../../src/modules/learning-progress/course-completions.ts");
const { createNotificationIntents } =
  await import("../../src/modules/notifications/notifications.handlers.ts");

const flow = await startFlowApp();
const { database } = flow;
const setFill = (values: {
  starts_at?: Date;
  last_user_id?: string | null;
  finished_at: Date | null;
}) => database.updateTable("course_completion_fill").set(values).execute();

await clearWebhooks(database);
await setFill({ finished_at: new Date() });
test.after(async () => {
  await clearWebhooks(database);
  await setFill({ finished_at: new Date() });
  await flow.close();
});

const makeCourse = (lessons: number) =>
  createCourse(flow, {
    pricing: "free",
    lessons: Array.from({ length: lessons }, () => ({ video: "none" })),
  });

async function finish(
  client: FlowClient,
  course: FlowCourse,
  lessonIndexes: number[],
) {
  const response = await client.post(
    `/v1/learning-progress/${course.slug}/batch`,
    {
      items: lessonIndexes.map((index) => ({
        lessonId: course.lessons[index]!.id,
        progressPercent: 100,
      })),
      watchedSeconds: 30,
      timeZone: "Asia/Kolkata",
    },
  );
  assert.ok(response.status < 300, JSON.stringify(response.body));
}

/** The notification worker handling each finished lesson's outbox event. */
async function handleFinishedLessons(
  userId: string,
  autoIssueCertificate: () => Promise<void> = async () => undefined,
) {
  const events = await database
    .selectFrom("outbox_events")
    .selectAll()
    .where("event_type", "=", "learning.lesson_completed")
    .where(sql<string>`payload ->> 'userId'`, "=", userId)
    .execute();
  assert.ok(events.length > 0);
  for (const event of events) {
    await createNotificationIntents(event.event_type, event.payload, {
      listActiveCourseRecipientUserIds: async () => [],
      autoIssueCertificate,
      noteCourseCompletion: (learner, courseId) =>
        noteCourseCompletion(database, learner, courseId),
    });
  }
}

const finished = (userId: string) =>
  recordedEvents(database, "course.completed", userId);
const completions = (userId: string) =>
  database
    .selectFrom("course_completions")
    .selectAll()
    .where("user_id", "=", userId)
    .execute();

async function learnerIn(course: FlowCourse, label: string) {
  const signedUp = await signedUpLearner(flow, label);
  assert.ok((await enrollForFree(signedUp.client, course)).status < 300);
  return signedUp;
}

test("finished without a webhook, watched again after one was added: no event", async () => {
  const course = await makeCourse(2);
  const { client, userId } = await learnerIn(course, "longago");
  await finish(client, course, [0, 1]);
  await handleFinishedLessons(userId);
  assert.equal((await completions(userId)).length, 1);

  await addEndpoint(database, { eventTypes: ["course.completed"] });
  // The clean-up has removed the old event and its key since.
  await database.deleteFrom("outgoing_webhook_events").execute();
  await handleFinishedLessons(userId);
  assert.deepEqual(await finished(userId), []);
});

test("one event when the last lesson is finished, whatever is added later", async () => {
  const course = await makeCourse(3);
  const { client, userId } = await learnerIn(course, "finishing");
  await finish(client, course, [0, 1]);
  await handleFinishedLessons(userId);
  assert.deepEqual(await finished(userId), []);

  await finish(client, course, [2]);
  await Promise.all([
    handleFinishedLessons(userId),
    handleFinishedLessons(userId),
  ]);
  const [event, ...more] = await finished(userId);
  assert.equal(more.length, 0);
  assert.equal(event!.course_id, course.id);

  await database.deleteFrom("outgoing_webhook_events").execute();
  await handleFinishedLessons(userId);
  assert.deepEqual(await finished(userId), [], "not again after the clean-up");
});

test("a course without published lessons is never finished", async () => {
  const course = await makeCourse(1);
  const { client, userId } = await learnerIn(course, "nolessons");
  await finish(client, course, [0]);
  await database
    .updateTable("course_lessons")
    .set({ is_published: false })
    .where("course_id", "=", course.id)
    .execute();
  await handleFinishedLessons(userId);
  assert.deepEqual(await completions(userId), []);
});

test("neither the certificate nor the completion stops the other", async () => {
  const course = await makeCourse(1);
  const { client, userId } = await learnerIn(course, "independent");
  await finish(client, course, [0]);
  await assert.rejects(
    handleFinishedLessons(userId, async () => {
      throw new Error("no certificate today");
    }),
    /no certificate today/,
    "so that it is tried again",
  );
  assert.equal((await completions(userId)).length, 1);

  const other = await learnerIn(course, "independenttoo");
  await finish(other.client, course, [0]);
  let issued = 0;
  const logged = mock.method(console, "error", () => undefined);
  await whileRecordingFails(database, () =>
    handleFinishedLessons(other.userId, async () => {
      issued += 1;
    }),
  );
  logged.mock.restore();
  assert.ok(issued > 0);
  assert.equal((await completions(other.userId)).length, 1);
});

test("the fill notes courses finished before, tells nobody, and until it is done nothing is sent", async () => {
  const course = await makeCourse(2);
  const before = await learnerIn(course, "before");
  const half = await learnerIn(course, "half");
  const during = await learnerIn(course, "during");
  await finish(before.client, course, [0, 1]);
  await finish(half.client, course, [0]);

  await setFill({
    starts_at: new Date(Date.now() + 60_000),
    last_user_id: null,
    finished_at: null,
  });
  assert.equal(await fillCourseCompletions(database), false, "not yet");
  assert.deepEqual(await completions(before.userId), []);

  await finish(during.client, course, [0, 1]);
  await handleFinishedLessons(during.userId);
  assert.equal((await completions(during.userId)).length, 1);
  assert.deepEqual(await finished(during.userId), [], "saved without telling");

  await setFill({ starts_at: new Date(), finished_at: null });
  let batches = 0;
  while (await fillCourseCompletions(database, 2)) batches += 1;
  assert.ok(batches > 1);
  assert.equal((await completions(before.userId)).length, 1);
  assert.deepEqual(await completions(half.userId), []);
  assert.deepEqual(await finished(before.userId), []);
  const fill = await database
    .selectFrom("course_completion_fill")
    .selectAll()
    .executeTakeFirstOrThrow();
  assert.ok(fill.finished_at);

  await finish(half.client, course, [1]);
  await handleFinishedLessons(half.userId);
  assert.equal((await finished(half.userId)).length, 1);
});
