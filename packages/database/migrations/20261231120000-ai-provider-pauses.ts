import { sql, type Kysely } from "kysely";

/**
 * How an AI provider has been doing, shared by every API server: after
 * several failures in a row it is left alone for a moment, and one call then
 * finds out whether it works again.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists ai_provider_health (
      provider text primary key,
      failures integer not null default 0,
      paused_until timestamptz,
      updated_at timestamptz not null default now()
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists ai_provider_health`.execute(database);
}
