import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { createOutboxService } from "../../../events/outbox.service.ts";
import { createChatAccess } from "../shared/chat.access.ts";
import { createChatRepository } from "../shared/chat.repository.ts";

/** The reminder goes out once a day, from 10:00 India time (CHAT_TASKS_PLAN.md D-4). */
const REMINDER_HOUR = 10;
const TIME_ZONE = "Asia/Kolkata";

/** Today's date and hour in India, from a moment. */
function indiaClock(now: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")),
  };
}

/** The day to run the reminders for, or null while it is before 10:00 there. */
export function taskReminderDay(now: Date): string | null {
  const { date, hour } = indiaClock(now);
  return hour >= REMINDER_HOUR ? date : null;
}

/**
 * The daily "3 open tasks in <chat>" reminder: one note to each member of a
 * task chat who has open tasks. The day is claimed in the database in the
 * same transaction that queues the notes, so it runs once however many API
 * servers tick, and a failed run is tried again on the next tick.
 */
export function createChatTaskReminders() {
  const repository = createChatRepository();
  const access = createChatAccess(repository);
  const outbox = createOutboxService();

  return {
    /** Returns how many reminders were queued (0 when not due or done already). */
    async run(database: Kysely<Database>, now = new Date()): Promise<number> {
      const day = taskReminderDay(now);
      if (!day) return 0;
      return database.transaction().execute(async (trx) => {
        if (!(await repository.claimTaskReminderRun(trx, day))) return 0;
        const eligible = new Map<string, boolean>();
        let queued = 0;
        for (const row of await repository.listTaskReminders(trx)) {
          if (!eligible.has(row.room_id)) {
            eligible.set(
              row.room_id,
              await access.allowsTasks(trx, {
                id: row.room_id,
                kind: row.kind,
              }),
            );
          }
          if (!eligible.get(row.room_id)) continue;
          const [peer] =
            row.kind === "direct"
              ? await repository.listDirectPeers(trx, row.user_id, [
                  row.room_id,
                ])
              : [];
          await outbox.publish(trx, {
            type: "chat.task_reminder",
            version: 1,
            dedupeKey: `chat.task_reminder:${row.room_id}:${row.user_id}:${day}`,
            occurredAt: now,
            payload: {
              recipientUserId: row.user_id,
              roomTitle: (peer?.display_name ?? row.title ?? "Chat").slice(
                0,
                255,
              ),
              openCount: row.count,
              deepLink: `/chat/${row.room_id}?tasks=1`,
            },
          });
          queued += 1;
        }
        return queued;
      });
    },
  };
}
