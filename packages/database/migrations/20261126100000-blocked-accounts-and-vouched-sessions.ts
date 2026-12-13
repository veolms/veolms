import { sql, type Kysely } from "kysely";

/**
 * Two things a deployment of many sites needs from sign-in:
 *
 * - A blocked state for accounts. A blocked account cannot sign in (every
 *   sign-in refuses it, with a message to contact the site) and its
 *   sessions stop working at once. Unlike deleting it, nothing about the
 *   account changes: unblocking lets it sign in again with everything it had.
 * - Sessions whose second factor a sign-in hand-over vouched for (a short
 *   visit the deployment verified someone for elsewhere): such a session is
 *   not asked for a second factor, nor to enrol one.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table users
      add column if not exists blocked_at timestamptz,
      add column if not exists blocked_reason text
  `.execute(database);
  await sql`
    alter table sessions
      add column if not exists second_factor_vouched boolean not null default false
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table sessions drop column if exists second_factor_vouched`.execute(
    database,
  );
  await sql`
    alter table users drop column if exists blocked_reason,
      drop column if exists blocked_at
  `.execute(database);
}
