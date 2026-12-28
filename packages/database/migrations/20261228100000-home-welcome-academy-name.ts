import { sql, type Kysely } from "kysely";

const OLD_WELCOME = "Welcome to ProCodrr";

/**
 * A home page saved with the old built-in welcome, "Welcome to ProCodrr",
 * welcomes visitors to the academy by its own name instead. The line holds 40
 * characters: with a longer name it is just "Welcome", as the API's default.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  const { rows } = await sql<{
    name: string;
  }>`select name from academy limit 1`.execute(database);
  const name = rows[0]?.name.trim();
  if (!name) return;
  const line = `Welcome to ${name}`;
  const welcome = line.length <= 40 ? line : "Welcome";
  if (welcome === OLD_WELCOME) return;

  // `updated_at` is the version an editor left open is checked against; it is
  // read in whole milliseconds, so it must move by at least one.
  await sql`
    update home_page_settings
    set
      settings = jsonb_set(settings, '{hero,eyebrow}', to_jsonb(${welcome}::text)),
      updated_at = greatest(
        current_timestamp,
        updated_at + interval '1 millisecond'
      )
    where settings #>> '{hero,eyebrow}' = ${OLD_WELCOME}
  `.execute(database);
}

/** The old line is not brought back: it named another academy. */
export async function down(): Promise<void> {}
