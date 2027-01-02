/**
 * Home's and Analytics' days and months start at the viewer's midnight, as on Orders: a sale
 * just after midnight in India is on that day and in that month, not on the
 * day before, which it still is in UTC.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import type {
  AnalyticsRevenueResponse,
  CreateCheckoutOrderResponse,
  DashboardSummaryResponse,
} from "@veolms/contracts";
import { sql } from "kysely";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

const INDIA = "Asia/Kolkata";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

async function home(timeZone?: string): Promise<DashboardSummaryResponse> {
  // Analytics answers are kept for 30 seconds.
  clearAllCaches();
  const response = await admin.get<DashboardSummaryResponse>(
    `/v1/analytics/dashboard?range=3m${timeZone ? `&timeZone=${encodeURIComponent(timeZone)}` : ""}`,
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!;
}

/** Analytics from the 1st to the end of today in India, in those days. */
async function revenueThisMonth(): Promise<
  AnalyticsRevenueResponse["revenue"]
> {
  clearAllCaches();
  const midnight = (day: string) => new Date(`${day}T00:00:00+05:30`);
  const query = new URLSearchParams({
    from: midnight(days!.first).toISOString(),
    to: new Date(midnight(days!.today).getTime() + 86_400_000).toISOString(),
    timeZone: INDIA,
  });
  const response = await admin.get<AnalyticsRevenueResponse>(
    `/v1/analytics/admin/revenue?${query}`,
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!.revenue;
}

const salesOn = (answer: DashboardSummaryResponse, day: string) =>
  answer.revenueOverview!.trend.find((point) => point.date === day)?.value ?? 0;

/** The days in India: the 1st of this month, the day before it, and today. */
const {
  rows: [days],
} = await sql<{ first: string; before: string; today: string }>`
  select to_char(date_trunc('month', india), 'YYYY-MM-DD') as first,
    to_char(date_trunc('month', india) - interval '1 day', 'YYYY-MM-DD') as before,
    to_char(india, 'YYYY-MM-DD') as today
  from (select now() at time zone ${INDIA} as india) clock
`.execute(flow.database);

await test("a sale a second past midnight on the 1st is in that month and on that day", async () => {
  const before = {
    india: await home(INDIA),
    utc: await home(),
    analytics: await revenueThisMonth(),
  };
  const course = await createCourse(flow, { price: 90_000 });
  const { client: learner } = await signedUpLearner(flow);
  const started = await learner.post<CreateCheckoutOrderResponse>(
    "/v1/checkout/orders",
    { items: [{ itemType: "course", courseId: course.id }] },
  );
  const { order, gateway } = started.body.data!;
  const paid = await learner.post("/v1/payments/verify", {
    orderId: order.id,
    gatewayOrderId: gateway!.gatewayOrderId,
    ...flow.gateway.pay(gateway!.gatewayOrderId),
  });
  assert.equal(paid.status, 200, JSON.stringify(paid.body));
  await sql`
    update orders
    set created_at = (${`${days!.first} 00:00:01`}::timestamp at time zone ${INDIA})
    where id = ${order.id}
  `.execute(flow.database);

  const india = await home(INDIA);
  assert.equal(
    india.revenue!.value - before.india.revenue!.value,
    gateway!.amount,
    "this month's revenue",
  );
  assert.equal(
    salesOn(india, days!.first) - salesOn(before.india, days!.first),
    gateway!.amount,
    "the chart's 1st",
  );
  assert.equal(
    salesOn(india, days!.before),
    salesOn(before.india, days!.before),
    "the chart's day before",
  );
  assert.equal(india.revenueOverview!.trend.length, 90);
  assert.equal(india.revenueOverview!.trend.at(-1)!.date, days!.today);

  // Analytics says the same, with a day for each of the month so far.
  const analytics = await revenueThisMonth();
  assert.equal(
    analytics.netRevenue.value - before.analytics.netRevenue.value,
    gateway!.amount,
  );
  assert.equal(analytics.daily[0]!.date, days!.first);
  assert.equal(analytics.daily.length, Number(days!.today.slice(-2)));
  assert.equal(
    analytics.daily[0]!.netRevenue - before.analytics.daily[0]!.netRevenue,
    gateway!.amount,
  );

  // Without a zone the days are UTC's, as they were.
  const utc = await home();
  assert.equal(
    salesOn(utc, days!.before) - salesOn(before.utc, days!.before),
    gateway!.amount,
  );
});

await test("enrolments are counted in eight hours of the viewer's day", async () => {
  const before = await home(INDIA);
  const course = await createCourse(flow, { price: 90_000 });
  const { userId } = await signedUpLearner(flow);
  await flow.database
    .insertInto("enrollments")
    .values({
      id: crypto.randomUUID(),
      user_id: userId,
      course_id: course.id,
      order_id: null,
      status: "active",
      source: "admin_grant",
      created_at: new Date(`${days!.today}T00:00:00+05:30`),
    })
    .execute();

  const { enrollmentActivity, newEnrollments } = (await home(INDIA))
    .learningActivity!;
  const midnight = new Date(`${days!.today}T00:00:00+05:30`).toISOString();
  const at = (answer: typeof enrollmentActivity) =>
    answer.buckets.find((bucket) => bucket.start === midnight)?.value;
  assert.equal(
    at(enrollmentActivity),
    at(before.learningActivity!.enrollmentActivity)! + 1,
  );
  assert.equal(
    enrollmentActivity.buckets.reduce((sum, bucket) => sum + bucket.value, 0),
    newEnrollments.value,
  );
});

await test("a zone the database does not know by that name still opens Home", async () => {
  assert.equal((await home("Asia/Calcutta")).revenueOverview!.trend.length, 90);
  const refused = await admin.get(
    "/v1/analytics/dashboard?timeZone=Mars%2FBase",
  );
  assert.equal(refused.status, 400);
});

await flow.close();
