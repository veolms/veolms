import { sql, type Kysely } from "kysely";

/**
 * A one-line reason per quiz answer option, at most 300 characters, or null
 * for none. Shown on a graded result only where the question's explanation
 * is already revealed, and read by lesson-note quizzes to tell a learner
 * why a pick is wrong.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table quiz_question_options
      add column if not exists feedback text
        check (char_length(feedback) <= 300)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table quiz_question_options drop column if exists feedback`.execute(
    database,
  );
}
