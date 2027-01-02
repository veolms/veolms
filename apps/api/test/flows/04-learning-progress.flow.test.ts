/**
 * What the player reports while a learner watches, and what comes back:
 * lessons completed, the course's progress, and where to carry on, on this
 * device or another.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { sql } from "kysely";

import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import {
  courseAccess,
  createCourse,
  enrollForFree,
  play,
} from "./setup/flow-courses.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();

interface ProgressItem {
  lessonId: string;
  progressPercent: number;
  positionSeconds?: number;
  /** How long ago, on the sending device, the learner was there. */
  positionAgeSeconds?: number;
}

/** The player's periodic progress report. */
function report(
  client: FlowClient,
  course: FlowCourse,
  items: ProgressItem[],
  watchedSeconds = 30,
) {
  return client.post(`/v1/learning-progress/${course.slug}/batch`, {
    items,
    watchedSeconds,
    timeZone: "Asia/Kolkata",
  });
}

async function progressOf(client: FlowClient, course: FlowCourse) {
  const response = await client.get<{
    lessons: {
      lessonId: string;
      lessonNumber: number;
      progressPercent: number;
      positionSeconds?: number;
    }[];
    lastPlayed?: { lessonNumber: number; positionSeconds: number } | null;
  }>(`/v1/learning-progress/${course.slug}`);
  assert.equal(response.status, 200);
  return response.body.data!;
}

async function enrolledLearner(course: FlowCourse) {
  const learner = await signedUpLearner(flow);
  const order = await enrollForFree(learner.client, course);
  assert.equal(order.status, 200);
  return learner;
}

await test("a learner who has not started is shown no progress and is pointed at lesson 1", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client } = await enrolledLearner(course);

  const { access } = await courseAccess(client, course);
  assert.equal(access?.progress?.percent, 0);
  assert.equal(access?.progress?.started, false);
  assert.equal(access?.resume?.completedLessons, 0);
  assert.equal(access?.resume?.totalLessons, 3);
  assert.equal(access?.resume?.resumeLesson?.lessonNumber, 1);
});

await test("watching a lesson to the end marks it complete, and the course's progress moves", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client } = await enrolledLearner(course);

  const saved = await report(client, course, [
    {
      lessonId: course.lessons[0]!.id,
      progressPercent: 100,
      positionSeconds: 600,
    },
  ]);
  assert.equal(saved.status, 200);

  const progress = await progressOf(client, course);
  const first = progress.lessons.find(
    (l) => l.lessonId === course.lessons[0]!.id,
  );
  assert.equal(first?.progressPercent, 100);
  assert.equal(first?.lessonNumber, 1);

  const { access } = await courseAccess(client, course);
  assert.equal(access?.progress?.started, true);
  assert.equal(access?.resume?.completedLessons, 1);
  assert.ok((access?.progress?.percent ?? 0) > 0, "the course is part done");
  assert.ok((access?.progress?.percent ?? 100) < 100, "but not finished");
  assert.equal(
    access?.resume?.resumeLesson?.lessonNumber,
    2,
    "the next lesson is the one to carry on with",
  );
});

await test("a lesson part watched is not complete", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client } = await enrolledLearner(course);

  await report(client, course, [
    {
      lessonId: course.lessons[0]!.id,
      progressPercent: 60,
      positionSeconds: 360,
    },
  ]);

  const { access } = await courseAccess(client, course);
  assert.equal(access?.resume?.completedLessons, 0);
  assert.equal(access?.resume?.resumeLesson?.lessonNumber, 1);
});

await test("progress never goes backwards when an older report arrives late", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client } = await enrolledLearner(course);
  const lessonId = course.lessons[0]!.id;

  await report(client, course, [
    { lessonId, progressPercent: 100, positionSeconds: 600 },
  ]);
  // Rewatching the start, or a report from another tab sent earlier.
  await report(client, course, [
    { lessonId, progressPercent: 20, positionSeconds: 120 },
  ]);

  const progress = await progressOf(client, course);
  assert.equal(
    progress.lessons.find((l) => l.lessonId === lessonId)?.progressPercent,
    100,
  );
});

await test("finishing every lesson finishes the course", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client } = await enrolledLearner(course);

  await report(
    client,
    course,
    course.lessons.map((lesson) => ({
      lessonId: lesson.id,
      progressPercent: 100,
      positionSeconds: 600,
    })),
  );

  const { access } = await courseAccess(client, course);
  assert.equal(access?.progress?.percent, 100);
  assert.equal(access?.resume?.completedLessons, 3);
});

