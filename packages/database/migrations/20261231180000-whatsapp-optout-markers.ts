import { sql, type Kysely } from "kysely";

/**
 * Keyed hashes of the numbers of deleted people who had stopped our WhatsApp
 * offers, so that they get none when the number comes back. Nothing else is
 * kept, as in `marketing_optout_markers`.
 *
 * Only a new, empty table: nothing waits for it.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists whatsapp_optout_markers (
      phone_hash text primary key
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists whatsapp_optout_markers`.execute(database);
}
