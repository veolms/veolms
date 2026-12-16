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
import {
  signedUpLearner,
  startFlowApp,
  type FlowResponse,
} from "./setup/flow-app.ts";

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
