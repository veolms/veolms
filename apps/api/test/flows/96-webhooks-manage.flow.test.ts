/**
 * Adding, changing and switching webhooks through the API: who may, what is
 * shown and what is never shown.
 */
import "./setup/webhooks-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  WebhookEndpoint,
  WebhookEndpointList,
  WebhookEndpointWithSecret,
  WebhookEventTypeList,
} from "@veolms/contracts";
import { webhookMessageSchema } from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const { client: learner } = await signedUpLearner(flow, "webhooks");
const visitor = flow.visitor();
await flow.database.deleteFrom("outgoing_webhook_endpoints").execute();
test.after(async () => {
  await flow.database.deleteFrom("outgoing_webhook_endpoints").execute();
  await flow.close();
});

const BASE = "/v1/webhook-endpoints";
const input = {
  name: "Zapier",
  address: "http://127.0.0.1:9/hooks/very-secret-path",
  eventTypes: ["user.registered"],
  sendContactDetails: true,
};

async function add(changes: object = {}): Promise<WebhookEndpointWithSecret> {
  const made = await admin.post<WebhookEndpointWithSecret>(BASE, {
    ...input,
    ...changes,
  });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  return made.body.data!;
}

test("a webhook is added; its secret shows once and its address only on its own page", async () => {
  const made = await add();
  assert.match(made.secret, /^whsec_/);
  assert.equal(made.host, "127.0.0.1");
  assert.equal(made.state, "on");

  const list = await admin.get<WebhookEndpointList>(BASE);
  assert.equal(list.status, 200);
  assert.ok(list.body.data!.webhooks.some((webhook) => webhook.id === made.id));
  const listText = JSON.stringify(list.body);
  assert.ok(!listText.includes("very-secret-path"), "no address in the list");
  assert.ok(!listText.includes("whsec_"));

  const read = await admin.get<WebhookEndpoint>(`${BASE}/${made.id}`);
  assert.equal(read.body.data!.address, input.address);
  assert.ok(!JSON.stringify(read.body).includes("whsec_"));

  const row = await flow.database
    .selectFrom("outgoing_webhook_endpoints")
    .selectAll()
    .where("id", "=", made.id)
    .executeTakeFirstOrThrow();
  const stored = JSON.stringify(row);
  assert.ok(!stored.includes("very-secret-path") && !stored.includes("whsec_"));
  assert.ok(row.created_by && row.created_by === row.updated_by);
});

test("without the permission every route refuses and tells nothing", async () => {
  const { id } = await add();
  const calls = [
    ["GET", BASE],
    ["POST", BASE, input],
    ["GET", "/v1/webhook-event-types"],
    ["GET", `${BASE}/${id}`],
    ["PATCH", `${BASE}/${id}`, { name: "x" }],
    ["DELETE", `${BASE}/${id}`],
    ["POST", `${BASE}/${id}/turn-on`, { waiting: "send" }],
    ["POST", `${BASE}/${id}/turn-off`],
    ["POST", `${BASE}/${id}/renew-secret`],
    ["POST", `${BASE}/${id}/stop-previous-secret`],
  ] as const;
  for (const [method, path, body] of calls) {
    for (const [client, status] of [
      [visitor, 401],
      [learner, 403],
    ] as const) {
      const answer = await client.request(method, path, body);
      assert.equal(answer.status, status, `${method} ${path}`);
      assert.ok(!JSON.stringify(answer.body).includes("127.0.0.1"));
    }
  }
  assert.equal((await admin.get(`${BASE}/${id}`)).status, 200, "still there");
});

test("addresses that cannot be used are refused in plain words", async () => {
  for (const [address, words] of [
    ["not an address", /complete address/],
    ["ftp://example.com/a", /https/],
    ["https://user:pass@example.com/a", /name or password/],
    ["http://169.254.169.254/latest", /private network/],
    ["http://nothing-here.invalid/a", /does not exist/],
  ] as const) {
    const answer = await admin.post(BASE, { ...input, address });
    assert.equal(answer.status, 400, address);
    assert.match(JSON.stringify(answer.body), words);
  }
});

test("a renewed secret keeps the old one for a day, or not at all when it leaked", async () => {
  const made = await add();
  const renewed = await admin.post<WebhookEndpointWithSecret>(
    `${BASE}/${made.id}/renew-secret`,
  );
  assert.equal(renewed.status, 200);
  assert.notEqual(renewed.body.data!.secret, made.secret);
  const endsIn =
    Date.parse(renewed.body.data!.previousSecretEndsAt!) - Date.now();
  assert.ok(Math.abs(endsIn - 24 * 3_600_000) < 60_000);

  const stopped = await admin.post<WebhookEndpoint>(
    `${BASE}/${made.id}/stop-previous-secret`,
  );
  assert.equal(stopped.body.data!.previousSecretEndsAt, null);
});

test("on, off, changed and deleted", async () => {
  const { id } = await add();
  const off = await admin.post<WebhookEndpoint>(`${BASE}/${id}/turn-off`);
  assert.equal(off.body.data!.state, "off");
  const on = await admin.post<WebhookEndpoint>(`${BASE}/${id}/turn-on`, {
    waiting: "send",
  });
  assert.equal(on.body.data!.state, "on");

  const changed = await admin.request<WebhookEndpoint>(
    "PATCH",
    `${BASE}/${id}`,
    {
      name: "Make",
      eventTypes: ["payment.completed", "payment.completed"],
      sendContactDetails: false,
    },
  );
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  assert.equal(changed.body.data!.name, "Make");
  assert.deepEqual(changed.body.data!.eventTypes, ["payment.completed"]);
  assert.equal(changed.body.data!.sendContactDetails, false);
  assert.equal(changed.body.data!.address, input.address, "kept");

  assert.equal((await admin.request("DELETE", `${BASE}/${id}`)).status, 200);
  assert.equal((await admin.get(`${BASE}/${id}`)).status, 404);
  const row = await flow.database
    .selectFrom("outgoing_webhook_endpoints")
    .select(["address_encrypted", "secret_encrypted"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  assert.deepEqual(row, { address_encrypted: null, secret_encrypted: null });
});

test("every event has an example that is a valid message", async () => {
  const answer = await admin.get<WebhookEventTypeList>(
    "/v1/webhook-event-types",
  );
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(answer.body.data!.types.length, 5);
  for (const { type, example } of answer.body.data!.types) {
    const message = webhookMessageSchema.parse(JSON.parse(example));
    assert.equal(message.type, type);
    assert.equal(message.test, true);
  }
});

test("no more than 20 webhooks, also when two are added at once", async () => {
  await flow.database.deleteFrom("outgoing_webhook_endpoints").execute();
  const answers = await Promise.all(
    Array.from({ length: 22 }, () => admin.post(BASE, input)),
  );
  assert.equal(answers.filter((answer) => answer.status === 201).length, 20);
  assert.equal(answers.filter((answer) => answer.status === 409).length, 2);
});
