import { sql, type Kysely } from "kysely";

/**
 * Two chat lookups that read all of chat_rooms (performance audit, 24 Nov
 * 2026):
 *
 * - how many private-chat requests a person sent lately, counted on every
 *   new request (chat.repository countDirectRequestsSince);
 * - whether a stored upload is some group's icon, asked for every upload
 *   the clean-up job considers.
 *
 * Plain `create index`, not `concurrently`: the migrator runs each
 * migration in a transaction. chat_rooms is small (one row per chat), so
 * the build's brief write lock is acceptable.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create index if not exists idx_chat_rooms_direct_requested_by
      on chat_rooms (requested_by, created_at)
      where kind = 'direct'
  `.execute(database);
  await sql`
    create index if not exists idx_chat_rooms_icon_upload
      on chat_rooms (icon_upload_id)
      where icon_upload_id is not null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists idx_chat_rooms_icon_upload`.execute(database);
  await sql`drop index if exists idx_chat_rooms_direct_requested_by`.execute(
    database,
  );
}
