import type { Database, DatabaseExecutor } from "@veolms/database";
import { sql, type Insertable, type Kysely } from "kysely";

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
    return await trx
      .insertInto("pending_actions")
      .values(row)
      .returning(["id", "expires_at"])
      .executeTakeFirstOrThrow();
  });
}

/** One person's request; another person's id finds nothing. */
export async function findForUser(
  database: DatabaseExecutor,
  userId: string,
  id: string,
) {
  return await database
    .selectFrom("pending_actions")
    .selectAll()
    .where("id", "=", id)
    .where("user_id", "=", userId)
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
  return await database
    .selectFrom("pending_actions")
    .selectAll()
    .where("user_id", "=", userId)
    .where("state", "=", "waiting")
    .orderBy("created_at", "desc")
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
