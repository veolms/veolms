/**
 * The one-time discount in the second checkout reminder
 * (docs/prd/checkout-reminders-v1.md): one code per order, good for that
 * course only and used once, kept out of the academy's own coupon list.
 */
import assert from "node:assert/strict";
import { after, test } from "node:test";

import { grantPlatformRole } from "@veolms/database";
import { sql } from "kysely";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import {
  checkoutReminderHelpers,
  ok,
} from "./setup/flow-checkout-reminders.ts";
import { createCourse } from "./setup/flow-courses.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
after(() => flow.close());

const adminAccount = await signedUpLearner(flow, "crcadmin");
await grantPlatformRole(flow.database, {
  userId: adminAccount.userId,
  roleId: SYSTEM_ROLES.admin.id,
});
const admin = flow.visitor();
await admin.signIn(adminAccount.learner.email);

const { sendAll, abandonCheckout, activateCheckoutReminders } =
  checkoutReminderHelpers(flow, admin);

const SETTINGS = {
  quietHours: false,
  wait: 1,
  secondStep: { enabled: true, wait: 3 },
  coupon: { enabled: true, percentOff: 20, expiresHours: 48 },
};

async function makeDue(orderId: string, step: 1 | 2): Promise<void> {
  await sql`
    update marketing_email_recipients set due_at = now() - interval '1 minute'
    where order_id = ${orderId}::uuid and step = ${step}
  `.execute(flow.database);
}

function marketingMailTo(address: string) {
  return flow.email.sent.filter(
    (mail) =>
      mail.to === address.toLowerCase() &&
      /\/v1\/email\/unsubscribe\/[^"?\s]+\?m=/u.test(mail.text),
  );
}

/** Whether the checkout preview accepts the code for this course. */
async function accepts(
  client: FlowClient,
  course: FlowCourse,
  code: string,
): Promise<boolean> {
  const response = await client.post<{
    couponValidation?: { valid: boolean } | null;
  }>("/v1/checkout/preview", {
    items: [{ itemType: "course", courseId: course.id }],
    couponCode: code,
  });
  if (response.status !== 200) {
    assert.equal(response.status, 400, "a refusal, not a failure");
    return false;
  }
  return response.body.data?.couponValidation?.valid === true;
}

/** Abandons a checkout and sends both reminders; the learner's second mail. */
async function reachStepTwo(name: string, course: FlowCourse) {
  const learner = await signedUpLearner(flow, name);
  const orderId = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 4,
    open: true,
  });
  await sendAll();
  await makeDue(orderId, 2);
  await sendAll();
  const mails = marketingMailTo(learner.learner.email);
  assert.equal(mails.length, 2, "both reminders went out");
  return { learner, orderId, second: mails[1]! };
}

