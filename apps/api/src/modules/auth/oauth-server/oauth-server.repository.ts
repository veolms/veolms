import type { AiAuthCodeTable, AiClientTable } from "@veolms/database";
import type { Insertable, Selectable } from "kysely";
import type { Executor } from "../shared/repository.types.ts";

export type AiClientRow = Selectable<AiClientTable>;

export async function findClient(
  database: Executor,
  id: string,
): Promise<AiClientRow | undefined> {
  return await database
    .selectFrom("ai_clients")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
}

/** Saves an app; a known one (its web file read again) is brought up to date. */
export async function saveClient(
  database: Executor,
  client: {
    id: string;
    kind: AiClientRow["kind"];
    name: string;
    redirectUris: readonly string[];
    fetchedAt: Date | null;
  },
): Promise<AiClientRow> {
  const saved = {
    name: client.name,
    redirect_uris: JSON.stringify(client.redirectUris),
    fetched_at: client.fetchedAt,
  };
  return await database
    .insertInto("ai_clients")
    .values({ id: client.id, kind: client.kind, ...saved })
    .onConflict((conflict) => conflict.column("id").doUpdateSet(saved))
    .returningAll()
    .executeTakeFirstOrThrow();
}

/** Saves a one-time code, and drops this person's codes long over. */
export async function insertCode(
  database: Executor,
  code: Insertable<AiAuthCodeTable>,
  overBefore: Date,
): Promise<void> {
  await database
    .deleteFrom("ai_auth_codes")
    .where("user_id", "=", code.user_id)
    .where("expires_at", "<", overBefore)
    .execute();
  await database.insertInto("ai_auth_codes").values(code).execute();
}

/**
 * Uses a code up, if it is unused and not over. One statement, so of two
 * uses at once only one gets it; the other waits for the first to finish.
 */
export async function consumeCode(
  database: Executor,
  codeHash: string,
  now: Date,
): Promise<Selectable<AiAuthCodeTable> | undefined> {
  return await database
    .updateTable("ai_auth_codes")
    .set({ used_at: now })
    .where("code_hash", "=", codeHash)
    .where("used_at", "is", null)
    .where("expires_at", ">", now)
    .returningAll()
    .executeTakeFirst();
}

export async function setCodeConnection(
  database: Executor,
  codeHash: string,
  connectionId: string,
): Promise<void> {
  await database
    .updateTable("ai_auth_codes")
    .set({ connection_id: connectionId })
    .where("code_hash", "=", codeHash)
    .execute();
}

/** The connection a used code made: a sign the code was stolen. */
export async function findConnectionOfCode(
  database: Executor,
  codeHash: string,
): Promise<{ id: string; user_id: string } | undefined> {
  return await database
    .selectFrom("ai_auth_codes as a")
    .innerJoin("ai_connections as c", "c.id", "a.connection_id")
    .select(["c.id", "c.user_id"])
    .where("a.code_hash", "=", codeHash)
    .executeTakeFirst();
}

/** The connection a token of any kind belongs to, over or not. */
export async function findConnectionOfToken(
  database: Executor,
  tokenHash: string,
): Promise<{ id: string; user_id: string } | undefined> {
  return await database
    .selectFrom("ai_connection_tokens as t")
    .innerJoin("ai_connections as c", "c.id", "t.connection_id")
    .select(["c.id", "c.user_id"])
    .where("t.token_hash", "=", tokenHash)
    .executeTakeFirst();
}
