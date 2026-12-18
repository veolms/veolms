/**
 * Order bump at checkout: the preview offers the add-on, the order carries
 * it as a second line, coupons never touch it, and a stale or withdrawn
 * offer is refused instead of silently changing the price.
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
import { fakePaymentGateways } from "./setup/fake-payment-gateway.ts";
import { courseAccess, createCourse } from "./setup/flow-courses.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";
import {
  enableOrderBumps,
  makeBundle,
  publishBump,
} from "./setup/flow-order-bumps.ts";
// After the flow setup, which sets the environment the API reads.
import { createExtraPaymentRefundService } from "../../src/modules/commerce/payments/extra-payment-refund.service.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
await enableOrderBumps(flow);

const DAY = 24 * 60 * 60 * 1000;

interface Preview {
  pricing: {
    amountUnit?: "major" | "minor";
    subtotalAmount?: number;
    discountAmount: number;
    totalAmount: number;
    currency: string;
  };
  bump: {
    offered: {
      versionId: string;
      headline: string;
      price: number;
      currency: string;
      amountUnit: string;
    } | null;
    selected: boolean;
  } | null;
  lines: { role: "primary" | "bump"; title: string; amount: number }[];
}

interface CheckoutOrder {
  order: { id: string; status: string };
  gateway: { gatewayOrderId: string; amount: number; currency: string } | null;
}

type Item = Record<string, unknown>;

const courseItem = (course: FlowCourse, bumpVersionId?: string): Item => ({
  itemType: "course",
  courseId: course.id,
  ...(bumpVersionId ? { bump: { offerVersionId: bumpVersionId } } : {}),
});

function preview(
  client: FlowClient,
  items: Item[],
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) {
  return client.request<Preview>(
    "POST",
    "/v1/checkout/preview",
    { items, ...extra },
    headers,
  );
}

function createOrder(
  client: FlowClient,
  items: Item[],
  extra: Record<string, unknown> = {},
) {
  return client.post<CheckoutOrder>("/v1/checkout/orders", {
    items,
    ...extra,
  });
}

async function payFor(client: FlowClient, checkout: CheckoutOrder) {
  const paid = flow.gateway.pay(checkout.gateway!.gatewayOrderId);
  const verified = await client.post<{ orderStatus: string }>(
    "/v1/payments/verify",
    {
      orderId: checkout.order.id,
      gatewayOrderId: checkout.gateway!.gatewayOrderId,
      ...paid,
    },
  );
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  assert.equal(verified.body.data?.orderStatus, "paid");
}

/** A ₹2,999 course offering a ₹499 add-on (a course listed at ₹999). */
async function courseWithBump() {
  const parent = await createCourse(flow, { pricing: "paid", price: 2_999 });
  const addOn = await createCourse(flow, { pricing: "paid", price: 999 });
  const { offerId, versionId } = await publishBump(admin, {
    parentType: "course",
    parentId: parent.id,
    bumpType: "course",
    bumpId: addOn.id,
    price: 499,
  });
  return { parent, addOn, offerId, versionId };
}

async function ordersOf(userId: string) {
  return await flow.database
    .selectFrom("orders")
    .select(["id", "offered_bump_version_id", "total_amount"])
    .where("user_id", "=", userId)
    .execute();
}

