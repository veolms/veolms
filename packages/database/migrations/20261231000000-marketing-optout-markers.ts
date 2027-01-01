import { sql, type Kysely } from "kysely";

/**
 * Keyed hashes of the addresses of deleted people who had said no to
 * marketing email, so that they are not mailed again when the address comes
 * back. Nothing else is kept: a time would lead to the deletion's audit entry.
 *
 * Only a new, empty table: nothing waits for it.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists marketing_optout_markers (
      email_hash text primary key
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists marketing_optout_markers`.execute(database);
}
