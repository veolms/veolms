/**
 * Who may give a course away: making a lesson free to watch is publishing
 * it, a bundle that costs nothing never grants a course only staff may
 * grant, a quiz pass waits while its refund is pending, and practising is
 * not watching.
 */
// First: the environment, before the API's config is read below.
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { createRefundReconciliationWorker } from "../../src/modules/commerce/fulfillment/refund-reconciliation.worker.ts";
import { readCourseWatchEvidence } from "../../src/modules/learning-progress/lesson-playback.repository.ts";
import { fakePaymentGateways } from "./setup/fake-payment-gateway.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import {
  createCourse,
  enrollForFree,
  myCourseIds,
} from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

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

const flow: FlowApp = await startFlowApp();
const admin = await signedInAdmin(flow);

/** A team member whose custom role holds just `permissionKeys`. */
async function teamMemberWith(permissionKeys: string[], label: string) {
  const account = await signedUpLearner(flow, label);
  const roleId = crypto.randomUUID();
  await flow.database
    .insertInto("roles")
    .values({ id: roleId, name: `${label}_${Date.now()}` })
    .execute();
  for (const key of permissionKeys) {
    const permission = await flow.database
      .selectFrom("permissions")
      .select("id")
      .where("permission_key", "=", key)
      .executeTakeFirstOrThrow();
    await flow.database
      .insertInto("role_permissions")
      .values({
        role_id: roleId,
        permission_id: permission.id,
        effect: "allow",
      })
      .execute();
  }
  await flow.database
    .insertInto("user_roles")
    .values({ user_id: account.userId, role_id: roleId })
    .execute();
  // A new sign-in, so the session carries the role.
  const client = flow.visitor();
  await client.signIn(account.learner.email);
  return client;
}

await test("only someone who may publish lessons can make one free to preview", async () => {
  const course = await createCourse(flow, { pricing: "paid" });
  const path = `/v1/courses/${course.id}/lessons/${course.lessons[1]!.id}`;
  const editor = await teamMemberWith(["lesson.details.update"], "detailsonly");

  const renamed = await editor.patch(path, { title: "Renamed" });
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body.error));
  const opened = await editor.patch(path, { isPreview: true });
  assert.equal(opened.status, 403, JSON.stringify(opened.body.error));

  const publisher = await teamMemberWith(["lesson.publish"], "publisher");
  const made = await publisher.patch(path, { isPreview: true });
  assert.equal(made.status, 200, JSON.stringify(made.body.error));
});

await test("a bundle that costs nothing never grants a course only staff may grant", async () => {
  const restricted = await createCourse(flow, {
    pricing: "free",
    access: "restricted",
  });
  const bundle = async (price: number) => {
    const made = await admin.post<{ id: string }>("/v1/bundles", {
      slug: `leftover-${price}-${Date.now()}`,
      title: "Leftover bundle",
      status: "published",
      price,
      courseIds: [restricted.id],
    });
    assert.ok(made.status < 300, JSON.stringify(made.body));
    return { itemType: "bundle", bundleId: made.body.data!.id };
  };
  const { client } = await signedUpLearner(flow, "freebundle");

  const free = await client.post("/v1/checkout/orders", {
    items: [await bundle(0)],
  });
  assert.equal(free.status, 403, JSON.stringify(free.body));
  assert.equal(free.body.error?.code, "COURSE_ACCESS_RESTRICTED");
  assert.deepEqual(await myCourseIds(client), []);

  const priced = await client.post("/v1/checkout/orders", {
    items: [await bundle(500)],
  });
  assert.ok(priced.status < 300, JSON.stringify(priced.body));
});

