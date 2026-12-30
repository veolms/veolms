import { sql, type Kysely } from "kysely";

/**
 * Fireworks (DeepSeek, which words the Veo Agent's texts) joins the
 * providers a key or an added model may be for.
 */
const TABLES = [
  ["ai_provider_keys", "ai_provider_keys_provider_valid"],
  ["ai_custom_models", "ai_custom_models_provider_valid"],
] as const;
const BEFORE = ["anthropic", "openai", "gemini", "xai", "typesafe"];

async function allowProviders(
  database: Kysely<unknown>,
  providers: readonly string[],
) {
  const list = sql.join(providers.map((provider) => sql.lit(provider)));
  for (const [table, constraint] of TABLES) {
    await sql`
      alter table ${sql.table(table)}
        drop constraint if exists ${sql.ref(constraint)},
        add constraint ${sql.ref(constraint)} check (provider in (${list}))
    `.execute(database);
  }
}

export async function up(database: Kysely<unknown>): Promise<void> {
  await allowProviders(database, [...BEFORE, "fireworks"]);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  // Its key and models would break the old check: they go first.
  for (const [table] of TABLES) {
    await sql`
      delete from ${sql.table(table)} where provider = 'fireworks'
    `.execute(database);
  }
  await allowProviders(database, BEFORE);
}
