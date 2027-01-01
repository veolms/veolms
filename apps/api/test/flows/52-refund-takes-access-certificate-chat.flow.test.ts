/**
 * A refund staff make from Orders takes back what the purchase gave: the
 * course (it no longer plays and leaves My Courses), its certificate
 * (the public check says "revoked") and the learner's place in the course
 * group (they leave its members).
 *
 * Razorpay usually settles a refund at once. Dodo Payments accepts it first
 * and reports it done later, by webhook; until then the course is held, and
 * if the gateway fails the refund the learner gets everything back.
 * Preserve access keeps it all.
 */
// First: points the API at the flow tests' own database before any
// module reads its config (see setup/flow-env.ts).
import "./setup/flow-env.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";

import { generateCertificateCode } from "../../src/modules/certificates/certificate-code.ts";
import { insertCertificate } from "../../src/modules/certificates/certificates.repository.ts";
import { createRefundReconciliationWorker } from "../../src/modules/commerce/fulfillment/refund-reconciliation.worker.ts";
import { fakePaymentGateways } from "./setup/fake-payment-gateway.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import {
  createCourse,
  myCourseIds,
  play,
  type FlowCourse,
} from "./setup/flow-courses.ts";

/** The reconciliation worker's log, kept quiet. */
const silentLogger = {
  level: "silent",
  fatal() {},
  error() {},
  warn() {},
  info() {},
  debug() {},
  trace() {},
  silent() {},
  child() {
    return silentLogger;
  },
} as unknown as Parameters<
  typeof createRefundReconciliationWorker
>[0]["logger"];

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

