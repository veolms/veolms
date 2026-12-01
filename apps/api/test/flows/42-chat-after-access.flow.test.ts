/**
 * What chat still gives someone who may no longer read a group: nothing.
 * Their starred messages from it are not listed (and come back when they are
 * let back in), a helper who left is no helper, and being muted does not put
 * an outsider's open app into the group. A helper also never learns who
 * reported a message, nor handles reports about themselves.
 */
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import { sql } from "kysely";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, type FlowCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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

function refused(
  response: { status: number; body: { error?: { code?: string } } },
  status: number,
  code: string,
) {
  assert.equal(response.status, status, JSON.stringify(response.body.error));
  assert.equal(response.body.error?.code, code);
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
  assert.ok(started.gateway);
  ok(
    await client.post("/v1/payments/verify", {
      orderId: started.order.id,
      gatewayOrderId: started.gateway.gatewayOrderId,
      ...flow.gateway.pay(started.gateway.gatewayOrderId),
    }),
  );
  return started.order.id;
}

async function refund(orderId: string) {
  ok(await admin.post("/v1/refunds", { orderId }));
  // "May read this course" is kept for 30 s.
  clearAllCaches();
}

/** A paid course whose group everyone in it may write in. */
async function groupOf(course: FlowCourse) {
  const roomId = ok<{ room: { id: string } }>(
    await admin.post(`/v1/chat/courses/${course.id}/room`),
  ).room.id;
  ok(
    await admin.patch(`/v1/chat/rooms/${roomId}/settings`, {
      postingPolicy: "everyone",
    }),
  );
  return roomId;
}

async function send(client: FlowClient, roomId: string, body: string) {
  return ok<{ message: { id: string; seq: number } }>(
    await client.post(`/v1/chat/rooms/${roomId}/messages`, {
      clientId: crypto.randomUUID(),
      body,
    }),
    201,
  ).message;
}

async function starredBodies(client: FlowClient) {
  return ok<{ messages: Array<{ body: string }> }>(
    await client.get("/v1/chat/stars"),
  ).messages.map((message) => message.body);
}

const course = await createCourse(flow, { price: 999 });
const roomId = await groupOf(course);

await test("starred messages are listed only from groups the learner may read now", async () => {
  const kept = await createCourse(flow, { price: 999 });
  const keptRoom = await groupOf(kept);
  const { client, userId } = await signedUpLearner(flow, "starleaver");
  const order = await buy(client, course);
  await buy(client, kept);

  const secret = await send(admin, roomId, "The group's own words");
  const open = await send(admin, keptRoom, "From the group they keep");
  for (const [room, message] of [
    [roomId, secret],
    [keptRoom, open],
  ] as const) {
    ok(await client.put(`/v1/chat/rooms/${room}/messages/${message.seq}/star`));
  }
  assert.deepEqual(await starredBodies(client), [
    "From the group they keep",
    "The group's own words",
  ]);

  // Banned from the group: its stars are gone, then back with the group.
  const ban = ok<{ restriction: { id: string } }>(
    await admin.post("/v1/chat/restrictions", {
      userId,
      roomId,
      type: "ban",
      reason: "spam",
    }),
    201,
  ).restriction;
  assert.deepEqual(await starredBodies(client), ["From the group they keep"]);
  ok(await admin.delete(`/v1/chat/restrictions/${ban.id}`));
  assert.equal((await starredBodies(client)).length, 2);

  // Refunded: the group refuses them, and so does the list, edits included.
  await refund(order);
  refused(
    await client.get(`/v1/chat/rooms/${roomId}/messages`),
    403,
    "CHAT_NO_ACCESS",
  );
  ok(
    await admin.patch(`/v1/chat/rooms/${roomId}/messages/${secret.seq}`, {
      body: "Edited after they left",
    }),
  );
  assert.deepEqual(await starredBodies(client), ["From the group they keep"]);

  // The star itself is kept: buying the course again brings it back.
  await buy(client, course);
  clearAllCaches();
  assert.deepEqual(await starredBodies(client), [
    "From the group they keep",
    "Edited after they left",
  ]);
});

await test("one person stars so many messages, no more", async () => {
  const { client, userId } = await signedUpLearner(flow, "starmany");
  await buy(client, course);
  const first = await send(admin, roomId, "One more to star");
  // 2,000 copies of it, all starred.
  await sql`
    insert into chat_messages
    select (jsonb_populate_record(m, jsonb_build_object(
      'id', gen_random_uuid(), 'client_id', gen_random_uuid(),
      'seq', 1000000 + i, 'event_seq', 1000000 + i
    ))).*
    from chat_messages as m, generate_series(1, 2000) as i
    where m.id = ${first.id}
  `.execute(flow.database);
  await sql`
    insert into chat_stars (user_id, room_id, seq)
    select ${userId}, room_id, seq from chat_messages
    where room_id = ${roomId} and seq > 1000000
  `.execute(flow.database);
  refused(
    await client.put(`/v1/chat/rooms/${roomId}/messages/${first.seq}/star`),
    400,
    "CHAT_TOO_MANY_STARS",
  );
  // Starring one of them again changes nothing; unstarring makes room.
  const starred = `/v1/chat/rooms/${roomId}/messages/1000001/star`;
  ok(await client.put(starred));
  ok(await client.delete(starred));
  ok(await client.put(`/v1/chat/rooms/${roomId}/messages/${first.seq}/star`));
  assert.equal((await starredBodies(client)).length, 200);
  await sql`
    delete from chat_messages where room_id = ${roomId} and seq > 1000000
  `.execute(flow.database);
});

