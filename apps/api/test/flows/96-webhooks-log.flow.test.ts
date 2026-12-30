/** Test messages, the log of what was sent, and sending again. */
import "./setup/webhooks-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ResendFailedWebhooksResult,
  WebhookDelivery,
  WebhookDeliveryList,
} from "@veolms/contracts";
import { sql } from "kysely";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import {
  addEndpoint,
  clearWebhooks,
  noteSignUps,
  startReceiver,
} from "./setup/flow-webhooks.ts";

const { webhookAddressCheck } =
  await import("../../src/modules/outgoing-webhooks/webhook-address.ts");
const { createWebhookWorker } =
  await import("../../src/modules/outgoing-webhooks/webhook-worker.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const { client: learner } = await signedUpLearner(flow, "webhooklog");
const { database } = flow;
const worker = createWebhookWorker({
  database,
  logger: { info() {}, warn() {}, error() {} } as never,
  addressCheck: webhookAddressCheck(true),
  intervalSeconds: 5,
});
const BASE = "/v1/webhook-endpoints";

/** The limit of 10 a minute is one test's subject, not the others'. */
const forgetRequests = () =>
  sql`delete from rate_limit_counters`.execute(database);

test.beforeEach(async () => {
  await clearWebhooks(database);
  await forgetRequests();
});
test.after(async () => {
  await clearWebhooks(database);
  await flow.close();
});

const list = async (endpoint: string, query = "") =>
  (
    await admin.get<WebhookDeliveryList>(
      `${BASE}/${endpoint}/deliveries${query}`,
    )
  ).body.data!;
const read = async (id: string) =>
  (await admin.get<WebhookDelivery>(`${BASE}/deliveries/${id}`)).body.data!;

/** Marks everything of a webhook as failed for good. */
const failAll = (endpoint: string) =>
  database
    .updateTable("outgoing_webhook_deliveries")
    .set({ status: "failed", tries: 8, finished_at: new Date() })
    .where("endpoint_id", "=", endpoint)
    .execute();

test("a test message goes out at once, also while off, and does not count as failing", async () => {
  const receiver = await startReceiver();
  const endpoint = await addEndpoint(database, {
    address: receiver.url,
    state: "off",
  });
  const good = await admin.post<WebhookDelivery>(`${BASE}/${endpoint}/test`, {
    type: "payment.completed",
  });
  assert.equal(good.status, 200, JSON.stringify(good.body));
  const sent = good.body.data!;
  assert.equal(sent.status, "delivered");
  assert.equal(sent.reason, "test");
  assert.equal(sent.attempts[0]!.responseStatus, 200);
  assert.equal(sent.attempts[0]!.responseText, "ok");
  assert.equal(sent.message, receiver.received[0]!.body);
  const message = JSON.parse(sent.message);
  assert.equal(message.test, true);
  assert.equal(message.type, "payment.completed");
  assert.equal(sent.eventId, receiver.received[0]!.headers["webhook-id"]);

  receiver.answer = (_, response) => {
    response.statusCode = 410;
    response.end("<b>gone</b>");
  };
  const bad = await admin.post<WebhookDelivery>(`${BASE}/${endpoint}/test`, {
    type: "user.registered",
  });
  assert.equal(bad.status, 200);
  assert.equal(bad.body.data!.failure, "status");
  assert.equal(bad.body.data!.attempts[0]!.responseText, "<b>gone</b>");
  const row = await database
    .selectFrom("outgoing_webhook_endpoints")
    .selectAll()
    .where("id", "=", endpoint)
    .executeTakeFirstOrThrow();
  assert.equal(row.state, "off");
  assert.equal(row.failures_in_a_row, 0);
  await worker.runUntilIdle();
  assert.equal(receiver.received.length, 2, "one try only");
  assert.equal((await list(endpoint)).deliveries.length, 2);
  await receiver.close();
});

test("the log: newest first, by page and by filter, with each try", async () => {
  const receiver = await startReceiver();
  const endpoint = await addEndpoint(database, { address: receiver.url });
  await noteSignUps(database, [endpoint], 25);
  await worker.runUntilIdle();
  const ids: string[] = [];
  let cursor: string | null = "";
  while (cursor !== null) {
    const page: WebhookDeliveryList = await list(
      endpoint,
      `?limit=10${cursor && `&cursor=${cursor}`}`,
    );
    ids.push(...page.deliveries.map((delivery) => delivery.id));
    cursor = page.nextCursor;
  }
  assert.equal(ids.length, 25);
  assert.equal(new Set(ids).size, 25, "nothing twice, nothing left out");
  assert.equal((await list(endpoint, "?status=failed")).deliveries.length, 0);
  assert.equal(
    (await list(endpoint, "?status=delivered&type=user.registered&limit=100"))
      .deliveries.length,
    25,
  );
  assert.equal(
    (await list(endpoint, "?type=payment.completed")).deliveries.length,
    0,
  );
  const one = await read(ids[0]!);
  assert.equal(one.attempts.length, 1);
  assert.equal(one.nextTryAt, null);
  assert.ok(receiver.received.some((item) => item.body === one.message));
  await receiver.close();
});

test("sent again: the same id and text, to the address of now; twice queues one", async () => {
  const receiver = await startReceiver();
  const endpoint = await addEndpoint(database, { address: receiver.url });
  await noteSignUps(database, [endpoint]);
  await worker.runUntilIdle();
  const [first] = (await list(endpoint)).deliveries;
  const moved = await startReceiver();
  await admin.patch(`${BASE}/${endpoint}`, { address: moved.url });
  const again = await Promise.all(
    [1, 2, 3].map(() =>
      admin.post<WebhookDelivery>(`${BASE}/deliveries/${first!.id}/resend`),
    ),
  );
  assert.deepEqual(
    again.map((answer) => answer.status),
    [200, 200, 200],
  );
  assert.equal(new Set(again.map((answer) => answer.body.data!.id)).size, 1);
  assert.equal(again[0]!.body.data!.reason, "resend");
  await worker.runUntilIdle();
  assert.equal(moved.received.length, 1);
  assert.equal(moved.received[0]!.body, receiver.received[0]!.body);
  assert.equal(moved.ids()[0], receiver.ids()[0]);
  await Promise.all([receiver.close(), moved.close()]);
});

test("all failed again: only of that period, only what still failed, not doubled", async () => {
  const receiver = await startReceiver((_, response) => {
    response.statusCode = 500;
    response.end();
  });
  const endpoint = await addEndpoint(database, { address: receiver.url });
  await noteSignUps(database, [endpoint], 4);
  await worker.runUntilIdle();
  await failAll(endpoint);
  const [oldest] = (await list(endpoint)).deliveries;
  await sql`
    update outgoing_webhook_deliveries
    set created_at = now() - interval '10 days' where id = ${oldest!.id}
  `.execute(database);
  const lastWeek = {
    from: new Date(Date.now() - 7 * 86_400_000).toISOString(),
    to: new Date().toISOString(),
  };
  const again = () =>
    admin.post<ResendFailedWebhooksResult>(
      `${BASE}/${endpoint}/resend-failed`,
      lastWeek,
    );
  const presses = await Promise.all([again(), again()]);
  assert.deepEqual(
    presses.map((press) => press.body.data!.queued).sort(),
    [0, 3],
  );
  receiver.answer = (_, response) => response.end("ok");
  receiver.received.length = 0;
  await admin.post(`${BASE}/${endpoint}/turn-on`, { waiting: "send" });
  await worker.runUntilIdle();
  assert.equal(receiver.received.length, 3);
  assert.equal((await again()).body.data!.queued, 0);
  const now = await admin.get<{ failedCount: number }>(`${BASE}/${endpoint}`);
  assert.equal(now.body.data!.failedCount, 1, "the one of 10 days ago");
  await receiver.close();
});

test("only for those who manage webhooks; a deleted webhook's log is closed", async () => {
  const receiver = await startReceiver();
  const endpoint = await addEndpoint(database, { address: receiver.url });
  await noteSignUps(database, [endpoint]);
  await worker.runUntilIdle();
  const { id } = (await list(endpoint)).deliveries[0]!;
  const period = {
    from: new Date(0).toISOString(),
    to: new Date().toISOString(),
  };
  for (const [client, status] of [
    [learner, 403],
    [flow.visitor(), 401],
  ] as const) {
    const answers = [
      await client.get(`${BASE}/${endpoint}/deliveries`),
      await client.get(`${BASE}/deliveries/${id}`),
      await client.post(`${BASE}/${endpoint}/test`, {
        type: "user.registered",
      }),
      await client.post(`${BASE}/deliveries/${id}/resend`),
      await client.post(`${BASE}/${endpoint}/resend-failed`, period),
    ];
    assert.deepEqual(
      answers.map((answer) => answer.status),
      answers.map(() => status),
    );
  }
  assert.equal(receiver.received.length, 1);
  await admin.delete(`${BASE}/${endpoint}`);
  assert.equal((await admin.get(`${BASE}/${endpoint}/deliveries`)).status, 404);
  assert.equal((await admin.get(`${BASE}/deliveries/${id}`)).status, 404);
  assert.equal(
    (await admin.post(`${BASE}/deliveries/${id}/resend`)).status,
    404,
  );
  await receiver.close();
});

test("no more than 10 tests a minute", async () => {
  const endpoint = await addEndpoint(database, { state: "off" });
  const send = () =>
    admin.post(`${BASE}/${endpoint}/test`, { type: "user.registered" });
  const statuses: number[] = [];
  for (let n = 0; n < 11; n += 1) statuses.push((await send()).status);
  assert.deepEqual(statuses, [...Array.from({ length: 10 }, () => 200), 429]);
});
