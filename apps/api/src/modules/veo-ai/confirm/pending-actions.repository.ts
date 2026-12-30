import type { Database, DatabaseExecutor } from "@veolms/database";
import { sql, type Insertable, type Kysely, type Transaction } from "kysely";

/**
 * Saves a waiting request unless the person already has `limit` open ones;
 * counted and inserted under a per-person lock, so asks sent at once cannot
 * all see room left. Returns null when the person is at the limit.
 */
export async function insertUnderLimit(
  database: Kysely<Database>,
  row: Insertable<Database["pending_actions"]>,
  now: Date,
  limit: number,
  /** In the same transaction, once it is saved. */
  afterSave: (
    trx: Transaction<Database>,
    saved: { id: string; appName: string | null },
  ) => Promise<unknown>,
): Promise<{ id: string; expires_at: Date } | null> {
  return await database.transaction().execute(async (trx) => {
    await sql`select pg_advisory_xact_lock(hashtext(${`veolms:pending-actions:${row.user_id}`}))`.execute(
      trx,
    );
    const open = await trx
      .selectFrom("pending_actions")
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .where("user_id", "=", row.user_id)
      .where("state", "=", "waiting")
      .where("expires_at", ">", now)
      .executeTakeFirstOrThrow();
    if (Number(open.count) >= limit) return null;
    const saved = await trx
      .insertInto("pending_actions")
      .values(row)
      .returning(["id", "expires_at"])
      .executeTakeFirstOrThrow();
    const { app_name: appName } = await trx
      .selectFrom("pending_actions as asked")
      .leftJoin("ai_connections as app", "app.id", "asked.connection_id")
      .select("app.app_name")
      .where("asked.id", "=", saved.id)
      .executeTakeFirstOrThrow();
    await afterSave(trx, { id: saved.id, appName });
    return saved;
  });
}

const withApp = (database: DatabaseExecutor, userId: string) =>
  database
    .selectFrom("pending_actions as asked")
    .leftJoin("ai_connections as app", "app.id", "asked.connection_id")
    .selectAll("asked")
    .select("app.app_name")
    .where("asked.user_id", "=", userId);

export type PendingRow = Awaited<ReturnType<typeof listWaiting>>[number];

/** One person's request; another person's id finds nothing. */
export async function findForUser(
  database: DatabaseExecutor,
  userId: string,
  id: string,
): Promise<PendingRow | undefined> {
  return await withApp(database, userId)
    .where("asked.id", "=", id)
    .executeTakeFirst();
}

/** Marks the person's waiting requests past their expiry as expired. */
export async function expireDue(
  database: DatabaseExecutor,
  userId: string,
  now: Date,
): Promise<void> {
  await database
    .updateTable("pending_actions")
    .set({ state: "expired", decided_at: now })
    .where("user_id", "=", userId)
    .where("state", "=", "waiting")
    .where("expires_at", "<=", now)
    .execute();
}

export async function listWaiting(database: DatabaseExecutor, userId: string) {
  return await withApp(database, userId)
    .where("asked.state", "=", "waiting")
    .orderBy("asked.created_at", "desc")
    .execute();
}

/** What the person decided, or let expire, since then; newest first. */
export async function listDecided(
  database: DatabaseExecutor,
  userId: string,
  since: Date,
  limit: number,
): Promise<PendingRow[]> {
  return await withApp(database, userId)
    .where("asked.state", "<>", "waiting")
    .where("asked.decided_at", ">", since)
    .orderBy("asked.decided_at", "desc")
    .limit(limit)
    .execute();
}

export async function markSeen(
  database: DatabaseExecutor,
  id: string,
  now: Date,
): Promise<void> {
  await database
    .updateTable("pending_actions")
    .set({ seen_at: now })
    .where("id", "=", id)
    .where("seen_at", "is", null)
    .execute();
}

/**
 * Moves a request on, only from the state it was read in: of two clicks at
 * once one gets false.
 */
export async function moveOn(
  database: DatabaseExecutor,
  row: Pick<PendingRow, "id" | "state">,
  to: Pick<PendingRow, "state"> & {
    decidedAt?: Date;
    result?: NonNullable<PendingRow["result"]>;
  },
): Promise<boolean> {
  const moved = await database
    .updateTable("pending_actions")
    .set({
      state: to.state,
      ...(to.decidedAt ? { decided_at: to.decidedAt } : {}),
      ...(to.result ? { result: JSON.stringify(to.result) } : {}),
    })
    .where("id", "=", row.id)
    .where("state", "=", row.state)
    .executeTakeFirst();
  return moved.numUpdatedRows > 0n;
}

/** Requests cut off while they ran (the server stopped): never run again. */
export async function failCutOff(
  database: DatabaseExecutor,
  userId: string,
  startedBefore: Date,
  error: string,
): Promise<void> {
  await database
    .updateTable("pending_actions")
    .set({ state: "failed", result: JSON.stringify({ error }) })
    .where("user_id", "=", userId)
    .where("state", "=", "running")
    .where("decided_at", "<", startedBefore)
    .execute();
}

/** Cancels what these connections still ask for: nothing of theirs may run. */
export async function cancelWaitingOf(
  database: DatabaseExecutor,
  connectionIds: readonly string[],
  now: Date,
): Promise<void> {
  if (connectionIds.length === 0) return;
  await database
    .updateTable("pending_actions")
    .set({ state: "cancelled", decided_at: now })
    .where("connection_id", "in", connectionIds)
    .where("state", "=", "waiting")
    .execute();
}
