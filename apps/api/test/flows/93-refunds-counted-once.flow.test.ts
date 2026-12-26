/**
 * A refund is counted once, and the same, wherever staff read it: staff Home
 * and Analytics agree on what was kept, the refunded money holds full refunds
 * too, and an order says how much of it already went back.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import type {
  AnalyticsRevenueResponse,
  CreateCheckoutOrderResponse,
  DashboardSummaryResponse,
  OrderResponse,
} from "@veolms/contracts";

import {
  type FlowClient,
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

async function buy(client: FlowClient, ...courseIds: string[]) {
  const started = await client.post<CreateCheckoutOrderResponse>(
    "/v1/checkout/orders",
    { items: courseIds.map((courseId) => ({ itemType: "course", courseId })) },
  );
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const { order } = started.body.data!;
  const gateway = started.body.data!.gateway!;
  const confirmed = await client.post("/v1/payments/verify", {
    orderId: order.id,
    gatewayOrderId: gateway.gatewayOrderId,
    ...flow.gateway.pay(gateway.gatewayOrderId),
  });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  return { orderId: order.id, amount: gateway.amount };
}

async function refund(orderId: string, amount?: number) {
  const response = await admin.post(`/v1/orders/${orderId}/refund`, {
    ...(amount === undefined ? {} : { amount }),
    preserveAccess: false,
    idempotencyKey: crypto.randomUUID(),
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
}

async function read<T>(client: FlowClient, path: string): Promise<T> {
  const response = await client.get<T>(path);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!;
}

/** What staff read as kept and refunded, on Home and on Analytics. */
async function totals() {
  // Analytics answers are kept for 30 seconds.
  clearAllCaches();
  const home = await read<DashboardSummaryResponse>(
    admin,
    "/v1/analytics/dashboard",
  );
  const { revenue } = await read<AnalyticsRevenueResponse>(
    admin,
    "/v1/analytics/admin/revenue",
  );
  const sum = (key: "netRevenue" | "refundedAmount") =>
    revenue.daily.reduce((total, day) => total + day[key], 0);
  return {
    revenue,
    kept: {
      home: home.revenue!.value,
      analytics: revenue.netRevenue.value,
      daily: sum("netRevenue"),
    },
    refunded: {
      analytics: revenue.refundedAmount.value,
      daily: sum("refundedAmount"),
    },
  };
}

await test("a refund is taken off once on Home and Analytics, and named on the order", async () => {
  // Dear enough to stand in "Top courses" beside what other tests sold.
  const kept = await createCourse(flow, { price: 90_000 });
  const returned = await createCourse(flow, { price: 90_000 });
  const { client: learner } = await signedUpLearner(flow);
  // The database is shared with the other flows: only the change counts.
  const before = await totals();
  const first = await buy(learner, kept.id);
  const second = await buy(learner, returned.id);
  const part = 20_050; // with paise
  await refund(first.orderId, part);
  await refund(second.orderId);

  const keptMoney = first.amount - part;
  const refundedMoney = part + second.amount;
  const after = await totals();
  assert.deepEqual(after.kept, {
    home: before.kept.home + keptMoney,
    analytics: before.kept.analytics + keptMoney,
    daily: before.kept.daily + keptMoney,
  });
  assert.deepEqual(after.refunded, {
    analytics: before.refunded.analytics + refundedMoney,
    daily: before.refunded.daily + refundedMoney,
  });
  assert.equal(
    after.revenue.byProduct.find((row) => row.id === kept.id)?.netRevenue,
    keptMoney,
    "revenue by product",
  );
  assert.equal(
    after.revenue.topCourses.find((row) => row.courseId === kept.id)
      ?.netRevenue,
    keptMoney,
    "top courses",
  );

  for (const [who, path] of [
    [admin, `/v1/orders/${first.orderId}?view=admin`],
    [learner, `/v1/orders/${first.orderId}`],
  ] as const) {
    const order = await read<OrderResponse>(who, path);
    assert.equal(order.status, "partially_refunded");
    assert.equal(order.refundedAmount, part);
  }
});

await test("a refund on an order of two courses is shared, not taken off each", async () => {
  const dear = await createCourse(flow, { price: 90_000 });
  const cheap = await createCourse(flow, { price: 30_000 });
  const { client: learner } = await signedUpLearner(flow);
  const { orderId, amount } = await buy(learner, dear.id, cheap.id);
  await refund(orderId, amount / 4);

  const { revenue } = await totals();
  const keptOf = (id: string) =>
    revenue.byProduct.find((row) => row.id === id)?.netRevenue;
  assert.equal(keptOf(dear.id), ((amount * 3) / 4) * 0.75);
  assert.equal(keptOf(cheap.id), (amount / 4) * 0.75);
});

await test("a refund on a whole order is shared in whole units that add up to it", async () => {
  // Three equal lines and a free one: 100 does not divide into three.
  const dear: string[] = [];
  for (let index = 0; index < 3; index += 1) {
    dear.push((await createCourse(flow, { price: 200_000 })).id);
  }
  const free = await createCourse(flow, { pricing: "free" });
  const { client: learner } = await signedUpLearner(flow);
  const { orderId, amount } = await buy(learner, ...dear, free.id);
  await refund(orderId, 100);

  const { revenue } = await totals();
  const line = amount / 3;
  for (const [name, keptOf] of [
    [
      "revenue by product",
      (id: string) => revenue.byProduct.find((row) => row.id === id),
    ],
    [
      "top courses",
      (id: string) => revenue.topCourses.find((row) => row.courseId === id),
    ],
  ] as const) {
    assert.deepEqual(
      dear.map((id) => line - keptOf(id)!.netRevenue).sort(),
      [33, 33, 34],
      name,
    );
  }
  assert.equal(
    revenue.byProduct.find((row) => row.id === free.id)?.netRevenue ?? 0,
    0,
    "the free line takes none of it",
  );
});

await test("a refund of one course of a dollar order is counted in rupees", async () => {
  const back = await createCourse(flow, { price: 2_000 });
  const kept = await createCourse(flow, { price: 2_000 });
  const { client: learner } = await signedUpLearner(flow);
  const { orderId, amount } = await buy(learner, back.id, kept.id);
  await refund(orderId, 1_000);
  // The same order as paid in dollars at 90 rupees, the refund on one line.
  await flow.database
    .updateTable("orders")
    .set({
      currency: "USD",
      settlement_currency: "INR",
      settlement_amount: amount * 90,
    })
    .where("id", "=", orderId)
    .execute();
  const line = await flow.database
    .selectFrom("order_items")
    .select("id")
    .where("order_id", "=", orderId)
    .where("course_id", "=", back.id)
    .executeTakeFirstOrThrow();
  await flow.database
    .updateTable("refunds")
    .set({ order_item_id: line.id })
    .where("order_id", "=", orderId)
    .execute();

  const { revenue } = await totals();
  const keptOf = (id: string) =>
    revenue.topCourses.find((row) => row.courseId === id)?.netRevenue;
  assert.equal(keptOf(kept.id), (amount / 2) * 90);
  assert.equal(keptOf(back.id), (amount / 2 - 1_000) * 90);
});

await flow.close();
