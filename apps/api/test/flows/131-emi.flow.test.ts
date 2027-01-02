/**
 * The academy's own interest-free EMI: a course paid in 3 parts, what each
 * part opens, and that none is ever charged or counted twice.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import { courseAccess, createCourse, play } from "./setup/flow-courses.ts";
import { fakePaymentGateways } from "./setup/fake-payment-gateway.ts";
import type { FlowCourse, FlowCourseOptions } from "./setup/flow-courses.ts";
import { sql } from "kysely";

const flow = await startFlowApp();
// The app's own code, loaded after the test settings above are in place.
const { createOutboxService } =
  await import("../../src/events/outbox.service.ts");
const { sendEmiReminders } =
  await import("../../src/modules/commerce/emi/emi.reminder.ts");
const { createRefundReconciliationWorker } =
  await import("../../src/modules/commerce/fulfillment/refund-reconciliation.worker.ts");
const { lockBuyerCheckout } =
  await import("../../src/modules/commerce/orders/order.repository.ts");
const admin = await signedInAdmin(flow);

const DAY = 24 * 60 * 60 * 1000;

interface Checkout {
  order: { id: string; status: string };
  gateway: { gatewayOrderId: string; amount: number } | null;
}
interface Access {
  access: "full" | "limited";
  enrolled: boolean;
  openSectionIds?: string[] | null;
  emi?: { parts: { amount: number; sectionIds: string[] }[] };
  emiPlan?: { paid: number; parts: { amount: number }[] };
}

/** A ₹12,000 course of three sections, two lessons in each. */
async function emiCourse(options: FlowCourseOptions & { video?: "none" } = {}) {
  const course = await createCourse(flow, {
    price: 12_000,
    ...options,
    lessons: Array.from({ length: 6 }, (_, index) => ({
      preview: index === 0,
      ...(options.video ? { video: options.video } : {}),
    })),
  });
  const first = await flow.database
    .selectFrom("course_sections")
    .select("id")
    .where("course_id", "=", course.id)
    .executeTakeFirstOrThrow();
  const sections = [first.id];
  for (const position of [2, 3]) {
    const id = crypto.randomUUID();
    sections.push(id);
    await flow.database
      .insertInto("course_sections")
      .values({
        id,
        course_id: course.id,
        title: `Section ${position}`,
        position,
        deleted_at: null,
      })
      .execute();
    for (const lesson of course.lessons.slice(
      (position - 1) * 2,
      position * 2,
    )) {
      await flow.database
        .updateTable("course_lessons")
        .set({ section_id: id })
        .where("id", "=", lesson.id)
        .execute();
    }
  }
  clearAllCaches();
  return { ...course, sections };
}

function checkout(
  client: FlowClient,
  course: FlowCourse,
  emi?: { number: number; rest?: boolean },
  couponCode?: string,
) {
  return client.post<Checkout>("/v1/checkout/orders", {
    items: [{ itemType: "course", courseId: course.id }],
    ...(emi ? { emi } : {}),
    ...(couponCode ? { couponCode } : {}),
  });
}

/** Pays an order's gateway window and tells the API, as the web app does. */
async function pay(client: FlowClient, order: Checkout) {
  const paid = flow.gateway.pay(order.gateway!.gatewayOrderId);
  const confirmed = await client.post("/v1/payments/verify", {
    orderId: order.order.id,
    gatewayOrderId: order.gateway!.gatewayOrderId,
    ...paid,
  });
  return { ...paid, confirmed };
}

async function buyEmi(
  client: FlowClient,
  course: FlowCourse,
  number: number,
  rest?: boolean,
  couponCode?: string,
) {
  const started = await checkout(
    client,
    course,
    { number, ...(rest ? { rest } : {}) },
    couponCode,
  );
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const order = started.body.data!;
  const paid = await pay(client, order);
  assert.equal(paid.confirmed.status, 200, JSON.stringify(paid.confirmed.body));
  return {
    orderId: order.order.id,
    amount: order.gateway!.amount,
    gatewayPaymentId: paid.gatewayPaymentId,
  };
}

async function accessOf(client: FlowClient, course: FlowCourse) {
  return (await courseAccess(client, course)).access as unknown as Access;
}

