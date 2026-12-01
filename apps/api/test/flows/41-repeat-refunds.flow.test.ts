/**
 * One automatic refund per learner and course: the first request is refunded
 * at once, a later one for the same course (bought again, or inside a
 * bundle) waits for staff, who see it on the Orders screen and answer it.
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
} from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

interface CheckoutOrder {
  order: { id: string };
  gateway: { gatewayOrderId: string; amount: number } | null;
}

type Item =
  | { itemType: "course"; courseId: string }
  | { itemType: "bundle"; bundleId: string };

async function buyItem(client: FlowClient, item: Item) {
  const started = await client.post<CheckoutOrder>("/v1/checkout/orders", {
    items: [item],
  });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const order = started.body.data!;
  const paid = flow.gateway.pay(order.gateway!.gatewayOrderId);
  const confirmed = await client.post("/v1/payments/verify", {
    orderId: order.order.id,
    gatewayOrderId: order.gateway!.gatewayOrderId,
    ...paid,
  });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  return { orderId: order.order.id, paymentId: paid.gatewayPaymentId };
}

const buy = (client: FlowClient, course: FlowCourse) =>
  buyItem(client, { itemType: "course", courseId: course.id });

const askRefund = (client: FlowClient, orderId: string) =>
  client.post<{ id: string; status: string }>(
    `/v1/orders/${orderId}/refund-requests`,
    { reason: "Changed my mind." },
  );

async function refundOption(client: FlowClient, orderId: string) {
  const response = await client.get<{
    orders: {
      id: string;
      refund?: {
        eligible: boolean;
        requestStatus: string | null;
        staffReview?: true;
      };
    }[];
  }>("/v1/orders?limit=50");
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!.orders.find((order) => order.id === orderId)
    ?.refund;
}

interface Entry {
  kind: string;
  id: string;
  repeat?: boolean;
  amount: number;
  order: { id: string };
}

async function waiting(orderId: string, include = true) {
  const response = await admin.get<{ entries: Entry[] }>(
    `/v1/orders/needs-refund?limit=100${include ? "&include=refund_requests" : ""}`,
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!.entries.find(
    (entry) => entry.kind === "refund_request" && entry.order.id === orderId,
  );
}

const refundsOf = (paymentId: string) =>
  flow.gateway.refundsOf(paymentId).map((refund) => refund.amount);

async function bundleOf(...courses: FlowCourse[]) {
  const response = await admin.post<{ id: string }>("/v1/bundles", {
    slug: `repeat-${Date.now()}-${Math.floor(Math.random() * 10_000)}`,
    title: "Repeat refund bundle",
    status: "published",
    price: 1500,
    courseIds: courses.map((course) => course.id),
  });
  assert.ok(response.status < 300, JSON.stringify(response.body));
  return response.body.data!.id;
}

await test("a course bought again after a refund is not refunded automatically a second time", async () => {
  const course = await createCourse(flow, { price: 800 });
  const { client } = await signedUpLearner(flow, "repeat");

  const first = await buy(client, course);
  assert.equal(
    (await refundOption(client, first.orderId))?.staffReview,
    undefined,
  );
  const refunded = await askRefund(client, first.orderId);
  assert.equal(refunded.body.data?.status, "approved");
  assert.deepEqual(refundsOf(first.paymentId), [80_000]);

  const second = await buy(client, course);
  const option = await refundOption(client, second.orderId);
  assert.equal(option?.eligible, true);
  assert.equal(option?.staffReview, true);

  const asked = await askRefund(client, second.orderId);
  assert.equal(asked.status, 201, JSON.stringify(asked.body));
  assert.equal(asked.body.data?.status, "pending");
  assert.deepEqual(refundsOf(second.paymentId), []);
  assert.ok((await myCourseIds(client)).includes(course.id), "still held");

  // Staff see it, and their approval refunds it as any other.
  const entry = await waiting(second.orderId);
  assert.equal(entry?.repeat, true);
  assert.equal(entry?.amount, 80_000);
  assert.equal(await waiting(second.orderId, false), undefined);
  const approved = await admin.post(`/v1/refund-requests/${entry!.id}/review`, {
    action: "approve",
  });
  assert.equal(approved.status, 200, JSON.stringify(approved.body));
  assert.deepEqual(refundsOf(second.paymentId), [80_000]);
  assert.ok(!(await myCourseIds(client)).includes(course.id));
  assert.equal(await waiting(second.orderId), undefined);
});

await test("staff declining a repeat request leaves the course with the learner", async () => {
  const course = await createCourse(flow, { price: 800 });
  const { client } = await signedUpLearner(flow, "declined");
  await askRefund(client, (await buy(client, course)).orderId);
  const second = await buy(client, course);
  await askRefund(client, second.orderId);
  const entry = await waiting(second.orderId);
  const declined = await admin.post(`/v1/refund-requests/${entry!.id}/review`, {
    action: "reject",
  });
  assert.equal(declined.status, 200, JSON.stringify(declined.body));
  assert.deepEqual(refundsOf(second.paymentId), []);
  assert.ok((await myCourseIds(client)).includes(course.id));
  assert.equal(await waiting(second.orderId), undefined);
});

await test("the same course inside a bundle counts as the same course", async () => {
  const course = await createCourse(flow, { price: 800 });
  const bundleId = await bundleOf(course);
  const { client } = await signedUpLearner(flow, "bundle");
  await askRefund(client, (await buy(client, course)).orderId);

  const second = await buyItem(client, { itemType: "bundle", bundleId });
  const asked = await askRefund(client, second.orderId);
  assert.equal(asked.body.data?.status, "pending", JSON.stringify(asked.body));
  assert.deepEqual(refundsOf(second.paymentId), []);
});

await test("a bundle refunded first counts against the course bought alone", async () => {
  const course = await createCourse(flow, { price: 800 });
  const bundleId = await bundleOf(course);
  const { client } = await signedUpLearner(flow, "bundlefirst");
  const first = await buyItem(client, { itemType: "bundle", bundleId });
  const refunded = await askRefund(client, first.orderId);
  assert.equal(refunded.body.data?.status, "approved");

  const second = await buy(client, course);
  const asked = await askRefund(client, second.orderId);
  assert.equal(asked.body.data?.status, "pending", JSON.stringify(asked.body));
  assert.deepEqual(refundsOf(second.paymentId), []);
});

await test("part of a course, then the whole course, counts as the same course", async () => {
  const whole = await createCourse(flow, { price: 900 });
  const part = await createCourse(flow, { price: 300 });
  await flow.database
    .insertInto("course_links")
    .values({ course_id: part.id, linked_course_id: whole.id })
    .execute();
  const { client } = await signedUpLearner(flow, "part");
  const first = await buy(client, part);
  const refunded = await askRefund(client, first.orderId);
  assert.equal(
    refunded.body.data?.status,
    "approved",
    JSON.stringify(refunded.body),
  );

  const second = await buy(client, whole);
  const asked = await askRefund(client, second.orderId);
  assert.equal(asked.body.data?.status, "pending", JSON.stringify(asked.body));
  assert.deepEqual(refundsOf(second.paymentId), []);
});

await test("two orders holding one course, asked for together, get one automatic refund", async () => {
  const course = await createCourse(flow, { price: 800 });
  const { client } = await signedUpLearner(flow, "together");
  const first = await buy(client, course);
  // The checkout refuses a course already held, so a second paid order of
  // it (two payment windows paid, say) is made from another purchase.
  const second = await buy(client, await createCourse(flow, { price: 300 }));
  for (const table of ["order_items", "order_item_courses"] as const) {
    await flow.database
      .updateTable(table)
      .set({ course_id: course.id })
      .where("order_id", "=", second.orderId)
      .execute();
  }

  const answers = await Promise.all([
    askRefund(client, first.orderId),
    askRefund(client, second.orderId),
  ]);
  assert.deepEqual(
    answers.map((answer) => answer.body.data?.status).sort(),
    ["approved", "pending"],
    JSON.stringify(answers.map((answer) => answer.body)),
  );
  assert.equal(
    refundsOf(first.paymentId).length + refundsOf(second.paymentId).length,
    1,
  );
});

await test("another course, and another learner, still get their own automatic refund", async () => {
  const course = await createCourse(flow, { price: 800 });
  const other = await createCourse(flow, { price: 700 });
  const { client } = await signedUpLearner(flow, "own");
  await askRefund(client, (await buy(client, course)).orderId);
  const elsewhere = await buy(client, other);
  const asked = await askRefund(client, elsewhere.orderId);
  assert.equal(asked.body.data?.status, "approved", JSON.stringify(asked.body));

  const { client: someone } = await signedUpLearner(flow, "someone");
  const theirs = await buy(someone, course);
  const answer = await askRefund(someone, theirs.orderId);
  assert.equal(
    answer.body.data?.status,
    "approved",
    JSON.stringify(answer.body),
  );
});

await test("a request staff rejected does not count as a refund", async () => {
  const course = await createCourse(flow, { price: 800 });
  const { client, userId } = await signedUpLearner(flow, "rejected");
  const bought = await buy(client, course);
  const earlier = await buy(client, await createCourse(flow, { price: 300 }));
  // An earlier order that held this course too, whose refund was rejected.
  await flow.database
    .updateTable("order_items")
    .set({ course_id: course.id })
    .where("order_id", "=", earlier.orderId)
    .execute();
  await flow.database
    .insertInto("refund_requests")
    .values({
      id: crypto.randomUUID(),
      order_id: earlier.orderId,
      user_id: userId,
      reason: "Changed my mind.",
      status: "rejected",
    })
    .execute();
  const asked = await askRefund(client, bought.orderId);
  assert.equal(asked.body.data?.status, "approved", JSON.stringify(asked.body));
});

await test("learners cannot read the list of waiting refund requests", async () => {
  const { client } = await signedUpLearner(flow, "peek");
  const response = await client.get(
    "/v1/orders/needs-refund?include=refund_requests",
  );
  assert.equal(response.status, 403);
});

await flow.close();
