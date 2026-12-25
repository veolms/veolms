import type { Database } from "@veolms/database";
import { sql, type Kysely } from "kysely";

export interface HomePageSettingsRow {
  settings: unknown;
  updatedAt: Date;
}

/** The PostgreSQL "undefined_table" code: the settings migration has not run yet. */
const UNDEFINED_TABLE = "42P01";

export function isMissingHomePageSettingsTable(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === UNDEFINED_TABLE
  );
}

/** The single settings row of the academy, or null when nothing was saved yet. */
export async function findHomePageSettings(
  database: Kysely<Database>,
): Promise<HomePageSettingsRow | null> {
  const row = await database
    .selectFrom("home_page_settings")
    .select(["settings", "updated_at"])
    .where("id", "=", true)
    .executeTakeFirst();

  return row ? { settings: row.settings, updatedAt: row.updated_at } : null;
}

/**
 * Held until the transaction ends, so writers of the one settings row take
 * turns, also before the row exists.
 */
export async function lockHomePageSettings(
  transaction: Kysely<Database>,
): Promise<void> {
  await sql`select pg_advisory_xact_lock(hashtext('veolms:home-page-settings'))`.execute(
    transaction,
  );
}

export async function saveHomePageSettings(
  database: Kysely<Database>,
  input: { settings: unknown; updatedBy: string | null },
): Promise<HomePageSettingsRow> {
  const settings = JSON.stringify(input.settings);
  const row = await database
    .insertInto("home_page_settings")
    .values({
      id: true,
      settings: sql`${settings}::jsonb`,
      updated_by: input.updatedBy,
    })
    .onConflict((conflict) =>
      conflict.column("id").doUpdateSet({
        settings: sql`${settings}::jsonb`,
        updated_by: input.updatedBy,
        // The version a stale save is told by: read in whole milliseconds, so
        // two saves within one still have to differ.
        updated_at: sql`greatest(
          current_timestamp,
          home_page_settings.updated_at + interval '1 millisecond'
        )`,
      }),
    )
    .returning(["settings", "updated_at"])
    .executeTakeFirstOrThrow();

  return { settings: row.settings, updatedAt: row.updated_at };
}
