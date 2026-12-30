import type { AiConnectionTable } from "@veolms/database";
import type { Insertable, Selectable } from "kysely";
import { cancelWaitingOf } from "../../veo-ai/confirm/pending-actions.service.ts";
import type { Executor } from "../shared/repository.types.ts";

export type AiConnectionRow = Selectable<AiConnectionTable>;
export type TokenKind = "access" | "refresh" | "key";

export async function insertConnection(
  database: Executor,
  row: Insertable<AiConnectionTable>,
): Promise<AiConnectionRow> {
  return await database
    .insertInto("ai_connections")
    .values(row)
    .returningAll()
    .executeTakeFirstOrThrow();
}

export async function insertTokens(
  database: Executor,
  connectionId: string,
  tokens: readonly { hash: string; kind: TokenKind; expiresAt: Date }[],
): Promise<void> {
  await database
    .insertInto("ai_connection_tokens")
    .values(
      tokens.map((token) => ({
        token_hash: token.hash,
        connection_id: connectionId,
        kind: token.kind,
        expires_at: token.expiresAt,
      })),
    )
    .execute();
}

/** The connection's tokens past their time; nothing else removes them. */
export async function deleteExpiredTokens(
  database: Executor,
  connectionId: string,
  now: Date,
): Promise<void> {
  await database
    .deleteFrom("ai_connection_tokens")
    .where("connection_id", "=", connectionId)
    .where("expires_at", "<", now)
    .execute();
}

/** The connection of an access token or key that has not expired. */
export async function findByCallToken(
  database: Executor,
  tokenHash: string,
  now: Date,
): Promise<AiConnectionRow | undefined> {
  return await database
    .selectFrom("ai_connection_tokens as t")
    .innerJoin("ai_connections as c", "c.id", "t.connection_id")
    .selectAll("c")
    .where("t.token_hash", "=", tokenHash)
    .where("t.kind", "in", ["access", "key"])
    .where("t.expires_at", ">", now)
    .executeTakeFirst();
}

/**
 * Uses a refresh token up, if it is this app's, unused and not expired. One
 * statement, so of two swaps sent at once only one gets the connection.
 */
export async function consumeRefreshToken(
  database: Executor,
  tokenHash: string,
  clientId: string,
  now: Date,
): Promise<string | null> {
  const row = await database
    .updateTable("ai_connection_tokens as t")
    .from("ai_connections as c")
    .set({ replaced_at: now })
    .whereRef("c.id", "=", "t.connection_id")
    .where("t.token_hash", "=", tokenHash)
    .where("t.kind", "=", "refresh")
    .where("t.replaced_at", "is", null)
    .where("t.expires_at", ">", now)
    .where("c.client_id", "=", clientId)
    .where("c.revoked_at", "is", null)
    .returning("t.connection_id")
    .executeTakeFirst();
  return row?.connection_id ?? null;
}

/** The connection a token of any kind belongs to, over or not. */
export async function findByAnyToken(
  database: Executor,
  tokenHash: string,
): Promise<AiConnectionRow | undefined> {
  return await database
    .selectFrom("ai_connection_tokens as t")
    .innerJoin("ai_connections as c", "c.id", "t.connection_id")
    .selectAll("c")
    .where("t.token_hash", "=", tokenHash)
    .executeTakeFirst();
}

/** The connection a used refresh token belongs to: a sign it was stolen. */
export async function findByReplacedToken(
  database: Executor,
  tokenHash: string,
): Promise<{ id: string; user_id: string } | undefined> {
  return await database
    .selectFrom("ai_connection_tokens as t")
    .innerJoin("ai_connections as c", "c.id", "t.connection_id")
    .select(["c.id", "c.user_id"])
    .where("t.token_hash", "=", tokenHash)
    .where("t.replaced_at", "is not", null)
    .executeTakeFirst();
}

export async function findConnection(
  database: Executor,
  id: string,
): Promise<AiConnectionRow | undefined> {
  return await database
    .selectFrom("ai_connections")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
}

export async function listConnections(
  database: Executor,
  userId: string,
): Promise<AiConnectionRow[]> {
  return await database
    .selectFrom("ai_connections")
    .selectAll()
    .where("user_id", "=", userId)
    .where("revoked_at", "is", null)
    .orderBy("created_at", "desc")
    .execute();
}

/** Everyone's that are not ended, with whose they are. */
export async function listAllConnections(database: Executor) {
  return await database
    .selectFrom("ai_connections as c")
    .innerJoin("users as u", "u.id", "c.user_id")
    .selectAll("c")
    .select((eb) =>
      eb.fn
        .coalesce("u.display_name", "u.username", eb.val("Staff"))
        .as("staff_name"),
    )
    .where("c.revoked_at", "is", null)
    .orderBy("c.created_at", "desc")
    .execute();
}

export async function touchConnection(
  database: Executor,
  id: string,
  now: Date,
): Promise<void> {
  await database
    .updateTable("ai_connections")
    .set({ last_used_at: now })
    .where("id", "=", id)
    .execute();
}

/**
 * Ends one connection of the person, or all of them, and cancels what they
 * still ask the person to confirm. Returns whether any was live.
 */
export async function revokeConnections(
  database: Executor,
  userId: string,
  now: Date,
  connectionId?: string,
): Promise<boolean> {
  // All of them: also an app allowed a moment ago that has no tokens yet.
  if (connectionId === undefined)
    await database
      .deleteFrom("ai_auth_codes")
      .where("user_id", "=", userId)
      .where("used_at", "is", null)
      .execute();
  const ended = await database
    .updateTable("ai_connections")
    .set({ revoked_at: now })
    .where("user_id", "=", userId)
    .$if(connectionId !== undefined, (query) =>
      query.where("id", "=", connectionId!),
    )
    .where("revoked_at", "is", null)
    .returning("id")
    .execute();
  await cancelWaitingOf(
    database,
    ended.map((row) => row.id),
    now,
  );
  return ended.length > 0;
}