await test("time spent practising code does not count as time spent watching", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const lessonId = course.lessons[1]!.id;
  const made = await admin.post<{ id: string }>(
    `/v1/courses/${course.id}/coding-exercises`,
    { lessonId, title: "Practice", kind: "function" },
  );
  assert.equal(made.status, 201, JSON.stringify(made.body));
  const path = `/v1/coding-exercises/${made.body.data!.id}`;
  const written = await admin.patch<{ editable: { suiteHash: string } }>(path, {
    statement: "Write `one()`.",
    starterFiles: [{ path: "index.js", content: "" }],
    solutionFiles: [{ path: "index.js", content: "const one = () => 1;" }],
  });
  assert.equal(written.status, 200, JSON.stringify(written.body));
  const published = await admin.post(`${path}/publish`, {
    suiteHash: written.body.data!.editable.suiteHash,
    solutionPassed: true,
    starterFailed: true,
  });
  assert.equal(published.status, 200, JSON.stringify(published.body));

  const { client, userId } = await signedUpLearner(flow, "practiser");
  await enrollForFree(client, course);
  const listed = await client.get<{ items: { assignmentId: string }[] }>(
    `/v1/courses/${course.id}/lessons/${lessonId}/practice`,
  );
  const assignment = `/v1/coding-assignments/${listed.body.data!.items[0]!.assignmentId}`;
  const opened = await client.get<{ exercise: { versionId: string } }>(
    assignment,
  );
  const saved = await client.put(`${assignment}/draft`, {
    versionId: opened.body.data!.exercise.versionId,
    files: [{ path: "index.js", content: "// thinking" }],
    activeSeconds: 30,
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const credited = async () =>
    (await readCourseWatchEvidence(flow.database, userId, course.id))
      .creditedSeconds;
  const ledger = await flow.database
    .selectFrom("learning_daily_course_activity")
    .select("seconds")
    .where("user_id", "=", userId)
    .executeTakeFirstOrThrow();
  assert.ok(Number(ledger.seconds) > 0, "the practice was credited");
  assert.equal(await credited(), 0);

  // Watching on top of it still counts, in full.
  await flow.database
    .updateTable("learning_daily_course_activity")
    .set({ seconds: Number(ledger.seconds) + 100 })
    .where("user_id", "=", userId)
    .execute();
  assert.equal(await credited(), 100);
});

/** A free course with one quiz, sold as a paid quiz pass. */
async function quizPassCourse() {
  const course = await createCourse(flow, { pricing: "free", lessons: [{}] });
  const academy = await flow.database
    .selectFrom("academy")
    .select("id")
    .executeTakeFirstOrThrow();
  const pricingId = crypto.randomUUID();
  const quizId = crypto.randomUUID();
  const versionId = crypto.randomUUID();
  const assignmentId = crypto.randomUUID();
  await flow.database
    .insertInto("course_quiz_pricing")
    .values({
      id: pricingId,
      course_id: course.id,
      pricing_type: "paid",
      price: 199,
      sale_price: null,
    })
    .execute();
  await flow.database
    .insertInto("quizzes")
    .values({
      id: quizId,
      academy_id: academy.id,
      creator_id: FLOW_ADMIN.id,
      title: "Flow quiz",
      description: null,
      status: "published",
      deleted_at: null,
    })
    .execute();
  await flow.database
    .insertInto("quiz_versions")
    .values({
      id: versionId,
      quiz_id: quizId,
      version_number: 1,
      instructions: null,
      published_at: new Date(),
    })
    .execute();
  await flow.database
    .insertInto("quiz_assignments")
    .values({
      id: assignmentId,
      quiz_id: quizId,
      quiz_version_id: versionId,
      course_id: course.id,
      lesson_id: course.lessons[0]!.id,
      required: false,
      pass_percentage: 50,
      max_attempts: 3,
      time_limit_seconds: null,
      shuffle_questions: false,
      shuffle_options: false,
      feedback_mode: "after_submit",
      available_from: null,
      available_until: null,
    })
    .execute();
  return { course, pricingId, assignmentId };
}

/** A learner who bought the pass, and whose refund the gateway is still making. */
async function refundingPass() {
  const { course, pricingId, assignmentId } = await quizPassCourse();
  const { client } = await signedUpLearner(flow, "passrefund");
  await enrollForFree(client, course);
  const attempt = () =>
    client.post(`/v1/quiz-assignments/${assignmentId}/attempts`, {});
  const started = await client.post<{
    order: { id: string };
    gateway: { gatewayOrderId: string };
  }>("/v1/checkout/orders", {
    items: [{ itemType: "quiz", quizPricingId: pricingId }],
  });
  const { order, gateway } = started.body.data!;
  const paid = flow.gateway.pay(gateway.gatewayOrderId);
  await client.post("/v1/payments/verify", {
    orderId: order.id,
    gatewayOrderId: gateway.gatewayOrderId,
    ...paid,
  });
  const before = await attempt();
  assert.ok(before.status < 300, JSON.stringify(before.body));

  flow.gateway.nextRefund("pending");
  const refunded = await admin.post("/v1/refunds", {
    orderId: order.id,
    idempotencyKey: crypto.randomUUID(),
  });
  assert.equal(refunded.status, 200, JSON.stringify(refunded.body));
  const [refund] = flow.gateway.refundsOf(paid.gatewayPaymentId);
  return { attempt, refundId: refund!.gatewayRefundId };
}

const reconcile = () =>
  createRefundReconciliationWorker({
    database: flow.database,
    paymentGateways: fakePaymentGateways(flow.gateway),
    logger: silentLogger,
    staleAfterMinutes: 0,
  }).reconcileStaleRefunds();

async function assertRefused(attempt: () => ReturnType<FlowClient["post"]>) {
  const refused = await attempt();
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
  assert.equal(refused.body.error?.code, "QUIZ_ENROLLMENT_REQUIRED");
}

await test("a quiz pass waits while its refund is pending, and comes back if the refund fails", async () => {
  const { attempt, refundId } = await refundingPass();
  await assertRefused(attempt);

  flow.gateway.failRefund(refundId);
  await reconcile();
  const again = await attempt();
  assert.ok(again.status < 300, JSON.stringify(again.body));
});

await test("a quiz pass is gone once its pending refund settles", async () => {
  const { attempt, refundId } = await refundingPass();
  flow.gateway.settleRefund(refundId);
  await reconcile();
  await assertRefused(attempt);
});

await test("one refund failing gives back its own pass, not one another refund still holds", async () => {
  const first = await quizPassCourse();
  const second = await quizPassCourse();
  const { client } = await signedUpLearner(flow, "twopasses");
  await enrollForFree(client, first.course);
  await enrollForFree(client, second.course);
  const attempt = (assignmentId: string) => () =>
    client.post(`/v1/quiz-assignments/${assignmentId}/attempts`, {});
  const started = await client.post<{
    order: { id: string };
    gateway: { gatewayOrderId: string };
  }>("/v1/checkout/orders", {
    items: [first, second].map(({ pricingId }) => ({
      itemType: "quiz",
      quizPricingId: pricingId,
    })),
  });
  const { order, gateway } = started.body.data!;
  const paid = flow.gateway.pay(gateway.gatewayOrderId);
  await client.post("/v1/payments/verify", {
    orderId: order.id,
    gatewayOrderId: gateway.gatewayOrderId,
    ...paid,
  });
  const items = await flow.database
    .selectFrom("order_items")
    .select(["id", "quiz_pricing_id"])
    .where("order_id", "=", order.id)
    .execute();
  // Part of each price, so the two refunds do not make up the whole order.
  for (const { pricingId } of [first, second]) {
    flow.gateway.nextRefund("pending");
    const refunded = await admin.post("/v1/refunds", {
      orderId: order.id,
      orderItemId: items.find((item) => item.quiz_pricing_id === pricingId)!.id,
      amount: 100,
      idempotencyKey: crypto.randomUUID(),
    });
    assert.equal(refunded.status, 200, JSON.stringify(refunded.body));
  }
  await assertRefused(attempt(first.assignmentId));
  await assertRefused(attempt(second.assignmentId));

  const [refund] = flow.gateway.refundsOf(paid.gatewayPaymentId);
  flow.gateway.failRefund(refund!.gatewayRefundId);
  await reconcile();
  const again = await attempt(first.assignmentId)();
  assert.ok(again.status < 300, JSON.stringify(again.body));
  await assertRefused(attempt(second.assignmentId));
});

await flow.close();
