/**
 * Reminds of an unpaid EMI, in the app and by email: on the 1st of the month
 * it is asked for and, if still unpaid, on the 5th. Nothing after that, and
 * nothing is locked for paying late.
 */
import { sql, type Kysely } from "kysely";
import type { Database } from "@veolms/database";

import type { OutboxService } from "../../../events/outbox.service.ts";
import { findStartedPlan } from "./emi.repository.ts";
import { findEmiPlanState } from "./emi.service.ts";
import { indianDate } from "./emi.split.ts";

/** Not before this hour in India: nobody is reminded at midnight. */
const FROM_HOUR = 9;

/**
 * The reminder today is for, as its date, or null. A day or two of slack
 * after each covers a server that was down.
 */
export function emiReminderDay(now: Date): string | null {
  const today = indianDate(now);
  const day = Number(today.slice(8));
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      hourCycle: "h23",
    }).format(now),
  );
  if (day > 7 || day === 4 || (hour < FROM_HOUR && (day === 1 || day === 5))) {
    return null;
  }
  return `${today.slice(0, 8)}${day < 5 ? "01" : "05"}`;
}

export async function sendEmiReminders(
  database: Kysely<Database>,
  outbox: OutboxService,
  now = new Date(),
): Promise<number> {
  const stage = emiReminderDay(now);
  if (!stage) return 0;

  const due = await sql<{
    plan_id: string;
    number: number;
    user_id: string;
    course_id: string;
    slug: string;
    title: string;
  }>`
    select part.plan_id, part.number, plan.user_id, plan.course_id,
      c.slug, c.title
    from emi_plan_parts part
    join emi_plans plan on plan.id = part.plan_id
    join courses c on c.id = plan.course_id
    where part.paid_order_id is null
      and part.number > 1
      and plan.started_at is not null
      and part.due_on = date_trunc('month', ${stage}::date)::date
      and (part.reminded_on is null or part.reminded_on < ${stage}::date)
  `.execute(database);

  let sent = 0;
  for (const row of due.rows) {
    // An older plan of the course (ended or refunded, then bought anew) is
    // not reminded of with the newer plan's figures.
    const current = await findStartedPlan(database, row.user_id, row.course_id);
    if (current?.id !== row.plan_id) continue;
    const state = await findEmiPlanState(
      database,
      row.user_id,
      row.course_id,
      now,
    );
    // Refunded, ended, or the learner has the whole course another way.
    const next = state?.parts[state.paid];
    if (!next) continue;
    await database.transaction().execute(async (trx) => {
      const claimed = await sql`
        update emi_plan_parts set reminded_on = ${stage}::date
        where plan_id = ${row.plan_id} and number = ${row.number}
          and paid_order_id is null
          and (reminded_on is null or reminded_on < ${stage}::date)
      `.execute(trx);
      if (!claimed.numAffectedRows) return;
      await outbox.publish(trx, {
        type: "emi.due",
        version: 1,
        dedupeKey: `emi.due:${row.plan_id}:${row.number}:${stage}`,
        occurredAt: now,
        payload: {
          recipientUserId: row.user_id,
          courseSlug: row.slug,
          courseTitle: row.title,
          number: next.number,
          of: state.parts.length,
          amount: next.amount,
        },
      });
      sent += 1;
    });
  }
  return sent;
}
