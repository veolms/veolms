import { sql, type Kysely } from "kysely";

/**
 * A home page saved with the old built-in welcome, "Welcome to ProCodrr",
 * welcomes visitors to the academy by its own name instead.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`update home_page_settings
    set settings = jsonb_set(settings, '{hero,eyebrow}', to_jsonb(left('Welcome to ' || academy.name, 60)))
    from academy
    where settings #>> '{hero,eyebrow}' = 'Welcome to ProCodrr'`.execute(
    database,
  );
}

/** The old line is not brought back: it named another academy. */
export async function down(): Promise<void> {}
