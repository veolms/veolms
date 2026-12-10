/**
 * An order from abroad that holds a course with a dollar price and
 * something sold in rupees only (a course without a dollar price, a
 * bundle). It is charged in dollars throughout: the rupee-only items at
 * their automatic dollar price (rupees at the day's rate, rounded up to
 * the next $x.99), so adding one can no longer buy the dollar-priced
 * course at its rupee price. India, and single-item orders, are charged
 * as before. The flow tests' rate is ₹95 to the dollar.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

const FROM_US = { "cf-ipcountry": "US" };
const FROM_INDIA = { "cf-ipcountry": "IN" };

interface CheckoutOrder {
  order: { id: string; status: string };
  gateway: { gatewayOrderId: string; amount: number; currency: string } | null;
}

type Item =
  | { itemType: "course"; courseId: string }
  | { itemType: "bundle"; bundleId: string };

/** A paid course at ₹3,499, and $43.99 for buyers abroad. */
async function dualPricedCourse(): Promise<FlowCourse> {
  const course = await createCourse(flow, { price: 3499 });
  const saved = await admin.request("PUT", `/v1/courses/${course.id}/pricing`, {
    price: 3499,
    salePrice: 3499,
    currency: "INR",
    international: {
      currency: "USD",
      priceMinor: 6499,
      salePriceMinor: 4399,
    },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return course;
}

/** A published bundle at ₹1,900 holding one rupee-only course. */
async function rupeeBundle() {
  const inside = await createCourse(flow, { price: 1500 });
  const response = await admin.post<{ id: string }>("/v1/bundles", {
    slug: `mixed-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    title: "Rupee bundle",
    status: "published",
    price: 1900,
    courseIds: [inside.id],
  });
  assert.ok(
    response.status === 200 || response.status === 201,
    JSON.stringify(response.body),
  );
  return response.body.data!.id;
}

async function charged(items: Item[], headers: Record<string, string>) {
  const { client } = await signedUpLearner(flow);
  const response = await client.request<CheckoutOrder>(
    "POST",
    "/v1/checkout/orders",
    { items },
    headers,
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const gateway = response.body.data?.gateway;
  return { amount: gateway?.amount, currency: gateway?.currency };
}

const course = (c: FlowCourse): Item => ({
  itemType: "course",
  courseId: c.id,
});

await test("abroad, a rupee-only course next to a dollar-priced one is charged in dollars, not the other way round", async () => {
  const dollar = await dualPricedCourse();
  const rupeeOnly = await createCourse(flow, { price: 950 });

  // $43.99 + ₹950, which at ₹95 is $10, charged as $9.99 (the automatic price).
  assert.deepEqual(
    await charged([course(dollar), course(rupeeOnly)], FROM_US),
    { amount: 4399 + 999, currency: "USD" },
  );
});

await test("abroad, a rupee bundle next to a dollar-priced course is charged in dollars", async () => {
  const dollar = await dualPricedCourse();
  const bundleId = await rupeeBundle();

  // $43.99 + ₹1,900, which at ₹95 is $20, charged as $19.99.
  assert.deepEqual(
    await charged([course(dollar), { itemType: "bundle", bundleId }], FROM_US),
    { amount: 4399 + 1999, currency: "USD" },
  );
});

await test("abroad, a single item is charged as before", async () => {
  const dollar = await dualPricedCourse();
  const rupeeOnly = await createCourse(flow, { price: 950 });

  assert.deepEqual(await charged([course(dollar)], FROM_US), {
    amount: 4399,
    currency: "USD",
  });
  assert.deepEqual(await charged([course(rupeeOnly)], FROM_US), {
    amount: 95_000,
    currency: "INR",
  });
});

await test("in India the same order is charged in rupees as before", async () => {
  const dollar = await dualPricedCourse();
  const rupeeOnly = await createCourse(flow, { price: 950 });

  assert.deepEqual(
    await charged([course(dollar), course(rupeeOnly)], FROM_INDIA),
    { amount: 349_900 + 95_000, currency: "INR" },
  );
});

await test("a buyer on Tor is charged the dollar price", async () => {
  const dollar = await dualPricedCourse();

  assert.deepEqual(await charged([course(dollar)], { "cf-ipcountry": "T1" }), {
    amount: 4399,
    currency: "USD",
  });
  assert.deepEqual(await charged([course(dollar)], { "cf-ipcountry": "XX" }), {
    amount: 349_900,
    currency: "INR",
  });
});

await test("the Orders screen lists buyer countries, tidied, without failing", async () => {
  // A stored code in lowercase and a placeholder ("XX") must not break
  // the list (it once failed with a ZodEncodeError on every load).
  const [latest] = await flow.database
    .selectFrom("orders")
    .select("id")
    .orderBy("created_at", "desc")
    .limit(1)
    .execute();
  assert.ok(latest, "an order exists");
  await flow.database
    .updateTable("orders")
    .set({ country: "us" })
    .where("id", "=", latest.id)
    .execute();

  const response = await admin.get<{
    countries: { code: string; orderCount: number }[];
  }>("/v1/orders/country-options");
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const codes = response.body.data!.countries.map((country) => country.code);
  assert.ok(codes.includes("US"), JSON.stringify(codes));
  assert.equal(new Set(codes).size, codes.length, "one entry per code");
  for (const code of codes) {
    assert.ok(code === "unknown" || /^[A-Z]{2}$/.test(code), code);
    assert.notEqual(code, "XX");
  }
  const unknownAt = codes.indexOf("unknown");
  assert.ok(unknownAt === -1 || unknownAt === codes.length - 1);
});

await flow.close();
