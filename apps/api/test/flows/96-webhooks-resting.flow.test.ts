/**
 * A receiver that is down: its webhook rests and tries now and then, is held
 * after days or when nobody listens any more, and loses nothing meanwhile.
 */
import "./setup/webhooks-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import {
  addEndpoint,
  clearWebhooks,
  noteSignUps,
  passTime,
  recordedEvents,
  startReceiver,
} from "./setup/flow-webhooks.ts";

const { webhookAddressCheck } =
  await import("../../src/modules/outgoing-webhooks/webhook-address.ts");
const { createWebhookWorker } =
  await import("../../src/modules/outgoing-webhooks/webhook-worker.ts");
const { createNotificationIntents } =
  await import("../../src/modules/notifications/notifications.handlers.ts");
const { renderNotificationTemplate } =
  await import("../../src/modules/notifications/notifications.templates.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const { database } = flow;
const quiet = { info() {}, warn() {}, error() {} } as never;
const worker = createWebhookWorker({
  database,
  logger: quiet,
  addressCheck: webhookAddressCheck(true),
  intervalSeconds: 5,
});

const clearNotices = () =>
  database
    .deleteFrom("outbox_events")
    .where("event_type", "=", "webhook.held")
    .execute();
test.beforeEach(async () => {
  await clearWebhooks(database);
  await clearNotices();
});
test.after(async () => {
  await clearWebhooks(database);
  await clearNotices();
  await flow.close();
});

const deliveries = () =>
  database
    .selectFrom("outgoing_webhook_deliveries")
    .selectAll()
    .orderBy("created_at")
    .execute();
const readEndpoint = (id: string) =>
  database
    .selectFrom("outgoing_webhook_endpoints")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
const notices = () =>
  database
    .selectFrom("outbox_events")
    .selectAll()
    .where("event_type", "=", "webhook.held")
    .execute();
const minutesUntil = (date: Date | null) =>
  Math.round((date!.getTime() - Date.now()) / 60_000);

test("down for days, then back: rests, uses up no tries, and everything arrives", async () => {
  const receiver = await startReceiver((_, response) => {
    response.statusCode = 503;
    response.end();
  });
  const endpoint = await addEndpoint(database, { address: receiver.url });
  await noteSignUps(database, [endpoint], 20);
  await worker.runUntilIdle();
  assert.equal(receiver.received.length, 5, "after 5 failures it rests");
  assert.equal(minutesUntil((await readEndpoint(endpoint)).resting_until), 1);
  await worker.runUntilIdle();
  assert.equal(receiver.received.length, 5);

  // One trial after each rest, each with another message.
  for (const [index, minutes] of [2, 5, 15, 30, 30, 30].entries()) {
    await passTime(database, 31 * 60);
    await worker.runUntilIdle();
    assert.equal(receiver.received.length, 6 + index);
    assert.equal(
      minutesUntil((await readEndpoint(endpoint)).resting_until),
      minutes,
    );
  }
  assert.equal(new Set(receiver.ids()).size, 11);
  const first = new Map(
    receiver.received.map((item) => [item.headers["webhook-id"], item.body]),
  );
  // Three days of trials later:
  for (let trial = 0; trial < 30; trial += 1) {
    await passTime(database, 2.4 * 3600);
    await worker.runUntilIdle();
  }
  assert.equal((await readEndpoint(endpoint)).state, "on");
  assert.ok((await deliveries()).every((row) => row.tries <= 1));

  receiver.received.length = 0;
  receiver.answer = (_, response) => response.end("ok");
  await passTime(database, 31 * 60);
  await worker.runUntilIdle();
  assert.equal(new Set(receiver.ids()).size, 20);
  assert.equal(receiver.received.length, 20);
  for (const item of receiver.received) {
    const before = first.get(item.headers["webhook-id"]);
    assert.ok(before === undefined || before === item.body);
  }
  const healthy = await readEndpoint(endpoint);
  assert.equal(healthy.rest_step, 0);
  assert.equal(healthy.resting_until, null);
  assert.equal(healthy.failing_since, null);
  await receiver.close();
});

test("one message the receiver cannot take does not hold up the others", async () => {
  const receiver = await startReceiver();
  const endpoint = await addEndpoint(database, { address: receiver.url });
  const [bad] = await noteSignUps(database, [endpoint]);
  const badId = `evt_${bad!.replaceAll("-", "")}`;
  receiver.answer = (message, response) => {
    response.statusCode = message.headers["webhook-id"] === badId ? 400 : 200;
    response.end();
  };
  for (let round = 0; round < 5; round += 1) {
    await worker.runUntilIdle();
    await passTime(database, 7 * 3600);
  }
  assert.ok((await readEndpoint(endpoint)).rest_step > 0);
  await noteSignUps(database, [endpoint], 10);
  await worker.runUntilIdle();
  const rows = await deliveries();
  assert.equal(rows.filter((row) => row.status === "delivered").length, 10);
  assert.equal((await readEndpoint(endpoint)).rest_step, 0);
  await receiver.close();
});

test("429 with Retry-After: the rest is at least that long", async () => {
  const receiver = await startReceiver((_, response) => {
    response.writeHead(429, { "retry-after": "3600" }).end();
  });
  const endpoint = await addEndpoint(database, { address: receiver.url });
  await noteSignUps(database, [endpoint], 6);
  await worker.runUntilIdle();
  assert.equal(minutesUntil((await readEndpoint(endpoint)).resting_until), 60);
  await receiver.close();
});

test("5 days failing: held, told once, still collecting; then send or skip", async () => {
  for (const waiting of ["send", "skip"] as const) {
    await clearWebhooks(database);
    await clearNotices();
    const receiver = await startReceiver((_, response) => {
      response.statusCode = 500;
      response.end();
    });
    const endpoint = await addEndpoint(database, { address: receiver.url });
    await noteSignUps(database, [endpoint], 8);
    await worker.runUntilIdle();
    for (let day = 0; day < 6; day += 1) {
      await passTime(database, 24 * 3600);
      await worker.runUntilIdle();
    }
    const held = await readEndpoint(endpoint);
    assert.equal(held.state, "held");
    assert.equal(held.hold_reason, "failing");
    const sent = receiver.received.length;

    const { userId } = await signedUpLearner(flow, `held${waiting}`);
    const [event] = await recordedEvents(database, "user.registered", userId);
    assert.deepEqual(event!.endpoint_ids, [endpoint], "still collecting");
    await passTime(database, 24 * 3600);
    await worker.runUntilIdle();
    assert.equal(receiver.received.length, sent, "but not sending");
    assert.equal((await notices()).length, 1, "told once");

    receiver.received.length = 0;
    receiver.answer = (_, response) => response.end("ok");
    await admin.post(`/v1/webhook-endpoints/${endpoint}/turn-on`, { waiting });
    await worker.runUntilIdle();
    assert.equal(receiver.received.length, waiting === "send" ? 9 : 0);
    await receiver.close();
  }
});

test("410: held at once, and the message keeps its tries", async () => {
  const receiver = await startReceiver((_, response) => {
    response.statusCode = 410;
    response.end();
  });
  const endpoint = await addEndpoint(database, { address: receiver.url });
  await noteSignUps(database, [endpoint], 7);
  await worker.runUntilIdle();
  assert.ok(receiver.received.length <= 5);
  const held = await readEndpoint(endpoint);
  assert.equal(held.state, "held");
  assert.equal(held.hold_reason, "gone");
  for (const row of await deliveries()) {
    assert.equal(row.status, "waiting");
    assert.equal(row.tries, 0);
  }
  assert.equal((await notices()).length, 1);
  await receiver.close();
});

test("a secret that cannot be read: only that webhook is held", async () => {
  const receiver = await startReceiver();
  const broken = await addEndpoint(database, { address: receiver.url });
  const fine = await addEndpoint(database, { address: receiver.url });
  await database
    .updateTable("outgoing_webhook_endpoints")
    .set({ secret_encrypted: "from another key" })
    .where("id", "=", broken)
    .execute();
  await noteSignUps(database, [broken, fine], 3);
  await worker.runUntilIdle();
  assert.equal(receiver.received.length, 3);
  assert.equal((await readEndpoint(broken)).hold_reason, "secret_unreadable");
  assert.equal((await readEndpoint(fine)).state, "on");
  assert.equal((await notices()).length, 1);

  // Renewed and turned on, what waited is sent.
  const path = `/v1/webhook-endpoints/${broken}`;
  await admin.post(`${path}/renew-secret`);
  await admin.post(`${path}/turn-on`, { waiting: "send" });
  await worker.runUntilIdle();
  assert.equal(receiver.received.length, 6);
  await receiver.close();
});

test("the notice goes to those who look after webhooks, in the app and by email", async () => {
  const intents = await createNotificationIntents(
    "webhook.held",
    {
      webhookId: crypto.randomUUID(),
      name: "Zapier",
      host: "hooks.zapier.com",
      reason: "gone",
    },
    {
      listActiveCourseRecipientUserIds: async () => [],
      listPermissionHolderUserIds: async (permission: string) =>
        permission === "webhook.manage" ? ["one", "two"] : [],
    } as never,
  );
  assert.deepEqual(
    intents.map((intent) => intent.recipientUserId),
    ["one", "two"],
  );
  assert.deepEqual([...intents[0]!.channels].sort(), ["email", "in_app"]);
  const { templateKey, templateData, deepLink } = intents[0]!;
  const brand = { name: "Test", logoUrl: null } as never;
  const { inApp, email } = renderNotificationTemplate(
    templateKey,
    templateData,
    deepLink ?? null,
    brand,
  );
  assert.equal(inApp.title, 'Webhook "Zapier" stopped');
  assert.match(inApp.body, /hooks\.zapier\.com.*no longer in use/u);
  assert.equal(email.subject, inApp.title);
});