/** A published quiz on one of the course's lessons. */
async function giveQuiz(course: FlowCourse, number: number) {
  const created = await admin.post<{ id: string }>("/v1/quizzes/complete", {
    title: `EMI quiz ${crypto.randomUUID()}`,
    questions: [
      {
        questionType: "single_choice",
        prompt: "2 + 2 = ?",
        points: 1,
        options: [
          { text: "4", isCorrect: true },
          { text: "5", isCorrect: false },
        ],
      },
    ],
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const published = await admin.post<{
    versions: { id: string; publishedAt: string | null }[];
  }>(`/v1/quizzes/${created.body.data!.id}/publish`, {});
  const version = published.body.data!.versions.find((v) => v.publishedAt)!;
  const assigned = await admin.post(
    `/v1/courses/${course.id}/lessons/${course.lessons[number - 1]!.id}/quiz-assignment`,
    { quizVersionId: version.id, maxAttempts: 3 },
  );
  assert.ok(assigned.status < 300, JSON.stringify(assigned.body));
  return (assigned.body.data as { id: string }).id;
}

/** What video, the lesson's text, its quiz and coding answer. */
async function lessonAnswers(
  client: FlowClient,
  course: FlowCourse,
  number: number,
) {
  const lesson = course.lessons[number - 1]!;
  const base = `/v1/courses/${course.id}/lessons/${lesson.id}`;
  const answers = await Promise.all([
    play(client, course, number),
    client.get(`${base}/notes`),
    client.get(`${base}/notes/quizzes/${crypto.randomUUID()}`),
    client.get(`${base}/practice`),
  ]);
  return answers.map((answer) => answer.status);
}

const orderStatus = async (orderId: string) =>
  (
    await flow.database
      .selectFrom("orders")
      .select("status")
      .where("id", "=", orderId)
      .executeTakeFirstOrThrow()
  ).status;

const paidParts = async (courseId: string) =>
  (
    await flow.database
      .selectFrom("emi_plan_parts as part")
      .innerJoin("emi_plans as plan", "plan.id", "part.plan_id")
      .select("part.paid_order_id")
      .where("plan.course_id", "=", courseId)
      .where("part.paid_order_id", "is not", null)
      .execute()
  ).length;

const requestRefund = (client: FlowClient, orderId: string) =>
  client.post<{ status: string }>(`/v1/orders/${orderId}/refund-requests`, {
    reason: "The course was not what I expected.",
  });

await test("the course is offered in 3 EMIs, and Pay Now still charges the whole price", async () => {
  const course = await emiCourse();
  const { client } = await signedUpLearner(flow, "emi");

  const offered = await accessOf(client, course);
  assert.deepEqual(
    offered.emi?.parts.map((part) => [part.amount, part.sectionIds]),
    course.sections.map((id) => [400_000, [id]]),
  );

  const whole = await checkout(client, course);
  assert.equal(whole.body.data?.gateway?.amount, 1_200_000);
  await pay(client, whole.body.data!);
  const bought = await accessOf(client, course);
  assert.equal(bought.access, "full");
  assert.equal(bought.emi, undefined);
  assert.equal(bought.emiPlan, undefined);
});

await test("each EMI opens its share, and the server refuses the locked sections", async () => {
  const course = await emiCourse();
  const { client } = await signedUpLearner(flow, "emi");

  const quiz = await giveQuiz(course, 5);
  const startQuiz = async () =>
    (await client.post(`/v1/quiz-assignments/${quiz}/attempts`, {})).status;
  const first = await buyEmi(client, course, 1);
  assert.equal(first.amount, 400_000);
  const one = await accessOf(client, course);
  assert.equal(one.access, "limited");
  assert.deepEqual(one.openSectionIds, [course.sections[0]]);
  assert.equal(one.emiPlan?.paid, 1);
  assert.equal((await play(client, course, 2)).status, 200);
  // Video, text, its questions and coding of a section not paid for, and
  // the quiz on lesson 5.
  for (const number of [3, 5]) {
    assert.deepEqual(
      await lessonAnswers(client, course, number),
      [403, 403, 403, 403],
      `lesson ${number}`,
    );
  }
  assert.equal(await startQuiz(), 403);

  // Pay Now cannot sell the course a second time.
  const again = await checkout(client, course);
  assert.equal(again.status, 409);
  assert.equal(again.body.error?.code, "COURSE_ALREADY_OWNED");

  // EMI 2, paid early.
  assert.equal((await buyEmi(client, course, 2)).amount, 400_000);
  assert.equal((await play(client, course, 3)).status, 200);
  assert.deepEqual(
    await lessonAnswers(client, course, 5),
    [403, 403, 403, 403],
  );

  await buyEmi(client, course, 3);
  const all = await accessOf(client, course);
  assert.equal(all.access, "full");
  assert.equal(all.emiPlan, undefined);
  assert.equal((await play(client, course, 5)).status, 200);
  assert.equal(await startQuiz(), 201);

  const orders = await client.get<{
    orders: { id: string; emi?: { from: number; to: number; of: number } }[];
  }>("/v1/orders");
  const label = orders.body.data!.orders.find((o) => o.id === first.orderId);
  assert.deepEqual(label?.emi, { from: 1, to: 1, of: 3 });
});

await test("Pay the rest charges every unpaid EMI in one payment", async () => {
  const course = await emiCourse();
  const { client } = await signedUpLearner(flow, "emi");
  await buyEmi(client, course, 1);

  const rest = await buyEmi(client, course, 2, true);

  assert.equal(rest.amount, 800_000);
  assert.equal((await accessOf(client, course)).access, "full");
  assert.equal(await paidParts(course.id), 3);
});

await test("the total and the parts are fixed with EMI 1, coupon counted once", async () => {
  const course = await emiCourse();
  const { client, userId } = await signedUpLearner(flow, "emi");
  const code = `EMI${process.pid}`;
  const made = await admin.post("/v1/coupons", {
    code,
    discountType: "fixed",
    discountValue: 1_999,
    startsAt: new Date(Date.now() - DAY).toISOString(),
    expiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
  });
  assert.equal(made.status, 200, JSON.stringify(made.body));

  // ₹10,001 in three: the odd rupees are on EMI 1.
  assert.equal((await buyEmi(client, course, 1, false, code)).amount, 333_500);
  await flow.database
    .updateTable("course_pricing")
    .set({ price: 20_000, sale_price: 20_000 })
    .where("course_id", "=", course.id)
    .execute();
  clearAllCaches();

  assert.equal((await buyEmi(client, course, 2, false, code)).amount, 333_300);
  assert.equal((await buyEmi(client, course, 3)).amount, 333_300);
  const used = await flow.database
    .selectFrom("coupon_redemptions")
    .select("id")
    .where("user_id", "=", userId)
    .execute();
  assert.equal(used.length, 1);
});

await test("the same payment reported twice counts once", async () => {
  const course = await emiCourse();
  const { client } = await signedUpLearner(flow, "emi");
  const first = await buyEmi(client, course, 1);

  for (const delivery of [1, 2]) {
    const body = JSON.stringify({
      event: "payment.captured",
      gatewayPaymentId: first.gatewayPaymentId,
    });
    const answered = await flow
      .visitor()
      .request("POST", "/v1/webhooks/razorpay", body, {
        "x-razorpay-signature": flow.gateway.webhookSignatureFor(body),
        "x-razorpay-event-id": `evt_emi_${first.gatewayPaymentId}_${delivery}`,
      });
    assert.equal(answered.status, 200);
  }

  assert.equal(await paidParts(course.id), 1);
  assert.equal((await accessOf(client, course)).emiPlan?.paid, 1);
});

await test("two tabs never charge an EMI twice", async () => {
  const course = await emiCourse();
  const { client } = await signedUpLearner(flow, "emi");
  await buyEmi(client, course, 1);

  const tab = (await checkout(client, course, { number: 2 })).body.data!;
  const pressedAgain = (await checkout(client, course, { number: 2 })).body
    .data!;
  assert.equal(pressedAgain.order.id, tab.order.id);
  const rest = await checkout(client, course, { number: 2, rest: true });
  assert.equal(rest.status, 409);
  assert.equal(rest.body.error?.code, "CHECKOUT_IN_PROGRESS");

  // The first tab's window is long closed: "Pay the rest" replaces it.
  await flow.database
    .updateTable("payment_attempts")
    .set({ created_at: new Date(Date.now() - DAY) })
    .where(
      "payment_id",
      "in",
      flow.database
        .selectFrom("payments")
        .select("id")
        .where("order_id", "=", tab.order.id),
    )
    .execute();
  await buyEmi(client, course, 2, true);

  // And the old window's payment arrives all the same: kept as extra.
  await pay(client, tab);
  assert.notEqual(await orderStatus(tab.order.id), "paid");
  assert.equal(await paidParts(course.id), 3);

  // A page left open on EMI 2 cannot pay it again.
  const stale = await checkout(client, course, { number: 2 });
  assert.equal(stale.status, 409);
});

await test("a late EMI locks nothing that was open and reminds on the 1st and 5th", async () => {
  const course = await emiCourse();
  const { client, userId } = await signedUpLearner(flow, "emi");
  await buyEmi(client, course, 1);
  await flow.database
    .updateTable("emi_plan_parts")
    .set({ due_on: "2027-05-01" })
    .where("number", "=", 2)
    .where(
      "plan_id",
      "in",
      flow.database
        .selectFrom("emi_plans")
        .select("id")
        .where("user_id", "=", userId),
    )
    .execute();

  const outbox = createOutboxService();
  const remind = (day: string) =>
    sendEmiReminders(flow.database, outbox, new Date(`${day}T05:00:00Z`));
  for (const day of ["05-01", "05-02", "05-05", "05-09", "07-01"]) {
    await remind(`2027-${day}`);
  }
  const plan = await flow.database
    .selectFrom("emi_plans")
    .select("id")
    .where("user_id", "=", userId)
    .executeTakeFirstOrThrow();
  const reminders = await flow.database
    .selectFrom("outbox_events")
    .select("dedupe_key")
    .where("event_type", "=", "emi.due")
    .where("dedupe_key", "like", `emi.due:${plan.id}:%`)
    .orderBy("dedupe_key")
    .execute();
  assert.deepEqual(
    reminders.map((row) => row.dedupe_key),
    [`emi.due:${plan.id}:2:2027-05-01`, `emi.due:${plan.id}:2:2027-05-05`],
  );

  assert.equal((await play(client, course, 2)).status, 200);
  assert.equal((await buyEmi(client, course, 2)).amount, 400_000);
});

await test("a refund after EMI 1 ends the access and no later EMI can be paid", async () => {
  const course = await emiCourse();
  const { client } = await signedUpLearner(flow, "emi");
  const first = await buyEmi(client, course, 1);

  assert.equal((await requestRefund(client, first.orderId)).status, 201);

  assert.equal(await orderStatus(first.orderId), "refunded");
  assert.equal((await play(client, course, 2)).status, 403);
  const next = await checkout(client, course, { number: 2 });
  assert.equal(next.status, 409, JSON.stringify(next.body));
  const after = await accessOf(client, course);
  assert.equal(after.emiPlan, undefined);
  assert.equal(after.emi?.parts.length, 3, "it can be bought again");
});

await test("a refund after EMI 2 gives back both and ends the access", async () => {
  const course = await emiCourse();
  const { client } = await signedUpLearner(flow, "emi");
  const first = await buyEmi(client, course, 1);
  const second = await buyEmi(client, course, 2);

  assert.equal((await requestRefund(client, second.orderId)).status, 201);

  assert.equal(await orderStatus(first.orderId), "refunded");
  assert.equal(await orderStatus(second.orderId), "refunded");
  assert.equal((await play(client, course, 2)).status, 403);
  assert.equal((await play(client, course, 3)).status, 403);
  assert.equal((await checkout(client, course, { number: 3 })).status, 409);
});

await test("the 30 days count from EMI 1", async () => {
  const course = await emiCourse();
  const { client } = await signedUpLearner(flow, "emi");
  const first = await buyEmi(client, course, 1);
  const second = await buyEmi(client, course, 2);
  await flow.database
    .updateTable("orders")
    .set({ paid_at: new Date(Date.now() - 31 * DAY) })
    .where("id", "=", first.orderId)
    .execute();

  const refused = await requestRefund(client, second.orderId);

  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.equal(await orderStatus(second.orderId), "paid");
});

await test("staff giving the whole course ends the EMIs", async () => {
  const course = await emiCourse();
  const { client, userId } = await signedUpLearner(flow, "emi");
  await buyEmi(client, course, 1);

  const granted = await admin.post("/v1/access/grants", {
    userId,
    courseId: course.id,
  });
  assert.ok(granted.status < 300, JSON.stringify(granted.body));

  const after = await accessOf(client, course);
  assert.equal(after.access, "full");
  assert.equal(after.emiPlan, undefined);
  assert.equal((await checkout(client, course, { number: 2 })).status, 409);
});

await test("the certificate comes only with the whole course", async () => {
  const course = await emiCourse({ video: "none" });
  await flow.database
    .insertInto("course_settings")
    .values({
      id: crypto.randomUUID(),
      course_id: course.id,
      certificate_enabled: true,
    })
    .execute();
  clearAllCaches();
  const { client } = await signedUpLearner(flow, "emi");
  const named = await client.patch("/v1/auth/me", { displayName: "Asha Rao" });
  assert.equal(named.status, 200);
  const finish = (lessons: number[]) =>
    client.post(`/v1/learning-progress/${course.slug}/batch`, {
      items: lessons.map((number) => ({
        lessonId: course.lessons[number - 1]!.id,
        progressPercent: 100,
      })),
      watchedSeconds: 30,
      timeZone: "Asia/Kolkata",
    });
  const claim = () =>
    client.post(`/v1/certificates/courses/${course.slug}/claim`, {});

  await buyEmi(client, course, 1);
  await finish([1, 2]);
  assert.equal((await claim()).status, 409);

  await buyEmi(client, course, 2, true);
  await finish([1, 2, 3, 4, 5, 6]);
  assert.equal((await claim()).status, 201);
});

await test("the course setting and the limits decide where EMI is offered", async () => {
  const { client } = await signedUpLearner(flow, "emi");
  const offered = async (course: FlowCourse) =>
    (await accessOf(client, course)).emi?.parts.length ?? 0;
  const refused = async (course: FlowCourse) => {
    const answer = await checkout(client, course, { number: 1 });
    assert.equal(answer.status, 409, JSON.stringify(answer.body));
    assert.equal(answer.body.error?.code, "EMI_NOT_AVAILABLE");
  };

  // Staff save the setting with the price.
  const course = await emiCourse();
  const save = (emiParts: number) =>
    admin.put(`/v1/courses/${course.id}/pricing`, {
      price: 12_000,
      salePrice: 12_000,
      currency: "INR",
      emiParts,
    });
  assert.equal((await save(2)).status, 200);
  clearAllCaches();
  assert.equal(await offered(course), 2);
  assert.equal((await save(0)).status, 200);
  clearAllCaches();
  assert.equal(await offered(course), 0);
  await refused(course);

  // An EMI under ₹500.
  const cheap = await emiCourse({ price: 1_499 });
  assert.equal(await offered(cheap), 0);
  await refused(cheap);

  // Fewer sections than EMIs.
  const small = await createCourse(flow, { price: 12_000 });
  assert.equal(await offered(small), 0);
  await refused(small);

  // An unlisted course (part of another, sold on its own).
  const unlisted = await emiCourse();
  await flow.database
    .updateTable("courses")
    .set({ unlisted: true })
    .where("id", "=", unlisted.id)
    .execute();
  clearAllCaches();
  await refused(unlisted);
});

/** A course whose buyer gets all of `course` with it, through a link. */
async function courseThatBrings(course: FlowCourse) {
  const parent = await createCourse(flow, { price: 999 });
  const linked = await admin.post(`/v1/courses/${parent.id}/linked-courses`, {
    linkedCourseId: course.id,
  });
  assert.ok(linked.status < 300, JSON.stringify(linked.body));
  clearAllCaches();
  return parent;
}

async function buyWhole(client: FlowClient, course: FlowCourse) {
  const started = await checkout(client, course);
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const order = started.body.data!;
  assert.equal((await pay(client, order)).confirmed.status, 200);
  return order.order.id;
}

await test("a link giving the whole course ends the EMIs; refunding its purchase leaves the EMI share", async () => {
  const course = await emiCourse();
  const parent = await courseThatBrings(course);
  const { client } = await signedUpLearner(flow, "emi");
  await buyEmi(client, course, 1);

  const parentOrder = await buyWhole(client, parent);

  assert.equal((await play(client, course, 5)).status, 200);
  assert.equal((await accessOf(client, course)).emiPlan, undefined);
  assert.equal((await checkout(client, course, { number: 2 })).status, 409);

  assert.equal((await requestRefund(client, parentOrder)).status, 201);

  assert.equal((await play(client, course, 2)).status, 200, "EMI 1 is paid");
  assert.equal((await play(client, course, 3)).status, 403);
  assert.equal((await accessOf(client, course)).emiPlan?.paid, 1);
});

// Whichever plan the database happens to read last.
for (const last of ["old", "new"] as const) {
  await test(`a link that ends gives back the newest plan, not one that ran out (${last} read last)`, async () => {
    const course = await emiCourse();
    const parent = await courseThatBrings(course);
    const { client, userId } = await signedUpLearner(flow, "emi");
    await buyEmi(client, course, 1);
    const ranOut = new Date(Date.now() - DAY);
    await flow.database
      .updateTable("access_grants")
      .set({ valid_until: ranOut })
      .where("user_id", "=", userId)
      .execute();
    await flow.database
      .updateTable("enrollments")
      .set({ access_expires_at: ranOut })
      .where("user_id", "=", userId)
      .execute();
    const old = await flow.database
      .selectFrom("emi_plans")
      .select("id")
      .where("user_id", "=", userId)
      .executeTakeFirstOrThrow();
    await buyEmi(client, course, 1);
    await buyEmi(client, course, 2);
    await flow.database
      .updateTable("emi_plans")
      .set({ access_until: ranOut })
      .where("id", "=", old.id)
      .execute();
    // The row written last is the one read last.
    await flow.database
      .updateTable("emi_plans")
      .set({ total_amount: 1_200_000 })
      .where("user_id", "=", userId)
      .where("id", last === "old" ? "=" : "!=", old.id)
      .execute();
    const parentOrder = await buyWhole(client, parent);

    assert.equal((await requestRefund(client, parentOrder)).status, 201);

    assert.equal((await play(client, course, 3)).status, 200, "EMI 2 is paid");
    assert.equal((await play(client, course, 5)).status, 403);
    assert.equal((await accessOf(client, course)).emiPlan?.paid, 2);
  });
}

await test("a refunded EMI leaves the course a link gave", async () => {
  const course = await emiCourse();
  const parent = await courseThatBrings(course);
  const { client } = await signedUpLearner(flow, "emi");
  const first = await buyEmi(client, course, 1);
  await buyWhole(client, parent);

  assert.equal((await requestRefund(client, first.orderId)).status, 201);

  assert.equal(await orderStatus(first.orderId), "refunded");
  assert.equal((await play(client, course, 5)).status, 200);
});

await test("a refund the gateway fails for one EMI still gives back the others, and a retry finishes", async () => {
  const course = await emiCourse();
  const { client } = await signedUpLearner(flow, "emi");
  const first = await buyEmi(client, course, 1);
  const second = await buyEmi(client, course, 2);
  const third = await buyEmi(client, course, 3);
  const refundPayment = flow.gateway.refundPayment.bind(flow.gateway);
  flow.gateway.refundPayment = (input) =>
    input.gatewayPaymentId === second.gatewayPaymentId
      ? Promise.reject(new Error("the gateway is down"))
      : refundPayment(input);
  const refund = () => admin.post(`/v1/orders/${first.orderId}/refund`, {});

  assert.ok((await refund()).status >= 400);
  assert.equal(await orderStatus(first.orderId), "refunded");
  assert.equal(await orderStatus(second.orderId), "paid");
  assert.equal(await orderStatus(third.orderId), "refunded");

  flow.gateway.refundPayment = refundPayment;
  const retried = await refund();

  assert.ok(retried.status < 300, JSON.stringify(retried.body));
  assert.equal(await orderStatus(second.orderId), "refunded");
});

await test("a part refund nobody heard back of does not stand for the whole EMI", async () => {
  const course = await emiCourse();
  const { client } = await signedUpLearner(flow, "emi");
  const first = await buyEmi(client, course, 1);
  const second = await buyEmi(client, course, 2);
  flow.gateway.nextRefund("lost");
  const part = await admin.post(`/v1/orders/${second.orderId}/refund`, {
    amount: 100_000,
    idempotencyKey: crypto.randomUUID(),
  });
  assert.ok(part.status >= 400, JSON.stringify(part.body));

  const whole = await admin.post(`/v1/orders/${first.orderId}/refund`, {});

  assert.ok(whole.status < 300, JSON.stringify(whole.body));
  assert.deepEqual(
    flow.gateway.refundsOf(second.gatewayPaymentId).map((r) => r.amount),
    [100_000, 300_000],
  );
  assert.equal(await orderStatus(second.orderId), "refunded");
});

/** The gateway takes the refund of this payment and answers for it later. */
function settleLater(gatewayPaymentId: string) {
  const refundPayment = flow.gateway.refundPayment.bind(flow.gateway);
  flow.gateway.refundPayment = (input) => {
    flow.gateway.refundPayment = refundPayment;
    if (input.gatewayPaymentId === gatewayPaymentId) {
      flow.gateway.nextRefund("pending");
    } else {
      settleLater(gatewayPaymentId);
    }
    return refundPayment(input);
  };
}

/** The gateway answers that the refund it took has failed. */
async function failRefundOf(gatewayPaymentId: string) {
  flow.gateway.failRefund(
    flow.gateway.refundsOf(gatewayPaymentId).at(-1)!.gatewayRefundId,
  );
  const quiet = () => {};
  const logger = {
    info: quiet,
    warn: quiet,
    error: quiet,
    debug: quiet,
    child: () => logger,
  } as never;
  await createRefundReconciliationWorker({
    database: flow.database,
    paymentGateways: fakePaymentGateways(flow.gateway),
    logger,
    staleAfterMinutes: 0,
  }).reconcileStaleRefunds();
}

const refundOrder = (orderId: string) =>
  admin.post(`/v1/orders/${orderId}/refund`, {});

async function giveWholeCourse(userId: string, course: FlowCourse) {
  const granted = await admin.post("/v1/access/grants", {
    userId,
    courseId: course.id,
  });
  assert.ok(granted.status < 300, JSON.stringify(granted.body));
}

await test("an EMI refund the gateway failed later is sent anew when asked again", async () => {
  const course = await emiCourse();
  const { client } = await signedUpLearner(flow, "emi");
  const first = await buyEmi(client, course, 1);
  const second = await buyEmi(client, course, 2);
  settleLater(second.gatewayPaymentId);
  assert.ok((await refundOrder(first.orderId)).status < 300);
  await failRefundOf(second.gatewayPaymentId);
  assert.equal(await orderStatus(second.orderId), "paid");

  const retried = await refundOrder(first.orderId);

  assert.ok(retried.status < 300, JSON.stringify(retried.body));
  assert.equal(await orderStatus(second.orderId), "refunded");
});

await test("a refund waits for the buyer's payment in progress", async () => {
  const course = await emiCourse();
  const { client, userId } = await signedUpLearner(flow, "emi");
  const first = await buyEmi(client, course, 1);
  let refund!: ReturnType<typeof refundOrder>;

  await flow.database.transaction().execute(async (trx) => {
    await lockBuyerCheckout(trx, userId);
    refund = refundOrder(first.orderId);
    await new Promise((resolve) => setTimeout(resolve, 700));
    const reserved = await flow.database
      .selectFrom("refunds")
      .select("id")
      .where("order_id", "=", first.orderId)
      .execute();
    assert.equal(reserved.length, 0);
  });

  assert.ok((await refund).status < 300);
});

await test("access staff extended is what a later EMI goes by", async () => {
  const course = await emiCourse();
  const { client, userId } = await signedUpLearner(flow, "emi");
  await buyEmi(client, course, 1);
  await flow.database
    .updateTable("emi_plans")
    .set({ access_until: new Date(Date.now() - DAY) })
    .where("user_id", "=", userId)
    .execute();
  await flow.database
    .updateTable("access_grants")
    .set({ valid_until: new Date(Date.now() + 30 * DAY) })
    .where("user_id", "=", userId)
    .execute();

  assert.equal((await buyEmi(client, course, 2)).amount, 400_000);
});

await test("an EMI 1 paid after part of the course was given takes none of it away", async () => {
  const course = await emiCourse();
  const parent = await courseThatBrings(course);
  await flow.database
    .updateTable("course_links")
    .set({ section_ids: [course.sections[2]!] })
    .where("course_id", "=", parent.id)
    .execute();
  clearAllCaches();
  const { client, userId } = await signedUpLearner(flow, "emi");
  const started = await checkout(client, course, { number: 1 });
  await giveWholeCourse(userId, parent);

  await pay(client, started.body.data!);

  assert.equal((await play(client, course, 5)).status, 200);
  assert.equal((await play(client, course, 2)).status, 403);
});

// A bought link leaves upgrade credit; one staff gave leaves none.
for (const how of ["bought", "given"] as const) {
  await test(`part of a course already held (${how}) is not bought by EMI`, async () => {
    const course = await emiCourse();
    const parent = await courseThatBrings(course);
    await flow.database
      .updateTable("course_links")
      .set({ section_ids: [course.sections[2]!] })
      .where("course_id", "=", parent.id)
      .execute();
    clearAllCaches();
    const { client, userId } = await signedUpLearner(flow, "emi");
    if (how === "bought") await buyWhole(client, parent);
    else await giveWholeCourse(userId, parent);

    assert.equal((await accessOf(client, course)).emi, undefined);
    const refused = await checkout(client, course, { number: 1 });
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal((await play(client, course, 5)).status, 200);
  });
}

for (const when of ["before", "during"] as const) {
  await test(`a refund that fails leaves the whole course staff gave ${when} it`, async () => {
    const course = await emiCourse();
    const { client, userId } = await signedUpLearner(flow, "emi");
    const first = await buyEmi(client, course, 1);
    if (when === "before") await giveWholeCourse(userId, course);
    settleLater(first.gatewayPaymentId);
    assert.ok((await refundOrder(first.orderId)).status < 300);
    if (when === "during") await giveWholeCourse(userId, course);

    await failRefundOf(first.gatewayPaymentId);

    assert.equal((await play(client, course, 5)).status, 200);
  });
}

await test("a refund that fails gives back only the EMIs paid", async () => {
  const course = await emiCourse();
  const { client } = await signedUpLearner(flow, "emi");
  const first = await buyEmi(client, course, 1);
  settleLater(first.gatewayPaymentId);
  assert.ok((await refundOrder(first.orderId)).status < 300);

  await failRefundOf(first.gatewayPaymentId);

  assert.equal((await play(client, course, 2)).status, 200);
  assert.equal((await play(client, course, 3)).status, 403);
});

await test("an older plan of the course is not reminded of", async () => {
  const course = await emiCourse();
  const { client, userId } = await signedUpLearner(flow, "emi");
  await buyEmi(client, course, 1);
  const old = crypto.randomUUID();
  await sql`
    insert into emi_plans
    select (jsonb_populate_record(p, jsonb_build_object(
      'id', ${old}::text, 'started_at', p.started_at - interval '1 day'))).*
    from emi_plans p where p.user_id = ${userId}
  `.execute(flow.database);
  await sql`
    insert into emi_plan_parts
    select (jsonb_populate_record(part, jsonb_build_object(
      'plan_id', ${old}::text, 'paid_order_id', null, 'reminded_on', null,
      'due_on', '2028-03-01'))).*
    from emi_plan_parts part
    join emi_plans p on p.id = part.plan_id
    where p.user_id = ${userId} and p.id <> ${old}::uuid and part.number = 2
  `.execute(flow.database);

  await sendEmiReminders(
    flow.database,
    createOutboxService(),
    new Date("2028-03-01T05:00:00Z"),
  );

  const reminded = await flow.database
    .selectFrom("outbox_events")
    .select("id")
    .where("dedupe_key", "like", `emi.due:${old}:%`)
    .execute();
  assert.equal(reminded.length, 0);
});

test.after(async () => {
  await flow.close();
});
