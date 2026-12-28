/**
 * Sending: signed and true to the event, once by many processes, and never
 * lost when a process dies, is late or is asked to stop.
 */
import "./setup/webhooks-env.ts";

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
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
  startReceiver,
  until,
} from "./setup/flow-webhooks.ts";

const { webhookAddressCheck } =
  await import("../../src/modules/outgoing-webhooks/webhook-address.ts");
const { publicEventId } =
  await import("../../src/modules/outgoing-webhooks/webhook-messages.ts");
const { claimDeliveries, saveAnswer } =
  await import("../../src/modules/outgoing-webhooks/webhook-queue.repository.ts");
const { createWebhookSecret, signatureHeaders } =
  await import("../../src/modules/outgoing-webhooks/webhook-signature.ts");
const { createWebhookWorker } =
  await import("../../src/modules/outgoing-webhooks/webhook-worker.ts");
const { prepareWebhookEvents } =
  await import("../../src/modules/outgoing-webhooks/webhook-prepare.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const { database } = flow;
const lines: string[] = [];
const keep = (...args: unknown[]) => lines.push(JSON.stringify(args));
const logger = { info: keep, error: keep, warn: keep } as never;
const makeWorker = () =>
  createWebhookWorker({
    database,
    logger,
    addressCheck: webhookAddressCheck(true),
    intervalSeconds: 5,
  });

test.beforeEach(() => clearWebhooks(database));
test.after(async () => {
  await clearWebhooks(database);
  await flow.close();
});

const deliveries = () =>
  database
    .selectFrom("outgoing_webhook_deliveries")
    .selectAll()
    .orderBy("created_at")
    .execute();
const attempts = () =>
  database
    .selectFrom("outgoing_webhook_attempts")
    .selectAll()
    .orderBy("started_at")
    .execute();
const tally = (values: string[]) => {
  const counts: Record<string, number> = {};
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
};

test("a message arrives signed, with its headers, and nothing secret is logged", async () => {
  const receiver = await startReceiver();
  const secret = createWebhookSecret();
  const endpoint = await addEndpoint(database, {
    address: `${receiver.url}/very-secret-path`,
    secret,
  });
  const [eventId] = await noteSignUps(database, [endpoint]);
  lines.length = 0;
  await makeWorker().runUntilIdle();

  const [message, ...more] = receiver.received;
  assert.equal(more.length, 0);
  const { headers, body } = message!;
  assert.equal(headers["webhook-id"], publicEventId(eventId!));
  assert.equal(headers["x-veolms-event"], "user.registered");
  assert.equal(headers["user-agent"], "VeoLMS-Webhooks/1.0");
  assert.equal(
    headers["webhook-signature"],
    signatureHeaders({
      id: publicEventId(eventId!),
      sentAt: new Date(Number(headers["webhook-timestamp"]) * 1000),
      body,
      secrets: [secret],
    })["webhook-signature"],
  );
  assert.equal(JSON.parse(body).id, headers["webhook-id"]);
  const [delivery] = await deliveries();
  assert.equal(delivery!.status, "delivered");
  assert.equal((await attempts())[0]!.response_text, "ok");

  const log = lines.join("\n");
  assert.ok(log.includes(delivery!.id));
  for (const hidden of ["very-secret-path", "whsec_", body, "v1,"])
    assert.ok(!log.includes(hidden), hidden);
  await receiver.close();
});

test("a failed message is tried again with the same id and text, 8 times in all", async () => {
  const receiver = await startReceiver((_, response) => {
    response.statusCode = 400;
    response.end("no");
  });
  const other = await startReceiver();
  const endpoint = await addEndpoint(database, { address: receiver.url });
  await noteSignUps(database, [endpoint]);
  const worker = makeWorker();
  for (let day = 0; day < 10; day += 1) {
    await worker.runUntilIdle();
    await database
      .updateTable("outgoing_webhook_endpoints")
      // This test is about one message, not about the webhook's health.
      .set({ failures_in_a_row: 0, failing_since: null })
      .execute();
    await passTime(database, 30 * 3600);
  }
  assert.equal(receiver.received.length, 8);
  assert.equal(new Set(receiver.ids()).size, 1);
  assert.equal(new Set(receiver.received.map((item) => item.body)).size, 1);
  const [delivery] = await deliveries();
  assert.equal(delivery!.status, "failed");
  assert.equal(delivery!.tries, 8);
  assert.ok(delivery!.finished_at);
  assert.equal((await attempts()).length, 8);
  await receiver.close();
  await other.close();
});

test("a name changed after the first try: the next one says the same", async () => {
  const receiver = await startReceiver((_, response) =>
    response.writeHead(500).end(),
  );
  await addEndpoint(database, {
    address: receiver.url,
    eventTypes: ["user.registered"],
  });
  const learner = await signedUpLearner(flow, "renamed");
  await makeWorker().runUntilIdle();
  await database
    .updateTable("users")
    .set({ display_name: "Someone Else" })
    .where("id", "=", learner.userId)
    .execute();
  await passTime(database, 120);
  await makeWorker().runUntilIdle();
  const [first, second] = receiver.received;
  assert.ok(first!.body.includes(learner.userId));
  assert.equal(second!.body, first!.body);
  assert.ok(!second!.body.includes("Someone Else"));
  await receiver.close();
});

test("the next try waits as long as the receiver asks", async () => {
  const receiver = await startReceiver((_, response) => {
    response.writeHead(429, { "retry-after": "7200" }).end();
  });
  const endpoint = await addEndpoint(database, { address: receiver.url });
  await noteSignUps(database, [endpoint]);
  await makeWorker().runUntilIdle();
  const [delivery] = await deliveries();
  const wait = (delivery!.next_try_at.getTime() - Date.now()) / 1000;
  assert.ok(wait > 7100 && wait <= 7200, String(wait));
  await receiver.close();
});

function workerProcess(env: Record<string, string> = {}) {
  return spawn(
    process.execPath,
    [
      fileURLToPath(
        new URL("./setup/webhook-worker-process.ts", import.meta.url),
      ),
    ],
    { env: { ...process.env, ...env }, stdio: ["ignore", "ignore", "inherit"] },
  );
}
const exited = (child: ReturnType<typeof workerProcess>) =>
  child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve()
    : new Promise((resolve) => child.once("exit", resolve));

test("several processes at once: each message is sent once", async () => {
  const receivers = await Promise.all([startReceiver(), startReceiver()]);
  const endpoints = await Promise.all(
    receivers.map((receiver) =>
      addEndpoint(database, { address: receiver.url }),
    ),
  );
  await noteSignUps(database, endpoints, 40);
  const processes = [workerProcess(), workerProcess()];
  const workers = [makeWorker(), makeWorker()];
  await Promise.all([
    ...workers.map((worker) => worker.runUntilIdle()),
    ...processes.map(exited),
  ]);
  for (const receiver of receivers) {
    assert.equal(receiver.received.length, 40);
    assert.equal(new Set(receiver.ids()).size, 40);
    await receiver.close();
  }
  assert.deepEqual(tally((await deliveries()).map((row) => row.status)), {
    delivered: 80,
  });
});

test("killed before sending: sent by another process", async () => {
  const receiver = await startReceiver();
  const endpoint = await addEndpoint(database, {
    // By name, so that the process hangs in the lookup.
    address: receiver.url.replace("127.0.0.1", "localhost"),
  });
  await noteSignUps(database, [endpoint]);
  const child = workerProcess({ HANG_LOOKUP: "1" });
  await until(
    async () => (await deliveries())[0]?.status === "sending",
    "the process claimed the message",
  );
  child.kill("SIGKILL");
  await exited(child);
  await makeWorker().runUntilIdle();
  assert.equal(receiver.received.length, 0, "not while its claim stands");
  await passTime(database, 61);
  await makeWorker().runUntilIdle();
  assert.equal(receiver.received.length, 1);
  const [delivery] = await deliveries();
  assert.equal(delivery!.status, "delivered");
  await receiver.close();
});

test("killed after sending, before saving: sent again with the same id", async () => {
  const receiver = await startReceiver();
  const endpoint = await addEndpoint(database, { address: receiver.url });
  await noteSignUps(database, [endpoint]);
  const child = workerProcess();
  receiver.answer = (_, response) => {
    child.kill("SIGKILL");
    void exited(child).then(() => response.end("ok"));
  };
  await until(() => receiver.received.length === 1, "it was sent");
  await exited(child);
  receiver.answer = (_, response) => response.end("ok");
  await passTime(database, 61);
  await makeWorker().runUntilIdle();
  assert.equal(receiver.received.length, 2);
  assert.equal(new Set(receiver.ids()).size, 1);
  assert.equal(receiver.received[0]!.body, receiver.received[1]!.body);
  await receiver.close();
});

test("a late process saves after its claim ran out: nothing changes", async () => {
  const endpoint = await addEndpoint(database);
  await noteSignUps(database, [endpoint]);
  await prepareWebhookEvents(database, logger);
  const { endpoint: claimed, deliveries: first } = (await claimDeliveries(
    database,
    10,
  ))!;
  const slow = first[0]!;
  await passTime(database, 61);
  const quick = (await claimDeliveries(database, 10))!.deliveries[0]!;
  assert.equal(quick.id, slow.id);
  const answer = {
    startedAt: new Date(),
    durationMs: 1,
    text: null,
    retryAfterSeconds: 0,
  };
  const failed = { ...answer, status: 500, failure: "status" as const };
  const delivered = { ...answer, status: 200, failure: null };
  assert.equal(await saveAnswer(database, claimed, slow, failed, true), false);
  assert.equal((await deliveries())[0]!.status, "sending");
  assert.deepEqual(await attempts(), []);
  assert.equal(
    await saveAnswer(database, claimed, quick, delivered, true),
    true,
  );
  assert.equal(await saveAnswer(database, claimed, slow, failed, true), false);
  assert.equal((await deliveries())[0]!.status, "delivered");
});

test("asked to stop while sending: stops in time and the message is not lost", async () => {
  const receiver = await startReceiver(() => undefined);
  const endpoint = await addEndpoint(database, { address: receiver.url });
  await noteSignUps(database, [endpoint], 3);
  const worker = makeWorker();
  void worker.runUntilIdle();
  await until(() => receiver.received.length === 3, "all are on their way");
  const start = Date.now();
  await worker.stop();
  assert.ok(Date.now() - start < 5_000, `${Date.now() - start} ms`);
  for (const row of await deliveries()) {
    assert.equal(row.status, "waiting");
    assert.equal(row.tries, 0);
  }
  receiver.answer = (_, response) => response.end("ok");
  await makeWorker().runUntilIdle();
  assert.deepEqual(tally((await deliveries()).map((row) => row.status)), {
    delivered: 3,
  });
  await receiver.close();
});

test("one receiver hangs, four are healthy: the four are not delayed", async () => {
  const hanging = await startReceiver(() => undefined);
  const healthy = await Promise.all([1, 2, 3, 4].map(() => startReceiver()));
  const endpoints = [
    await addEndpoint(database, { address: hanging.url }),
    ...(await Promise.all(
      healthy.map((receiver) =>
        addEndpoint(database, { address: receiver.url }),
      ),
    )),
  ];
  await noteSignUps(database, endpoints, 30);
  const worker = makeWorker();
  const start = Date.now();
  void worker.runUntilIdle();
  await until(
    () => healthy.every((receiver) => receiver.received.length === 30),
    "the healthy ones have everything",
    12_000,
  );
  assert.ok(
    Date.now() - start < 12_000,
    "well before the hanging one is given up",
  );
  assert.ok(hanging.received.length <= 5, "no more than 5 at once");
  await worker.stop();
  await Promise.all([hanging, ...healthy].map((receiver) => receiver.close()));
});

test("the old address says gone after a new one was set: the new one gets the message", async () => {
  const fresh = await startReceiver();
  const stale = await startReceiver();
  const endpoint = await addEndpoint(database, { address: stale.url });
  stale.answer = async (_, response) => {
    const changed = await admin.patch(`/v1/webhook-endpoints/${endpoint}`, {
      address: fresh.url,
    });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    response.writeHead(410).end();
  };
  await noteSignUps(database, [endpoint]);
  await makeWorker().runUntilIdle();
  assert.equal(stale.received.length, 1);
  assert.deepEqual(fresh.ids(), stale.ids());
  const [message] = await deliveries();
  assert.equal(message!.status, "delivered");
  assert.equal(message!.tries, 0);
  const row = await database
    .selectFrom("outgoing_webhook_endpoints")
    .select(["state", "failures_in_a_row"])
    .where("id", "=", endpoint)
    .executeTakeFirstOrThrow();
  assert.deepEqual(row, { state: "on", failures_in_a_row: 0 });
  await Promise.all([fresh.close(), stale.close()]);
});

test("requests that wait for a database connection go first, but not for ever", async () => {
  const receiver = await startReceiver();
  const endpoint = await addEndpoint(database, { address: receiver.url });
  await noteSignUps(database, [endpoint]);
  let isBusy = true;
  const round = createWebhookWorker({
    database,
    logger,
    addressCheck: webhookAddressCheck(true),
    intervalSeconds: 5,
    isBusy: () => isBusy,
  }).runUntilIdle();
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.deepEqual(await deliveries(), [], "nothing was touched meanwhile");
  isBusy = false;
  await round;
  assert.equal(receiver.received.length, 1);

  // Always busy: slower, and still sent.
  await noteSignUps(database, [endpoint]);
  await createWebhookWorker({
    database,
    logger,
    addressCheck: webhookAddressCheck(true),
    intervalSeconds: 5,
    isBusy: () => true,
  }).runUntilIdle();
  assert.equal(receiver.received.length, 2);
  await receiver.close();
});

test("no more than 50 in 10 seconds for one webhook", async () => {
  const receiver = await startReceiver();
  const endpoint = await addEndpoint(database, { address: receiver.url });
  await noteSignUps(database, [endpoint], 70);
  const first = makeWorker();
  const second = makeWorker();
  // Longer than sending 50 takes, shorter than the 10 seconds.
  await Promise.all([first.runUntilIdle(), second.runUntilIdle()]);
  assert.equal(receiver.received.length, 50);
  await passTime(database, 11);
  await first.runUntilIdle();
  assert.equal(receiver.received.length, 70);
  await receiver.close();
});

test("what changes while messages wait counts: address, events, contact details, secret", async () => {
  const [old, next] = [await startReceiver(), await startReceiver()];
  const endpoint = await addEndpoint(database, { address: old.url });
  await noteSignUps(database, [endpoint]);
  await prepareWebhookEvents(database, logger);
  await database
    .updateTable("outgoing_webhook_events")
    .set({ body: '{"with":"contacts"}', body_without_contacts: '{"no":1}' })
    .execute();
  const path = `/v1/webhook-endpoints/${endpoint}`;
  await admin.patch(path, { address: next.url, sendContactDetails: false });
  const renewed = await admin.post<{ secret: string }>(`${path}/renew-secret`);
  await makeWorker().runUntilIdle();
  assert.equal(old.received.length, 0);
  const [message] = next.received;
  assert.equal(message!.body, '{"no":1}');
  const signatures = String(message!.headers["webhook-signature"]).split(" ");
  assert.equal(signatures.length, 2, "both secrets sign for a day");
  assert.equal(
    signatures[0],
    signatureHeaders({
      id: String(message!.headers["webhook-id"]),
      sentAt: new Date(Number(message!.headers["webhook-timestamp"]) * 1000),
      body: message!.body,
      secrets: [renewed.body.data!.secret],
    })["webhook-signature"],
  );
  assert.equal((await attempts())[0]!.sent_contact_details, false);

  await noteSignUps(database, [endpoint]);
  await prepareWebhookEvents(database, logger);
  await admin.patch(path, { eventTypes: ["payment.completed"] });
  await makeWorker().runUntilIdle();
  assert.equal(next.received.length, 1, "an event no longer chosen");
  await Promise.all([old.close(), next.close()]);
});

test("turned off, or deleted, while sending: nothing more is sent", async () => {
  for (const [change, status] of [
    ["off", "waiting"],
    ["deleted", "cancelled"],
  ] as const) {
    await clearWebhooks(database);
    const receiver = await startReceiver();
    const endpoint = await addEndpoint(database, { address: receiver.url });
    await noteSignUps(database, [endpoint], 8);
    const path = `/v1/webhook-endpoints/${endpoint}`;
    let changed: Promise<unknown> | undefined;
    receiver.answer = (_, response) => {
      changed ??=
        change === "off" ? admin.post(`${path}/turn-off`) : admin.delete(path);
      void changed.then(() => {
        response.statusCode = 500;
        response.end();
      });
    };
    await makeWorker().runUntilIdle();
    assert.equal(
      receiver.received.length,
      5,
      "only those already on their way",
    );
    await passTime(database, 7200);
    await makeWorker().runUntilIdle();
    assert.equal(receiver.received.length, 5);
    assert.deepEqual(tally((await deliveries()).map((row) => row.status)), {
      [status]: 8,
    });
    await receiver.close();
  }
});
