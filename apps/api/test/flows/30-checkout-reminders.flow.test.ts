/**
 * Checkout reminders as a per-order two-step sequence
 * (docs/prd/checkout-reminders-v1.md): the queue keeps one row per person
 * for everything else and one per order for a checkout reminder.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";

import { grantPlatformRole } from "@veolms/database";
import type { FastifyBaseLogger } from "fastify";
import { sql, type Kysely } from "kysely";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  down,
  up,
} from "../../../../packages/database/migrations/20261215100000-checkout-reminder-sequences.ts";
import {
  signedUpLearner,
  startFlowApp,
  type FlowClient,
  type FlowResponse,
} from "./setup/flow-app.ts";
import { createCourse, type FlowCourse } from "./setup/flow-courses.ts";

const { config } = await import("../../src/config.ts");
const { createMarketingSender } =
  await import("../../src/modules/marketing/marketing-sender.ts");

const flow = await startFlowApp();
after(() => flow.close());

function ok<T>(response: FlowResponse<T>, status = 200): T {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

const adminAccount = await signedUpLearner(flow, "crdadmin");
await grantPlatformRole(flow.database, {
  userId: adminAccount.userId,
  roleId: SYSTEM_ROLES.admin.id,
});
const admin = flow.visitor();
await admin.signIn(adminAccount.learner.email);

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
  const raw = flow.database as unknown as Kysely<unknown>;
  await down(raw);
  await up(raw);
  const rows = await sql<{
    status: string;
    skip_reason: string | null;
    order_id: string | null;
  }>`
    select status, skip_reason, order_id
    from marketing_email_recipients
    where email_id = ${email.id}::uuid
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

test("the two-hour gap also holds when the second step is left at its default", async () => {
  const email = ok<{ id: string }>(
    await admin.post("/v1/marketing/automations/checkout_reminder/email"),
  );
  const refused = await admin.patch(`/v1/marketing/emails/${email.id}`, {
    settings: { wait: 23, courseId: null },
  });
  assert.equal(refused.status, 400);
  assert.equal(
    (refused.body.error as { code: string }).code,
    "MARKETING_SECOND_STEP_TOO_SOON",
  );
  ok(
    await admin.patch(`/v1/marketing/emails/${email.id}`, {
      settings: { wait: 22, courseId: null },
    }),
  );
});

const silentLogger = {
  level: "silent",
  fatal() {},
  error() {},
  warn() {},
  info() {},
  debug() {},
  trace() {},
  silent() {},
  child() {
    return silentLogger;
  },
} as unknown as FastifyBaseLogger;

/** A fresh sender: its five-minute automation throttle starts open. */
function sender() {
  return createMarketingSender({
    database: flow.database,
    email: flow.email,
    logger: silentLogger,
    config,
  });
}

const HOUR = 3_600_000;

/**
 * "Buy now" and walk away: the order is backdated and lapses (checkout
 * reuses an open order, so it would not make a second one); `open` keeps it
 * pending. Its id is returned.
 */
async function abandonCheckout(
  client: FlowClient,
  course: FlowCourse,
  {
    createdHoursAgo,
    createdAt,
    open,
  }: { createdHoursAgo?: number; createdAt?: Date; open?: boolean },
): Promise<string> {
  const response = await client.post<{ order: { id: string } }>(
    "/v1/checkout/orders",
    { items: [{ itemType: "course", courseId: course.id }] },
  );
  const id = ok(response).order.id;
  const at = createdAt ?? new Date(Date.now() - (createdHoursAgo ?? 0) * HOUR);
  await sql`
    update orders set created_at = ${at}, status = ${open ? "pending" : "expired"}
    where id = ${id}::uuid
  `.execute(flow.database);
  // The gateway window opened then too, not just now (a window opened a
  // moment ago would hold back the next checkout of the same course).
  await sql`
    update payment_attempts set created_at = ${at}
    where payment_id in (select id from payments where order_id = ${id}::uuid)
  `.execute(flow.database);
  return id;
}

/** Pays an order through the fake gateway, as the buying flow does. */
async function payOrder(client: FlowClient, orderId: string): Promise<void> {
  const row = await sql<{ gateway_order_id: string }>`
    select gateway_order_id from payments where order_id = ${orderId}::uuid
    order by created_at desc limit 1
  `.execute(flow.database);
  const gatewayOrderId = row.rows[0]!.gateway_order_id;
  const paid = flow.gateway.pay(gatewayOrderId);
  ok(
    await client.post("/v1/payments/verify", {
      orderId,
      gatewayOrderId,
      ...paid,
    }),
  );
}

/** Opens, sets and switches on Finish your checkout, as if on for ten days. */
async function activateCheckoutReminders(
  settings: Record<string, unknown> = {},
): Promise<string> {
  const email = ok<{ id: string }>(
    await admin.post("/v1/marketing/automations/checkout_reminder/email"),
  );
  ok(
    await admin.patch(`/v1/marketing/emails/${email.id}`, {
      settings: { wait: 1, courseId: null, ...settings },
    }),
  );
  ok(
    await admin.post("/v1/marketing/automations/checkout_reminder/active", {
      active: true,
    }),
  );
  await sql`
    update marketing_emails
    set enabled_at = now() - interval '10 days'
    where automation_key = 'checkout_reminder' and deleted_at is null
  `.execute(flow.database);
  return email.id;
}

interface QueuedRow {
  step: number;
  email_id: string;
  due_at: Date;
  course_id: string | null;
}

async function queuedFor(orderId: string): Promise<QueuedRow[]> {
  return (
    await sql<QueuedRow>`
      select step, email_id, due_at, course_id from marketing_email_recipients
      where order_id = ${orderId}::uuid order by step
    `.execute(flow.database)
  ).rows;
}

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
