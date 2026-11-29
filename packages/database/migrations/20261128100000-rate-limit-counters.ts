import { sql, type Kysely } from "kysely";

/**
 * Rate-limit counters shared by every API process and server
 * (packages/api-core/src/rate-limit-store.ts). One row per route and
 * client; `resets_at` is when its window ends.
 *
 * UNLOGGED: counters need no crash safety or copies on the standbys, and a
 * transaction that writes only unlogged tables does not wait for the
 * synchronous standby. A failover starts every count again from zero.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create unlogged table if not exists rate_limit_counters (
      key text primary key,
      hits integer not null,
      resets_at timestamptz not null
    )
  `.execute(database);
  await sql`
    create index if not exists rate_limit_counters_resets_at_idx
      on rate_limit_counters (resets_at)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists rate_limit_counters`.execute(database);
}
