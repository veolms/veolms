/**
 * The report of a Finish your checkout step: recovered orders go to the step
 * that was sent last before the payment, and skips are counted by reason.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import { grantPlatformRole } from "@veolms/database";
import { sql } from "kysely";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import {
  checkoutReminderHelpers,
  ok,
} from "./setup/flow-checkout-reminders.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
after(() => flow.close());

const adminAccount = await signedUpLearner(flow, "crradmin");
await grantPlatformRole(flow.database, {
  userId: adminAccount.userId,
  roleId: SYSTEM_ROLES.admin.id,
});
const admin = flow.visitor();
await admin.signIn(adminAccount.learner.email);

const { sendAll, abandonCheckout, payOrder, activateCheckoutReminders } =
  checkoutReminderHelpers(flow, admin);

interface Report {
  stats: { sent: number; skipped: number };
  revenue: { amount: number; currency: string; orders: number };
  skipReasons: Record<string, number>;
  coupons: { issued: number; redeemed: number } | null;
}

async function stepEmails(): Promise<[string, string]> {
  const automations = ok<{
    automations: { key: string; steps: { id: string }[] }[];
  }>(await admin.get("/v1/marketing/automations"));
  const steps = automations.automations.find(
    (automation) => automation.key === "checkout_reminder",
  )!.steps;
  assert.equal(steps.length, 2);
  return [steps[0]!.id, steps[1]!.id];
}

async function report(emailId: string): Promise<Report> {
  return ok<Report>(await admin.get(`/v1/marketing/emails/${emailId}/report`));
}

async function makeDue(orderId: string, step: 1 | 2): Promise<void> {
  await sql`
    update marketing_email_recipients set due_at = now() - interval '1 minute'
    where order_id = ${orderId}::uuid and step = ${step}
  `.execute(flow.database);
}

test("the report counts recovered orders for the step that was sent last before payment", async () => {
  await activateCheckoutReminders({
    quietHours: false,
    wait: 1,
    secondStep: { enabled: true, wait: 3 },
  });
  const [first, second] = await stepEmails();
  const before = [await report(first), await report(second)];

  const learner = await signedUpLearner(flow, "crrpaid");
  const course = await createCourse(flow, { pricing: "paid" });
  const orderId = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 4,
    open: true,
  });
  await sendAll();
  await makeDue(orderId, 2);
  await sendAll();
  const sent = await sql<{ step: number; status: string }>`
    select step, status from marketing_email_recipients
    where order_id = ${orderId}::uuid order by step
  `.execute(flow.database);
  assert.deepEqual(
    sent.rows.map((row) => row.status),
    ["sent", "sent"],
  );

  // Sent a while ago by the database clock, so paying now is after both.
  await sql`
    update marketing_email_recipients
    set sent_at = now() - make_interval(mins => case step when 1 then 10 else 5 end)
    where order_id = ${orderId}::uuid
  `.execute(flow.database);
  await payOrder(learner.client, orderId);

  const afterFirst = await report(first);
  const afterSecond = await report(second);
  assert.equal(afterSecond.revenue.orders - before[1]!.revenue.orders, 1);
  assert.ok(afterSecond.revenue.amount > before[1]!.revenue.amount);
  assert.equal(afterFirst.revenue.orders - before[0]!.revenue.orders, 0);
  assert.equal(afterFirst.revenue.amount, before[0]!.revenue.amount);
  assert.equal(afterSecond.coupons, null);
});

test("skip reasons are counted per step", async () => {
  await activateCheckoutReminders({
    quietHours: false,
    wait: 1,
    secondStep: { enabled: true, wait: 3 },
  });
  const [first, second] = await stepEmails();
  const before = [await report(first), await report(second)];

  const learner = await signedUpLearner(flow, "crrskip");
  const course = await createCourse(flow, { pricing: "paid" });
  const orderId = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 2,
    open: true,
  });
  await sendAll();
  await payOrder(learner.client, orderId);
  await makeDue(orderId, 2);
  await sendAll();

  const afterFirst = await report(first);
  const afterSecond = await report(second);
  assert.equal(
    (afterSecond.skipReasons.purchased ?? 0) -
      (before[1]!.skipReasons.purchased ?? 0),
    1,
  );
  assert.equal(afterSecond.stats.skipped - before[1]!.stats.skipped, 1);
  assert.equal(afterFirst.stats.skipped, before[0]!.stats.skipped);
  assert.equal(
    afterFirst.skipReasons.purchased ?? 0,
    before[0]!.skipReasons.purchased ?? 0,
  );
});

test("step 2 saves what the editor sends for it: content, no settings", async () => {
  await activateCheckoutReminders({ quietHours: false });
  const [, second] = await stepEmails();
  const saved = await admin.patch(`/v1/marketing/emails/${second}`, {
    name: "Second reminder",
    subject: "Still thinking it over?",
    preheader: "Your course is waiting",
  });
  assert.equal(saved.status, 200);

  // Timing belongs to step 1: settings on step 2 are refused.
  const refused = await admin.patch(`/v1/marketing/emails/${second}`, {
    settings: { wait: 5, courseId: null },
  });
  assert.equal(refused.status, 400);
});
