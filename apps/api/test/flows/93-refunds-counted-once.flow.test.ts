/**
 * A refund is counted once, and the same, wherever staff read it: staff Home
 * and Analytics agree on what was kept, the refunded money holds full refunds
 * too, and an order says how much of it already went back.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  type FlowClient,
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

async function buy(client: FlowClient, courseId: string) {
  const started = await client.post<{
    order: { id: string };
    gateway: { gatewayOrderId: string; amount: number };
  }>("/v1/checkout/orders", { items: [{ itemType: "course", courseId }] });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const { order, gateway } = started.body.data!;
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

interface RevenueAnswer {
  revenue: {
    grossSales: { value: number };
    netRevenue: { value: number };
    refundedAmount: { value: number };
    daily: { netRevenue: number; refundedAmount: number }[];
    byProduct: { id: string; netRevenue: number }[];
    topCourses: { courseId: string; netRevenue: number }[];
  };
}

await test("a refund is taken off once on Home and Analytics, and named on the order", async () => {
  const kept = await createCourse(flow, { price: 1000 });
  const returned = await createCourse(flow, { price: 1000 });
  const { client: learner } = await signedUpLearner(flow);
  const first = await buy(learner, kept.id);
  const second = await buy(learner, returned.id);
  const part = 20_050; // with paise
  await refund(first.orderId, part);
  await refund(second.orderId);

  const keptMoney = first.amount - part;
  const home = await read<{ revenue: { value: number } }>(
    admin,
    "/v1/analytics/dashboard",
  );
  assert.equal(home.revenue.value, keptMoney, "Home");

  const { revenue } = await read<RevenueAnswer>(
    admin,
    "/v1/analytics/admin/revenue",
  );
  assert.equal(revenue.netRevenue.value, keptMoney, "Analytics");
  assert.equal(revenue.refundedAmount.value, part + second.amount);
  const sum = (
    pick: (day: RevenueAnswer["revenue"]["daily"][number]) => number,
  ) => revenue.daily.reduce((total, day) => total + pick(day), 0);
  assert.equal(
    sum((day) => day.netRevenue),
    keptMoney,
    "the daily lines",
  );
  assert.equal(
    sum((day) => day.refundedAmount),
    part + second.amount,
  );
  assert.equal(
    revenue.byProduct.find((row) => row.id === kept.id)?.netRevenue,
    keptMoney,
    "revenue by product",
  );
  assert.equal(
    revenue.topCourses.find((row) => row.courseId === kept.id)?.netRevenue,
    keptMoney,
    "top courses",
  );

  for (const [who, path] of [
    [admin, `/v1/orders/${first.orderId}?view=admin`],
    [learner, `/v1/orders/${first.orderId}`],
  ] as const) {
    const order = await read<{ status: string; refundedAmount: number }>(
      who,
      path,
    );
    assert.equal(order.status, "partially_refunded");
    assert.equal(order.refundedAmount, part);
  }
});
