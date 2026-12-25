import { sql, type Kysely } from "kysely";

/**
 * A square picture for a course, shown by the phone's media controls (lock
 * screen, notifications) while a lesson plays in the background. Like the
 * banner it points at an image media asset.
 *
 * Added empty and nullable: no table rewrite, and courses without one show
 * their thumbnail there.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table courses
      add column if not exists cover_art_media_id uuid
        references media_assets(id) on delete set null
  `.execute(database);
  await sql`
    create index if not exists courses_cover_art_media_id_idx
      on courses (cover_art_media_id)
      where cover_art_media_id is not null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop index if exists courses_cover_art_media_id_idx`.execute(
    database,
  );
  await sql`alter table courses drop column if exists cover_art_media_id`.execute(
    database,
  );
}
