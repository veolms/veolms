/**
 * A refund the payment provider refuses without saying whether it made one
 * (Dodo Payments answered "Insufficient funds in wallet" with a 409, the
 * status it also uses for a refund in progress) leaves a hold on the order's
 * money in case it did. Staff then saw "already fully refunded" while the
 * Refund button was still offered, though nothing had been refunded.
 *
 * Now: Orders says a refund is waiting and offers no second one; the
 * reconciliation worker asks the provider, and when the payment has no
 * refund there the hold is released and the order can be refunded again.
 * A hold whose refund was made stays.
 */
// First: points the API at the flow tests' own database before any
// module reads its config (see setup/flow-env.ts).
import "./setup/flow-env.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";

import { createRefundReconciliationWorker } from "../../src/modules/commerce/fulfillment/refund-reconciliation.worker.ts";
import { fakePaymentGateways } from "./setup/fake-payment-gateway.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, play, type FlowCourse } from "./setup/flow-courses.ts";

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

/** Staff pressing Confirm Refund, as the dialog sends it: with a fresh key. */
function confirmRefund(orderId: string) {
  return admin.post<{ status: string }>("/v1/refunds", {
    orderId,
    idempotencyKey: crypto.randomUUID(),
  });
}

/** The order as the Orders page shows it. */
async function adminOrder(orderId: string) {
  return ok<{ status: string; admin: { refundWaiting?: boolean } }>(
    await admin.get(`/v1/orders/${orderId}?view=admin`),
  );
}

function reconcile() {
  return createRefundReconciliationWorker({
    database: flow.database,
    paymentGateways: fakePaymentGateways(flow.gateway),
    logger: silentLogger,
    staleAfterMinutes: 0,
  }).reconcileStaleRefunds();
}

async function bought(label: string) {
  const course = await createCourse(flow, { price: 999 });
  const { client } = await signedUpLearner(flow, label);
  return { course, client, ...(await buy(client, course)) };
}

await test("a refusal that leaves it unclear holds the money, says so, and is released once the provider has no refund", async () => {
  const learner = await bought("unclearrefusal");
  flow.gateway.nextRefund("unclear");

  const refused = await confirmRefund(learner.orderId);
  assert.equal(refused.status, 422, JSON.stringify(refused.body));
  assert.deepEqual(flow.gateway.refundsOf(learner.gatewayPaymentId), []);

  // Held in case a refund was made: Orders says a refund is waiting and
  // offers none, and a second press says the same, not "fully refunded".
  assert.equal((await adminOrder(learner.orderId)).admin.refundWaiting, true);
  const again = await confirmRefund(learner.orderId);
  assert.equal(again.status, 400);
  assert.match(
    String((again.body.error as { message?: string })?.message),
    /waiting on the payment provider/,
  );
  // The learner keeps the course meanwhile.
  clearAllCaches();
  assert.equal((await play(learner.client, learner.course, 2)).status, 200);

  // The provider has no refund of this payment: the hold is released.
  await reconcile();
  const released = await adminOrder(learner.orderId);
  assert.equal(released.admin.refundWaiting, false);
  assert.equal(released.status, "paid");

  // And the order can be refunded, once.
  ok(await confirmRefund(learner.orderId));
  assert.equal((await adminOrder(learner.orderId)).status, "refunded");
  assert.equal(flow.gateway.refundsOf(learner.gatewayPaymentId).length, 1);
  clearAllCaches();
  assert.equal((await play(learner.client, learner.course, 2)).status, 403);
});

await test("a hold whose refund the provider did make is not released", async () => {
  const learner = await bought("lostanswer");
  flow.gateway.nextRefund("lost");

  await confirmRefund(learner.orderId);
  assert.equal(flow.gateway.refundsOf(learner.gatewayPaymentId).length, 1);

  await reconcile();
  assert.equal((await adminOrder(learner.orderId)).admin.refundWaiting, true);
  assert.equal((await confirmRefund(learner.orderId)).status, 400);
  assert.equal(flow.gateway.refundsOf(learner.gatewayPaymentId).length, 1);
});

await test("a refund the provider accepted and completes later is shown waiting, with no second refund offered", async () => {
  const learner = await bought("acceptedlater");
  flow.gateway.nextRefund("pending");

  ok(await confirmRefund(learner.orderId));
  assert.equal((await adminOrder(learner.orderId)).admin.refundWaiting, true);
  assert.equal((await confirmRefund(learner.orderId)).status, 400);

  const [refund] = flow.gateway.refundsOf(learner.gatewayPaymentId);
  flow.gateway.settleRefund(refund!.gatewayRefundId);
  await reconcile();
  const done = await adminOrder(learner.orderId);
  assert.equal(done.status, "refunded");
  assert.equal(done.admin.refundWaiting, false);
});

await flow.close();
