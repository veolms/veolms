/**
 * One coupon, a different discount per course: HAPPYDIWALI takes 40% off one
 * course and its own 50% off every other. What the gateway charges for each
 * course and for both in one order, what the admin reads back, and the rules
 * the API refuses.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { LinkOffer } from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import { createCourse, play } from "./setup/flow-courses.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

const DAY = 24 * 60 * 60 * 1000;
let couponCounter = 0;

interface CouponBody {
  id: string;
  code: string;
  discountRules: Array<{
    targetType: string;
    targetId: string;
    discountType: string;
    discountValue: number;
  }>;
}

function newCoupon(body: Record<string, unknown>) {
  return admin.post<CouponBody>("/v1/coupons", {
    code: `RATES${process.pid}X${++couponCounter}`,
    discountType: "percentage",
    discountValue: 50,
    perUserLimit: 5,
    startsAt: new Date(Date.now() - DAY).toISOString(),
    expiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
    ...body,
  });
}

const percentOff = (course: FlowCourse, value: number) => ({
  targetType: "course",
  targetId: course.id,
  discountType: "percentage",
  discountValue: value,
});

/** Checks out and pays; returns what the gateway charged, in paise. */
async function buy(
  client: FlowClient,
  courses: FlowCourse[],
  couponCode: string,
): Promise<number> {
  const started = await client.post<{
    order: { id: string };
    gateway: { gatewayOrderId: string; amount: number } | null;
  }>("/v1/checkout/orders", {
    items: courses.map((course) => ({
      itemType: "course",
      courseId: course.id,
    })),
    couponCode,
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
  return order.gateway.amount;
}

await test("one coupon takes a course's own rate off it and its default off the rest", async () => {
  const node = await createCourse(flow, { price: 1_000 });
  const javascript = await createCourse(flow, { price: 1_000 });
  const created = await newCoupon({ discountRules: [percentOff(node, 40)] });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const code = created.body.data!.code;

  const first = await signedUpLearner(flow);
  assert.equal(await buy(first.client, [node], code), 60_000);
  assert.equal((await play(first.client, node, 2)).status, 200);

  const second = await signedUpLearner(flow);
  assert.equal(await buy(second.client, [javascript], code), 50_000);
});

await test("both courses in one order each get their own rate", async () => {
  const node = await createCourse(flow, { price: 1_000 });
  const javascript = await createCourse(flow, { price: 1_000 });
  const created = await newCoupon({ discountRules: [percentOff(node, 40)] });
  const { client } = await signedUpLearner(flow);

  // ₹400 off Node.js and ₹500 off JavaScript: ₹1,100 to pay.
  assert.equal(
    await buy(client, [node, javascript], created.body.data!.code),
    110_000,
  );
});

await test("the admin reads a coupon's rates back and replaces them", async () => {
  const node = await createCourse(flow, { price: 1_000 });
  const typescript = await createCourse(flow, { price: 1_000 });
  const created = await newCoupon({ discountRules: [percentOff(node, 40)] });
  const id = created.body.data!.id;

  const read = await admin.get<CouponBody>(`/v1/coupons/${id}`);
  assert.equal(read.status, 200);
  assert.deepEqual(
    read.body.data!.discountRules.map((r) => [r.targetId, r.discountValue]),
    [[node.id, 40]],
  );

  const updated = await admin.patch<CouponBody>(`/v1/coupons/${id}`, {
    discountRules: [percentOff(typescript, 30)],
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.deepEqual(
    updated.body.data!.discountRules.map((r) => [r.targetId, r.discountValue]),
    [[typescript.id, 30]],
  );
});

await test("a rate for a course the coupon does not apply to is refused", async () => {
  const node = await createCourse(flow, { price: 1_000 });
  const other = await createCourse(flow, { price: 1_000 });

  const outside = await newCoupon({
    restrictedCourseIds: [node.id],
    discountRules: [percentOff(other, 40)],
  });
  assert.equal(outside.status, 400);
  assert.equal(outside.body.error?.code, "COUPON_RULE_OUT_OF_SCOPE");

  // Narrowing the courses may not leave a rate behind.
  const created = await newCoupon({ discountRules: [percentOff(other, 40)] });
  const narrowed = await admin.patch(`/v1/coupons/${created.body.data!.id}`, {
    restrictedCourseIds: [node.id],
  });
  assert.equal(narrowed.status, 400);
  assert.equal(narrowed.body.error?.code, "COUPON_RULE_OUT_OF_SCOPE");
});

await test("a percentage rate over 100% and two rates for one course are refused", async () => {
  const node = await createCourse(flow, { price: 1_000 });
  const over = await newCoupon({ discountRules: [percentOff(node, 101)] });
  assert.equal(over.status, 400);
  const twice = await newCoupon({
    discountRules: [percentOff(node, 40), percentOff(node, 30)],
  });
  assert.equal(twice.status, 400);
});

await test("a link's offer promises only an amount the course really gets", async () => {
  const node = await createCourse(flow, { price: 1_000 });
  const created = await newCoupon({ discountRules: [percentOff(node, 40)] });
  const couponCode = created.body.data!.code;
  const offered = async (destination: string) => {
    const link = await admin.post<{ id: string }>("/v1/links", {
      path: `/rate-${process.pid}-${++couponCounter}`,
      destination,
      couponCode,
    });
    assert.equal(link.status, 200, JSON.stringify(link.body));
    const visit = await flow
      .visitor()
      .post<{ offer: LinkOffer | null }>("/v1/visits", {
        path: destination,
        linkId: link.body.data!.id,
      });
    assert.equal(visit.status, 200, JSON.stringify(visit.body));
    const coupon = visit.body.data!.offer!.coupon!;
    return [coupon.discountType, coupon.discountValue];
  };

  const slug = (
    await flow.database
      .selectFrom("courses")
      .select("slug")
      .where("id", "=", node.id)
      .executeTakeFirstOrThrow()
  ).slug;
  assert.deepEqual(await offered(`/courses/${slug}/overview`), [
    "percentage",
    40,
  ]);
  assert.deepEqual(await offered("/courses"), [null, null]);
});

await test("a link to all courses has each course's price, as checkout charges it", async () => {
  const node = await createCourse(flow, { price: 1_000 });
  const react = await createCourse(flow, { price: 1_000 });
  const other = await createCourse(flow, { price: 1_000 });
  const cheap = await createCourse(flow, { price: 100 });
  const free = await createCourse(flow, {});
  const created = await newCoupon({
    discountType: "fixed",
    discountValue: 20,
    minOrderAmount: 500,
    discountRules: [
      percentOff(node, 40),
      {
        targetType: "course",
        targetId: react.id,
        discountType: "fixed",
        discountValue: 550,
      },
    ],
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const { code } = created.body.data!;

  // The staff's list names the highest saving, not the ₹20 of the rest.
  const listed = await admin.get<{
    items: Array<{ code: string; upToPercent: number | null }>;
  }>(`/v1/coupons?search=${code}`);
  assert.equal(
    listed.body.data!.items.find((item) => item.code === code)?.upToPercent,
    55,
  );

  const link = await admin.post<{ id: string }>("/v1/links", {
    path: `/rate-${process.pid}-${++couponCounter}`,
    destination: "/courses",
    couponCode: code,
  });
  const visitor = flow.visitor();
  const visit = await visitor.post<{ offer: LinkOffer | null }>("/v1/visits", {
    path: "/courses",
    linkId: link.body.data!.id,
  });
  const { coupon } = visit.body.data!.offer!;
  assert.equal(coupon!.upToPercent, 55);
  const priceOf = (course: FlowCourse) =>
    coupon!.coursePrices.find((price) => price.courseId === course.id)?.price;
  assert.equal(priceOf(node), 600);
  assert.equal(priceOf(react), 450);
  assert.equal(priceOf(other), 980);
  assert.equal(priceOf(cheap), undefined, "under the smallest order");
  assert.equal(priceOf(free), undefined);
  for (const course of [node, react, other]) {
    const { client } = await signedUpLearner(flow);
    assert.equal(await buy(client, [course], code), priceOf(course)! * 100);
  }

  // Asked again on a later page: the same, until the coupon is off.
  const later = () =>
    visitor.get<{ offer: LinkOffer | null }>(
      `/v1/visits/offers/${link.body.data!.id}`,
    );
  assert.deepEqual((await later()).body.data!.offer!.coupon, coupon);
  await admin.patch(`/v1/coupons/${created.body.data!.id}`, {
    isActive: false,
  });
  assert.equal((await later()).body.data!.offer!.coupon!.state, "ended");
});

await test("the course list gets the highest rate over its courses, also after one course's own link", async () => {
  const node = await createCourse(flow, { price: 1_000 });
  const bundle = await admin.post<{ id: string }>("/v1/bundles", {
    slug: `rates-${process.pid}-${++couponCounter}`,
    title: "Rates bundle",
    status: "published",
    price: 1_000,
    courseIds: [node.id],
  });
  assert.ok(bundle.status < 300, JSON.stringify(bundle.body));
  const created = await newCoupon({
    discountValue: 10,
    discountRules: [
      percentOff(node, 55),
      {
        targetType: "bundle",
        targetId: bundle.body.data!.id,
        discountType: "percentage",
        discountValue: 90,
      },
    ],
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const { code } = created.body.data!;
  const listed = await admin.get<{
    items: Array<{ code: string; upToPercent: number | null }>;
  }>(`/v1/coupons?search=${code}`);
  assert.equal(
    listed.body.data!.items.find((item) => item.code === code)?.upToPercent,
    55,
    "a bundle's rate is not a course's",
  );

  const { slug } = await flow.database
    .selectFrom("courses")
    .select("slug")
    .where("id", "=", node.id)
    .executeTakeFirstOrThrow();
  const link = await admin.post<{ id: string }>("/v1/links", {
    path: `/rate-${process.pid}-${++couponCounter}`,
    destination: `/courses/${slug}/overview`,
    couponCode: code,
  });
  const later = await flow
    .visitor()
    .get<{ offer: LinkOffer | null }>(
      `/v1/visits/offers/${link.body.data!.id}`,
    );
  const { coupon } = later.body.data!.offer!;
  assert.equal(coupon!.upToPercent, 55);
  assert.equal(coupon!.discountValue, null);
});

await test("a coupon that saves something abroad only still names that price", async () => {
  const course = await createCourse(flow, { price: 40 });
  const saved = await admin.request("PUT", `/v1/courses/${course.id}/pricing`, {
    price: 40,
    salePrice: 40,
    currency: "INR",
    international: { currency: "USD", priceMinor: 1000, salePriceMinor: 1000 },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const created = await newCoupon({ discountValue: 1 });
  const link = await admin.post<{ id: string }>("/v1/links", {
    path: `/rate-${process.pid}-${++couponCounter}`,
    destination: "/courses",
    couponCode: created.body.data!.code,
  });
  const offer = await flow
    .visitor()
    .get<{ offer: LinkOffer | null }>(
      `/v1/visits/offers/${link.body.data!.id}`,
    );
  assert.deepEqual(
    offer.body.data!.offer!.coupon!.coursePrices.find(
      (price) => price.courseId === course.id,
    ),
    {
      courseId: course.id,
      price: 40,
      listedPrice: 40,
      percentOff: 0,
      internationalPriceMinor: 990,
      internationalListedPriceMinor: 1000,
    },
  );
});

await flow.close();
