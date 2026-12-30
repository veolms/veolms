import type { Database } from "@veolms/database";
import { sql, type Kysely, type Transaction } from "kysely";

/**
 * Runs `request` while a colleague's change to this workshop is still being
 * written: the row is locked, `request` starts and has to wait, and only
 * then `change` is saved. What the request read before it waited is old.
 */
export async function whileWorkshopChanges<T>(
  database: Kysely<Database>,
  workshopId: string,
  change: (trx: Transaction<Database>) => Promise<unknown>,
  request: () => Promise<T>,
): Promise<T> {
  return await whileRowChanges(
    database,
    "workshops",
    workshopId,
    change,
    request,
  );
}

async function whileRowChanges<T>(
  database: Kysely<Database>,
  table: "workshops" | "users",
  id: string,
  change: (trx: Transaction<Database>) => Promise<unknown>,
  request: () => Promise<T>,
): Promise<T> {
  const { answer } = await database.transaction().execute(async (trx) => {
    await trx
      .selectFrom(table)
      .select("id")
      .where("id", "=", id)
      .forUpdate()
      .execute();
    const pending = request();
    const until = Date.now() + 10_000;
    for (;;) {
      const waiting = await sql<{ pid: number }>`
        select pid from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'
      `.execute(database);
      if (waiting.rows.length > 0) break;
      if (Date.now() > until) throw new Error("The request never waited.");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await change(trx);
    // Wrapped: a bare promise would be awaited before the commit.
    return { answer: pending };
  });
  return await answer;
}

/** The same, for a change to a person's account. */
export async function whileAccountChanges<T>(
  database: Kysely<Database>,
  userId: string,
  change: (trx: Transaction<Database>) => Promise<unknown>,
  request: () => Promise<T>,
): Promise<T> {
  return await whileRowChanges(database, "users", userId, change, request);
}