function ok<T>(
  response: { status: number; body: { data?: T; error?: unknown } },
  status = 200,
): T {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

/** "Buy now" and pay. */
async function buy(client: FlowClient, course: FlowCourse) {
  const started = ok<{
    order: { id: string };
    gateway: { gatewayOrderId: string } | null;
  }>(
    await client.post("/v1/checkout/orders", {
      items: [{ itemType: "course", courseId: course.id }],
    }),
  );
  assert.ok(started.gateway);
  const paid = flow.gateway.pay(started.gateway.gatewayOrderId);
  ok(
    await client.post("/v1/payments/verify", {
      orderId: started.order.id,
      gatewayOrderId: started.gateway.gatewayOrderId,
      ...paid,
    }),
  );
  return { orderId: started.order.id, gatewayPaymentId: paid.gatewayPaymentId };
}

async function groupOf(course: FlowCourse) {
  return ok<{ room: { id: string } }>(
    await admin.post(`/v1/chat/courses/${course.id}/room`),
  ).room.id;
}

async function isMember(roomId: string, userId: string) {
  const row = await flow.database
    .selectFrom("chat_members")
    .select("state")
    .where("room_id", "=", roomId)
    .where("user_id", "=", userId)
    .executeTakeFirst();
  return row?.state === "active";
}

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

async function orderStatus(orderId: string) {
  const row = await flow.database
    .selectFrom("orders")
    .select("status")
    .where("id", "=", orderId)
    .executeTakeFirstOrThrow();
  return row.status;
}

/** A learner who bought the course, is in its group and holds its certificate. */
async function boughtWithEverything(label: string) {
  const course = await createCourse(flow, { price: 999 });
  const roomId = await groupOf(course);
  const { client, userId } = await signedUpLearner(flow, label);
  const bought = await buy(client, course);
  const certificate = await certificateFor(userId, course);
  assert.equal((await play(client, course, 2)).status, 200);
  assert.ok(await isMember(roomId, userId), "in the group after buying");
  return { course, roomId, client, userId, certificate, ...bought };
}

async function assertAllTaken(
  learner: Awaited<ReturnType<typeof boughtWithEverything>>,
) {
  clearAllCaches();
  assert.equal((await play(learner.client, learner.course, 2)).status, 403);
  assert.ok(!(await myCourseIds(learner.client)).includes(learner.course.id));
  assert.equal(await certificateStatus(learner.certificate), "revoked");
  // As the learner sees it: the group is gone from their chat list and
  // its messages are refused.
  const listed = ok<{ rooms: Array<{ id: string }> }>(
    await learner.client.get("/v1/chat/rooms"),
  ).rooms.map((room) => room.id);
  assert.ok(!listed.includes(learner.roomId), "the group left the chat list");
  assert.notEqual(
    (await learner.client.get(`/v1/chat/rooms/${learner.roomId}/messages`))
      .status,
    200,
    "the group's messages are refused",
  );
  assert.equal(
    await isMember(learner.roomId, learner.userId),
    false,
    "out of the course group",
  );
}

/** The gateway reporting a refund it completed, signed as it signs them. */
function deliverRefundProcessed(gatewayRefundId: string) {
  const body = JSON.stringify({ event: "refund.processed", gatewayRefundId });
  return flow.visitor().request("POST", "/v1/webhooks/razorpay", body, {
    "x-razorpay-signature": flow.gateway.webhookSignatureFor(body),
    "x-razorpay-event-id": `evt_${gatewayRefundId}_processed`,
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

function reconcile() {
  return createRefundReconciliationWorker({
    database: flow.database,
    paymentGateways: fakePaymentGateways(flow.gateway),
    logger: silentLogger,
    staleAfterMinutes: 0,
  }).reconcileStaleRefunds();
}

await test("a refund settled at once takes the course, its certificate and the group", async () => {
  const learner = await boughtWithEverything("instantrefund");

  ok(await admin.post("/v1/refunds", { orderId: learner.orderId }));

  assert.equal(await orderStatus(learner.orderId), "refunded");
  await assertAllTaken(learner);
});

await test("a refund the gateway completes later holds the course until then, then takes everything", async () => {
  const learner = await boughtWithEverything("laterrefund");
  flow.gateway.nextRefund("pending");

  ok(await admin.post("/v1/refunds", { orderId: learner.orderId }));

  // Accepted, not sent yet: the order is still paid, but the course is held.
  assert.equal(await orderStatus(learner.orderId), "paid");
  clearAllCaches();
  assert.equal((await play(learner.client, learner.course, 2)).status, 403);
  assert.equal(
    await isMember(learner.roomId, learner.userId),
    false,
    "out of the group while the refund is held",
  );

  const [refund] = flow.gateway.refundsOf(learner.gatewayPaymentId);
  flow.gateway.settleRefund(refund!.gatewayRefundId);
  assert.equal(
    (await deliverRefundProcessed(refund!.gatewayRefundId)).status,
    200,
  );
  await waitFor(
    async () => (await orderStatus(learner.orderId)) === "refunded",
    "the webhook records the refund",
  );
  await assertAllTaken(learner);

  // A second delivery of the same event changes nothing.
  assert.equal(
    (await deliverRefundProcessed(refund!.gatewayRefundId)).status,
    200,
  );
  await assertAllTaken(learner);
});

await test("a refund completed later and found by the reconciliation worker takes everything too", async () => {
  const learner = await boughtWithEverything("reconciledrefund");
  flow.gateway.nextRefund("pending");
  ok(await admin.post("/v1/refunds", { orderId: learner.orderId }));

  const [refund] = flow.gateway.refundsOf(learner.gatewayPaymentId);
  flow.gateway.settleRefund(refund!.gatewayRefundId);
  await reconcile();

  assert.equal(await orderStatus(learner.orderId), "refunded");
  await assertAllTaken(learner);
});

await test("a refund the gateway fails gives the course, certificate and group back", async () => {
  const learner = await boughtWithEverything("failedrefund");
  flow.gateway.nextRefund("pending");
  ok(await admin.post("/v1/refunds", { orderId: learner.orderId }));

  const [refund] = flow.gateway.refundsOf(learner.gatewayPaymentId);
  flow.gateway.failRefund(refund!.gatewayRefundId);
  await reconcile();

  clearAllCaches();
  assert.equal(await orderStatus(learner.orderId), "paid");
  assert.equal((await play(learner.client, learner.course, 2)).status, 200);
  assert.equal(await certificateStatus(learner.certificate), "active");
  assert.ok(
    await isMember(learner.roomId, learner.userId),
    "back in the group",
  );
});

await test("preserve access keeps the course, its certificate and the group", async () => {
  const learner = await boughtWithEverything("preservedrefund");

  ok(
    await admin.post("/v1/refunds", {
      orderId: learner.orderId,
      preserveAccess: true,
    }),
  );

  clearAllCaches();
  assert.equal(await orderStatus(learner.orderId), "refunded");
  assert.equal((await play(learner.client, learner.course, 2)).status, 200);
  assert.equal(await certificateStatus(learner.certificate), "active");
  assert.ok(await isMember(learner.roomId, learner.userId));
});

await flow.close();