let couponCounter = 0;
async function percentCoupon(percent: number): Promise<string> {
  const response = await admin.post<{ code: string }>("/v1/coupons", {
    code: `BUMP${process.pid}X${++couponCounter}`,
    discountType: "percentage",
    discountValue: percent,
    startsAt: new Date(Date.now() - DAY).toISOString(),
    expiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!.code;
}

await test("preview offers the bump, unticked, and prices it when ticked", async () => {
  const { parent, versionId } = await courseWithBump();
  const { client } = await signedUpLearner(flow);

  const unticked = await preview(client, [courseItem(parent)]);
  assert.equal(unticked.status, 200, JSON.stringify(unticked.body));
  const offered = unticked.body.data!.bump!.offered!;
  assert.equal(offered.versionId, versionId);
  assert.equal(offered.headline, "Add this");
  assert.equal(offered.price, 499);
  assert.equal(offered.currency, "INR");
  assert.equal(offered.amountUnit, "major");
  assert.equal(unticked.body.data!.bump!.selected, false);
  assert.equal(unticked.body.data!.pricing.totalAmount, 2_999);
  assert.deepEqual(
    unticked.body.data!.lines.map((line) => [line.role, line.amount]),
    [["primary", 2_999]],
  );

  const ticked = await preview(client, [courseItem(parent, versionId)]);
  assert.equal(ticked.status, 200, JSON.stringify(ticked.body));
  assert.equal(ticked.body.data!.bump!.selected, true);
  assert.equal(ticked.body.data!.pricing.totalAmount, 3_498);
  assert.equal(ticked.body.data!.pricing.subtotalAmount, 3_498);
  assert.deepEqual(
    ticked.body.data!.lines.map((line) => [line.role, line.amount]),
    [
      ["primary", 2_999],
      ["bump", 499],
    ],
  );
  assert.equal(ticked.body.data!.lines[1]!.title, "Add this");
});

await test("paying with the bump buys both lines in one payment", async () => {
  const { parent, addOn, versionId } = await courseWithBump();
  const { client, userId } = await signedUpLearner(flow);

  const created = await createOrder(client, [courseItem(parent, versionId)], {
    bumpOfferedVersionId: versionId,
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.data!.gateway!.amount, 349_800);
  const gatewayOrder = flow.gateway.orders.find(
    (order) =>
      order.gatewayOrderId === created.body.data!.gateway!.gatewayOrderId,
  );
  assert.equal(gatewayOrder?.description, `${parent.title} + Add this`);

  await payFor(client, created.body.data!);
  assert.equal((await courseAccess(client, parent)).access?.enrolled, true);
  assert.equal((await courseAccess(client, addOn)).access?.enrolled, true);

  const lines = await flow.database
    .selectFrom("order_items")
    .select([
      "id",
      "line_role",
      "parent_item_id",
      "bump_offer_version_id",
      "course_id",
      "final_amount",
      "discount_amount",
    ])
    .where("order_id", "=", created.body.data!.order.id)
    .execute();
  const primary = lines.find((line) => line.line_role === "primary")!;
  const bump = lines.filter((line) => line.line_role === "bump");
  assert.equal(lines.length, 2);
  assert.equal(primary.course_id, parent.id);
  assert.equal(primary.final_amount, 299_900);
  assert.equal(bump.length, 1);
  assert.equal(bump[0]!.course_id, addOn.id);
  assert.equal(bump[0]!.parent_item_id, primary.id);
  assert.equal(bump[0]!.bump_offer_version_id, versionId);
  assert.equal(bump[0]!.final_amount, 49_900);
  assert.equal(bump[0]!.discount_amount, 0);

  const [order] = await ordersOf(userId);
  assert.equal(order!.offered_bump_version_id, versionId);
  assert.equal(order!.total_amount, 349_800);
});

await test("an offer seen but not ticked is recorded on the order", async () => {
  const { parent, versionId } = await courseWithBump();
  const { client, userId } = await signedUpLearner(flow);

  const created = await createOrder(client, [courseItem(parent)], {
    bumpOfferedVersionId: versionId,
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.data!.gateway!.amount, 299_900);
  const [order] = await ordersOf(userId);
  assert.equal(order!.offered_bump_version_id, versionId);
});

await test("an old version is refused", async () => {
  const { parent, addOn, versionId } = await courseWithBump();
  const { client, userId } = await signedUpLearner(flow);
  const seen = await preview(client, [courseItem(parent)]);
  assert.equal(seen.body.data!.bump!.offered!.versionId, versionId);

  const { versionId: v2 } = await publishBump(admin, {
    parentType: "course",
    parentId: parent.id,
    bumpType: "course",
    bumpId: addOn.id,
    price: 599,
  });
  assert.notEqual(v2, versionId);

  const refused = await createOrder(client, [courseItem(parent, versionId)]);
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.error?.code, "BUMP_OFFER_CHANGED");
  assert.equal(
    refused.body.error?.message,
    "The add-on changed. Please review your total.",
  );
  assert.equal((await ordersOf(userId)).length, 0);
});

await test("a paused offer is refused, and the course alone still sells", async () => {
  const { parent, offerId, versionId } = await courseWithBump();
  const { client } = await signedUpLearner(flow);
  const paused = await admin.post(`/v1/order-bumps/${offerId}/pause`);
  assert.equal(paused.status, 200, JSON.stringify(paused.body));

  const quiet = await preview(client, [courseItem(parent)]);
  assert.equal(quiet.body.data!.bump, null);

  const refused = await createOrder(client, [courseItem(parent, versionId)]);
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.error?.code, "BUMP_UNAVAILABLE");
  assert.equal(
    refused.body.error?.message,
    "The add-on is no longer available.",
  );

  const alone = await createOrder(client, [courseItem(parent)]);
  assert.equal(alone.status, 200, JSON.stringify(alone.body));
  assert.equal(alone.body.data!.gateway!.amount, 299_900);
});

await test("the coupon never touches the bump", async () => {
  const { parent, versionId } = await courseWithBump();
  const { client } = await signedUpLearner(flow);

  const full = await percentCoupon(100);
  const freePrimary = await preview(client, [courseItem(parent, versionId)], {
    couponCode: full,
  });
  assert.equal(freePrimary.status, 200, JSON.stringify(freePrimary.body));
  assert.equal(freePrimary.body.data!.pricing.totalAmount, 499);
  const created = await createOrder(client, [courseItem(parent, versionId)], {
    couponCode: full,
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.data!.gateway!.amount, 49_900);
  const fullLines = await flow.database
    .selectFrom("order_items")
    .select(["line_role", "discount_amount", "final_amount"])
    .where("order_id", "=", created.body.data!.order.id)
    .execute();
  const fullBump = fullLines.find((line) => line.line_role === "bump")!;
  assert.equal(fullBump.discount_amount, 0);
  assert.equal(fullBump.final_amount, 49_900);
  assert.equal(
    fullLines.find((line) => line.line_role === "primary")!.final_amount,
    0,
  );

  const { client: other } = await signedUpLearner(flow);
  const fifth = await percentCoupon(20);
  const discounted = await preview(other, [courseItem(parent, versionId)], {
    couponCode: fifth,
  });
  assert.equal(discounted.status, 200, JSON.stringify(discounted.body));
  const primaryFinal = 2_999 - discounted.body.data!.pricing.discountAmount;
  assert.ok(primaryFinal < 2_999);
  assert.equal(discounted.body.data!.pricing.totalAmount, primaryFinal + 499);
  assert.deepEqual(
    discounted.body.data!.lines.map((line) => [line.role, line.amount]),
    [
      ["primary", primaryFinal],
      ["bump", 499],
    ],
  );
});

await test("the bump product alone is sold at its normal price", async () => {
  const { addOn } = await courseWithBump();
  const { client } = await signedUpLearner(flow);

  const alone = await preview(client, [courseItem(addOn)]);
  assert.equal(alone.status, 200, JSON.stringify(alone.body));
  assert.equal(alone.body.data!.pricing.totalAmount, 999);
  assert.equal(alone.body.data!.bump, null);

  const created = await createOrder(client, [courseItem(addOn)]);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  assert.equal(created.body.data!.gateway!.amount, 99_900);
});

await test("toggling after the payment window opened does not mix orders", async () => {
  const { parent, versionId } = await courseWithBump();
  const { client, userId } = await signedUpLearner(flow);

  const first = await createOrder(client, [courseItem(parent)], {
    idempotencyKey: `bump-toggle-a-${userId}`,
  });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.ok(
    flow.gateway.orders.some(
      (order) =>
        order.gatewayOrderId === first.body.data!.gateway!.gatewayOrderId,
    ),
  );

  const toggled = await createOrder(client, [courseItem(parent, versionId)], {
    idempotencyKey: `bump-toggle-b-${userId}`,
  });
  assert.equal(toggled.status, 409, JSON.stringify(toggled.body));
  assert.equal(toggled.body.error?.code, "CHECKOUT_IN_PROGRESS");
  assert.equal((await ordersOf(userId)).length, 1);
});

await test("owned add-on, international buyer and a bump with more than one item", async () => {
  // The learner already owns the add-on: it is not offered.
  const { parent, addOn } = await courseWithBump();
  const { client } = await signedUpLearner(flow);
  const bought = await createOrder(client, [courseItem(addOn)]);
  assert.equal(bought.status, 200, JSON.stringify(bought.body));
  await payFor(client, bought.body.data!);
  const owned = await preview(client, [courseItem(parent)]);
  assert.equal(owned.status, 200, JSON.stringify(owned.body));
  assert.equal(owned.body.data!.bump, null);

  // A buyer abroad pays the course's dollar price; the offer has none.
  const abroad = await createCourse(flow, { pricing: "paid", price: 2_999 });
  const priced = await admin.request(
    "PUT",
    `/v1/courses/${abroad.id}/pricing`,
    {
      price: 2_999,
      salePrice: 2_999,
      currency: "INR",
      international: {
        currency: "USD",
        priceMinor: 4_999,
        salePriceMinor: 3_999,
      },
    },
  );
  assert.equal(priced.status, 200, JSON.stringify(priced.body));
  const otherAddOn = await createCourse(flow, { pricing: "paid", price: 999 });
  await publishBump(admin, {
    parentType: "course",
    parentId: abroad.id,
    bumpType: "course",
    bumpId: otherAddOn.id,
    price: 499,
  });
  const { client: foreign } = await signedUpLearner(flow);
  const atHome = await preview(
    foreign,
    [courseItem(abroad)],
    {},
    {
      "cf-ipcountry": "IN",
    },
  );
  assert.ok(atHome.body.data!.bump?.offered, JSON.stringify(atHome.body));
  const fromJapan = await preview(
    foreign,
    [courseItem(abroad)],
    {},
    {
      "cf-ipcountry": "JP",
    },
  );
  assert.equal(fromJapan.status, 200, JSON.stringify(fromJapan.body));
  assert.equal(fromJapan.body.data!.pricing.currency, "USD");
  assert.equal(fromJapan.body.data!.bump, null);

  // Two items, one asking for the bump.
  const { parent: second, versionId: secondVersion } = await courseWithBump();
  const { client: buyer } = await signedUpLearner(flow);
  const two = [courseItem(second, secondVersion), courseItem(abroad)];
  const twoPreview = await preview(buyer, two);
  assert.equal(twoPreview.status, 400, JSON.stringify(twoPreview.body));
  assert.equal(twoPreview.body.error?.code, "BUMP_SINGLE_ITEM_ONLY");
  const twoOrder = await createOrder(buyer, two);
  assert.equal(twoOrder.status, 400, JSON.stringify(twoOrder.body));
  assert.equal(twoOrder.body.error?.code, "BUMP_SINGLE_ITEM_ONLY");
});

async function paymentOf(orderId: string) {
  const payment = await flow.database
    .selectFrom("payments")
    .select(["gateway_payment_id"])
    .where("order_id", "=", orderId)
    .executeTakeFirstOrThrow();
  return payment.gateway_payment_id!;
}

async function orderStatus(orderId: string) {
  const order = await flow.database
    .selectFrom("orders")
    .select("status")
    .where("id", "=", orderId)
    .executeTakeFirstOrThrow();
  return order.status;
}

await test("if the learner got the add-on before paying, only the add-on is refunded", async () => {
  const { parent, addOn, versionId } = await courseWithBump();
  const { client, userId } = await signedUpLearner(flow);
  const created = await createOrder(client, [courseItem(parent, versionId)]);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const orderId = created.body.data!.order.id;

  // Staff give the learner the add-on while the checkout is open.
  const granted = await admin.post("/v1/access/grants", {
    userId,
    courseId: addOn.id,
  });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));

  await payFor(client, created.body.data!);

  assert.equal(await orderStatus(orderId), "partially_refunded");
  assert.deepEqual(
    flow.gateway.refundsOf(await paymentOf(orderId)).map((r) => r.amount),
    [49_900],
  );
  const bumpLine = await flow.database
    .selectFrom("order_items")
    .select(["id", "final_amount"])
    .where("order_id", "=", orderId)
    .where("line_role", "=", "bump")
    .executeTakeFirstOrThrow();
  const refunds = await flow.database
    .selectFrom("refunds")
    .select([
      "order_item_id",
      "amount",
      "status",
      "reason",
      "preserve_access",
      "created_by",
      "idempotency_key",
    ])
    .where("order_id", "=", orderId)
    .execute();
  assert.deepEqual(refunds, [
    {
      order_item_id: bumpLine.id,
      amount: bumpLine.final_amount,
      status: "processed",
      reason: "Automatic refund: you already had this add-on",
      preserve_access: true,
      created_by: null,
      idempotency_key: `auto-refund-bump:${bumpLine.id}`,
    },
  ]);

  // The course is delivered; the add-on stays the learner's by the staff
  // grant, and this order gives none for it.
  assert.equal((await courseAccess(client, parent)).access?.enrolled, true);
  assert.equal((await courseAccess(client, addOn)).access?.access, "full");
  const addOnGrants = await flow.database
    .selectFrom("access_grants")
    .select(["source", "order_id", "status"])
    .where("user_id", "=", userId)
    .where("course_id", "=", addOn.id)
    .execute();
  assert.deepEqual(addOnGrants, [
    { source: "admin_grant", order_id: null, status: "active" },
  ]);
  const orderGrants = await flow.database
    .selectFrom("access_grants")
    .select(["course_id", "source"])
    .where("order_id", "=", orderId)
    .execute();
  assert.deepEqual(orderGrants, [{ course_id: parent.id, source: "purchase" }]);
});

await test("an add-on refund the gateway did not answer is sent by the scheduled pass", async () => {
  const { parent, addOn, versionId } = await courseWithBump();
  const { client, userId } = await signedUpLearner(flow);
  const created = await createOrder(client, [courseItem(parent, versionId)]);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const orderId = created.body.data!.order.id;
  const granted = await admin.post("/v1/access/grants", {
    userId,
    courseId: addOn.id,
  });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));

  // The gateway makes the refund but its answer never arrives.
  flow.gateway.nextRefund("lost");
  await payFor(client, created.body.data!);
  assert.equal(await orderStatus(orderId), "paid");
  const [reserved] = await flow.database
    .selectFrom("refunds")
    .select(["id", "status", "gateway_refund_id", "idempotency_key"])
    .where("order_id", "=", orderId)
    .execute();
  assert.equal(reserved!.status, "pending");
  assert.equal(reserved!.gateway_refund_id, null);
  assert.match(reserved!.idempotency_key!, /^auto-refund-bump:/);

  // Due again: the wait since the last attempt is over.
  const hourAgo = new Date(Date.now() - 60 * 60_000);
  await flow.database
    .updateTable("refunds")
    .set({ created_at: hourAgo, updated_at: hourAgo })
    .where("id", "=", reserved!.id)
    .execute();
  const pass = createExtraPaymentRefundService({
    database: flow.database,
    paymentGateways: fakePaymentGateways(flow.gateway),
  });
  const counts = await pass.refundDueExtraPayments();
  assert.equal(counts.refunded, 1);

  assert.equal(await orderStatus(orderId), "partially_refunded");
  // The same gateway refund, not a second one.
  assert.deepEqual(
    flow.gateway.refundsOf(await paymentOf(orderId)).map((r) => r.amount),
    [49_900],
  );
  const after = await flow.database
    .selectFrom("refunds")
    .select(["status", "preserve_access"])
    .where("id", "=", reserved!.id)
    .executeTakeFirstOrThrow();
  assert.deepEqual(after, { status: "processed", preserve_access: true });
  assert.equal((await courseAccess(client, addOn)).access?.access, "full");
});

