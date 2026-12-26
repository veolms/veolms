import { sql, type Kysely } from "kysely";

/**
 * The words of a voice message sent to the Veo Agent (24 Dec 2026). Null for
 * every other file, and for a forwarded copy.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table chat_uploads add column if not exists transcript text null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table chat_uploads drop column if exists transcript
  `.execute(database);
}
