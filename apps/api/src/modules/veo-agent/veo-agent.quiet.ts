import type { DatabaseExecutor } from "@veolms/database";

import { httpError } from "../../lib/errors.ts";

/**
 * While a team member answers in the agent's place, the agent is quiet: what
 * a person wrote may still go out under its name, nothing else.
 */

/** What must still be true when a message under the agent's name is saved. */
type Condition =
  /** A person wrote it, to be sent whoever answers in the chat. */
  | { type: "person" }
  /** This team member still has the chat. */
  | { type: "operator"; userId: string }
  /** The line about joining or leaving still fits. */
  | { type: "line"; handoff: number; taken: boolean }
  /** The agent's own: this server still holds the message it answers. */
  | { type: "job"; id: string; lease: string };

const conditions = new Map<string, Condition>();

/** Sends under the agent's name, as long as `condition` holds. */
export async function speakIf<T>(
  condition: Condition,
  clientId: string,
  send: () => Promise<T>,
): Promise<T> {
  conditions.set(clientId, condition);
  try {
    return await send();
  } finally {
    if (conditions.get(clientId) === condition) conditions.delete(clientId);
  }
}

export const takenOver = () =>
  httpError(
    409,
    "VEO_TAKEN_OVER",
    "Someone from the team is answering here. Write to them in this chat.",
  );

export const notYours = () =>
  httpError(
    409,
    "VEO_CONVERSATION_NOT_YOURS",
    "Take over this chat first to answer in it.",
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
  const condition = conditions.get(message.clientId);
  if (condition?.type === "person") return;
  const chat = await database
    .selectFrom("veo_agent_conversations")
    .select(["taken_by", "taken_at", "handoff"])
    .where("room_id", "=", message.roomId)
    .executeTakeFirst();
  if (condition?.type === "operator") {
    if (!chat?.taken_at || chat.taken_by !== condition.userId) {
      throw notYours();
    }
    return;
  }
  if (condition?.type === "line") {
    if (
      chat?.handoff !== condition.handoff ||
      Boolean(chat.taken_at) !== condition.taken
    ) {
      throw takenOver();
    }
    return;
  }
  if (chat?.taken_at) throw takenOver();
  // Taking over ends the lease: handed back since, it stays unsaid.
  if (
    condition?.type === "job" &&
    !(await database
      .selectFrom("veo_agent_jobs")
      .select("id")
      .where("id", "=", condition.id)
      .where("lease_token", "=", condition.lease)
      .executeTakeFirst())
  ) {
    throw takenOver();
  }
}