interface Report {
  id: string;
  seq: number;
  reporter: { id: string } | null;
  reportedUser: { id: string } | null;
}

async function reportsSeenBy(client: FlowClient) {
  return ok<{ reports: Report[] }>(
    await client.get(`/v1/chat/reports?roomId=${roomId}&status=open`),
  ).reports;
}

await test("a helper does not learn who reported, nor handle reports about themselves", async () => {
  const helper = await signedUpLearner(flow, "chathelper");
  const reporter = await signedUpLearner(flow, "chatreporter");
  const other = await signedUpLearner(flow, "chatother");
  const helperOrder = await buy(helper.client, course);
  await buy(reporter.client, course);
  await buy(other.client, course);
  for (const person of [helper, reporter, other]) {
    ok(await person.client.get("/v1/chat/rooms"));
  }
  ok(await admin.put(`/v1/chat/rooms/${roomId}/helpers/${helper.userId}`));

  async function reported(client: FlowClient, body: string) {
    const message = await send(client, roomId, body);
    ok(
      await reporter.client.post(
        `/v1/chat/rooms/${roomId}/messages/${message.seq}/report`,
        { reason: "harassment", details: "Please look" },
      ),
      201,
    );
    return message.seq;
  }
  const aboutHelper = await reported(helper.client, "Rude, from the helper");
  const aboutOther = await reported(other.client, "Rude, from a learner");

  // The helper sees the other learner's report, without the reporter.
  const seen = await reportsSeenBy(helper.client);
  assert.deepEqual(
    seen.map((report) => report.seq),
    [aboutOther],
  );
  assert.equal(seen[0]!.reporter, null);

  // Staff see both, with the reporter.
  const all = await reportsSeenBy(admin);
  const mine = all.find((report) => report.seq === aboutHelper)!;
  const theirs = all.find((report) => report.seq === aboutOther)!;
  assert.equal(mine.reporter?.id, reporter.userId);
  assert.equal(theirs.reporter?.id, reporter.userId);

  refused(
    await helper.client.patch(`/v1/chat/reports/${mine.id}`, {
      status: "dismissed",
    }),
    400,
    "CHAT_SELF",
  );
  assert.ok(
    (await reportsSeenBy(admin)).some((report) => report.id === mine.id),
    "the report about the helper is still open",
  );
  // The helper's work itself is unchanged.
  ok(
    await helper.client.patch(`/v1/chat/reports/${theirs.id}`, {
      status: "actioned",
    }),
  );

  // Refunded, the helper is no helper: no reports, log or handling.
  const later = await reported(other.client, "Rude again");
  await refund(helperOrder);
  refused(
    await helper.client.get(`/v1/chat/reports?roomId=${roomId}`),
    403,
    "CHAT_NOT_ADMIN",
  );
  refused(
    await helper.client.get(`/v1/chat/moderation-log?roomId=${roomId}`),
    403,
    "CHAT_NOT_ADMIN",
  );
  const open = (await reportsSeenBy(admin)).find((r) => r.seq === later)!;
  refused(
    await helper.client.patch(`/v1/chat/reports/${open.id}`, {
      status: "dismissed",
    }),
    403,
    "CHAT_NOT_ADMIN",
  );
});

await test("muting someone outside the course does not put them in its group", async () => {
  await flow.app.listen({ port: 0, host: "127.0.0.1" });
  const outsider = await signedUpLearner(flow, "chatoutsider");
  const { port } = flow.app.server.address() as AddressInfo;
  const received: string[] = [];
  const request = http.get({
    host: "127.0.0.1",
    port,
    path: "/v1/chat/stream",
    headers: {
      cookie: [...outsider.client.cookies]
        .map(([name, value]) => `${name}=${value}`)
        .join("; "),
    },
  });
  const response = await new Promise<http.IncomingMessage>(
    (resolve, reject) => {
      request.on("response", resolve);
      request.on("error", reject);
    },
  );
  response.setEncoding("utf8");
  response.on("data", (chunk: string) => received.push(chunk));
  const text = () => received.join("");
  for (let i = 0; i < 80 && !text().includes("event: ready"); i += 1) {
    await sleep(100);
  }
  // The LISTEN connection opens with the first stream: give it a moment.
  await sleep(1_000);

  ok(
    await admin.post("/v1/chat/restrictions", {
      userId: outsider.userId,
      roomId,
      type: "mute",
      durationMinutes: 1,
      reason: "spam",
    }),
    201,
  );
  await send(admin, roomId, "For the people in this course");
  await sleep(1_500);
  assert.equal(text().includes("chat.room_added"), false);
  assert.equal(text().includes("For the people in this course"), false);
  request.destroy();
});

await flow.close();
