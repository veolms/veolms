import type { Database, DatabaseExecutor } from "@veolms/database";
import type { Kysely, Transaction } from "kysely";

import { createOutboxService } from "../../events/outbox.service.ts";
import {
  findTaken,
  idleTakeovers,
} from "./veo-agent.conversations.repository.ts";

/** Who took a chat over hears that it waits after this long; then admins. */
const REMIND_MINUTES = 30;
const ADMINS_MINUTES = 120;

const publish = async (
  trx: Transaction<Database>,
  key: string,
  payload: {
    reason: "message" | "idle" | "idle_admins";
    roomId: string;
    /** Null: their account is gone. */
    takenBy: string | null;
    learnerName: string;
  },
) =>
  await createOutboxService().publish(trx, {
    type: "veo_agent.takeover",
    version: 1,
    dedupeKey: `veo_agent.takeover:${payload.reason}:${payload.roomId}:${key}`,
    occurredAt: new Date(),
    payload,
  });

/**
 * A learner wrote where a team member answers: that person is told, once a
 * minute at most. In the transaction that saves the message.
 */
export async function tellWhoAnswers(
  trx: DatabaseExecutor,
  message: { roomId: string; senderId: string },
) {
  const chat = await findTaken(trx, message.roomId);
  if (!chat?.taken_by || chat.user_id !== message.senderId) return;
  await publish(
    trx as Transaction<Database>,
    `${chat.taken_by}:${chat.handoff}:${Math.floor(Date.now() / 60_000)}`,
    {
      reason: "message",
      roomId: message.roomId,
      takenBy: chat.taken_by,
      learnerName: chat.display_name ?? "A learner",
    },
  );
}

/**
 * The agent stays quiet until somebody hands the chat back, so one that was
 * forgotten is brought up: once to whoever has it, then once to the admins.
 */
export async function remindOfIdleTakeovers(database: Kysely<Database>) {
  const idle = await idleTakeovers(database, REMIND_MINUTES);
  if (idle.length === 0) return;
  await database.transaction().execute(async (trx) => {
    for (const chat of idle) {
      const since = chat.last_staff_at!.getTime();
      const forAdmins = Date.now() - since >= ADMINS_MINUTES * 60_000;
      await publish(trx, String(since), {
        reason: forAdmins ? "idle_admins" : "idle",
        roomId: chat.room_id,
        takenBy: chat.taken_by,
        learnerName: chat.display_name ?? "A learner",
      });
    }
  });
}
