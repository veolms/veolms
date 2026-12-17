/**
 * Checkout reminders are checked again just before each send
 * (docs/prd/checkout-reminders-v1.md §5.3): a paid, owned or paused run
 * sends nothing more, a payment in progress waits, and an unsubscribe ends
 * the run.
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

const { claimDueRecipients, markRecipient, skipCheckoutRemindersForPaidOrder } =
  await import("../../src/modules/marketing/marketing.repository.ts");

const flow = await startFlowApp();
after(() => flow.close());

const adminAccount = await signedUpLearner(flow, "crsadmin");
await grantPlatformRole(flow.database, {
  userId: adminAccount.userId,
  roleId: SYSTEM_ROLES.admin.id,
});
const admin = flow.visitor();
await admin.signIn(adminAccount.learner.email);

const {
  sender,
  sendAll,
  abandonCheckout,
  payOrder,
  activateCheckoutReminders,
  queuedFor,
} = checkoutReminderHelpers(flow, admin);

/** Every test starts from the same settings: no quiet hours to wait out. */
const SETTINGS = { quietHours: false };

interface RecipientState {
  step: number;
  status: string;
  skip_reason: string | null;
  attempt_count: number;
  due_at: Date;
}

async function rowsFor(orderId: string): Promise<RecipientState[]> {
  return (
    await sql<RecipientState>`
      select step, status, skip_reason, attempt_count, due_at
      from marketing_email_recipients
      where order_id = ${orderId}::uuid order by step
    `.execute(flow.database)
  ).rows;
}

async function makeDue(orderId: string, step: 1 | 2): Promise<void> {
  await sql`
    update marketing_email_recipients set due_at = now() - interval '1 minute'
    where order_id = ${orderId}::uuid and step = ${step}
  `.execute(flow.database);
}

/** Marketing email to an address (sign-in codes have no unsubscribe link). */
function emailsTo(address: string) {
  return flow.email.sent.filter(
    (mail) =>
      mail.to === address.toLowerCase() &&
      /\/v1\/email\/unsubscribe\/[^"?\s]+\?m=/u.test(mail.text),
  );
}

/** One send cycle, as the notification sender runs it. */
async function sendOnce() {
  return await sender().send({
    budget: 50,
    isPaused: () => false,
    pause: () => {},
  });
}

test("pay after step 1, and step 2 is never sent", async () => {
  await activateCheckoutReminders(SETTINGS);
  const learner = await signedUpLearner(flow, "crspaid");
  const course = await createCourse(flow, { pricing: "paid" });
  const orderId = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 3,
    open: true,
  });

  await sendAll();
  assert.equal(emailsTo(learner.learner.email).length, 1, "step 1 went out");

  await payOrder(learner.client, orderId);
  await makeDue(orderId, 2);
  await sendAll();

  assert.equal(emailsTo(learner.learner.email).length, 1);
  const [first, second] = await rowsFor(orderId);
  assert.equal(first!.status, "sent");
  assert.equal(second!.status, "skipped");
  assert.equal(second!.skip_reason, "purchased");
});

test("a payment handed out ten minutes ago waits, then sends once it goes quiet", async () => {
  await activateCheckoutReminders(SETTINGS);
  const learner = await signedUpLearner(flow, "crsflight");
  const course = await createCourse(flow, { pricing: "paid" });
  const orderId = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 3,
  });
  await sender().prepare();
  const attemptId = crypto.randomUUID();
  await sql`
    insert into payment_attempts (id, payment_id, attempt_number, status, created_at)
    select ${attemptId}::uuid, p.id,
      (select coalesce(max(a.attempt_number), 0) + 1 from payment_attempts a where a.payment_id = p.id),
      'initiated', now() - interval '10 minutes'
    from payments p where p.order_id = ${orderId}::uuid
    order by p.created_at desc limit 1
  `.execute(flow.database);
  await makeDue(orderId, 1);
  const [queued] = await rowsFor(orderId);

  await sendOnce();

  assert.equal(emailsTo(learner.learner.email).length, 0, "it waits");
  const [waiting] = await rowsFor(orderId);
  assert.equal(waiting!.status, "pending");
  assert.equal(waiting!.attempt_count, queued!.attempt_count);
  assert.ok(waiting!.due_at.getTime() > Date.now(), "tried again later");

  await sql`
    update payment_attempts set created_at = now() - interval '20 minutes'
    where id = ${attemptId}::uuid
  `.execute(flow.database);
  await makeDue(orderId, 1);
  await sendOnce();

  assert.equal(emailsTo(learner.learner.email).length, 1);
  assert.equal((await rowsFor(orderId))[0]!.status, "sent");
});

