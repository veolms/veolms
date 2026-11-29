/**
 * A voluntary amount ("support the teacher": paying more than the price)
 * from a buyer outside India. It is given in the course's own currency,
 * rupees, as it is in India, and never moves the buyer onto the rupee
 * price: the order stays in the price for buyers abroad, with what was
 * given over the rupee price added at the course's own rate.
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

async function checkout(
  course: FlowCourse,
  headers: Record<string, string>,
  customAmount?: number,
) {
  const { client } = await signedUpLearner(flow);
  return client.request<CheckoutOrder>(
    "POST",
    "/v1/checkout/orders",
    {
      items: [
        {
          itemType: "course",
          courseId: course.id,
          ...(customAmount === undefined ? {} : { customAmount }),
        },
      ],
    },
    headers,
  );
}

function charged(response: Awaited<ReturnType<typeof checkout>>) {
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const gateway = response.body.data?.gateway;
  return { amount: gateway?.amount, currency: gateway?.currency };
}

await test("a buyer abroad who sends the rupee price as a voluntary amount still pays the dollar price", async () => {
  const course = await dualPricedCourse();

  assert.deepEqual(charged(await checkout(course, FROM_US)), {
    amount: 4399,
    currency: "USD",
  });
  assert.deepEqual(charged(await checkout(course, FROM_US, 3499)), {
    amount: 4399,
    currency: "USD",
  });
});

await test("a buyer abroad who gives more pays the dollar price plus the extra at the course's rate", async () => {
  const course = await dualPricedCourse();

  // ₹100 over ₹3,499 is 100 × 4399 / 3499 ≈ 126 cents over $43.99.
  assert.deepEqual(charged(await checkout(course, FROM_US, 3599)), {
    amount: 4525,
    currency: "USD",
  });
});

await test("a voluntary amount under the price is refused abroad as it is in India", async () => {
  const course = await dualPricedCourse();

  const abroad = await checkout(course, FROM_US, 3000);
  assert.equal(abroad.status, 400, JSON.stringify(abroad.body));
  const india = await checkout(course, FROM_INDIA, 3000);
  assert.equal(india.status, 400, JSON.stringify(india.body));
});

await test("in India a voluntary amount is charged in rupees as before", async () => {
  const course = await dualPricedCourse();

  assert.deepEqual(charged(await checkout(course, FROM_INDIA, 3599)), {
    amount: 359_900,
    currency: "INR",
  });
});

await flow.close();
