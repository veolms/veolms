/**
 * When a learner loses a course (here: refunded), the course stops talking
 * to them and stops vouching for them: no chat push and no @mention from
 * its group, no discussion reply or mention emails, no certificate claim,
 * and a certificate already issued is revoked, so the public check says so.
 * Learners who keep the course, and staff, are unaffected.
 */
// First: the environment, before the API's config is read below.
import { fakeFcm, FLOW_PHONE_APP_ID } from "./setup/fake-phone-push.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import { sql } from "kysely";

import { config } from "../../src/config.ts";
import { createSessionService } from "../../src/modules/auth/index.ts";
import { createChatPushSource } from "../../src/modules/chat/index.ts";
import {
  createNotificationProcessor,
  createPushPipeline,
} from "../../src/modules/notifications/index.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, type FlowCourse } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

const flow = await startFlowApp();
const quiet = {
  level: "silent",
  fatal() {},
  error() {},
  warn() {},
  info() {},
  debug() {},
  trace() {},
  silent() {},
  child() {
    return quiet;
  },
} as never;

const worker = createNotificationProcessor({
  database: flow.database,
  email: flow.email,
  logger: quiet,
  config,
  push: createPushPipeline({
    database: flow.database,
    logger: quiet,
    config,
    sessions: createSessionService({ database: flow.database }),
    fcm: fakeFcm,
  }),
  chat: createChatPushSource({
    database: flow.database,
    groupMaxMembers: config.CHAT_PUSH_GROUP_MAX_MEMBERS,
  }),
  handlers: { listActiveCourseRecipientUserIds: async () => [] },
  recipients: { findRecipient: async (id) => ({ id, email: null }) },
});

// See 16-web-push: earlier files' codes are moved a day back.
await sql`
  update otp_codes set created_at = created_at - interval '25 hours'
  where identifier = ${FLOW_ADMIN.email}
`.execute(flow.database);
const admin = await signedInAdmin(flow);