await test("the player resumes where the learner stopped, on another device too", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client, learner } = await enrolledLearner(course);

  await report(client, course, [
    {
      lessonId: course.lessons[1]!.id,
      progressPercent: 40,
      positionSeconds: 245,
    },
  ]);

  const laptop = flow.visitor();
  assert.equal((await laptop.signIn(learner.email)).status, 200);
  const bootstrap = await play(laptop, course, 2, "?resume=1");
  assert.equal(bootstrap.status, 200);
  assert.equal(bootstrap.body.data?.resumePosition?.seconds, 245);

  const progress = await progressOf(laptop, course);
  assert.equal(progress.lastPlayed?.lessonNumber, 2);
  assert.equal(progress.lastPlayed?.positionSeconds, 245);
});

await test("a position another device sends late does not move the learner back, and its progress still counts", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client } = await enrolledLearner(course);
  const [first, second] = [course.lessons[0]!.id, course.lessons[1]!.id];
  const positionIn = async (lessonId: string) =>
    (await progressOf(client, course)).lessons.find(
      (lesson) => lesson.lessonId === lessonId,
    );

  // The laptop, playing now: lesson 1 at 5:00.
  await report(client, course, [
    {
      lessonId: first,
      progressPercent: 40,
      positionSeconds: 300,
      positionAgeSeconds: 0,
    },
  ]);
  // A tablet back online sends what it held: 1:40, noted ten minutes ago,
  // and further through the lesson than the laptop has been.
  await report(client, course, [
    {
      lessonId: first,
      progressPercent: 70,
      positionSeconds: 100,
      positionAgeSeconds: 600,
    },
  ]);
  let lesson = await positionIn(first);
  assert.equal(lesson?.positionSeconds, 300, "the newer position stays");
  assert.equal(lesson?.progressPercent, 70, "the higher progress is kept");

  // The phone, now: a newer position replaces it. So does one from a page
  // that does not say how old its position is (an older page: "now").
  await report(client, course, [
    {
      lessonId: first,
      progressPercent: 70,
      positionSeconds: 420,
      positionAgeSeconds: 0,
    },
  ]);
  assert.equal((await positionIn(first))?.positionSeconds, 420);
  await report(client, course, [
    { lessonId: first, progressPercent: 70, positionSeconds: 450 },
  ]);
  assert.equal((await positionIn(first))?.positionSeconds, 450);

  // Lesson 2 played now, then lesson 1's held-back position arrives: the
  // course carries on with lesson 2, where the learner was last.
  await report(client, course, [
    {
      lessonId: second,
      progressPercent: 5,
      positionSeconds: 30,
      positionAgeSeconds: 0,
    },
  ]);
  await report(client, course, [
    {
      lessonId: first,
      progressPercent: 70,
      positionSeconds: 500,
      positionAgeSeconds: 900,
    },
  ]);
  const progress = await progressOf(client, course);
  assert.equal(progress.lastPlayed?.lessonNumber, 2);
  assert.equal(progress.lastPlayed?.positionSeconds, 30);
  lesson = progress.lessons.find((l) => l.lessonId === first);
  assert.equal(lesson?.positionSeconds, 450);
});

await test("each save tells the page how long to wait before the next one", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client } = await enrolledLearner(course);

  const saved = await client.post<{ synced: true; nextSyncSeconds?: number }>(
    `/v1/learning-progress/${course.slug}/batch`,
    {
      items: [
        {
          lessonId: course.lessons[0]!.id,
          progressPercent: 10,
          positionSeconds: 60,
        },
      ],
      watchedSeconds: 30,
      timeZone: "Asia/Kolkata",
    },
  );
  assert.equal(saved.status, 200);
  assert.equal(saved.body.data?.nextSyncSeconds, 60);

  // Nothing new to save: the answer still names the interval.
  const empty = await client.post<{ synced: true; nextSyncSeconds?: number }>(
    `/v1/learning-progress/${course.slug}/batch`,
    { items: [], watchedSeconds: 0, timeZone: "Asia/Kolkata" },
  );
  assert.equal(empty.status, 200);
  assert.equal(empty.body.data?.nextSyncSeconds, 60);
});