test("owning one of the two courses on the order skips the run", async () => {
  await activateCheckoutReminders(SETTINGS);
  const learner = await signedUpLearner(flow, "crsowned");
  const first = await createCourse(flow, { pricing: "paid" });
  const second = await createCourse(flow, { pricing: "paid" });
  const orderId = await abandonCheckout(learner.client, [first, second], {
    createdHoursAgo: 3,
  });
  await sender().prepare();
  const queued = await queuedFor(orderId);
  assert.equal(queued.length, 2);

  // The course the run is NOT about is theirs now (bought on its own, or
  // given by staff): owning any course on the order ends the run.
  const queuedCourse = queued[0]!.course_id;
  const owned = queuedCourse === first.id ? second : first;
  assert.notEqual(owned.id, queuedCourse);
  assert.ok(queued.every((row) => row.course_id === queuedCourse));
  await sql`
    insert into enrollments (id, user_id, course_id, status, source, access_starts_at)
    values (gen_random_uuid(), ${learner.userId}::uuid, ${owned.id}::uuid, 'active', 'admin_grant', now())
  `.execute(flow.database);
  await sendAll();

  assert.equal(emailsTo(learner.learner.email).length, 0);
  assert.deepEqual(
    (await rowsFor(orderId)).map((row) => [row.status, row.skip_reason]),
    [
      ["skipped", "enrolled"],
      ["skipped", "enrolled"],
    ],
    "step 2 ends with step 1",
  );
});

test("pausing for days then resuming does not send the backlog", async () => {
  await activateCheckoutReminders(SETTINGS);
  const learner = await signedUpLearner(flow, "crspause");
  const course = await createCourse(flow, { pricing: "paid" });
  const orderId = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 3,
  });
  await sender().prepare();
  assert.equal((await rowsFor(orderId)).length, 2);
  // Paused for days: the rows were queued before the pause. The database
  // clock runs ahead of the host's, so without this a quick pause and resume
  // would queue them after `enabled_at`.
  await sql`
    update marketing_email_recipients
    set created_at = created_at - interval '2 days'
    where order_id = ${orderId}::uuid
  `.execute(flow.database);

  ok(
    await admin.post("/v1/marketing/automations/checkout_reminder/active", {
      active: false,
    }),
  );
  await makeDue(orderId, 1);
  await makeDue(orderId, 2);
  ok(
    await admin.post("/v1/marketing/automations/checkout_reminder/active", {
      active: true,
    }),
  );
  await sendAll();

  assert.equal(emailsTo(learner.learner.email).length, 0);
  assert.deepEqual(
    (await rowsFor(orderId)).map((row) => [row.status, row.skip_reason]),
    [
      ["skipped", "paused"],
      ["skipped", "paused"],
    ],
  );
});

test("unsubscribing after step 1 skips step 2 as opted out", async () => {
  await activateCheckoutReminders(SETTINGS);
  const learner = await signedUpLearner(flow, "crsunsub");
  const course = await createCourse(flow, { pricing: "paid" });
  const orderId = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 3,
  });

  await sendAll();
  const [stepOne] = emailsTo(learner.learner.email);
  assert.ok(stepOne, "step 1 went out");
  const link = stepOne.text.match(
    /\/v1\/email\/unsubscribe\/([^"?\s]+)\?m=([0-9a-f-]{36})/u,
  );
  assert.ok(link);
  const unsubscribed = await flow
    .visitor()
    .post(`/v1/email/unsubscribe/${link[1]}?m=${link[2]}`, {});
  assert.equal(unsubscribed.status, 200);

  await makeDue(orderId, 2);
  await sendAll();

  assert.equal(emailsTo(learner.learner.email).length, 1);
  const [, second] = await rowsFor(orderId);
  assert.equal(second!.status, "skipped");
  assert.equal(second!.skip_reason, "opted_out");
});

test("paying skips both steps at once, before any sender runs", async () => {
  await activateCheckoutReminders(SETTINGS);
  const learner = await signedUpLearner(flow, "crspayboth");
  const course = await createCourse(flow, { pricing: "paid" });
  const orderId = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 3,
    open: true,
  });
  await sender().prepare();
  assert.equal((await rowsFor(orderId)).length, 2);

  await payOrder(learner.client, orderId);

  assert.deepEqual(
    (await rowsFor(orderId)).map((row) => [row.status, row.skip_reason]),
    [
      ["skipped", "purchased"],
      ["skipped", "purchased"],
    ],
  );
  await sendAll();
  assert.equal(emailsTo(learner.learner.email).length, 0);
});

test("paying for the course through a newer order skips the old order's reminders too", async () => {
  await activateCheckoutReminders(SETTINGS);
  const learner = await signedUpLearner(flow, "crsnewer");
  const course = await createCourse(flow, { pricing: "paid" });
  const oldOrder = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 3,
  });
  await sender().prepare();
  assert.equal((await rowsFor(oldOrder)).length, 2);

  const newOrder = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 0,
    open: true,
  });
  assert.notEqual(newOrder, oldOrder);
  await payOrder(learner.client, newOrder);

  assert.deepEqual(
    (await rowsFor(oldOrder)).map((row) => [row.status, row.skip_reason]),
    [
      ["skipped", "purchased"],
      ["skipped", "purchased"],
    ],
  );
});