await test("an add-on refund the gateway refuses goes on the staff list until the line is refunded", async () => {
  const { parent, addOn, versionId } = await courseWithBump();
  const { client, userId } = await signedUpLearner(flow);
  const created = await createOrder(client, [courseItem(parent, versionId)]);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const orderId = created.body.data!.order.id;
  const granted = await admin.post("/v1/access/grants", {
    userId,
    courseId: addOn.id,
  });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));

  // The gateway says no for good: no refund is made, none is retried.
  flow.gateway.nextRefund("refused");
  await payFor(client, created.body.data!);
  assert.equal(await orderStatus(orderId), "paid");
  assert.deepEqual(flow.gateway.refundsOf(await paymentOf(orderId)), []);
  const bumpLine = await flow.database
    .selectFrom("order_items")
    .select(["id", "final_amount"])
    .where("order_id", "=", orderId)
    .where("line_role", "=", "bump")
    .executeTakeFirstOrThrow();

  interface Entry {
    kind: string;
    id: string;
    order: { id: string };
    amount: number;
    refundedAmount: number;
    courseTitle: string;
  }
  const listed = async () => {
    const list = await admin.get<{ entries: Entry[] }>(
      "/v1/orders/needs-refund?limit=100",
    );
    assert.equal(list.status, 200, JSON.stringify(list.body));
    return list.body.data!.entries.filter(
      (entry) => entry.order.id === orderId,
    );
  };
  const [entry, ...more] = await listed();
  assert.deepEqual(more, []);
  assert.equal(entry!.kind, "addon_already_held");
  assert.equal(entry!.id, bumpLine.id);
  assert.equal(entry!.amount, 49_900);
  assert.equal(entry!.refundedAmount, 0);
  assert.equal(entry!.courseTitle, "Add this");

  // Staff refund the add-on line, keeping access: it leaves the list.
  const refunded = await admin.post("/v1/refunds", {
    orderId,
    orderItemId: bumpLine.id,
    preserveAccess: true,
  });
  assert.equal(refunded.status, 200, JSON.stringify(refunded.body));
  assert.equal(await orderStatus(orderId), "partially_refunded");
  assert.deepEqual(await listed(), []);
  assert.equal((await courseAccess(client, addOn)).access?.access, "full");
});

