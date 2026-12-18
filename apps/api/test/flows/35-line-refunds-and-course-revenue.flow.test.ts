/**
 * Line refunds: a refund aimed at one line of an order cannot exceed what is
 * left on that line, and a partial refund on an order with an add-on line
 * must say which line it is for.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";

import { sql } from "kysely";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
after(() => flow.close());
const admin = await signedInAdmin(flow);

/** A cart checkout of the given courses, paid through the fake gateway. */
async function buyCart(courseIds: string[]) {
  const { client } = await signedUpLearner(flow);
  const started = await client.post<{
    order: { id: string };
    gateway: { gatewayOrderId: string } | null;
  }>("/v1/checkout/orders", {
    items: courseIds.map((courseId) => ({ itemType: "course", courseId })),
  });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const order = started.body.data!;
  assert.ok(order.gateway, "a paid order opens the gateway");
  const paid = flow.gateway.pay(order.gateway.gatewayOrderId);
  const confirmed = await client.post("/v1/payments/verify", {
    orderId: order.order.id,
    gatewayOrderId: order.gateway.gatewayOrderId,
    ...paid,
  });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  return order.order.id;
}

async function lineOf(orderId: string, courseId: string) {
  return flow.database
    .selectFrom("order_items")
    .select(["id", "final_amount"])
    .where("order_id", "=", orderId)
    .where("course_id", "=", courseId)
    .executeTakeFirstOrThrow();
}

async function orderStatus(orderId: string) {
  const row = await flow.database
    .selectFrom("orders")
    .select("status")
    .where("id", "=", orderId)
    .executeTakeFirstOrThrow();
  return row.status;
}

test("a line refund cannot exceed what is left on that line", async () => {
  const a = await createCourse(flow, { price: 500 });
  const b = await createCourse(flow, { price: 300 });
  const orderId = await buyCart([a.id, b.id]);
  const lineA = await lineOf(orderId, a.id);
  const lineB = await lineOf(orderId, b.id);

  const first = await admin.post("/v1/refunds", {
    orderId,
    orderItemId: lineA.id,
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(await orderStatus(orderId), "partially_refunded");

  const again = await admin.post("/v1/refunds", {
    orderId,
    orderItemId: lineA.id,
  });
  assert.equal(again.status, 400);
  assert.equal(again.body.error?.code, "REFUND_NOT_ALLOWED");

  const tooMuch = await admin.post("/v1/refunds", {
    orderId,
    orderItemId: lineB.id,
    amount: lineB.final_amount + 1,
  });
  assert.equal(tooMuch.status, 400);
  assert.equal(tooMuch.body.error?.code, "REFUND_NOT_ALLOWED");

  const rest = await admin.post("/v1/refunds", {
    orderId,
    orderItemId: lineB.id,
  });
  assert.equal(rest.status, 200, JSON.stringify(rest.body));
  assert.equal(await orderStatus(orderId), "refunded");
});

test("a partial refund with no line is refused on a bump order", async () => {
  const parent = await createCourse(flow, { price: 500 });
  const addOn = await createCourse(flow, { price: 200 });
  const orderId = await buyCart([parent.id]);
  const primary = await lineOf(orderId, parent.id);

  const offerId = randomUUID();
  const versionId = randomUUID();
  await sql`
    insert into order_bump_offers (id, parent_type, parent_course_id, status)
    values (${offerId}::uuid, 'course', ${parent.id}::uuid, 'published')
  `.execute(flow.database);
  await sql`
    insert into order_bump_offer_versions (id, offer_id, version, bump_type, bump_course_id, headline, price_amount, currency)
    values (${versionId}::uuid, ${offerId}::uuid, 1, 'course', ${addOn.id}::uuid, 'Add this', 20000, 'INR')
  `.execute(flow.database);
  await sql`
    insert into order_items (id, order_id, item_type, course_id, title_snapshot, unit_price, final_amount, line_role, parent_item_id, bump_offer_version_id)
    values (gen_random_uuid(), ${orderId}::uuid, 'course', ${addOn.id}::uuid, 'Add-on', 20000, 20000, 'bump', ${primary.id}::uuid, ${versionId}::uuid)
  `.execute(flow.database);

  const partial = await admin.post("/v1/refunds", { orderId, amount: 10_000 });
  assert.equal(partial.status, 400, JSON.stringify(partial.body));
  assert.equal(partial.body.error?.code, "REFUND_LINE_REQUIRED");

  const whole = await admin.post("/v1/refunds", { orderId });
  assert.equal(whole.status, 200, JSON.stringify(whole.body));
});

test("course revenue counts only that course's line", async () => {
  const a = await createCourse(flow, { price: 1000 });
  const b = await createCourse(flow, { price: 500 });
  const orderId = await buyCart([a.id, b.id]);
  const lineB = await lineOf(orderId, b.id);

  // Stats are cached per query, so the figures after the refund ask in
  // another way (naming the currency) to read fresh ones.
  const statsFor = async (courseId: string, fresh = false) => {
    const response = await admin.get<{
      netRevenue: number;
      refundedAmount: number;
      totalOrders: number;
    }>(`/v1/orders/stats?courseId=${courseId}${fresh ? "&currency=INR" : ""}`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data!;
  };

  const before = await statsFor(a.id);
  assert.equal(before.netRevenue, 1000 * 100);
  assert.equal(before.totalOrders, 1);
  assert.equal((await statsFor(b.id)).netRevenue, 500 * 100);

  const refunded = await admin.post("/v1/refunds", {
    orderId,
    orderItemId: lineB.id,
  });
  assert.equal(refunded.status, 200, JSON.stringify(refunded.body));

  const afterA = await statsFor(a.id, true);
  assert.equal(afterA.refundedAmount, 0);
  assert.equal(afterA.netRevenue, 1000 * 100);
  const afterB = await statsFor(b.id, true);
  assert.equal(afterB.refundedAmount, 500 * 100);
});
