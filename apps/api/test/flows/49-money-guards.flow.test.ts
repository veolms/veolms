/**
 * Money guards (security review of 1 Dec): upgrade credit that was refunded
 * buys nothing, a tip is no credit, refunds judge each paid course on its
 * own, a refund waiting at the gateway takes the course away, and staff do
 * not approve their own refunds. Honest purchases, upgrades and refunds
 * work as before.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  type FlowClient,
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import {
  createCourse,
  type FlowCourse,
  myCourseIds,
  play,
} from "./setup/flow-courses.ts";
import { grantPlatformRole } from "@veolms/database";
import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import { fakePaymentGateways } from "./setup/fake-payment-gateway.ts";
import { createRefundReconciliationWorker } from "../../src/modules/commerce/fulfillment/refund-reconciliation.worker.ts";
import { insertCertificate } from "../../src/modules/certificates/certificates.repository.ts";
import { generateCertificateCode } from "../../src/modules/certificates/certificate-code.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

interface CheckoutOrder {
  order: { id: string; status: string };
  gateway: { gatewayOrderId: string; amount: number; currency: string } | null;
}

type Item = {
  itemType: "course";
  courseId: string;
  customAmount?: number;
};

const item = (course: FlowCourse, customAmount?: number): Item => ({
  itemType: "course",
  courseId: course.id,
  ...(customAmount ? { customAmount } : {}),
});

async function checkout(
  client: FlowClient,
  items: Item[],
  headers: Record<string, string> = {},
) {
  const started = await client.request<CheckoutOrder>(
    "POST",
    "/v1/checkout/orders",
    { items },
    headers,
  );
  assert.equal(started.status, 200, JSON.stringify(started.body));
  return started.body.data!;
}

/** The buyer pays in the gateway's window and the page confirms it. */
async function payAndConfirm(client: FlowClient, order: CheckoutOrder) {
  const paid = flow.gateway.pay(order.gateway!.gatewayOrderId);
  const confirmed = await client.post<{ orderStatus: string }>(
    "/v1/payments/verify",
    {
      orderId: order.order.id,
      gatewayOrderId: order.gateway!.gatewayOrderId,
      ...paid,
    },
  );
  return { paid, confirmed };
}

