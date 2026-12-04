import { sql, type Kysely } from "kysely";

/**
 * `course_lessons.thumbnail_media_id`: the picture staff chose for a lesson.
 * Learners see it in place of the frame the transcoder grabs from the
 * lesson's video (the player's poster, the Up next card, the audio player).
 * Null keeps the automatic frame. Deleting the picture's media asset leaves
 * the lesson without one rather than blocking the delete.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table course_lessons
      add column if not exists thumbnail_media_id uuid
        references media_assets(id) on delete set null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table course_lessons drop column if exists thumbnail_media_id
  `.execute(database);
}
