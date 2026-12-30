import type { DatabaseExecutor } from "@veolms/database";
import { learnersAmong } from "./learner-codes.repository.ts";
import { isTaskCard } from "./staff-text.ts";

export interface MessageAt {
  roomId: string;
  seq: number;
}
export const messageKey = ({ roomId, seq }: MessageAt) => `${roomId}:${seq}`;

/** Those of these chat messages that staff wrote themselves: no learner, not
 * sent on from elsewhere, and no card with a task's title. */
export async function writtenByStaff(
  database: DatabaseExecutor,
  messages: readonly MessageAt[],
): Promise<Set<string>> {
  if (messages.length === 0) return new Set();
  const rows = await database
    .selectFrom("chat_messages")
    .select(["room_id", "seq", "sender_id", "body"])
    .where(({ eb, or, and }) =>
      or(
        messages.map((one) =>
          and([
            eb("room_id", "=", one.roomId),
            eb("seq", "=", String(one.seq)),
          ]),
        ),
      ),
    )
    .where("forwarded", "=", false)
    .where("deleted_at", "is", null)
    .execute();
  const learners = new Set(
    (
      await learnersAmong(database, {
        ids: rows.flatMap((row) => row.sender_id ?? []),
      })
    ).map((one) => one.id),
  );
  return new Set(
    rows
      .filter(
        (row) =>
          row.sender_id &&
          !learners.has(row.sender_id) &&
          !isTaskCard(row.body),
      )
      .map((row) => messageKey({ roomId: row.room_id, seq: Number(row.seq) })),
  );
}
