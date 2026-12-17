import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { createOutboxService } from "../../../events/outbox.service.ts";
import { createChatAccess } from "../shared/chat.access.ts";
import { createChatRepository } from "../shared/chat.repository.ts";
import { indiaClock } from "../shared/chat.task-dates.ts";

/** The reminder goes out once a day, from 10:00 India time (CHAT_TASKS_PLAN.md D-4). */
const REMINDER_HOUR = 10;

/** The day to run the reminders for, or null while it is before 10:00 there. */
export function taskReminderDay(now: Date): string | null {
  const { date, hour } = indiaClock(now);
  return hour >= REMINDER_HOUR ? date : null;
}

/**
 * What each assignee is told: their tasks to do and how many are late,
 * added up over the chats where tasks are allowed.
 */
export function sumAssigneeReminders(
  rows: ReadonlyArray<{
    user_id: string;
    room_id: string;
    count: number;
    overdue: number;
  }>,
  allowed: (roomId: string) => boolean,
) {
  const totals = new Map<string, { count: number; overdue: number }>();
  for (const row of rows) {
    if (!allowed(row.room_id)) continue;
    const total = totals.get(row.user_id) ?? { count: 0, overdue: 0 };
    total.count += row.count;
    total.overdue += row.overdue;
    totals.set(row.user_id, total);
  }
  return totals;
}

/**
 * The daily task reminder. An assignee gets one note, "You have 3 tasks to
 * do (1 overdue)"; tasks nobody has keep the old note, "3 open tasks in
 * <chat>", to every member of that chat. The day is claimed in the database
 * in the same transaction that queues the notes, so it runs once however
 * many API servers tick, and a failed run is tried again on the next tick.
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
        const allowed = async (roomId: string, kind: string) => {
          if (!eligible.has(roomId)) {
            eligible.set(
              roomId,
              await access.allowsTasks(trx, { id: roomId, kind }),
            );
          }
          return eligible.get(roomId) === true;
        };
        let queued = 0;

        const assigned = await repository.listAssigneeTaskReminders(trx, day);
        for (const row of assigned) await allowed(row.room_id, row.kind);
        for (const [userId, total] of sumAssigneeReminders(assigned, (id) =>
          Boolean(eligible.get(id)),
        )) {
          await outbox.publish(trx, {
            type: "chat.task_reminder",
            version: 1,
            dedupeKey: `chat.task_reminder:mine:${userId}:${day}`,
            occurredAt: now,
            payload: {
              recipientUserId: userId,
              openCount: total.count,
              overdueCount: total.overdue,
              deepLink: "/chat?tasks=all",
            },
          });
          queued += 1;
        }

        for (const row of await repository.listTaskReminders(trx)) {
          if (!(await allowed(row.room_id, row.kind))) continue;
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
