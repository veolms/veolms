/**
 * Late payments: the gateway keeps an order payable after our order has
 * expired. Money taken longer than the grace after the order expired, or
 * for an order whose coupon can no longer be used (its limit reached, turned
 * off), buys nothing: it goes back to the buyer in full and no course is
 * granted. An order paid within its time is delivered as before.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { sql } from "kysely";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import { createCourse, myCourseIds } from "./setup/flow-courses.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

const DAY = 24 * 60 * 60 * 1000;

interface CheckoutOrder {
  order: { id: string; status: string };
  gateway: { gatewayOrderId: string; amount: number; currency: string };
}

async function startCheckout(
  client: FlowClient,
  course: FlowCourse,
  couponCode?: string,
) {
  const response = await client.post<CheckoutOrder>("/v1/checkout/orders", {
    items: [{ itemType: "course", courseId: course.id }],
    ...(couponCode ? { couponCode } : {}),
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  assert.ok(response.body.data?.gateway, "a paid order opens the gateway");
  return response.body.data!;
}

/** A coupon `percent` off, usable `globalUsageLimit` times in all. */
async function createCoupon(percent: number, globalUsageLimit: number) {
  const code = `LATE${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const response = await admin.post<{ id: string; code: string }>(
    "/v1/coupons",
    {
      code,
      discountType: "percentage",
      discountValue: percent,
      globalUsageLimit,
      startsAt: new Date(Date.now() - DAY).toISOString(),
      expiresAt: new Date(Date.now() + DAY).toISOString(),
    },
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!;
}

/** What the hourly expiry job leaves: the order expired `agoMs` ago. */
async function expireOrder(orderId: string, agoMs: number) {
  await flow.database
    .updateTable("orders")
    .set({ status: "expired", expires_at: new Date(Date.now() - agoMs) })
    .where("id", "=", orderId)
    .execute();
}

function deliverCaptured(gatewayPaymentId: string) {
  const body = JSON.stringify({ event: "payment.captured", gatewayPaymentId });
  return flow.visitor().request("POST", "/v1/webhooks/razorpay", body, {
    "x-razorpay-signature": flow.gateway.webhookSignatureFor(body),
    "x-razorpay-event-id": `evt_${gatewayPaymentId}_captured`,
  });
}

async function waitFor(check: () => Promise<boolean>, what: string) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.fail(`timed out waiting until ${what}`);
}

async function paymentSettled(gatewayPaymentId: string) {
  const row = await flow.database
    .selectFrom("payments")
    .select("status")
    .where("gateway_payment_id", "=", gatewayPaymentId)
    .executeTakeFirst();
  return row?.status === "captured" || row?.status === "refunded";
}

async function orderStatus(orderId: string) {
  const row = await flow.database
    .selectFrom("orders")
    .select("status")
    .where("id", "=", orderId)
    .executeTakeFirstOrThrow();
  return row.status;
}

async function redemptionsOf(couponId: string) {
  const row = await sql<{ n: string }>`
    select count(*)::text as n from coupon_redemptions where coupon_id = ${couponId}
  `.execute(flow.database);
  return Number(row.rows[0]?.n ?? 0);
}

async function refundedAmounts(gatewayPaymentId: string) {
  await waitFor(
    async () => flow.gateway.refundsOf(gatewayPaymentId).length > 0,
    "the payment is refunded",
  );
  return flow.gateway.refundsOf(gatewayPaymentId).map((r) => r.amount);
}

await test("a one-use coupon is not spent by three buyers who pay their expired orders late", async () => {
  const course = await createCourse(flow, { pricing: "paid", price: 1_000 });
  const coupon = await createCoupon(90, 1);
  const buyers: {
    client: FlowClient;
    checkout: CheckoutOrder;
  }[] = [];
  for (let i = 0; i < 3; i += 1) {
    const { client } = await signedUpLearner(flow);
    const checkout = await startCheckout(client, course, coupon.code);
    assert.equal(checkout.gateway.amount, 10_000, "90% off ₹1,000");
    await expireOrder(checkout.order.id, 3 * 60 * 60 * 1000);
    buyers.push({ client, checkout });
  }

  for (const { client, checkout } of buyers) {
    const paid = flow.gateway.pay(checkout.gateway.gatewayOrderId);
    const delivered = await deliverCaptured(paid.gatewayPaymentId);
    assert.equal(delivered.status, 200, JSON.stringify(delivered.body));
    await waitFor(
      () => paymentSettled(paid.gatewayPaymentId),
      "the webhook is processed",
    );

    assert.deepEqual(await refundedAmounts(paid.gatewayPaymentId), [10_000]);
    assert.ok(!(await myCourseIds(client)).includes(course.id));
    assert.equal(await orderStatus(checkout.order.id), "expired");
  }
  assert.equal(await redemptionsOf(coupon.id), 0);
});

await test("the browser confirming a late payment gets it refunded, not delivered", async () => {
  const course = await createCourse(flow, { pricing: "paid", price: 1_299 });
  const { client } = await signedUpLearner(flow);
  const checkout = await startCheckout(client, course);
  await expireOrder(checkout.order.id, 2 * 60 * 60 * 1000);
  const paid = flow.gateway.pay(checkout.gateway.gatewayOrderId);

  const confirmed = await client.post<{
    verified: boolean;
    orderStatus: string;
  }>("/v1/payments/verify", {
    orderId: checkout.order.id,
    gatewayOrderId: checkout.gateway.gatewayOrderId,
    ...paid,
  });

  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  assert.equal(confirmed.body.data?.orderStatus, "expired");
  assert.deepEqual(await refundedAmounts(paid.gatewayPaymentId), [129_900]);
  assert.ok(!(await myCourseIds(client)).includes(course.id));

  // The gateway's webhook for the same payment changes nothing.
  await deliverCaptured(paid.gatewayPaymentId);
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.ok(!(await myCourseIds(client)).includes(course.id));
  assert.equal(flow.gateway.refundsOf(paid.gatewayPaymentId).length, 1);
});

await test("an order paid within the grace after it expired is still delivered", async () => {
  const course = await createCourse(flow, { pricing: "paid", price: 1_299 });
  const { client } = await signedUpLearner(flow);
  const checkout = await startCheckout(client, course);
  await expireOrder(checkout.order.id, 5 * 60 * 1000);
  const paid = flow.gateway.pay(checkout.gateway.gatewayOrderId);

  await deliverCaptured(paid.gatewayPaymentId);
  await waitFor(
    async () => (await myCourseIds(client)).includes(course.id),
    "the course is unlocked",
  );
  assert.equal(await orderStatus(checkout.order.id), "paid");
  assert.deepEqual(flow.gateway.refundsOf(paid.gatewayPaymentId), []);
});

await test("a payment whose coupon reached its limit meanwhile is refunded, not delivered", async () => {
  const course = await createCourse(flow, { pricing: "paid", price: 1_000 });
  const coupon = await createCoupon(50, 1);
  const first = await signedUpLearner(flow);
  const firstCheckout = await startCheckout(first.client, course, coupon.code);
  // Expired a moment ago: still within the grace, but no longer holding
  // the coupon's one use, so a second buyer can take it and pay.
  await expireOrder(firstCheckout.order.id, 60 * 1000);
  const second = await signedUpLearner(flow);
  const secondCheckout = await startCheckout(
    second.client,
    course,
    coupon.code,
  );
  const secondPaid = flow.gateway.pay(secondCheckout.gateway.gatewayOrderId);
  await deliverCaptured(secondPaid.gatewayPaymentId);
  await waitFor(
    async () => (await myCourseIds(second.client)).includes(course.id),
    "the second buyer has the course",
  );

  const firstPaid = flow.gateway.pay(firstCheckout.gateway.gatewayOrderId);
  await deliverCaptured(firstPaid.gatewayPaymentId);
  await waitFor(
    () => paymentSettled(firstPaid.gatewayPaymentId),
    "the first buyer's webhook is processed",
  );

  assert.deepEqual(await refundedAmounts(firstPaid.gatewayPaymentId), [50_000]);
  assert.ok(!(await myCourseIds(first.client)).includes(course.id));
  assert.equal(await redemptionsOf(coupon.id), 1);
});

await test("a payment whose coupon staff turned off meanwhile is refunded, not delivered", async () => {
  const course = await createCourse(flow, { pricing: "paid", price: 1_000 });
  const coupon = await createCoupon(50, 10);
  const { client } = await signedUpLearner(flow);
  const checkout = await startCheckout(client, course, coupon.code);
  const off = await admin.request("PATCH", `/v1/coupons/${coupon.id}`, {
    isActive: false,
  });
  assert.equal(off.status, 200, JSON.stringify(off.body));

  const paid = flow.gateway.pay(checkout.gateway.gatewayOrderId);
  await deliverCaptured(paid.gatewayPaymentId);
  await waitFor(
    () => paymentSettled(paid.gatewayPaymentId),
    "the webhook is processed",
  );

  assert.deepEqual(await refundedAmounts(paid.gatewayPaymentId), [50_000]);
  assert.ok(!(await myCourseIds(client)).includes(course.id));
  assert.equal(await redemptionsOf(coupon.id), 0);
});

await flow.close();
