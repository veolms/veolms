import { sql, type Kysely } from "kysely";

/**
 * A course's forensic watermark (Edit Course, Extras, 18 Dec 2026): with it
 * on, Veo Media gives every viewer of the course's videos their own
 * invisible mark, so a leaked copy names who leaked it. Off by default; it
 * is set while the course has no video and fixed from its first one.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table courses
      add column if not exists forensic_watermark boolean not null default false
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table courses drop column if exists forensic_watermark`.execute(
    database,
  );
}
