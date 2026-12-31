import type { DatabaseExecutor } from "@veolms/database";

import { httpError } from "../../lib/errors.ts";

/**
 * While a team member answers in the agent's place, the agent is quiet: what
 * a person wrote may still go out under its name, nothing else.
 */

const fromPeople = new Set<string>();

/** Sends what a person wrote, or was told to say, under the agent's name. */
export async function asPerson<T>(
  clientId: string,
  send: () => Promise<T>,
): Promise<T> {
  fromPeople.add(clientId);
  try {
    return await send();
  } finally {
    fromPeople.delete(clientId);
  }
}

export const takenOver = () =>
  httpError(
    409,
    "VEO_TAKEN_OVER",
    "Someone from the team is answering here. Write to them in this chat.",
  );

/** With `hold`, nobody takes the chat over before this transaction ends. */
export async function assertNotTaken(
  database: DatabaseExecutor,
  roomId: string,
  { hold = false } = {},
) {
  const row = await database
    .selectFrom("veo_agent_conversations")
    .select("taken_at")
    .where("room_id", "=", roomId)
    .$if(hold, (query) => query.forShare())
    .executeTakeFirst();
  if (row?.taken_at) throw takenOver();
}

/**
 * In the transaction that saves the agent's message. The chat's row is locked
 * by then, and taking over locks it too: nothing slips in between.
 */
export async function assertMaySpeak(
  database: DatabaseExecutor,
  message: { roomId: string; clientId: string },
) {
  if (!fromPeople.has(message.clientId)) {
    await assertNotTaken(database, message.roomId);
  }
}