async function runWorker() {
  for (let round = 0; round < 50; round += 1) {
    const result = await worker.process();
    if (result.outbox.processed === 0 && (result.push?.sent ?? 0) === 0) return;
  }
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

/** A paid course whose certificate is on (3 lessons, the least it needs). */
async function paidCourse(video: "ready" | "none" = "ready") {
  const course: FlowCourse = await createCourse(flow, {
    price: 1_299,
    lessons: [{ video }, { video }, { video }],
  });
  await flow.database
    .insertInto("course_settings")
    .values({
      id: crypto.randomUUID(),
      course_id: course.id,
      certificate_enabled: true,
    })
    .execute();
  return course;
}

/** "Buy now" and pay, as `03-buying-a-course` does. */
async function buy(client: FlowClient, course: FlowCourse) {
  const started = ok<{
    order: { id: string };
    gateway: { gatewayOrderId: string } | null;
  }>(
    await client.post("/v1/checkout/orders", {
      items: [{ itemType: "course", courseId: course.id }],
    }),
  );
  assert.ok(started.gateway, "a paid order opens the gateway");
  const paid = flow.gateway.pay(started.gateway.gatewayOrderId);
  ok(
    await client.post("/v1/payments/verify", {
      orderId: started.order.id,
      gatewayOrderId: started.gateway.gatewayOrderId,
      ...paid,
    }),
  );
  return started.order.id;
}

/** Staff refund the whole order (Orders > Refund). */
async function refund(orderId: string) {
  const refunded = ok<{ status: string }>(
    await admin.post("/v1/refunds", { orderId }),
  );
  assert.equal(refunded.status, "processed");
}

/** Notifications queued for `userId` whose dedupe key starts so. */
async function queued(prefix: string, userId: string): Promise<string[]> {
  const rows = await flow.database
    .selectFrom("outbox_events")
    .select("dedupe_key")
    .where("dedupe_key", "like", `${prefix}%`)
    .where(sql<string>`payload->>'recipientUserId'`, "=", userId)
    .execute();
  return rows.map((row) => row.dedupe_key);
}

await test("a refunded learner gets no push and no @mention from the course group", async () => {
  const course = await paidCourse();
  const leaver = await signedUpLearner(flow, "leaver");
  const stayer = await signedUpLearner(flow, "stayer");
  const leaverOrder = await buy(leaver.client, course);
  await buy(stayer.client, course);

  const roomId = ok<{ room: { id: string } }>(
    await admin.post(`/v1/chat/courses/${course.id}/room`),
  ).room.id;
  ok(
    await admin.patch(`/v1/chat/rooms/${roomId}/settings`, {
      postingPolicy: "everyone",
    }),
  );
  for (const learner of [leaver, stayer])
    ok(await learner.client.get("/v1/chat/rooms"));
  const phones = new Map<string, string>();
  for (const learner of [leaver, stayer]) {
    const fid = `flowphone${crypto.randomBytes(8).toString("hex")}`;
    phones.set(learner.userId, fid);
    ok(
      await learner.client.put("/v1/me/push-devices", {
        fid,
        applicationId: FLOW_PHONE_APP_ID,
        platform: "android",
        pushAllowed: true,
      }),
    );
  }

  async function send(body: string, mentions: string[] = []) {
    return ok<{ message: { id: string; seq: number } }>(
      await admin.post(`/v1/chat/rooms/${roomId}/messages`, {
        clientId: crypto.randomUUID(),
        body,
        mentions,
      }),
      201,
    ).message;
  }
  const pushed = (userId: string, seq: number) =>
    fakeFcm
      .pushesFor(phones.get(userId)!)
      .some((p) => p.data.roomId === roomId && p.data.seq === String(seq));

  // While both hold the course, both phones hear the group.
  const before = await send("Welcome, everyone");
  await runWorker();
  assert.ok(pushed(leaver.userId, before.seq));
  assert.ok(pushed(stayer.userId, before.seq));

  await refund(leaverOrder);
  // The chat keeps "may read this course" for 30 s; the push worker runs
  // well after that in real life.
  clearAllCaches();
  // The chat itself now refuses them…
  assert.equal(
    (await leaver.client.get(`/v1/chat/rooms/${roomId}/messages`)).status,
    403,
  );

  // …and so do its pushes and @mentions.
  const plain = await send("Lesson 2 is up");
  const mention = await send("Questions, anyone?", [
    leaver.userId,
    stayer.userId,
  ]);
  await runWorker();

  assert.equal(pushed(leaver.userId, plain.seq), false);
  assert.equal(pushed(leaver.userId, mention.seq), false);
  assert.deepEqual(
    await queued(`chat.mentioned:${mention.id}:`, leaver.userId),
    [],
  );
  // The learner who kept the course still hears both.
  assert.ok(pushed(stayer.userId, plain.seq));
  assert.ok(pushed(stayer.userId, mention.seq));
  assert.equal(
    (await queued(`chat.mentioned:${mention.id}:`, stayer.userId)).length,
    1,
  );
});

await test("a refunded learner is not told of replies or mentions in the course's discussions", async () => {
  const course = await paidCourse();
  const leaver = await signedUpLearner(flow, "discleaver");
  const order = await buy(leaver.client, course);
  const lessonId = course.lessons[0]!.id;

  const thread = ok<{ id: string }>(
    await leaver.client.post(
      `/v1/courses/${course.id}/lessons/${lessonId}/threads`,
      {
        courseId: course.id,
        lessonId,
        kind: "comment",
        content: "How does lesson 1 end?",
        visibility: "public",
      },
    ),
    201,
  );
  const reply = (content: string) =>
    admin
      .post<{ id: string }>(`/v1/threads/${thread.id}/replies`, { content })
      .then((response) => ok<{ id: string }>(response, 201));

  // While they hold the course, the comment's author hears of a reply.
  const first = await reply("It ends with a quiz.");
  assert.equal(
    (await queued(`discussion.reply_created:${first.id}:`, leaver.userId))
      .length,
    1,
  );

  await refund(order);

  const second = await reply(`@${leaver.learner.username} see lesson 2 too.`);
  assert.deepEqual(
    await queued(`discussion.reply_created:${second.id}:`, leaver.userId),
    [],
  );
  assert.deepEqual(
    await queued(`user.mentioned:reply:${second.id}:`, leaver.userId),
    [],
  );
});

interface Certificate {
  code: string;
  displayCode: string;
  status: "active" | "revoked";
}

/** The learner finishes every lesson, as the player reports it. */
async function finishAll(client: FlowClient, course: FlowCourse) {
  const response = await client.post(
    `/v1/learning-progress/${course.slug}/batch`,
    {
      items: course.lessons.map((lesson) => ({
        lessonId: lesson.id,
        progressPercent: 100,
      })),
      watchedSeconds: 30,
      timeZone: "Asia/Kolkata",
    },
  );
  assert.ok(response.status < 300, `progress answered ${response.status}`);
}

const claim = (client: FlowClient, course: FlowCourse) =>
  client.post<Certificate>(`/v1/certificates/courses/${course.slug}/claim`, {});

await test("a refunded learner cannot claim the certificate they had unlocked", async () => {
  ok(await admin.put("/v1/certificates/settings", { autoIssue: false }));
  const course = await paidCourse("none");
  const { client } = await signedUpLearner(flow, "certleaver");
  const order = await buy(client, course);
  await finishAll(client, course);
  ok(await client.patch("/v1/auth/me", { displayName: "Ravi Iyer" }));
  const status = ok<{ state: string }>(
    await client.get(`/v1/certificates/courses/${course.slug}`),
  );
  assert.equal(status.state, "unlocked");

  await refund(order);

  const refused = await claim(client, course);
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
  assert.equal(
    (refused.body.error as { code?: string } | undefined)?.code,
    "CERTIFICATE_NO_ACCESS",
  );
  assert.deepEqual(
    ok<{ items: Certificate[] }>(await client.get("/v1/certificates/mine"))
      .items,
    [],
  );
});

await test("a refund revokes the certificate already issued; the public check says so", async () => {
  ok(await admin.put("/v1/certificates/settings", { autoIssue: false }));
  const course = await paidCourse("none");
  const { client } = await signedUpLearner(flow, "certrevoked");
  const order = await buy(client, course);
  await finishAll(client, course);
  // A printable profile name (the default one has a number in it).
  ok(await client.patch("/v1/auth/me", { displayName: "Asha Rao" }));
  const certificate = ok<Certificate>(await claim(client, course), 201);
  const publicCheck = () =>
    flow
      .visitor()
      .get<{
        status: string;
        revokedOn: string | null;
      }>(`/v1/certificates/public/${certificate.displayCode}`)
      .then((response) =>
        ok<{ status: string; revokedOn: string | null }>(response),
      );
  assert.equal((await publicCheck()).status, "valid");

  await refund(order);

  const after = await publicCheck();
  assert.equal(after.status, "revoked");
  assert.ok(after.revokedOn);
  const mine = ok<{ items: Certificate[] }>(
    await client.get("/v1/certificates/mine"),
  ).items;
  assert.deepEqual(
    mine.map((item) => [item.code, item.status]),
    [[certificate.code, "revoked"]],
  );
  // The owner can no longer download it.
  assert.notEqual(
    (await client.get(`/v1/certificates/${certificate.code}/download`)).status,
    200,
  );
});

// Back to the default for the files that run after this one.
ok(await admin.put("/v1/certificates/settings", { autoIssue: true }));
await flow.close();
