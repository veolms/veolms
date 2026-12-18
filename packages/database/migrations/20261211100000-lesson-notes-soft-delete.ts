import { sql, type Kysely } from "kysely";

/**
 * Lesson notes are removed softly: `deleted_at` is set, and Restore clears
 * it again while nothing was written over them.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table course_lesson_notes
      add column if not exists deleted_at timestamptz
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table course_lesson_notes
      drop column if exists deleted_at
  `.execute(database);
}
