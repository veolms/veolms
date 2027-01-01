/**
 * Progress is what the page reports; where it is worth something, the server
 * also looks at what it saw itself. A certificate waits while a course was
 * finished faster than it can be watched, or with videos never opened; a
 * refund of a purchase much played is left to staff, whatever progress says;
 * a coding practice pass finishes no lesson and opens no certificate.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { sql } from "kysely";

import {
  type FlowClient,
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import {
  createCourse,
  enrollForFree,
  type FlowCourse,
  type FlowCourseOptions,
  myCourseIds,
  play,
} from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const db = flow.database;

interface Status {
  state: "disabled" | "locked" | "unlocked" | "issued";
  progressPercent: number;
  hold?: {
    reason: "too_soon" | "not_watched";
    readyAt: string | null;
  } | null;
}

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

async function certificateCourse(
  options: FlowCourseOptions = {},
): Promise<FlowCourse> {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: [{}, {}, {}, {}],
    ...options,
  });
  await db
    .insertInto("course_settings")
    .values({
      id: crypto.randomUUID(),
      course_id: course.id,
      certificate_enabled: true,
    })
    .execute();
  return course;
}

async function learnerIn(course: FlowCourse, name: string) {
  const account = await signedUpLearner(flow, name);
  ok(await account.client.patch("/v1/auth/me", { displayName: "Watch Full" }));
  assert.equal((await enrollForFree(account.client, course)).status, 200);
  return account;
}

async function report(
  client: FlowClient,
  course: FlowCourse,
  items: { lessonId: string; progressPercent: number }[],
  watchedSeconds = 0,
) {
  ok(
    await client.post(`/v1/learning-progress/${course.slug}/batch`, {
      items,
      watchedSeconds,
      timeZone: "Asia/Kolkata",
    }),
  );
}

const finishAll = (client: FlowClient, course: FlowCourse) =>
  report(
    client,
    course,
    course.lessons.map((lesson) => ({
      lessonId: lesson.id,
      progressPercent: 100,
    })),
  );

const certificate = async (client: FlowClient, course: FlowCourse) =>
  ok<Status>(await client.get(`/v1/certificates/courses/${course.slug}`));

const claim = (client: FlowClient, course: FlowCourse) =>
  client.post(`/v1/certificates/courses/${course.slug}/claim`, {});

/** Playback is recorded beside the answer, not before it. */
async function recorded(userId: string, lessons: number) {
  for (let round = 0; round < 100; round += 1) {
    const rows = await db
      .selectFrom("lesson_playback_records")
      .selectAll()
      .where("user_id", "=", userId)
      .execute();
    if (rows.length >= lessons) return rows;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`fewer than ${lessons} lessons were recorded as played`);
}

/** The learner's lessons, opened as the player opens them. */
async function openVideos(
  account: { client: FlowClient; userId: string },
  course: FlowCourse,
  count = course.lessons.length,
) {
  for (let number = 1; number <= count; number += 1) {
    assert.equal((await play(account.client, course, number)).status, 200);
  }
  await recorded(account.userId, count);
}

/** As if everything so far had happened `hours` earlier. */
async function earlier(userId: string, hours: number) {
  await sql`update learning_progress
    set created_at = created_at - make_interval(hours => ${hours}),
        updated_at = updated_at - make_interval(hours => ${hours})
    where user_id = ${userId}::uuid`.execute(db);
  await sql`update learning_watch_allowances
    set counted_until = counted_until - make_interval(hours => ${hours})
    where user_id = ${userId}::uuid`.execute(db);
  await sql`update lesson_playback_records
    set first_at = first_at - make_interval(hours => ${hours}),
        last_at = last_at - make_interval(hours => ${hours})
    where user_id = ${userId}::uuid`.execute(db);
}

test.after(async () => {
  await flow.close();
});