test("step 2 with the discount on carries a single-use coupon for that course only", async () => {
  await activateCheckoutReminders(SETTINGS);
  const course = await createCourse(flow, { pricing: "paid" });
  const other = await createCourse(flow, { pricing: "paid" });
  const { learner, orderId, second } = await reachStepTwo("crcone", course);

  const first = marketingMailTo(learner.learner.email)[0]!;
  assert.ok(!/REMIND-/u.test(first.text), "step 1 has no code");
  const code = second.text.match(/REMIND-[0-9A-HJKMNP-TV-Z]{8}/u)?.[0];
  assert.ok(code, "step 2's email carries the code");
  assert.match(second.text, /Your one-time discount/u);
  assert.match(second.text, /20% off/u);

  // One coupon, saved on the row it was made for.
  const made = await sql<{ n: number }>`
    select count(*)::int as n from marketing_email_recipients
    where order_id = ${orderId}::uuid and coupon_id is not null
  `.execute(flow.database);
  assert.equal(made.rows[0]!.n, 1);

  // The email's button carries the code to the course page.
  const token = second.text.match(
    /\/v1\/email\/c\/([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+)/u,
  )?.[1];
  assert.ok(token, "the button is tracked");
  const click = await flow.visitor().get(`/v1/email/c/${token}`);
  assert.equal(click.status, 302);
  const location = new URL(String(click.headers.location));
  assert.equal(location.searchParams.get("checkout"), "1");
  assert.equal(location.searchParams.get("coupon"), code);

  // Good for its course once, and not for another course.
  assert.equal(await accepts(learner.client, course, code), true);
  assert.equal(await accepts(learner.client, other, code), false);

  const started = ok<{
    order: { id: string };
    gateway: { gatewayOrderId: string };
  }>(
    await learner.client.post("/v1/checkout/orders", {
      items: [{ itemType: "course", courseId: course.id }],
      couponCode: code,
    }),
  );
  const paid = flow.gateway.pay(started.gateway.gatewayOrderId);
  ok(
    await learner.client.post("/v1/payments/verify", {
      orderId: started.order.id,
      gatewayOrderId: started.gateway.gatewayOrderId,
      ...paid,
    }),
  );
  // Used up: another student is refused it for the same course.
  const someoneElse = await signedUpLearner(flow, "crcother");
  assert.equal(
    await accepts(someoneElse.client, course, code),
    false,
    "used once",
  );
});

test("reminder coupons are not listed with the academy's own coupons", async () => {
  const learner = await reachStepTwo(
    "crclist",
    await createCourse(flow, { pricing: "paid" }),
  );
  const code = learner.second.text.match(/REMIND-[0-9A-HJKMNP-TV-Z]{8}/u)?.[0];
  assert.ok(code);

  const list = ok<{ items: { code: string }[] }>(
    await admin.get("/v1/coupons?limit=100"),
  );
  assert.ok(!list.items.some((coupon) => coupon.code.startsWith("REMIND-")));
});

test("the report counts the coupons made and used", async () => {
  const automations = ok<{
    automations: { key: string; steps: { id: string }[] }[];
  }>(await admin.get("/v1/marketing/automations"));
  const second = automations.automations.find(
    (automation) => automation.key === "checkout_reminder",
  )!.steps[1]!.id;
  const report = ok<{ coupons: { issued: number; redeemed: number } | null }>(
    await admin.get(`/v1/marketing/emails/${second}/report`),
  );
  assert.ok(report.coupons);
  assert.ok(report.coupons.issued >= 2);
  assert.ok(report.coupons.redeemed >= 1);
});

test("a row taken over while its coupon is made is not sent", async () => {
  await activateCheckoutReminders(SETTINGS);
  const learner = await signedUpLearner(flow, "crclost");
  const course = await createCourse(flow, { pricing: "paid" });
  const orderId = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 2,
    open: true,
  });
  await sendAll();
  assert.equal(marketingMailTo(learner.learner.email).length, 1);

  // Another sender takes the row over the moment the coupon is written.
  await sql
    .raw(
      `create or replace function flow_take_over_reminder() returns trigger
       language plpgsql as $$
       begin
         update marketing_email_recipients
         set locked_until = locked_until + interval '1 second'
         where order_id = '${orderId}'::uuid and step = 2;
         return new;
       end $$`,
    )
    .execute(flow.database);
  await sql`
    create trigger flow_take_over_reminder after insert on coupons
    for each row execute function flow_take_over_reminder()
  `.execute(flow.database);
  try {
    await makeDue(orderId, 2);
    await sendAll();
  } finally {
    await sql`drop trigger flow_take_over_reminder on coupons`.execute(
      flow.database,
    );
    await sql`drop function flow_take_over_reminder()`.execute(flow.database);
  }

  assert.equal(
    marketingMailTo(learner.learner.email).length,
    1,
    "step 2 did not go out without its coupon",
  );
  const row = await sql<{ status: string; coupon_id: string | null }>`
    select status, coupon_id from marketing_email_recipients
    where order_id = ${orderId}::uuid and step = 2
  `.execute(flow.database);
  assert.deepEqual(row.rows, [{ status: "pending", coupon_id: null }]);
});
