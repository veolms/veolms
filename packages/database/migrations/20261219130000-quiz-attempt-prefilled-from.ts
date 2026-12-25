import { sql, type Kysely } from "kysely";

/**
 * Which earlier try a new quiz try was opened from (19 Dec 2026). "Try
 * again" fills in the last try's answers; this keeps which try they came
 * from. Null for every try made before, and for a blank try.
 *
 * Also the pass mark a try was graded by, so a result still reads right
 * after the teacher changes the quiz's pass mark. Null for a try that is
 * not graded yet and for every try graded before.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table quiz_attempts
      add column if not exists prefilled_from_attempt_id uuid null
        references quiz_attempts(id) on delete set null
  `.execute(database);
  await sql`
    alter table quiz_attempts add column if not exists pass_percentage numeric null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table quiz_attempts drop column if exists pass_percentage
  `.execute(database);
  await sql`
    alter table quiz_attempts drop column if exists prefilled_from_attempt_id
  `.execute(database);
}
