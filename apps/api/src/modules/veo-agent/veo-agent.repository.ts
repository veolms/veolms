import type {
  DatabaseExecutor,
  VeoAgentProposalKind,
  VeoAgentProposalState,
} from "@veolms/database";
import { sql } from "kysely";

/** Everything the Veo Agent keeps: its chats, cards and audit trail. */

export async function findConversationByUser(
  database: DatabaseExecutor,
  userId: string,
) {
  return await database
    .selectFrom("veo_agent_conversations")
    .selectAll()
    .where("user_id", "=", userId)
    .executeTakeFirst();
}

export async function findConversationByRoom(
  database: DatabaseExecutor,
  roomId: string,
) {
  return await database
    .selectFrom("veo_agent_conversations")
    .selectAll()
    .where("room_id", "=", roomId)
    .executeTakeFirst();
}

export async function insertConversation(
  database: DatabaseExecutor,
  values: { roomId: string; userId: string },
) {
  await database
    .insertInto("veo_agent_conversations")
    .values({ room_id: values.roomId, user_id: values.userId })
    .onConflict((conflict) => conflict.column("user_id").doNothing())
    .execute();
}

export interface NewProposal {
  id: string;
  roomId: string;
  userId: string;
  sourceSeq: number;
  item: number;
  kind: VeoAgentProposalKind;
  state: VeoAgentProposalState;
  draft: unknown;
  question: unknown;
  decisionModel: string | null;
  promptVersion: string | null;
  failureCode?: string | null;
  jobId?: string | null;
}

/** On a cancelled card: their edit took its words away, not they. */
export const DROPPED = "DROPPED";

/** Null when this item of this message already has a card (a retry). */
export async function insertProposal(
  database: DatabaseExecutor,
  values: NewProposal,
) {
  const row = await database
    .insertInto("veo_agent_proposals")
    .values({
      id: values.id,
      room_id: values.roomId,
      user_id: values.userId,
      source_seq: values.sourceSeq,
      item: values.item,
      kind: values.kind,
      state: values.state,
      draft: values.draft === null ? null : JSON.stringify(values.draft),
      question:
        values.question === null ? null : JSON.stringify(values.question),
      decision_model: values.decisionModel,
      prompt_version: values.promptVersion,
      failure_code: values.failureCode ?? null,
      job_id: values.jobId ?? null,
    })
    .onConflict((conflict) =>
      conflict.columns(["room_id", "source_seq", "item"]).doNothing(),
    )
    .returningAll()
    .executeTakeFirst();
  return row ?? null;
}

/**
 * An item that its message no longer had when it was read again, and has once
 * more: its card is used again. Null for one they cancelled or confirmed.
 */
export async function reviveDropped(
  database: DatabaseExecutor,
  values: NewProposal,
) {
  const dropped = await database
    .selectFrom("veo_agent_proposals")
    .select(["id", "version"])
    .where("room_id", "=", values.roomId)
    .where("source_seq", "=", String(values.sourceSeq))
    .where("item", "=", values.item)
    .where("state", "=", "cancelled")
    .where("failure_code", "=", DROPPED)
    .forUpdate()
    .executeTakeFirst();
  if (!dropped) return null;
  return await updateProposal(
    database,
    dropped.id,
    {
      kind: values.kind,
      state: values.state,
      draft: values.draft,
      question: values.question,
      failureCode: values.failureCode ?? null,
    },
    dropped.version,
  );
}

export async function findProposal(database: DatabaseExecutor, id: string) {
  return await database
    .selectFrom("veo_agent_proposals")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
}

/** The card's row, locked until the transaction ends. */
export async function lockProposal(database: DatabaseExecutor, id: string) {
  return await database
    .selectFrom("veo_agent_proposals")
    .selectAll()
    .where("id", "=", id)
    .forUpdate()
    .executeTakeFirst();
}

export async function hasProposalsFor(
  database: DatabaseExecutor,
  roomId: string,
  sourceSeq: number,
) {
  const row = await database
    .selectFrom("veo_agent_proposals")
    .select("id")
    .where("room_id", "=", roomId)
    .where("source_seq", "=", String(sourceSeq))
    .limit(1)
    .executeTakeFirst();
  return Boolean(row);
}

/** A card's `version` column, as it was read. */
type ProposalVersion = number;

export interface ProposalPatch {
  kind?: VeoAgentProposalKind;
  state?: VeoAgentProposalState;
  draft?: unknown;
  question?: unknown;
  result?: unknown;
  messageSeq?: number | null;
  failureCode?: string | null;
  confirmedAt?: Date | null;
}

/**
 * Applies a change, bumps the version and the time; where its chat message
 * is changes nothing a person saw. With `version`, only to
 * the card as it was read then: null when it has changed since.
 */
export async function updateProposal(
  database: DatabaseExecutor,
  id: string,
  patch: ProposalPatch,
  version?: ProposalVersion,
) {
  const json = (value: unknown) =>
    value === null ? null : JSON.stringify(value);
  return await database
    .updateTable("veo_agent_proposals")
    .set((eb) => ({
      ...(patch.kind !== undefined ? { kind: patch.kind } : {}),
      ...(patch.state !== undefined ? { state: patch.state } : {}),
      ...(patch.draft !== undefined ? { draft: json(patch.draft) } : {}),
      ...(patch.question !== undefined
        ? { question: json(patch.question) }
        : {}),
      ...(patch.result !== undefined ? { result: json(patch.result) } : {}),
      ...(patch.messageSeq !== undefined
        ? { message_seq: patch.messageSeq }
        : {}),
      ...(patch.failureCode !== undefined
        ? { failure_code: patch.failureCode }
        : {}),
      ...(patch.confirmedAt !== undefined
        ? { confirmed_at: patch.confirmedAt }
        : {}),
      ...(Object.keys(patch).some((key) => key !== "messageSeq")
        ? { version: eb("version", "+", 1) }
        : {}),
      updated_at: new Date(),
    }))
    .where("id", "=", id)
    .$if(version !== undefined, (query) =>
      query.where("version", "=", version!),
    )
    .returningAll()
    .executeTakeFirst();
}

