import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { createOutboxService } from "../../events/outbox.service.ts";
import { createTasksAccess } from "./tasks.access.ts";
import { indiaClock } from "./tasks.dates.ts";

/** The reminder goes out once a day, from 10:00 India time. */
const REMINDER_HOUR = 10;

/** The day to run the reminders for, or null while it is before 10:00 there. */
export function taskReminderDay(now: Date): string | null {
  const { date, hour } = indiaClock(now);
  return hour >= REMINDER_HOUR ? date : null;
}

/**
 * The daily note: each assignee hears "You have 3 tasks to do (1 overdue)".
 * The day is claimed in the same transaction that queues the notes, so it
 * runs once however many API servers tick, and a failed run is tried again
 * on the next tick.
 */
export function createTaskReminders() {
  const outbox = createOutboxService();

  return {
    /** How many reminders were queued (0 when not due, or done already). */
    async run(database: Kysely<Database>, now = new Date()): Promise<number> {
      const day = taskReminderDay(now);
      if (!day) return 0;
      return await database.transaction().execute(async (trx) => {
        const claimed = await trx
          .insertInto("task_reminder_runs")
          .values({ run_date: day })
          .onConflict((oc) => oc.doNothing())
          .executeTakeFirst();
        if (Number(claimed.numInsertedOrUpdatedRows ?? 0) === 0) return 0;

        const rows = await trx
          .selectFrom("tasks")
          .select([
            "assignee_id",
            (eb) => eb.fn.countAll<number>().as("open"),
            (eb) =>
              eb.fn
                .countAll<number>()
                .filterWhere("due_on", "<", day)
                .as("overdue"),
          ])
          .where("assignee_id", "is not", null)
          .where("status", "<>", "done")
          .groupBy("assignee_id")
          .execute();
        const access = createTasksAccess(trx);
        let queued = 0;
        for (const row of rows) {
          // Somebody who left the team is not reminded.
          if (!(await access.isTeamMember(row.assignee_id!))) continue;
          queued += 1;
          await outbox.publish(trx, {
            type: "task.reminder",
            version: 1,
            dedupeKey: `task.reminder:${row.assignee_id}:${day}`,
            occurredAt: now,
            payload: {
              recipientUserId: row.assignee_id,
              openCount: Number(row.open),
              overdueCount: Number(row.overdue),
              deepLink: "/tasks",
            },
          });
        }
        return queued;
      });
    },
  };
}
