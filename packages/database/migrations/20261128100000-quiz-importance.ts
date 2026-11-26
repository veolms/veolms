import { sql, type Kysely } from "kysely";

/**
 * How important a quiz question, or a whole quiz, is: 1 to 5 stars, or null
 * for "not rated" (no stars are shown, not zero). Owner decision, 26 Nov 2026
 * (spec §3.1): the rating says how often the idea comes back in interviews
 * and in real engineering work.
 * - A question's rating goes through draft and publish like its prompt; a
 *   published version stays frozen.
 * - The quiz rating is metadata like the title and changes without a new
 *   version.
 *
 * Written answer limits need no column: they live in the question's
 * `configuration` JSON (`answerLimits`), next to `sourceQuestionId`.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table quiz_questions
      add column if not exists importance smallint
        check (importance between 1 and 5)
  `.execute(database);
  await sql`
    alter table quizzes
      add column if not exists importance smallint
        check (importance between 1 and 5)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table quiz_questions drop column if exists importance`.execute(
    database,
  );
  await sql`alter table quizzes drop column if exists importance`.execute(
    database,
  );
}