/** Deletes a failed card; false when it is gone or changed since. */
export async function deleteFailedProposal(
  database: DatabaseExecutor,
  id: string,
  version: ProposalVersion,
) {
  const deleted = await database
    .deleteFrom("veo_agent_proposals")
    .where("id", "=", id)
    .where("state", "=", "failed")
    .where("version", "=", version)
    .executeTakeFirst();
  return deleted.numDeletedRows > 0n;
}

export async function listProposals(
  database: DatabaseExecutor,
  roomId: string,
  limit: number,
) {
  const rows = await database
    .selectFrom("veo_agent_proposals")
    .selectAll()
    .where("room_id", "=", roomId)
    .orderBy("created_at", "desc")
    .orderBy("item", "desc")
    .limit(limit)
    .execute();
  return rows.reverse();
}

/** The card still waiting for this person's next message (a question). */
export async function findOpenQuestion(
  database: DatabaseExecutor,
  roomId: string,
  userId: string,
) {
  return await database
    .selectFrom("veo_agent_proposals")
    .selectAll()
    .where("room_id", "=", roomId)
    .where("user_id", "=", userId)
    .where("state", "=", "needs_input")
    .orderBy("created_at", "desc")
    .orderBy("item", "desc")
    .limit(1)
    .executeTakeFirst();
}

/** The card shown in this message of the chat. */
export async function findProposalByMessage(
  database: DatabaseExecutor,
  roomId: string,
  messageSeq: number,
) {
  return await database
    .selectFrom("veo_agent_proposals")
    .selectAll()
    .where("room_id", "=", roomId)
    .where("message_seq", "=", String(messageSeq))
    .executeTakeFirst();
}

/** Notes what a message the agent wrote for the team is about, once. */
export async function insertTeamMessage(
  database: DatabaseExecutor,
  values: {
    roomId: string;
    seq: number;
    ticketId: string | null;
    senderId: string | null;
  },
) {
  await database
    .insertInto("veo_agent_team_messages")
    .values({
      room_id: values.roomId,
      seq: values.seq,
      ticket_id: values.ticketId,
      sender_id: values.senderId,
    })
    .onConflict((conflict) => conflict.columns(["room_id", "seq"]).doNothing())
    .execute();
}

export async function findTeamMessage(
  database: DatabaseExecutor,
  roomId: string,
  seq: number,
) {
  return await database
    .selectFrom("veo_agent_team_messages")
    .select(["ticket_id", "sender_id"])
    .where("room_id", "=", roomId)
    .where("seq", "=", String(seq))
    .executeTakeFirst();
}

/** The tickets this chat was about since a moment. */
export async function ticketsInChat(
  database: DatabaseExecutor,
  roomId: string,
  since: Date,
): Promise<Set<string>> {
  const [made, written] = await Promise.all([
    database
      .selectFrom("veo_agent_proposals")
      .select(sql<string>`result ->> 'id'`.as("id"))
      .where("room_id", "=", roomId)
      .where("state", "=", "confirmed")
      .where("kind", "=", "ticket")
      .where("confirmed_at", ">", since)
      .execute(),
    database
      .selectFrom("veo_agent_team_messages")
      .select("ticket_id as id")
      .where("room_id", "=", roomId)
      .where("ticket_id", "is not", null)
      .where("created_at", ">", since)
      .execute(),
  ]);
  return new Set([...made, ...written].map((row) => row.id!));
}

export interface AuditEntry {
  userId: string;
  roomId?: string | null;
  sourceSeq?: number | null;
  proposalId?: string | null;
  action: string;
  ok?: boolean;
  model?: string | null;
  promptVersion?: string | null;
  errorCode?: string | null;
  detail?: Record<string, unknown>;
}

/** Appends one line to the audit trail. It is never changed or deleted. */
export async function insertAudit(
  database: DatabaseExecutor,
  entry: AuditEntry,
) {
  await database
    .insertInto("veo_agent_audit")
    .values({
      user_id: entry.userId,
      room_id: entry.roomId ?? null,
      source_seq: entry.sourceSeq ?? null,
      proposal_id: entry.proposalId ?? null,
      action: entry.action,
      ok: entry.ok ?? true,
      model: entry.model ?? null,
      prompt_version: entry.promptVersion ?? null,
      error_code: entry.errorCode ?? null,
      detail: JSON.stringify(entry.detail ?? {}),
    })
    .execute();
}

/** Messages the agent started reading for this person since a moment. */
export async function countTurnsSince(
  database: DatabaseExecutor,
  userId: string,
  since: Date,
) {
  const row = await database
    .selectFrom("veo_agent_audit")
    .select((eb) => eb.fn.countAll<string>().as("count"))
    .where("user_id", "=", userId)
    .where("action", "=", "turn")
    .where("at", ">", since)
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

/** Every chat with the agent, to tell them it changed. */
export async function listConversationRoomIds(database: DatabaseExecutor) {
  const rows = await database
    .selectFrom("veo_agent_conversations")
    .select("room_id")
    .execute();
  return rows.map((row) => row.room_id);
}