test("one request reporting every lesson finished earns no certificate", async () => {
  const course = await certificateCourse();
  const account = await learnerIn(course, "forger");
  await finishAll(account.client, course);

  // Their own progress is kept as reported; only the certificate waits.
  const status = await certificate(account.client, course);
  assert.equal(status.progressPercent, 100);
  assert.equal(status.state, "locked");
  assert.equal(status.hold?.reason, "not_watched");
  const claimed = await claim(account.client, course);
  assert.equal(claimed.status, 409);

  // Waiting alone does not open it: nothing was ever opened.
  await earlier(account.userId, 24 * 40);
  assert.equal(
    (await certificate(account.client, course)).hold?.reason,
    "not_watched",
  );
  const rows = await db
    .selectFrom("certificate_unlocks")
    .selectAll()
    .where("course_id", "=", course.id)
    .execute();
  assert.equal(rows.length, 0);
});

test("opening every video and finishing at once waits a quarter of their length", async () => {
  const course = await certificateCourse({ videoSeconds: 3600 });
  const account = await learnerIn(course, "rusher");
  await openVideos(account, course);
  await finishAll(account.client, course);
  const status = await certificate(account.client, course);
  assert.equal(status.state, "locked");
  assert.equal(status.hold?.reason, "too_soon");
  // Four hours of video: one hour from the first lesson opened.
  const wait = new Date(status.hold!.readyAt!).getTime() - Date.now();
  assert.ok(wait > 3_500_000 && wait <= 3_600_000, `waits ${wait} ms`);
  assert.equal((await claim(account.client, course)).status, 409);

  // It then opens by itself.
  await earlier(account.userId, 1);
  assert.equal((await certificate(account.client, course)).state, "issued");
});

test("a learner watching at 3x is never held back", async () => {
  const course = await certificateCourse({ videoSeconds: 900 });
  const account = await learnerIn(course, "fast");
  await openVideos(account, course);
  // 60 minutes of video at 3x takes 20.
  await sql`update lesson_playback_records
    set first_at = now() - interval '20 minutes'
    where user_id = ${account.userId}::uuid`.execute(db);
  await finishAll(account.client, course);
  assert.equal((await certificate(account.client, course)).state, "issued");
});

test("a very long course never waits more than a day", async () => {
  const course = await certificateCourse({ videoSeconds: 100_000 });
  const account = await learnerIn(course, "skipper");
  await openVideos(account, course);
  await finishAll(account.client, course);
  assert.equal(
    (await certificate(account.client, course)).hold?.reason,
    "too_soon",
  );
  await earlier(account.userId, 24);
  assert.equal((await certificate(account.client, course)).state, "issued");
});

test("lessons watched offline count from the playing time sent later", async () => {
  const course = await certificateCourse({ videoSeconds: 1200 });
  const account = await learnerIn(course, "offline");
  // Sent when back online: no lesson was opened here.
  await report(
    account.client,
    course,
    [{ lessonId: course.lessons[0]!.id, progressPercent: 100 }],
    300,
  );
  await earlier(account.userId, 2);
  await report(
    account.client,
    course,
    course.lessons.map((lesson) => ({
      lessonId: lesson.id,
      progressPercent: 100,
    })),
    3600,
  );
  assert.equal((await certificate(account.client, course)).state, "issued");
});

test("a course without video needs no watching", async () => {
  const course = await certificateCourse({
    lessons: [{ video: "none" }, { video: "none" }, { video: "none" }],
  });
  const account = await learnerIn(course, "reader");
  await finishAll(account.client, course);
  assert.equal((await certificate(account.client, course)).state, "issued");
});

test("an unlock or certificate from before is never taken away", async () => {
  const course = await certificateCourse();
  const account = await learnerIn(course, "legacy");
  await db
    .insertInto("certificate_unlocks")
    .values({ user_id: account.userId, course_id: course.id, percent: 100 })
    .execute();
  await finishAll(account.client, course);
  assert.equal((await certificate(account.client, course)).state, "issued");
});

test("progress recorded before playback was kept counts as watched", async () => {
  const course = await certificateCourse();
  const account = await learnerIn(course, "before");
  await finishAll(account.client, course);
  await earlier(account.userId, 24);
  // What the migration carries over, for every lesson with progress.
  await sql`insert into lesson_playback_records
      (user_id, lesson_id, course_id, first_at, last_at)
    select user_id, lesson_id, course_id, created_at, updated_at
    from learning_progress where user_id = ${account.userId}::uuid`.execute(db);
  assert.equal((await certificate(account.client, course)).state, "issued");
});

