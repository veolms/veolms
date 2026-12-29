/** Old messages go, the numbers for whoever watches, and the off switch. */
import "./setup/webhooks-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";
import { sql } from "kysely";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import {
  addEndpoint,
  clearWebhooks,
  noteSignUps,
  recordedEvents,
  startReceiver,
  until,
} from "./setup/flow-webhooks.ts";

const { config } = await import("../../src/config.ts");
const { webhookAddressCheck } =
  await import("../../src/modules/outgoing-webhooks/webhook-address.ts");
const { deleteOldEvents, getOutgoingWebhookGauge } =
  await import("../../src/modules/outgoing-webhooks/webhook-upkeep.repository.ts");
const { createWebhookWorker } =
  await import("../../src/modules/outgoing-webhooks/webhook-worker.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const { database } = flow;
const makeWorker = (options: { sends?: boolean; intervalSeconds?: number }) =>
  createWebhookWorker({
    database,
    logger: { info() {}, warn() {}, error() {} } as never,
    addressCheck: webhookAddressCheck(true),
    intervalSeconds: 5,
    ...options,
  });

test.beforeEach(() => clearWebhooks(database));
test.after(async () => {
  await clearWebhooks(database);
  await flow.close();
});

const count = async (
  table:
    | "outgoing_webhook_events"
    | "outgoing_webhook_deliveries"
    | "outgoing_webhook_attempts"
    | "outgoing_webhook_endpoints",
) =>
  Number(
    (
      await database
        .selectFrom(table)
        .select((eb) => eb.fn.countAll<number>().as("n"))
        .executeTakeFirstOrThrow()
    ).n,
  );

test("after 30 days messages, tries and deleted webhooks go; finished courses stay", async () => {
  const receiver = await startReceiver();
  const kept = await addEndpoint(database, { address: receiver.url });
  const deleted = await addEndpoint(database, { address: receiver.url });
  const old = await noteSignUps(database, [kept, deleted], 250);
  await makeWorker({}).runUntilIdle();
  await noteSignUps(database, [kept], 3);
  await makeWorker({}).runUntilIdle();
  await sql`
    update outgoing_webhook_events set occurred_at = now() - interval '31 days'
    where id = any(${old}::uuid[])
  `.execute(database);
  await sql`
    update outgoing_webhook_endpoints
    set deleted_at = now() - interval '31 days' where id = ${deleted}
  `.execute(database);
  const { userId } = await signedUpLearner(flow, "kept");
  const course = await createCourse(flow, {});
  await database
    .insertInto("course_completions")
    .values({
      user_id: userId,
      course_id: course.id,
      completed_at: new Date("2020-01-01"),
    })
    .execute();
  await database
    .deleteFrom("outgoing_webhook_events")
    .where("user_id", "=", userId)
    .execute();

  let batches = 1;
  while (await deleteOldEvents(database)) batches += 1;
  assert.equal(batches, 3, "in batches of 200");
  assert.equal(await count("outgoing_webhook_events"), 3);
  assert.ok((await count("outgoing_webhook_deliveries")) <= 3);
  assert.ok((await count("outgoing_webhook_attempts")) <= 3);
  assert.equal(await count("outgoing_webhook_endpoints"), 1);
  assert.ok(
    await database
      .selectFrom("course_completions")
      .select("user_id")
      .where("user_id", "=", userId)
      .executeTakeFirst(),
  );
  await receiver.close();
});

test("the numbers for the heartbeat", async () => {
  const empty = await getOutgoingWebhookGauge(database);
  assert.equal(empty.waiting, 0);
  assert.equal(empty.oldestDueSeconds, 0);
  const on = await addEndpoint(database);
  const off = await addEndpoint(database, { state: "off" });
  await addEndpoint(database, { state: "held" });
  await noteSignUps(database, [on, off], 2);
  await makeWorker({}).runUntilIdle();
  await sql`
    update outgoing_webhook_deliveries
    set next_try_at = now() - case endpoint_id
      when ${on} then interval '90 seconds' else interval '9 days' end
  `.execute(database);
  const gauge = await getOutgoingWebhookGauge(database);
  assert.equal(gauge.waiting, 4);
  assert.ok(gauge.oldestDueSeconds >= 90 && gauge.oldestDueSeconds < 120);
  assert.equal(gauge.failingWebhooks, 1);
  assert.equal(gauge.heldWebhooks, 1);
  assert.equal(typeof gauge.recordingErrors, "number");
});

test("switched off on the server: nothing recorded, nothing sent, old ones still go", async () => {
  const receiver = await startReceiver();
  const endpoint = await addEndpoint(database, { address: receiver.url });
  const [old] = await noteSignUps(database, [endpoint], 2);
  await sql`
    update outgoing_webhook_events
    set occurred_at = now() - interval '31 days' where id = ${old}
  `.execute(database);
  const settings = config as { OUTGOING_WEBHOOKS_ENABLED: boolean };
  settings.OUTGOING_WEBHOOKS_ENABLED = false;
  try {
    const { userId } = await signedUpLearner(flow, "switchedoff");
    assert.deepEqual(
      await recordedEvents(database, "user.registered", userId),
      [],
    );
    const sent = await admin.post(`/v1/webhook-endpoints/${endpoint}/test`, {
      type: "user.registered",
    });
    assert.equal(sent.status, 409);
    await makeWorker({ sends: false }).runUntilIdle();
  } finally {
    settings.OUTGOING_WEBHOOKS_ENABLED = true;
  }
  assert.equal(receiver.received.length, 0);
  assert.equal(await count("outgoing_webhook_events"), 1);
  await receiver.close();
});

test("started as the API does, it sends by itself every few seconds", async () => {
  const receiver = await startReceiver();
  const endpoint = await addEndpoint(database, { address: receiver.url });
  const worker = makeWorker({ intervalSeconds: 1 });
  worker.start();
  await noteSignUps(database, [endpoint], 1);
  await until(() => receiver.received.length === 1, "the first arrived");
  await noteSignUps(database, [endpoint], 1);
  await until(() => receiver.received.length === 2, "the next round came");
  await worker.stop();
  await noteSignUps(database, [endpoint], 1);
  await new Promise((resolve) => setTimeout(resolve, 1_500));
  assert.equal(receiver.received.length, 2, "stopped");
  await receiver.close();
});
