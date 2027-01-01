/**
 * Checkout reminders as a per-order two-step sequence
 * (docs/prd/checkout-reminders-v1.md): the queue keeps one row per person
 * for everything else and one per order for a checkout reminder.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";

import { grantPlatformRole } from "@veolms/database";
import { sql, type Kysely } from "kysely";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  down,
  up,
} from "../../../../packages/database/migrations/20261215100000-checkout-reminder-sequences.ts";
import { signedUpLearner, startFlowApp } from "./setup/flow-app.ts";
import {
  checkoutReminderHelpers,
  HOUR,
  ok,
} from "./setup/flow-checkout-reminders.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
after(() => flow.close());

const adminAccount = await signedUpLearner(flow, "crdadmin");
await grantPlatformRole(flow.database, {
  userId: adminAccount.userId,
  roleId: SYSTEM_ROLES.admin.id,
});
const admin = flow.visitor();
await admin.signIn(adminAccount.learner.email);

const {
  sender,
  abandonCheckout,
  payOrder,
  activateCheckoutReminders,
  queuedFor,
} = checkoutReminderHelpers(flow, admin);

async function insertOrder(userId: string): Promise<string> {
  const id = randomUUID();
  await sql`
    insert into orders (id, order_number, user_id, status, subtotal_amount, total_amount, expires_at)
    values (${id}::uuid, ${`CRD-${id}`}, ${userId}::uuid, 'pending', 1000, 1000, now() + interval '1 day')
  `.execute(flow.database);
  return id;
}

async function insertRecipient(
  emailId: string,
  userId: string,
  address: string,
  orderId: string | null,
): Promise<void> {
  await sql`
    insert into marketing_email_recipients (email_id, user_id, email, order_id)
    values (${emailId}::uuid, ${userId}::uuid, ${address}, ${orderId}::uuid)
  `.execute(flow.database);
}

test("the migration keeps every automation once per person and retires old pending checkout reminders", async () => {
  const email = ok<{ id: string }>(
    await admin.post("/v1/marketing/automations/checkout_reminder/email"),
  );
  const buyer = await signedUpLearner(flow, "crdbuyer");
  const address = buyer.learner.email;

  // The old per-person row: no order.
  await insertRecipient(email.id, buyer.userId, address, null);
  await assert.rejects(insertRecipient(email.id, buyer.userId, address, null), {
    code: "23505",
  });

  // One row per order for the same person.
  const firstOrder = await insertOrder(buyer.userId);
  const secondOrder = await insertOrder(buyer.userId);
  await insertRecipient(email.id, buyer.userId, address, firstOrder);
  await insertRecipient(email.id, buyer.userId, address, secondOrder);
  await assert.rejects(
    insertRecipient(email.id, buyer.userId, address, firstOrder),
    { code: "23505" },
  );

  // Down then up again: the old pending row is retired, the rest is back.
  // In a transaction that is rolled back: the files after this one use the
  // same database, and need its tables as they were.
  const migrated = await flow.database.startTransaction().execute();
  const rows = await (async () => {
    try {
      // Later migrations allow a recipient without an account, which the
      // table had no room for back then. Other files leave some behind.
      await sql`
        delete from marketing_email_recipients where user_id is null
      `.execute(migrated);
      const raw = migrated as unknown as Kysely<unknown>;
      await down(raw);
      await up(raw);
      return await sql<{
        status: string;
        skip_reason: string | null;
        order_id: string | null;
      }>`
        select status, skip_reason, order_id
        from marketing_email_recipients
        where email_id = ${email.id}::uuid and user_id = ${buyer.userId}::uuid
      `.execute(migrated);
    } finally {
      await migrated.rollback().execute();
    }
  })();
  // And no pending row stays, so nothing is sent to this buyer further down.
  await sql`
    delete from marketing_email_recipients where user_id = ${buyer.userId}::uuid
  `.execute(flow.database);
  assert.equal(rows.rows.length, 1, "down dropped the per-order rows");
  assert.equal(rows.rows[0]!.order_id, null);
  assert.equal(rows.rows[0]!.status, "skipped");
  assert.equal(rows.rows[0]!.skip_reason, "migrated");
});

interface StepRow {
  id: string;
  step: number;
  subject: string;
  status: string;
}
interface AutomationRow {
  key: string;
  email: StepRow | null;
  steps: StepRow[];
}

test("opening Finish your checkout makes both steps, and they go on and off together", async () => {
  const first = ok<{ id: string; step: number }>(
    await admin.post("/v1/marketing/automations/checkout_reminder/email"),
  );
  assert.equal(first.step, 1);
  // Opening again keeps the same step-1 email.
  const again = ok<{ id: string }>(
    await admin.post("/v1/marketing/automations/checkout_reminder/email"),
  );
  assert.equal(again.id, first.id);

  const listed = ok<{ automations: AutomationRow[] }>(
    await admin.get("/v1/marketing/automations"),
  ).automations.find((row) => row.key === "checkout_reminder")!;
  assert.equal(listed.steps.length, 2);
  assert.equal(listed.email!.id, first.id);
  assert.deepEqual(
    listed.steps.map((row) => row.step),
    [1, 2],
  );
  assert.equal(
    listed.steps[1]!.subject,
    "Your spot in {course_title} is still open",
  );

  // A second step is not offered for other automations.
  const refused = await admin.post("/v1/marketing/automations/welcome/email", {
    step: 2,
  });
  assert.equal(refused.status, 400);
  assert.equal(
    (refused.body.error as { code: string }).code,
    "MARKETING_STEP_NOT_SUPPORTED",
  );

  // Step 2 takes its content from the email, not from settings.
  const stepTwoPatch = await admin.patch(
    `/v1/marketing/emails/${listed.steps[1]!.id}`,
    { settings: { wait: 24, courseId: null } },
  );
  assert.equal(stepTwoPatch.status, 400);
  assert.equal(
    (stepTwoPatch.body.error as { code: string }).code,
    "MARKETING_STEP_SETTINGS",
  );

  ok(
    await admin.post("/v1/marketing/automations/checkout_reminder/active", {
      active: true,
    }),
  );
  const rows = await sql<{
    step: number;
    status: string;
    enabled_at: Date | null;
  }>`
    select step, status, enabled_at
    from marketing_emails
    where automation_key = 'checkout_reminder' and deleted_at is null
    order by step
  `.execute(flow.database);
  assert.equal(rows.rows.length, 2);
  assert.ok(rows.rows.every((row) => row.status === "active"));
  assert.ok(rows.rows[0]!.enabled_at);
  assert.equal(
    rows.rows[0]!.enabled_at!.getTime(),
    rows.rows[1]!.enabled_at!.getTime(),
  );

  ok(
    await admin.post("/v1/marketing/automations/checkout_reminder/active", {
      active: false,
    }),
  );
  const paused = await sql<{ status: string }>`
    select status from marketing_emails
    where automation_key = 'checkout_reminder' and deleted_at is null
  `.execute(flow.database);
  assert.ok(paused.rows.every((row) => row.status === "paused"));
});

test("a second step closer than two hours after the first is refused", async () => {
  const email = ok<{ id: string }>(
    await admin.post("/v1/marketing/automations/checkout_reminder/email"),
  );
  const refused = await admin.patch(`/v1/marketing/emails/${email.id}`, {
    settings: {
      wait: 23,
      courseId: null,
      secondStep: { enabled: true, wait: 24 },
    },
  });
  assert.equal(refused.status, 400);
  assert.equal(
    (refused.body.error as { code: string }).code,
    "MARKETING_SECOND_STEP_TOO_SOON",
  );
  // A turned-off second step has no gap to keep.
  ok(
    await admin.patch(`/v1/marketing/emails/${email.id}`, {
      settings: {
        wait: 23,
        courseId: null,
        secondStep: { enabled: false, wait: 24 },
      },
    }),
  );
});

test("a second step left at its default keeps two hours after the first", async () => {
  const email = ok<{ id: string }>(
    await admin.post("/v1/marketing/automations/checkout_reminder/email"),
  );
  // Settings saved before the second step existed: it never goes first.
  for (const [wait, second] of [
    [22, { enabled: true, wait: 24 }],
    [48, { enabled: true, wait: 50 }],
    [167, { enabled: false, wait: 168 }],
  ] as const) {
    const saved = ok<{ settings: { secondStep?: unknown } | null }>(
      await admin.patch(`/v1/marketing/emails/${email.id}`, {
        settings: { wait, courseId: null },
      }),
    );
    assert.deepEqual(saved.settings?.secondStep, second, `wait ${wait}`);
  }
  ok(
    await admin.patch(`/v1/marketing/emails/${email.id}`, {
      settings: { wait: 1, courseId: null },
    }),
  );
});

test("two abandoned courses make two runs; three checkouts of one course make one", async () => {
  await activateCheckoutReminders();
  const learner = await signedUpLearner(flow, "crdruns");
  const x = await createCourse(flow, { pricing: "paid" });
  const y = await createCourse(flow, { pricing: "paid" });
  const z = await createCourse(flow, { pricing: "paid" });
  const orderX = await abandonCheckout(learner.client, x, {
    createdHoursAgo: 2,
  });
  const orderY = await abandonCheckout(learner.client, y, {
    createdHoursAgo: 2,
  });
  const z1 = await abandonCheckout(learner.client, z, { createdHoursAgo: 5 });
  const z2 = await abandonCheckout(learner.client, z, { createdHoursAgo: 4 });
  const z3 = await abandonCheckout(learner.client, z, { createdHoursAgo: 3 });

  await sender().prepare();

  for (const [orderId, course] of [
    [orderX, x],
    [orderY, y],
    [z3, z],
  ] as const) {
    const rows = await queuedFor(orderId);
    assert.deepEqual(
      rows.map((row) => row.step),
      [1, 2],
    );
    assert.ok(rows.every((row) => row.course_id === course.id));
    assert.notEqual(rows[0]!.email_id, rows[1]!.email_id);
  }
  assert.equal((await queuedFor(z1)).length, 0);
  assert.equal((await queuedFor(z2)).length, 0);
});

test("running the scan twice, or from two senders at once, adds nothing", async () => {
  await activateCheckoutReminders();
  const learner = await signedUpLearner(flow, "crdtwice");
  const course = await createCourse(flow, { pricing: "paid" });
  const orderId = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 3,
  });
  const count = async () =>
    (
      await sql<{ n: number }>`
        select count(*)::int as n from marketing_email_recipients
        where user_id = ${learner.userId}::uuid
      `.execute(flow.database)
    ).rows[0]!.n;

  await Promise.all([sender().prepare(), sender().prepare()]);
  assert.equal(await count(), 2);
  assert.equal((await queuedFor(orderId)).length, 2);
  await sender().prepare();
  assert.equal(await count(), 2);
});

test("due times respect quiet hours", async () => {
  await activateCheckoutReminders({ wait: 1 });
  const learner = await signedUpLearner(flow, "crdquiet");
  const course = await createCourse(flow, { pricing: "paid" });
  // 21:00 IST two days ago (15:30 UTC): one hour on is 22:00 IST.
  const day = new Date(Date.now() - 2 * 24 * HOUR);
  const createdAt = new Date(
    Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 15, 30),
  );
  const orderId = await abandonCheckout(learner.client, course, { createdAt });

  await sender().prepare();

  const [first, second] = await queuedFor(orderId);
  // 08:00 IST the next day is 02:30 UTC.
  assert.equal(
    first!.due_at.toISOString(),
    new Date(createdAt.getTime() + 11 * HOUR).toISOString(),
  );
  // Step 2 at +24 h is 21:00 IST: also held until 08:00 IST.
  assert.equal(
    second!.due_at.toISOString(),
    new Date(createdAt.getTime() + 35 * HOUR).toISOString(),
  );
});

test("a free, too-new or already-owned order is not queued", async () => {
  await activateCheckoutReminders();
  const learner = await signedUpLearner(flow, "crdskip");
  const paid = await createCourse(flow, { pricing: "paid" });
  const tooNew = await createCourse(flow, { pricing: "paid" });
  const owned = await createCourse(flow, { pricing: "paid" });

  const freeOrder = await abandonCheckout(learner.client, paid, {
    createdHoursAgo: 3,
  });
  await sql`update orders set total_amount = 0 where id = ${freeOrder}::uuid`.execute(
    flow.database,
  );
  const newOrder = await abandonCheckout(learner.client, tooNew, {
    createdHoursAgo: 10 / 60,
  });
  const ownedOrder = await abandonCheckout(learner.client, owned, {
    createdHoursAgo: 3,
  });
  await sql`
    insert into enrollments (id, user_id, course_id, status, source, access_starts_at)
    values (gen_random_uuid(), ${learner.userId}::uuid, ${owned.id}::uuid, 'active', 'admin_grant', now())
  `.execute(flow.database);

  await sender().prepare();

  for (const orderId of [freeOrder, newOrder, ownedOrder]) {
    assert.equal((await queuedFor(orderId)).length, 0);
  }
});

test("a paid order is not queued", async () => {
  await activateCheckoutReminders();
  const learner = await signedUpLearner(flow, "crdpaid");
  const course = await createCourse(flow, { pricing: "paid" });
  const orderId = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 3,
    open: true,
  });
  await payOrder(learner.client, orderId);

  await sender().prepare();

  assert.equal((await queuedFor(orderId)).length, 0);
});

test("with the second step off, only step 1 is queued", async () => {
  await activateCheckoutReminders({ secondStep: { enabled: false, wait: 24 } });
  const learner = await signedUpLearner(flow, "crdone");
  const course = await createCourse(flow, { pricing: "paid" });
  const orderId = await abandonCheckout(learner.client, course, {
    createdHoursAgo: 3,
  });

  await sender().prepare();

  assert.deepEqual(
    (await queuedFor(orderId)).map((row) => row.step),
    [1],
  );
});