/** All the watch time the learner has been credited with, in seconds. */
async function creditedSeconds(client: FlowClient) {
  const summary = await client.get<{ totalSeconds: number }>(
    "/v1/learning/summary",
  );
  assert.equal(summary.status, 200);
  return summary.body.data!.totalSeconds;
}

/**
 * The most that may count since `startedAt`: three times the time that
 * passed (the fastest speed offered as a button), on top of `before`.
 */
const mostSince = (startedAt: number, before: number) =>
  before + Math.ceil((Date.now() - startedAt) / 1000) * 3;
/** What a learner's first saves may count, once: five minutes. */
const FIRST_ALLOWANCE = 5 * 60;

await test("saves sent quickly one after another count no more than the time that passed", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client } = await enrolledLearner(course);
  const watching = [{ lessonId: course.lessons[0]!.id, progressPercent: 10 }];

  const startedAt = Date.now();
  assert.equal((await report(client, course, watching, 60)).status, 200);
  for (let save = 0; save < 20; save += 1) {
    assert.equal((await report(client, course, watching, 60)).status, 200);
  }

  const credited = await creditedSeconds(client);
  const most = mostSince(startedAt, FIRST_ALLOWANCE);
  assert.ok(credited >= 60, `only ${credited} seconds counted`);
  assert.ok(credited <= most, `${credited} seconds counted, at most ${most}`);
});

await test("saves sent at the same moment do not each count the same time", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client } = await enrolledLearner(course);
  const watching = [{ lessonId: course.lessons[0]!.id, progressPercent: 10 }];

  const startedAt = Date.now();
  assert.equal((await report(client, course, watching, 60)).status, 200);
  const saves = await Promise.all(
    Array.from({ length: 20 }, () => report(client, course, watching, 60)),
  );
  for (const save of saves) assert.equal(save.status, 200);

  const credited = await creditedSeconds(client);
  const most = mostSince(startedAt, FIRST_ALLOWANCE);
  assert.ok(credited >= 60, `only ${credited} seconds counted`);
  assert.ok(credited <= most, `${credited} seconds counted, at most ${most}`);
});

await test("watch time sent without progress counts a break only once", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client, userId } = await enrolledLearner(course);
  await report(
    client,
    course,
    [{ lessonId: course.lessons[0]!.id, progressPercent: 100 }],
    0,
  );
  // As if that save had been two hours ago.
  await flow.database
    .updateTable("learning_progress")
    .set({ updated_at: new Date(Date.now() - 2 * 60 * 60 * 1000) })
    .where("user_id", "=", userId)
    .execute();

  // The finished lesson is played again: no progress to report.
  const startedAt = Date.now();
  const twoHoursAtTopSpeed = 6 * 60 * 60;
  for (let save = 0; save < 3; save += 1) {
    const saved = await report(client, course, [], twoHoursAtTopSpeed);
    assert.equal(saved.status, 200);
  }

  const credited = await creditedSeconds(client);
  const most = mostSince(startedAt, twoHoursAtTopSpeed + 30);
  assert.ok(credited >= twoHoursAtTopSpeed, `only ${credited} seconds counted`);
  assert.ok(credited <= most, `${credited} seconds counted, at most ${most}`);
});

await test("one learner's progress is never shown to another", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client: first } = await enrolledLearner(course);
  const { client: second } = await enrolledLearner(course);

  await report(first, course, [
    {
      lessonId: course.lessons[0]!.id,
      progressPercent: 100,
      positionSeconds: 600,
    },
  ]);

  const theirs = await progressOf(second, course);
  assert.equal(theirs.lessons.length, 0);
  assert.equal(
    (await courseAccess(second, course)).access?.progress?.started,
    false,
  );
});

await test("progress cannot be saved on a paid course the learner has not bought", async () => {
  const course = await createCourse(flow, { pricing: "paid" });
  const { client } = await signedUpLearner(flow);

  const saved = await report(client, course, [
    {
      lessonId: course.lessons[1]!.id,
      progressPercent: 100,
      positionSeconds: 600,
    },
  ]);

  assert.equal(saved.status, 403);
});

await test("a visitor who is not signed in cannot save progress", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const saved = await report(flow.visitor(), course, [
    { lessonId: course.lessons[0]!.id, progressPercent: 100 },
  ]);
  assert.equal(saved.status, 401);
});

