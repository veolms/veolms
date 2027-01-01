import type { MarketingAutomationSettings } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import { sql, type Kysely } from "kysely";

import {
  applyQuietHours,
  CHECKOUT_REMINDER_TIME_ZONE,
  checkoutReminderPlan,
} from "./checkout-reminder-schedule.ts";
import { checkoutReminderCandidatesQuery } from "./marketing-automations.ts";
import * as repository from "./marketing.repository.ts";

/** Rows per insert statement. */
const QUEUE_BATCH_ROWS = 1000;

/**
 * Queues each unpaid order's reminders: one row per order and step, so a
 * person with two abandoned courses gets two runs. The queue's own key
 * (email, order) makes running it again, or from two senders, add nothing.
 */
export async function queueCheckoutReminders(
  database: Kysely<Database>,
  automation: repository.MarketingEmailRow,
  settings: MarketingAutomationSettings,
): Promise<number> {
  if (!automation.enabled_at) return 0;
  const plan = checkoutReminderPlan(settings);
  const second =
    plan.step2Hours === null
      ? null
      : await repository.findAutomationEmail(database, "checkout_reminder", 2);
  const candidates = await checkoutReminderCandidatesQuery(
    settings,
    automation.enabled_at,
    plan.step2Hours ?? plan.step1Hours,
  ).execute(database);
  if (candidates.rows.length === 0) return 0;

  const due = (createdAt: Date, hours: number) => {
    const at = new Date(createdAt.getTime() + hours * 3_600_000);
    return plan.quietHours
      ? applyQuietHours(at, CHECKOUT_REMINDER_TIME_ZONE)
      : at;
  };
  const rows = candidates.rows.flatMap((candidate) => {
    const row = (emailId: string, step: number, hours: number) =>
      sql`(${emailId}::uuid, ${candidate.user_id}::uuid, ${candidate.email}, ${candidate.course_id}::uuid, ${candidate.order_id}::uuid, ${step}::smallint, ${due(candidate.created_at, hours)}::timestamptz)`;
    return [
      row(automation.id, 1, plan.step1Hours),
      ...(second && plan.step2Hours !== null
        ? [row(second.id, 2, plan.step2Hours)]
        : []),
    ];
  });

  let inserted = 0;
  for (let from = 0; from < rows.length; from += QUEUE_BATCH_ROWS) {
    const result = await sql`
      insert into marketing_email_recipients
        (email_id, user_id, email, course_id, order_id, step, due_at)
      values ${sql.join(rows.slice(from, from + QUEUE_BATCH_ROWS))}
      on conflict do nothing
    `.execute(database);
    inserted += Number(result.numAffectedRows ?? 0);
  }
  return inserted;
}
