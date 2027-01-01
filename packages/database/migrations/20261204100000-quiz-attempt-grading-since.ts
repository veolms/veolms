import { sql, type Kysely } from "kysely";

/**
 * `quiz_attempts.grading_since`: when an attempt started waiting for the AI
 * to score its written answers. The worker waits 30 seconds from it before
 * taking the attempt from the request still scoring it, and falls back to
 * the old rule a day after it.
 *
 * `submitted_at` could not serve: an attempt closed after its deadline
 * records the deadline there, which may be long before scoring started.
 * Attempts already waiting get their `submitted_at`, as before.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table quiz_attempts
      add column if not exists grading_since timestamptz
  `.execute(database);
  await sql`
    update quiz_attempts
    set grading_since = submitted_at
    where status = 'submitted'
      and grading_next_at is not null
      and grading_since is null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table quiz_attempts drop column if exists grading_since
  `.execute(database);
}
