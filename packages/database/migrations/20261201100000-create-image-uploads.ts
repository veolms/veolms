import { sql, type Kysely } from "kysely";

/**
 * The images someone was given an address to upload to (a logo, an icon, a
 * picture for an email): one row per upload, written when the address is
 * handed out. Finishing an upload names it by id, and storage alone cannot
 * say whose it is, so only an upload with a row here is read, used or
 * deleted. `completed_at` is set once it is used: such a file may be shown
 * anywhere and is never deleted again.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists image_uploads (
      id uuid primary key,
      kind text not null check (kind in ('logo', 'marketing')),
      content_type text not null,
      created_at timestamptz not null default current_timestamp,
      completed_at timestamptz
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists image_uploads`.execute(database);
}