test("staff may still issue a certificate by hand", async () => {
  const course = await certificateCourse();
  const account = await learnerIn(course, "byhand");
  await finishAll(account.client, course);
  assert.equal((await certificate(account.client, course)).state, "locked");
  const issued = await admin.post(
    `/v1/certificates/admin/courses/${course.id}/issue`,
    { userId: account.userId },
  );
  assert.ok(issued.status < 300, JSON.stringify(issued.body));
  assert.equal((await certificate(account.client, course)).state, "issued");
});

// ---------------------------------------------------------------------------
// Refunds
// ---------------------------------------------------------------------------

async function buy(client: FlowClient, course: FlowCourse) {
  const started = ok<{
    order: { id: string };
    gateway: { gatewayOrderId: string };
  }>(
    await client.post("/v1/checkout/orders", {
      items: [{ itemType: "course", courseId: course.id }],
    }),
  );
  const paid = flow.gateway.pay(started.gateway.gatewayOrderId);
  ok(
    await client.post("/v1/payments/verify", {
      orderId: started.order.id,
      gatewayOrderId: started.gateway.gatewayOrderId,
      ...paid,
    }),
  );
  return { orderId: started.order.id, paymentId: paid.gatewayPaymentId };
}

async function askRefund(client: FlowClient, orderId: string) {
  return ok<{ status: string }>(
    await client.post(`/v1/orders/${orderId}/refund-requests`, {}),
    201,
  ).status;
}

const refundsOf = (paymentId: string) =>
  flow.gateway.refundsOf(paymentId).map((refund) => refund.amount);

async function waiting(orderId: string) {
  const list = ok<{
    entries: {
      kind: string;
      repeat?: boolean;
      reviewNote?: string | null;
      order: { id: string };
    }[];
  }>(
    await admin.get(
      "/v1/orders/needs-refund?limit=100&include=refund_requests",
    ),
  );
  return list.entries.find(
    (entry) => entry.kind === "refund_request" && entry.order.id === orderId,
  );
}

async function refundOption(client: FlowClient, orderId: string) {
  const list = ok<{
    orders: {
      id: string;
      refund?: { eligible: boolean; staffReview?: true };
    }[];
  }>(await client.get("/v1/orders?limit=50"));
  return list.orders.find((order) => order.id === orderId)?.refund;
}

const lessonsOf = (count: number) => Array.from({ length: count }, () => ({}));

test("watching with progress kept from being sent leaves the refund to staff", async () => {
  const course = await createCourse(flow, {
    price: 800,
    lessons: lessonsOf(10),
    videoSeconds: 3600,
  });
  const { client, userId } = await signedUpLearner(flow, "hidden");
  const { orderId, paymentId } = await buy(client, course);

  // Three hours of the ten: the player renews its token every few minutes.
  for (let number = 1; number <= 3; number += 1) {
    assert.equal((await play(client, course, number)).status, 200);
  }
  await recorded(userId, 3);
  for (let number = 1; number <= 3; number += 1) {
    for (let renewal = 0; renewal < 14; renewal += 1) {
      await sql`update lesson_playback_records
        set last_at = last_at - interval '4 minutes 20 seconds'
        where user_id = ${userId}::uuid
          and lesson_id = ${course.lessons[number - 1]!.id}::uuid`.execute(db);
      ok(
        await client.get(
          `/v1/courses/${course.slug}/lessons/${number}/playback-token`,
        ),
      );
      await settled(userId, course.lessons[number - 1]!.id, renewal + 2);
    }
  }

  const option = await refundOption(client, orderId);
  assert.equal(option?.eligible, true, "not refused");
  assert.equal(option?.staffReview, true);
  assert.equal(await askRefund(client, orderId), "pending");
  assert.deepEqual(refundsOf(paymentId), []);
  assert.ok((await myCourseIds(client)).includes(course.id), "still held");
  const entry = await waiting(orderId);
  assert.ok(entry);
  assert.equal(entry.repeat, false);
  assert.match(entry.reviewNote ?? "", /videos played or opened/u);
});