await test("if the learner got the course itself before paying, the whole payment goes back", async () => {
  const { parent, versionId } = await courseWithBump();
  const { client, userId } = await signedUpLearner(flow);
  const created = await createOrder(client, [courseItem(parent, versionId)]);
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const orderId = created.body.data!.order.id;
  const granted = await admin.post("/v1/access/grants", {
    userId,
    courseId: parent.id,
  });
  assert.equal(granted.status, 201, JSON.stringify(granted.body));

  const checkout = created.body.data!;
  const paid = flow.gateway.pay(checkout.gateway!.gatewayOrderId);
  const verified = await client.post<{ orderStatus: string }>(
    "/v1/payments/verify",
    {
      orderId,
      gatewayOrderId: checkout.gateway!.gatewayOrderId,
      ...paid,
    },
  );
  assert.equal(verified.status, 200, JSON.stringify(verified.body));
  assert.equal(verified.body.data?.orderStatus, "expired");
  assert.deepEqual(
    flow.gateway.refundsOf(await paymentOf(orderId)).map((r) => r.amount),
    [349_800],
  );
  const orderGrants = await flow.database
    .selectFrom("access_grants")
    .select("id")
    .where("order_id", "=", orderId)
    .execute();
  assert.deepEqual(orderGrants, []);
});