test("a learner who pays while their reminder is mid-send gets one email at most", async () => {
  await activateCheckoutReminders(SETTINGS);
  const learner = await signedUpLearner(flow, "crsmidsend");
  const course = await createCourse(flow, { pricing: "paid" });
  const orderId = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 3,
  });
  await sender().prepare();
  await makeDue(orderId, 1);

  const claimed = await claimDueRecipients(flow.database, {
    limit: 50,
    now: new Date(),
    leaseUntil: new Date(Date.now() + 120_000),
    maxAttempts: 5,
  });
  const mine = claimed.find((row) => row.order_id === orderId);
  assert.ok(mine, "the step 1 row is leased");
  assert.equal(mine.step, 1);

  await skipCheckoutRemindersForPaidOrder(flow.database, orderId);
  assert.deepEqual(
    (await rowsFor(orderId)).map((row) => [row.status, row.skip_reason]),
    [
      ["skipped", "purchased"],
      ["skipped", "purchased"],
    ],
  );

  const marked = await markRecipient(
    flow.database,
    { id: mine.id, lease: mine.locked_until },
    { status: "sent", at: new Date() },
  );
  assert.equal(marked, false, "the lease no longer holds");

  await makeDue(orderId, 2);
  await sendAll();
  assert.equal(emailsTo(learner.learner.email).length, 0);
  assert.equal((await rowsFor(orderId))[1]!.status, "skipped");
  assert.equal(
    await skipCheckoutRemindersForPaidOrder(flow.database, orderId),
    0,
    "idempotent",
  );
});

test("a manual payment verified by staff skips reminders", async () => {
  await activateCheckoutReminders(SETTINGS);
  const learner = await signedUpLearner(flow, "crsmanual");
  const course = await createCourse(flow, { pricing: "paid" });
  const orderId = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 3,
    open: true,
  });
  await sender().prepare();
  assert.equal((await rowsFor(orderId)).length, 2);

  const submitted = ok<{ id: string }>(
    await learner.client.post(`/v1/orders/${orderId}/manual-payment`, {
      paymentMethod: "upi",
      transactionReference: `UTR${Date.now()}`,
    }),
    201,
  );
  ok(
    await admin.post(`/v1/manual-payments/${submitted.id}/verify`, {
      action: "verify",
    }),
  );

  assert.deepEqual(
    (await rowsFor(orderId)).map((row) => [row.status, row.skip_reason]),
    [
      ["skipped", "purchased"],
      ["skipped", "purchased"],
    ],
  );
});

test("a reminder's button lands on the course page ready to check out", async () => {
  await activateCheckoutReminders(SETTINGS);
  const learner = await signedUpLearner(flow, "crslink");
  const course = await createCourse(flow, { pricing: "paid" });
  await abandonCheckout(learner.client, course, {
    createdHoursAgo: 3,
    open: true,
  });
  await sendAll();

  const [mail] = emailsTo(learner.learner.email);
  assert.ok(mail, "step 1 went out");
  const token = mail.text.match(
    /\/v1\/email\/c\/([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+)/u,
  )?.[1];
  assert.ok(token, "the button is tracked");

  const click = await flow.visitor().get(`/v1/email/c/${token}`);
  assert.equal(click.status, 302);
  const location = new URL(String(click.headers.location));
  assert.equal(
    location.pathname,
    `/courses/${encodeURIComponent(course.slug)}/overview`,
  );
  assert.equal(location.searchParams.get("checkout"), "1");
});

test("an automation switched on before it had a second step sends step 2 once the editor is opened", async () => {
  await activateCheckoutReminders(SETTINGS);
  // As before the deploy: step 1 on, and no step 2 email at all.
  await sql`
    update marketing_emails set deleted_at = now()
    where automation_key = 'checkout_reminder' and step = 2
      and deleted_at is null
  `.execute(flow.database);

  // Opening the editor makes step 2, in step 1's state.
  ok(await admin.post("/v1/marketing/automations/checkout_reminder/email"));
  const steps = (
    await sql<{ step: number; status: string; enabled_at: Date | null }>`
      select step, status, enabled_at from marketing_emails
      where automation_key = 'checkout_reminder' and deleted_at is null
      order by step
    `.execute(flow.database)
  ).rows;
  assert.deepEqual(
    steps.map((row) => [row.step, row.status]),
    [
      [1, "active"],
      [2, "active"],
    ],
  );
  assert.equal(
    steps[1]!.enabled_at?.toISOString(),
    steps[0]!.enabled_at?.toISOString(),
    "step 2 counts from when step 1 was switched on",
  );

  const learner = await signedUpLearner(flow, "crslegacy");
  const course = await createCourse(flow, { pricing: "paid" });
  const orderId = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 3,
    open: true,
  });
  await sendAll();
  await makeDue(orderId, 2);
  await sendAll();
  assert.equal(emailsTo(learner.learner.email).length, 2, "both went out");
  assert.deepEqual(
    (await rowsFor(orderId)).map((row) => row.status),
    ["sent", "sent"],
  );
});