async function settled(userId: string, lessonId: string, opens: number) {
  for (let round = 0; round < 100; round += 1) {
    const row = await db
      .selectFrom("lesson_playback_records")
      .select(["opens"])
      .where("user_id", "=", userId)
      .where("lesson_id", "=", lessonId)
      .executeTakeFirst();
    if ((row?.opens ?? 0) >= opens) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("the renewal was not recorded");
}

test("taking the videos of most of a course leaves the refund to staff", async () => {
  const course = await createCourse(flow, {
    price: 800,
    lessons: lessonsOf(14),
  });
  const account = await signedUpLearner(flow, "taker");
  const { orderId, paymentId } = await buy(account.client, course);
  await openVideos(account, course, 12);
  assert.equal(await askRefund(account.client, orderId), "pending");
  assert.deepEqual(refundsOf(paymentId), []);
  assert.ok(await waiting(orderId));
});

test("a look around a course is still refunded at once", async () => {
  const course = await createCourse(flow, {
    price: 800,
    lessons: lessonsOf(20),
  });
  const account = await signedUpLearner(flow, "browser");
  const { orderId, paymentId } = await buy(account.client, course);
  // A few lessons opened, their neighbours asked for by the player.
  await openVideos(account, course, 8);
  await report(account.client, course, [
    { lessonId: course.lessons[0]!.id, progressPercent: 60 },
  ]);
  const option = await refundOption(account.client, orderId);
  assert.equal(option?.eligible, true);
  assert.equal(option?.staffReview, undefined);
  assert.equal(await askRefund(account.client, orderId), "approved");
  assert.deepEqual(refundsOf(paymentId), [80_000]);
});

test("videos opened before the purchase, or carried over, do not count", async () => {
  const course = await createCourse(flow, {
    price: 800,
    lessons: lessonsOf(12),
  });
  const account = await signedUpLearner(flow, "carried");
  for (const [index, lesson] of course.lessons.entries()) {
    await db
      .insertInto("lesson_playback_records")
      .values({
        user_id: account.userId,
        lesson_id: lesson.id,
        course_id: course.id,
        opens: index % 2 === 0 ? 0 : 3,
        seconds: 600,
        last_at: new Date(Date.now() - 86_400_000),
      })
      .execute();
  }
  const { orderId } = await buy(account.client, course);
  assert.equal(await askRefund(account.client, orderId), "approved");
});

/** As if the last request for this lesson had been `seconds` earlier. */
async function movedBack(userId: string, lessonId: string, seconds: number) {
  await sql`update lesson_playback_records
    set last_at = last_at - make_interval(secs => ${seconds})
    where user_id = ${userId}::uuid and lesson_id = ${lessonId}::uuid`.execute(
    db,
  );
}

const recordOf = (userId: string, lessonId: string) =>
  db
    .selectFrom("lesson_playback_records")
    .select(["opens", "seconds"])
    .where("user_id", "=", userId)
    .where("lesson_id", "=", lessonId)
    .executeTakeFirstOrThrow();

test("a lesson only got ready counts as opened, with no time played", async () => {
  const course = await createCourse(flow, {
    price: 800,
    lessons: lessonsOf(4),
    videoSeconds: 900,
  });
  const { client, userId } = await signedUpLearner(flow, "ready");
  const { orderId, paymentId } = await buy(client, course);
  const lessonId = course.lessons[0]!.id;

  // The page asks for the start answer again and again over 14 minutes,
  // each time while the token of the last one still holds.
  assert.equal((await play(client, course, 1)).status, 200);
  await settled(userId, lessonId, 1);
  for (let again = 1; again <= 4; again += 1) {
    await movedBack(userId, lessonId, 210);
    assert.equal((await play(client, course, 1)).status, 200);
    await settled(userId, lessonId, again + 1);
  }

  assert.deepEqual(await recordOf(userId, lessonId), { opens: 5, seconds: 0 });
  const option = await refundOption(client, orderId);
  assert.equal(option?.eligible, true);
  assert.equal(option?.staffReview, undefined);
  assert.equal(await askRefund(client, orderId), "approved");
  assert.deepEqual(refundsOf(paymentId), [80_000]);
});

test("a lesson that plays collects the time between its token renewals", async () => {
  const course = await createCourse(flow, {
    pricing: "free",
    lessons: lessonsOf(2),
    videoSeconds: 3600,
  });
  const { client, userId } = await learnerIn(course, "plays");
  const lessonId = course.lessons[0]!.id;
  let opens = 0;
  const start = async () => {
    assert.equal((await play(client, course, 1)).status, 200);
    await settled(userId, lessonId, (opens += 1));
  };
  const renewAfter = async (seconds: number) => {
    await movedBack(userId, lessonId, seconds);
    ok(await client.get(`/v1/courses/${course.slug}/lessons/1/playback-token`));
    await settled(userId, lessonId, (opens += 1));
  };
  /** The test's own run adds a moment to each gap. */
  const played = async (seconds: number) => {
    const record = await recordOf(userId, lessonId);
    assert.ok(
      record.seconds >= seconds && record.seconds < seconds + 60,
      `${record.seconds} s, not ${seconds}`,
    );
  };

  await start();
  await renewAfter(260);
  await renewAfter(260);
  await played(520);
  // Opened again: what was played stays, and it goes on from here.
  await movedBack(userId, lessonId, 120);
  await start();
  await played(520);
  await renewAfter(260);
  await played(780);
});

// ---------------------------------------------------------------------------
// Coding practice
// ---------------------------------------------------------------------------

test("a coding pass needs code, finishes no lesson and opens no certificate", async () => {
  const course = await certificateCourse();
  const account = await learnerIn(course, "coder");
  const created = ok<{ id: string }>(
    await admin.post(`/v1/courses/${course.id}/coding-exercises`, {
      title: "Sum",
      kind: "function",
      lessonId: course.lessons[0]!.id,
    }),
    201,
  );
  const written = ok<{ editable: { suiteHash: string } }>(
    await admin.patch(`/v1/coding-exercises/${created.id}`, {
      statement: "Add two numbers.",
      starterFiles: [
        { path: "index.js", content: "function sum(a, b) {\n}\n" },
      ],
      solutionFiles: [
        { path: "index.js", content: "function sum(a, b) { return a + b; }" },
      ],
      entry: { file: "index.js", name: "sum" },
      tests: {
        format: "cases",
        cases: [
          {
            id: "t1",
            name: "adds",
            args: [1, 2],
            expected: 3,
            compare: "deepEqual",
            hidden: false,
          },
        ],
      },
    }),
  );
  ok(
    await admin.post(`/v1/coding-exercises/${created.id}/publish`, {
      suiteHash: written.editable.suiteHash,
      solutionPassed: true,
      starterFailed: true,
    }),
  );
  const listed = ok<{ items: { assignmentId: string }[] }>(
    await account.client.get(
      `/v1/courses/${course.id}/lessons/${course.lessons[0]!.id}/practice`,
    ),
  );
  const assignmentId = listed.items[0]!.assignmentId;
  const opened = ok<{
    exercise: { versionId: string; suiteHash: string };
  }>(await account.client.get(`/v1/coding-assignments/${assignmentId}`));
  const submit = (content: string) =>
    account.client.post<{ passed: boolean }>(
      `/v1/coding-assignments/${assignmentId}/submissions`,
      {
        versionId: opened.exercise.versionId,
        suiteHash: opened.exercise.suiteHash,
        files: [{ path: "index.js", content }],
        results: [{ id: "t1", passed: true }],
      },
    );
  const blank = await submit("  \n");
  assert.equal(blank.status, 400);
  assert.equal(
    (
      await account.client.post(
        `/v1/coding-assignments/${assignmentId}/solution`,
        {},
      )
    ).status,
    403,
    "a blank pass opens nothing",
  );
  const answered = await submit("const sum = (a, b) => a + b;");
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  assert.equal(answered.body.data!.passed, true);

  const progress = await db
    .selectFrom("learning_progress")
    .select("lesson_id")
    .where("user_id", "=", account.userId)
    .execute();
  assert.deepEqual(progress, []);
  const status = await certificate(account.client, course);
  assert.equal(status.state, "locked");
  assert.equal(status.progressPercent, 0);
});