async function buy(client: FlowClient, items: Item[]) {
  const order = await checkout(client, items);
  const { paid, confirmed } = await payAndConfirm(client, order);
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  return {
    orderId: order.order.id,
    amount: order.gateway!.amount,
    gatewayPaymentId: paid.gatewayPaymentId,
  };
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

const requestRefund = (client: FlowClient, orderId: string) =>
  client.post<{ id: string; status: string }>(
    `/v1/orders/${orderId}/refund-requests`,
    { reason: "Changed my mind." },
  );

async function orderStatus(orderId: string) {
  const row = await flow.database
    .selectFrom("orders")
    .select("status")
    .where("id", "=", orderId)
    .executeTakeFirstOrThrow();
  return row.status;
}

const refundsOf = (gatewayPaymentId: string) =>
  flow.gateway.refundsOf(gatewayPaymentId).map((refund) => refund.amount);

/** What the hourly expiry job leaves: the order expired `agoMs` ago. */
async function expireOrder(orderId: string, agoMs: number) {
  await flow.database
    .updateTable("orders")
    .set({ status: "expired", expires_at: new Date(Date.now() - agoMs) })
    .where("id", "=", orderId)
    .execute();
}

/**
 * Part of `course` sold on its own: an unlisted course opening its first
 * section, as the course editor's "Partial access" sets it up.
 */
async function partOf(course: FlowCourse, price: number) {
  const part = await createCourse(flow, { price, lessons: [] });
  const section = await flow.database
    .selectFrom("course_sections")
    .select("id")
    .where("course_id", "=", course.id)
    .executeTakeFirstOrThrow();
  await flow.database
    .updateTable("courses")
    .set({ unlisted: true })
    .where("id", "=", part.id)
    .execute();
  await flow.database
    .insertInto("course_links")
    .values({
      course_id: part.id,
      linked_course_id: course.id,
      section_ids: [section.id],
    })
    .execute();
  return part;
}

/** Staff refund an order from the Orders screen. */
function staffRefund(orderId: string) {
  return admin.post("/v1/refunds", { orderId });
}

// ------------------------------------------- upgrade credit (finding 1)

await test("a tip on part of a course is not credited toward the whole course", async () => {
  const course = await createCourse(flow, { price: 1_299 });
  const part = await partOf(course, 499);
  const { client } = await signedUpLearner(flow, "tip");
  const boughtPart = await buy(client, [item(part, 1_298)]);
  assert.equal(boughtPart.amount, 129_800);

  const upgrade = await checkout(client, [item(course)]);

  // Only the part's ₹499 comes off; the ₹799 tip does not.
  assert.equal(upgrade.gateway?.amount, 80_000);
});

await test("part of a course is not refunded while an expired upgrade can still be paid", async () => {
  const course = await createCourse(flow, { price: 1_299 });
  const part = await partOf(course, 499);
  const { client } = await signedUpLearner(flow, "lateupgrade");
  const boughtPart = await buy(client, [item(part)]);
  const upgrade = await checkout(client, [item(course)]);
  await expireOrder(upgrade.order.id, 60 * 1000);

  const asked = await requestRefund(client, boughtPart.orderId);

  assert.equal(asked.status, 400, JSON.stringify(asked.body));
  assert.equal(asked.body.error?.code, "REFUND_NOT_ELIGIBLE");
  assert.deepEqual(refundsOf(boughtPart.gatewayPaymentId), []);

  // The late payment within the grace is delivered as any other.
  const { confirmed } = await payAndConfirm(client, upgrade);
  assert.equal(confirmed.body.data?.orderStatus, "paid");
  assert.ok((await myCourseIds(client)).includes(course.id));
});

await test("part of a course is refunded once its expired upgrade can no longer be paid", async () => {
  const course = await createCourse(flow, { price: 1_299 });
  const part = await partOf(course, 499);
  const { client } = await signedUpLearner(flow, "deadupgrade");
  const boughtPart = await buy(client, [item(part)]);
  const upgrade = await checkout(client, [item(course)]);
  await expireOrder(upgrade.order.id, 60 * 60 * 1000);

  const asked = await requestRefund(client, boughtPart.orderId);

  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  assert.equal(asked.body.data?.status, "approved");
  assert.deepEqual(refundsOf(boughtPart.gatewayPaymentId), [49_900]);
});

await test("an upgrade paid after its part was refunded is sent back and grants nothing", async () => {
  const course = await createCourse(flow, { price: 1_299 });
  const part = await partOf(course, 499);
  const { client } = await signedUpLearner(flow, "refundedpart");
  const boughtPart = await buy(client, [item(part)]);
  const upgrade = await checkout(client, [item(course)]);
  assert.equal(upgrade.gateway?.amount, 80_000);
  // Staff refund the part while the upgrade is open.
  const refunded = await staffRefund(boughtPart.orderId);
  assert.equal(refunded.status, 200, JSON.stringify(refunded.body));

  const { paid, confirmed } = await payAndConfirm(client, upgrade);

  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  assert.notEqual(confirmed.body.data?.orderStatus, "paid");
  await waitFor(
    async () => refundsOf(paid.gatewayPaymentId).length > 0,
    "the upgrade's payment is sent back",
  );
  assert.deepEqual(refundsOf(paid.gatewayPaymentId), [80_000]);
  assert.ok(!(await myCourseIds(client)).includes(course.id));
  assert.equal((await play(client, course, 3)).status, 403);
});

await test("the gateway's webhook for such an upgrade sends it back too", async () => {
  const course = await createCourse(flow, { price: 1_299 });
  const part = await partOf(course, 499);
  const { client } = await signedUpLearner(flow, "webhookpart");
  const boughtPart = await buy(client, [item(part)]);
  const upgrade = await checkout(client, [item(course)]);
  await staffRefund(boughtPart.orderId);

  const paid = flow.gateway.pay(upgrade.gateway!.gatewayOrderId);
  const delivered = await deliverCaptured(paid.gatewayPaymentId);
  assert.equal(delivered.status, 200, JSON.stringify(delivered.body));

  await waitFor(
    async () => refundsOf(paid.gatewayPaymentId).length > 0,
    "the upgrade's payment is sent back",
  );
  assert.deepEqual(refundsOf(paid.gatewayPaymentId), [80_000]);
  assert.notEqual(await orderStatus(upgrade.order.id), "paid");
  assert.ok(!(await myCourseIds(client)).includes(course.id));
});

await test("a bank transfer for an upgrade whose part was refunded is not verified", async () => {
  const course = await createCourse(flow, { price: 1_299 });
  const part = await partOf(course, 499);
  const { client } = await signedUpLearner(flow, "transferpart");
  const boughtPart = await buy(client, [item(part)]);
  const upgrade = await checkout(client, [item(course)]);
  const reported = await client.post<{ id: string }>(
    `/v1/orders/${upgrade.order.id}/manual-payment`,
    { paymentMethod: "bank_transfer", transactionReference: `N1${Date.now()}` },
  );
  assert.ok(reported.status < 300, JSON.stringify(reported.body));
  // While the transfer waits, the part is not refunded at the learner's
  // request.
  const asked = await requestRefund(client, boughtPart.orderId);
  assert.equal(asked.body.error?.code, "REFUND_NOT_ELIGIBLE");
  await staffRefund(boughtPart.orderId);

  const verified = await admin.post(
    `/v1/manual-payments/${reported.body.data!.id}/verify`,
    { action: "verify" },
  );

  assert.equal(verified.status, 409, JSON.stringify(verified.body));
  assert.equal(verified.body.error?.code, "MANUAL_PAYMENT_CREDIT_WITHDRAWN");
  assert.ok(!(await myCourseIds(client)).includes(course.id));
});

await test("staff approving a request made before the upgrade do not refund the credited part", async () => {
  const course = await createCourse(flow, { price: 1_299 });
  const part = await partOf(course, 499);
  const { client, userId } = await signedUpLearner(flow, "approvepart");
  const boughtPart = await buy(client, [item(part)]);
  // A request left with staff (a repeat, say), then the upgrade.
  const requestId = crypto.randomUUID();
  await flow.database
    .insertInto("refund_requests")
    .values({
      id: requestId,
      order_id: boughtPart.orderId,
      user_id: userId,
      reason: "Changed my mind.",
      status: "pending",
    })
    .execute();
  await buy(client, [item(course)]);

  const approved = await admin.post(`/v1/refund-requests/${requestId}/review`, {
    action: "approve",
  });

  assert.equal(approved.status, 400, JSON.stringify(approved.body));
  assert.equal(approved.body.error?.code, "REFUND_NOT_ELIGIBLE");
  assert.deepEqual(refundsOf(boughtPart.gatewayPaymentId), []);
});

await test("an honest upgrade is delivered, and the upgrade itself can be refunded", async () => {
  const course = await createCourse(flow, { price: 1_299 });
  const part = await partOf(course, 499);
  const { client } = await signedUpLearner(flow, "honestupgrade");
  await buy(client, [item(part)]);

  const upgrade = await buy(client, [item(course)]);

  assert.equal(upgrade.amount, 80_000);
  assert.ok((await myCourseIds(client)).includes(course.id));
  assert.equal((await play(client, course, 3)).status, 200);
  const asked = await requestRefund(client, upgrade.orderId);
  assert.equal(asked.body.data?.status, "approved", JSON.stringify(asked.body));
});

await test("abroad, a tip on part of a course is not turned into dollar credit", async () => {
  const course = await createCourse(flow, { price: 1_299 });
  await flow.database
    .updateTable("course_pricing")
    .set({
      international_currency: "USD",
      international_price_minor: 4_900,
      international_sale_price_minor: 4_900,
      international_price_auto: false,
    })
    .where("course_id", "=", course.id)
    .execute();
  const part = await partOf(course, 499);
  const { client } = await signedUpLearner(flow, "abroadtip");
  await buy(client, [item(part, 1_298)]);

  const upgrade = await checkout(client, [item(course)], {
    "cf-ipcountry": "JP",
  });

  // $49 less ₹499 at the course's own rate ($18.82), not less ₹1,298.
  assert.equal(upgrade.gateway?.currency, "USD");
  assert.equal(
    upgrade.gateway?.amount,
    4_900 - Math.floor((499 * 4_900) / 1_299),
  );
});

// ------------------------------------- refunds per paid course (finding 2)

/** The learner's progress: `percent` of every lesson of the course. */
async function watchedAll(userId: string, course: FlowCourse, percent: number) {
  for (const lesson of course.lessons) {
    await flow.database
      .insertInto("learning_progress")
      .values({
        id: crypto.randomUUID(),
        user_id: userId,
        course_id: course.id,
        lesson_id: lesson.id,
        progress_percent: percent,
        position_seconds: null,
        position_updated_at: null,
      })
      .execute();
  }
}

await test("a paid course watched to the end is not refunded for a long free course in the same order", async () => {
  const paid = await createCourse(flow, { price: 999, videoSeconds: 3_600 });
  const free = await createCourse(flow, {
    pricing: "free",
    videoSeconds: 40_000,
    lessons: Array.from({ length: 8 }, () => ({})),
  });
  const { client, userId } = await signedUpLearner(flow, "dilute");
  const bought = await buy(client, [item(paid), item(free)]);
  await watchedAll(userId, paid, 100);

  const asked = await requestRefund(client, bought.orderId);

  assert.equal(asked.status, 400, JSON.stringify(asked.body));
  assert.equal(asked.body.error?.code, "REFUND_NOT_ELIGIBLE");
  assert.deepEqual(refundsOf(bought.gatewayPaymentId), []);
  assert.equal(await orderStatus(bought.orderId), "paid");
});

await test("two paid courses each barely watched are still refunded together", async () => {
  const first = await createCourse(flow, { price: 999, videoSeconds: 3_600 });
  const second = await createCourse(flow, { price: 499, videoSeconds: 3_600 });
  const { client, userId } = await signedUpLearner(flow, "twopaid");
  const bought = await buy(client, [item(first), item(second)]);
  await watchedAll(userId, first, 5);
  await watchedAll(userId, second, 5);

  const asked = await requestRefund(client, bought.orderId);

  assert.equal(asked.body.data?.status, "approved", JSON.stringify(asked.body));
  assert.deepEqual(refundsOf(bought.gatewayPaymentId), [149_800]);
});

// ------------------------------------------ certificates after a refund

/** A certificate for the course, as issuing writes it. */
async function certificateFor(userId: string, course: FlowCourse) {
  const id = await insertCertificate(flow.database, {
    publicCode: generateCertificateCode(),
    userId,
    courseId: course.id,
    recipientName: "Flow Learner",
    courseTitle: course.title,
    courseSlug: course.slug,
    academyName: "Flow Academy",
    siteOrigin: "https://flow.test",
    templateKey: "classic",
    templateVersion: 1,
    issuedOn: new Date().toISOString().slice(0, 10),
    issuedAt: new Date(),
    issuedBy: null,
    designId: null,
    ruleSnapshot: {},
  } as Parameters<typeof insertCertificate>[1]);
  return id!;
}

async function certificateStatus(id: string) {
  const row = await flow.database
    .selectFrom("certificates")
    .select("status")
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  return row.status;
}

await test("a refunded upgrade takes the whole course's certificate, though the part is kept", async () => {
  const course = await createCourse(flow, { price: 1_299 });
  const part = await partOf(course, 499);
  const { client, userId } = await signedUpLearner(flow, "certupgrade");
  await buy(client, [item(part)]);
  const upgrade = await buy(client, [item(course)]);
  const certificate = await certificateFor(userId, course);

  const refunded = await staffRefund(upgrade.orderId);

  assert.equal(refunded.status, 200, JSON.stringify(refunded.body));
  assert.equal(await certificateStatus(certificate), "revoked");
  // The part still opens its section.
  assert.equal((await play(client, course, 1)).status, 200);
});

/** `course` opens the whole of `linked` to whoever holds it. */
async function link(course: FlowCourse, linked: FlowCourse) {
  await flow.database
    .insertInto("course_links")
    .values({ course_id: course.id, linked_course_id: linked.id })
    .execute();
}

await test("a refund takes the certificates of the courses it opened through a link", async () => {
  const course = await createCourse(flow, { price: 999 });
  const linked = await createCourse(flow, { price: 799 });
  await link(course, linked);
  const { client, userId } = await signedUpLearner(flow, "certlinked");
  const bought = await buy(client, [item(course)]);
  assert.ok((await myCourseIds(client)).includes(linked.id));
  const certificate = await certificateFor(userId, linked);

  const asked = await requestRefund(client, bought.orderId);

  assert.equal(asked.body.data?.status, "approved", JSON.stringify(asked.body));
  assert.equal(await certificateStatus(certificate), "revoked");
});

await test("a linked course the learner bought on its own keeps its certificate", async () => {
  const course = await createCourse(flow, { price: 999 });
  const linked = await createCourse(flow, { price: 799 });
  const { client, userId } = await signedUpLearner(flow, "certown");
  await buy(client, [item(linked)]);
  await link(course, linked);
  const bought = await buy(client, [item(course)]);
  const certificate = await certificateFor(userId, linked);

  const asked = await requestRefund(client, bought.orderId);

  assert.equal(asked.body.data?.status, "approved", JSON.stringify(asked.body));
  assert.equal(await certificateStatus(certificate), "active");
});

// ------------------------------------------------ own refund requests

await test("a team member's refund request is approved by someone else, not by them", async () => {
  const course = await createCourse(flow, { price: 999 });
  const staff = await signedUpLearner(flow, "ownrefund");
  await grantPlatformRole(flow.database, {
    userId: staff.userId,
    roleId: SYSTEM_ROLES.admin.id,
  });
  const bought = await buy(staff.client, [item(course)]);
  const requestId = crypto.randomUUID();
  await flow.database
    .insertInto("refund_requests")
    .values({
      id: requestId,
      order_id: bought.orderId,
      user_id: staff.userId,
      reason: "Changed my mind.",
      status: "pending",
    })
    .execute();
  const review = (client: FlowClient) =>
    client.post(`/v1/refund-requests/${requestId}/review`, {
      action: "approve",
    });

  const own = await review(staff.client);

  assert.equal(own.status, 403, JSON.stringify(own.body));
  assert.equal(own.body.error?.code, "REFUND_REQUEST_OWN");
  assert.deepEqual(refundsOf(bought.gatewayPaymentId), []);
  const other = await review(admin);
  assert.equal(other.status, 200, JSON.stringify(other.body));
  assert.deepEqual(refundsOf(bought.gatewayPaymentId), [99_900]);
});

// ------------------------------------- refunds the gateway did not make

async function reconcileRefunds() {
  await createRefundReconciliationWorker({
    database: flow.database,
    paymentGateways: fakePaymentGateways(flow.gateway),
    staleAfterMinutes: 0,
  }).reconcileStaleRefunds();
}

/** What the server saw: every lesson of the course opened and played. */
async function playedEverything(userId: string, course: FlowCourse) {
  for (const lesson of course.lessons) {
    await flow.database
      .insertInto("lesson_playback_records")
      .values({
        user_id: userId,
        lesson_id: lesson.id,
        course_id: course.id,
        opens: 3,
        seconds: 600,
      })
      .onConflict((oc) =>
        oc.columns(["user_id", "lesson_id"]).doUpdateSet({
          opens: 3,
          seconds: 600,
          last_at: new Date(),
        }),
      )
      .execute();
  }
}

await test("asked again after the gateway failed the refund, a course played since goes to staff", async () => {
  const course = await createCourse(flow, { price: 1_299 });
  const { client, userId } = await signedUpLearner(flow, "failedplay");
  const bought = await buy(client, [item(course)]);
  flow.gateway.nextRefund("pending");
  const asked = await requestRefund(client, bought.orderId);
  assert.equal(asked.body.data?.status, "approved");
  const [first] = flow.gateway.refundsOf(bought.gatewayPaymentId);
  flow.gateway.failRefund(first!.gatewayRefundId);
  await reconcileRefunds();
  await playedEverything(userId, course);

  const again = await requestRefund(client, bought.orderId);

  assert.equal(again.status, 201, JSON.stringify(again.body));
  assert.equal(again.body.data?.status, "pending");
  assert.equal(flow.gateway.refundsOf(bought.gatewayPaymentId).length, 1);
});

// ------------------------------- a refund and an older order's period

await test("refunding a renewal does not give the earlier, ended purchase a new period", async () => {
  const DAY = 24 * 60 * 60 * 1000;
  const course = await createCourse(flow, { price: 999 });
  await flow.database
    .updateTable("course_access_rules")
    .set({ duration_type: "fixed_duration", duration_days: 90 })
    .where("course_id", "=", course.id)
    .execute();
  const { client, userId } = await signedUpLearner(flow, "renewal");
  const first = await buy(client, [item(course)]);
  // Bought 200 days ago: its 90 days ran out long since.
  const ranOut = new Date(Date.now() - 110 * DAY);
  await flow.database
    .updateTable("orders")
    .set({ paid_at: new Date(Date.now() - 200 * DAY) })
    .where("id", "=", first.orderId)
    .execute();
  await flow.database
    .updateTable("access_grants")
    .set({ valid_until: ranOut })
    .where("user_id", "=", userId)
    .where("course_id", "=", course.id)
    .execute();
  await flow.database
    .updateTable("enrollments")
    .set({ access_expires_at: ranOut })
    .where("user_id", "=", userId)
    .where("course_id", "=", course.id)
    .execute();
  const renewal = await buy(client, [item(course)]);

  const asked = await requestRefund(client, renewal.orderId);

  assert.equal(asked.body.data?.status, "approved", JSON.stringify(asked.body));
  assert.ok(!(await myCourseIds(client)).includes(course.id));
  assert.equal((await play(client, course, 2)).status, 403);
});

// ------------------------------- a refund still waiting at the gateway

await test("a refund the gateway has accepted takes the course at once, and a failed one gives it back", async () => {
  const course = await createCourse(flow, { price: 1_299 });
  const { client } = await signedUpLearner(flow, "pendingrefund");
  const bought = await buy(client, [item(course)]);
  flow.gateway.nextRefund("pending");

  const asked = await requestRefund(client, bought.orderId);

  assert.equal(asked.body.data?.status, "approved", JSON.stringify(asked.body));
  assert.equal(await orderStatus(bought.orderId), "paid");
  assert.ok(!(await myCourseIds(client)).includes(course.id));
  assert.equal((await play(client, course, 2)).status, 403);

  const [refund] = flow.gateway.refundsOf(bought.gatewayPaymentId);
  flow.gateway.failRefund(refund!.gatewayRefundId);
  await reconcileRefunds();

  assert.ok((await myCourseIds(client)).includes(course.id));
  assert.equal((await play(client, course, 2)).status, 200);
});

await test("staff refunding part of an order without naming a course leave it open while it waits", async () => {
  const course = await createCourse(flow, { price: 1_299 });
  const { client } = await signedUpLearner(flow, "partwaiting");
  const bought = await buy(client, [item(course)]);
  flow.gateway.nextRefund("pending");

  const part = await admin.post("/v1/refunds", {
    orderId: bought.orderId,
    amount: 50_000,
  });

  assert.equal(part.status, 200, JSON.stringify(part.body));
  assert.equal((await play(client, course, 2)).status, 200);
});

await flow.close();