await test("the switch off hides the bump", async () => {
  const { parent, versionId } = await courseWithBump();
  const { client, userId } = await signedUpLearner(flow);
  await sql`update features set enabled = false where feature_key = 'order_bump'`.execute(
    flow.database,
  );
  try {
    const { invalidateCache, cacheTags } = await import("@veolms/api-core");
    invalidateCache([cacheTags.rbac]);

    const quiet = await preview(client, [courseItem(parent)]);
    assert.equal(quiet.status, 200, JSON.stringify(quiet.body));
    assert.equal(quiet.body.data!.bump, null);

    const refused = await createOrder(client, [courseItem(parent, versionId)]);
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(refused.body.error?.code, "BUMP_UNAVAILABLE");
    assert.equal((await ordersOf(userId)).length, 0);
  } finally {
    await enableOrderBumps(flow);
  }
});

interface ListedItem {
  titleSnapshot: string;
  lineRole: "primary" | "bump";
  refundableAmount: number;
}

await test("receipt and history label the add-on", async () => {
  const { parent, versionId } = await courseWithBump();
  const { client } = await signedUpLearner(flow);
  const created = await createOrder(client, [courseItem(parent, versionId)], {
    bumpOfferedVersionId: versionId,
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  await payFor(client, created.body.data!);
  const orderId = created.body.data!.order.id;

  const invoice = await client.get<{ items: { title: string }[] }>(
    `/v1/orders/${orderId}/invoice`,
  );
  assert.equal(invoice.status, 200, JSON.stringify(invoice.body));
  assert.deepEqual(
    invoice.body.data!.items.map((item) => item.title),
    [parent.title, "Add-on: Add this"],
  );

  // The receipt email names the line the same way.
  const completed = await flow.database
    .selectFrom("outbox_events")
    .select("payload")
    .where("event_type", "=", "payment.completed")
    .where("dedupe_key", "like", "payment.completed:%")
    .orderBy("occurred_at", "desc")
    .execute();
  const receipt = completed.find(
    (row) => (row.payload as { orderId?: string }).orderId === orderId,
  );
  assert.deepEqual((receipt?.payload as { itemTitles?: string[] }).itemTitles, [
    parent.title,
    "Add-on: Add this",
  ]);

  // The learner's history, and the academy's list, name the add-on line and
  // show what is still refundable on each line.
  const history = await client.get<{
    orders: { id: string; items: ListedItem[] }[];
  }>("/v1/orders?limit=50");
  assert.equal(history.status, 200, JSON.stringify(history.body));
  const mine = history.body.data!.orders.find((o) => o.id === orderId)!;
  assert.deepEqual(
    mine.items.map((item) => [item.lineRole, item.refundableAmount]),
    [
      ["primary", 299_900],
      ["bump", 49_900],
    ],
  );
  const listed = await admin.get<{
    orders: { id: string; items: ListedItem[] }[];
  }>("/v1/orders?view=admin&limit=100");
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  const row = listed.body.data!.orders.find((o) => o.id === orderId)!;
  assert.equal(row.items[0]!.lineRole, "primary");
  assert.equal(row.items[1]!.lineRole, "bump");
  assert.equal(row.items[1]!.refundableAmount, 49_900);

  const confirmation = await client.get<{ items: { title: string }[] }>(
    `/v1/orders/${orderId}/confirmation`,
  );
  assert.equal(confirmation.status, 200, JSON.stringify(confirmation.body));
  assert.deepEqual(
    confirmation.body.data!.items.map((item) => item.title),
    [parent.title, "Add this"],
  );
});

await test("the offer's stats count a bought and a declined offer, and a refunded line", async () => {
  const { parent, versionId } = await courseWithBump();
  const buyer = await signedUpLearner(flow);
  const bought = await createOrder(
    buyer.client,
    [courseItem(parent, versionId)],
    { bumpOfferedVersionId: versionId },
  );
  assert.equal(bought.status, 200, JSON.stringify(bought.body));
  await payFor(buyer.client, bought.body.data!);

  const passer = await signedUpLearner(flow);
  const declined = await createOrder(passer.client, [courseItem(parent)], {
    bumpOfferedVersionId: versionId,
  });
  assert.equal(declined.status, 200, JSON.stringify(declined.body));
  await payFor(passer.client, declined.body.data!);

  interface View {
    stats: {
      offered: number;
      accepted: number;
      takeRatePercent: number;
      revenue: { currency: string; amount: number; refunded: number }[];
    };
  }
  const stats = async () => {
    const view = await admin.get<View>(
      `/v1/order-bumps/by-parent/course/${parent.id}`,
    );
    assert.equal(view.status, 200, JSON.stringify(view.body));
    return view.body.data!.stats;
  };
  const before = await stats();
  assert.equal(before.offered, 2);
  assert.equal(before.accepted, 1);
  assert.equal(before.takeRatePercent, 50);
  assert.deepEqual(
    before.revenue.map((r) => [r.currency, r.amount, r.refunded]),
    [["INR", 49_900, 0]],
  );

  const bumpLine = await flow.database
    .selectFrom("order_items")
    .select("id")
    .where("order_id", "=", bought.body.data!.order.id)
    .where("line_role", "=", "bump")
    .executeTakeFirstOrThrow();
  const refunded = await admin.post("/v1/refunds", {
    orderId: bought.body.data!.order.id,
    orderItemId: bumpLine.id,
  });
  assert.equal(refunded.status, 200, JSON.stringify(refunded.body));
  const after = await stats();
  assert.deepEqual(
    after.revenue.map((r) => [r.currency, r.amount, r.refunded]),
    [["INR", 49_900, 49_900]],
  );
});

await test("a bundle edited to hold the add-on's course stops offering it", async () => {
  const inBundle = await createCourse(flow, { pricing: "paid", price: 900 });
  const second = await createCourse(flow, { pricing: "paid", price: 900 });
  const addOn = await createCourse(flow, { pricing: "paid", price: 999 });
  const bundle = await makeBundle(admin, {
    title: "Overlap parent",
    price: 1_500,
    courseIds: [inBundle.id, second.id],
  });
  assert.equal(bundle.status, 200, JSON.stringify(bundle.body));
  const bundleId = bundle.body.data!.id;
  const { versionId } = await publishBump(admin, {
    parentType: "bundle",
    parentId: bundleId,
    bumpType: "course",
    bumpId: addOn.id,
    price: 499,
  });
  const { client } = await signedUpLearner(flow);
  const item = (bump?: string): Item => ({
    itemType: "bundle",
    bundleId,
    ...(bump ? { bump: { offerVersionId: bump } } : {}),
  });

  // Offered first (and now in the offer cache), so the check below proves the
  // overlap is read on every request, not once per cached offer.
  const before = await preview(client, [item()]);
  assert.equal(before.body.data!.bump?.offered?.versionId, versionId);

  const edited = await admin.patch(`/v1/bundles/${bundleId}`, {
    courseIds: [inBundle.id, second.id, addOn.id],
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));

  const after = await preview(client, [item()]);
  assert.equal(after.status, 200, JSON.stringify(after.body));
  assert.equal(after.body.data!.bump, null);

  const refused = await createOrder(client, [item(versionId)]);
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.equal(refused.body.error?.code, "BUMP_UNAVAILABLE");
});

await flow.close();
