import { sql, type Kysely } from "kysely";

/**
 * A counter of saves to a lesson's details (its fields and a reading's
 * text). The Edit lesson page sends the count it loaded; a save made from an
 * older copy is refused instead of overwriting a newer one. Moving lessons
 * around and attaching a file do not count.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table course_lessons
      add column if not exists details_version integer not null default 0
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table course_lessons drop column if exists details_version`.execute(
    database,
  );
}