/** What the player is told about where to start lesson 2. */
async function startOfLesson(client: FlowClient, course: FlowCourse) {
  const bootstrap = await play(client, course, 2, "?resume=1");
  assert.equal(bootstrap.status, 200);
  return bootstrap.body.data?.resumePosition;
}

async function createdAt(table: "course_lessons" | "media_assets", id: string) {
  const row = await flow.database
    .selectFrom(table)
    .select("created_at")
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  return new Date(row.created_at).toISOString();
}

await test("a replaced video starts at 0:00, the progress stays, and the next position is kept", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client } = await enrolledLearner(course);
  const lesson = course.lessons[1]!;
  await report(client, course, [
    { lessonId: lesson.id, progressPercent: 40, positionSeconds: 245 },
  ]);
  // Unchanged lesson and video: the position is the learner's.
  assert.equal((await startOfLesson(client, course))?.seconds, 245);

  // The creator uploads another video for it.
  const mediaId = crypto.randomUUID();
  const { content_media_id } = await flow.database
    .selectFrom("course_lessons")
    .select("content_media_id")
    .where("id", "=", lesson.id)
    .executeTakeFirstOrThrow();
  const asset = await flow.database
    .selectFrom("media_assets")
    .selectAll()
    .where("id", "=", content_media_id!)
    .executeTakeFirstOrThrow();
  await flow.database
    .insertInto("media_assets")
    .values({
      ...asset,
      id: mediaId,
      storage_key: `${asset.storage_key}.new`,
      created_at: new Date(),
    })
    .execute();
  await flow.database
    .updateTable("course_lessons")
    .set({ content_media_id: mediaId })
    .where("id", "=", lesson.id)
    .execute();

  assert.deepEqual(await startOfLesson(client, course), {
    seconds: 0,
    savedAt: await createdAt("media_assets", mediaId),
  });
  const kept = (await progressOf(client, course)).lessons.find(
    (row) => row.lessonId === lesson.id,
  );
  assert.equal(kept?.progressPercent, 40);

  await report(client, course, [
    { lessonId: lesson.id, progressPercent: 40, positionSeconds: 12 },
  ]);
  assert.equal((await startOfLesson(client, course))?.seconds, 12);
});

await test("a lesson nobody has played, and a guest, are told to drop anything older than it", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client } = await enrolledLearner(course);
  const lessonId = course.lessons[0]!.id;
  const since = {
    seconds: 0,
    savedAt: await createdAt("course_lessons", lessonId),
  };

  for (const viewer of [client, flow.visitor()]) {
    const bootstrap = await play(viewer, course, 1, "?resume=1");
    assert.equal(bootstrap.status, 200);
    assert.deepEqual(bootstrap.body.data?.resumePosition, since);
  }
});

await test("progress saved without a position leaves the start to the player", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client } = await enrolledLearner(course);
  await report(client, course, [
    { lessonId: course.lessons[1]!.id, progressPercent: 40 },
  ]);

  assert.equal(await startOfLesson(client, course), undefined);
});

await test("a progress save does not wait for the second database, whether or not it earns watch time", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client } = await enrolledLearner(course);
  // Runs as the save commits, and notes how that commit is made.
  await sql`create table commit_seen (setting text)`.execute(flow.database);
  await sql`create function note_commit() returns trigger language plpgsql as
    'begin insert into commit_seen values (current_setting(''synchronous_commit'')); return null; end'`.execute(
    flow.database,
  );
  await sql`create constraint trigger note_commit after insert or update on learning_progress
    deferrable initially deferred for each row execute function note_commit()`.execute(
    flow.database,
  );
  try {
    const lessonId = course.lessons[0]!.id;
    for (const watchedSeconds of [30, 0]) {
      const saved = await report(
        client,
        course,
        [{ lessonId, progressPercent: 40, positionSeconds: 50 }],
        watchedSeconds,
      );
      assert.equal(saved.status, 200);
    }
    const seen = await sql<{ setting: string }>`
      select setting from commit_seen`.execute(flow.database);
    assert.deepEqual(
      seen.rows.map((row) => row.setting),
      ["local", "local"],
    );
  } finally {
    await sql`drop trigger note_commit on learning_progress`.execute(
      flow.database,
    );
    await sql`drop function note_commit()`.execute(flow.database);
    await sql`drop table commit_seen`.execute(flow.database);
  }
});

await flow.close();
