/** `payment.completed` is recorded once for a paid order, however it is paid. */
import "./setup/webhooks-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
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

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const { database } = flow;
await clearWebhooks(database);
await addEndpoint(database, { eventTypes: ["payment.completed"] });
test.after(async () => {
  await clearWebhooks(database);
  await flow.close();
});

interface Paid {
  order: { id: string; number: string };
  payment: {
    id: string;
    amount: number;
    currency: string;
    provider: string;
    items: { type: string; title: string }[];
  };
}
const paid = async (userId: string) =>
  (await recordedEvents<Paid>(database, "payment.completed", userId)).map(
    (event) => event.facts,
  );

function ok<T>(response: { status: number; body: { data?: T } }): T {
  assert.ok(response.status < 300, JSON.stringify(response.body));
  return response.body.data as T;
}

async function order(client: FlowClient, course: FlowCourse) {
  return ok<{
    order: { id: string; orderNumber: string };
    gateway: { gatewayOrderId: string };
  }>(
    await client.post("/v1/checkout/orders", {
      items: [{ itemType: "course", courseId: course.id }],
    }),
  );
}
type Order = Awaited<ReturnType<typeof order>>;

function pay({ order: placed, gateway }: Order) {
  return {
    orderId: placed.id,
    gatewayOrderId: gateway.gatewayOrderId,
    ...flow.gateway.pay(gateway.gatewayOrderId),
  };
}

test("paid through the gateway, told twice: one event with what was paid", async () => {
  const course = await createCourse(flow, { price: 499 });
  const { client, userId } = await signedUpLearner(flow, "paying");
  const placed = await order(client, course);
  const body = pay(placed);
  await Promise.all(
    [1, 2, 3].map(() => client.post("/v1/payments/verify", body)),
  );
  ok(await client.post("/v1/payments/verify", body));

  const events = await paid(userId);
  assert.equal(events.length, 1);
  const [event] = events;
  assert.equal(event!.order.id, placed.order.id);
  assert.ok(event!.order.number);
  assert.equal(event!.payment.amount, 49_900);
  assert.equal(event!.payment.currency, "INR");
  assert.equal(event!.payment.provider, "razorpay");
  assert.deepEqual(event!.payment.items, [
    { type: "course", title: course.title },
  ]);
});

test("a free order has amount 0", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const { client, userId } = await signedUpLearner(flow, "freeorder");
  ok(await enrollForFree(client, course));
  const [event, ...more] = await paid(userId);
  assert.equal(more.length, 0);
  assert.equal(event!.payment.amount, 0);
});

test("a bank transfer staff confirm", async () => {
  const course = await createCourse(flow, { price: 250 });
  const { client, userId } = await signedUpLearner(flow, "transfer");
  const placed = await order(client, course);
  const reported = ok<{ id: string }>(
    await client.post(`/v1/orders/${placed.order.id}/manual-payment`, {
      paymentMethod: "bank_transfer",
      transactionReference: `WEBHOOK-${Date.now()}`,
    }),
  );
  assert.deepEqual(await paid(userId), [], "not before it is confirmed");
  ok(
    await admin.post(`/v1/manual-payments/${reported.id}/verify`, {
      action: "verify",
    }),
  );
  const [event, ...more] = await paid(userId);
  assert.equal(more.length, 0);
  assert.equal(event!.payment.provider, "manual");
  assert.equal(event!.payment.amount, 25_000);
});

test("money that sold nothing and goes back sends nothing", async () => {
  const course = await createCourse(flow, { price: 499 });
  const { client, userId } = await signedUpLearner(flow, "surplus");
  const placed = await order(client, course);
  ok(await admin.post("/v1/access/grants", { userId, courseId: course.id }));
  await client.post("/v1/payments/verify", pay(placed));
  const payment = await database
    .selectFrom("payments")
    .select(["status"])
    .where("order_id", "=", placed.order.id)
    .executeTakeFirstOrThrow();
  assert.notEqual(payment.status, "pending", "the money was seen");
  assert.deepEqual(await paid(userId), []);
});

test("when recording fails the payment still succeeds", async () => {
  const course = await createCourse(flow, { price: 499 });
  const { client, userId } = await signedUpLearner(flow, "unrecordedpay");
  const placed = await order(client, course);
  await whileRecordingFails(database, async () => {
    ok(await client.post("/v1/payments/verify", pay(placed)));
  });
  const row = await database
    .selectFrom("orders")
    .select("status")
    .where("id", "=", placed.order.id)
    .executeTakeFirstOrThrow();
  assert.equal(row.status, "paid");
  assert.deepEqual(await paid(userId), []);
});
