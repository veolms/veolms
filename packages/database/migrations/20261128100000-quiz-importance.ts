import { sql, type Kysely } from "kysely";

/**
 * How important a quiz question is: 1 to 5 stars, or null for "not rated"
 * (no stars are shown, not zero). Owner decision, 26 Nov 2026: the rating
 * says how often the idea comes up in interviews and in real engineering
 * work. It goes through draft and publish like the question's prompt; a
 * published version stays frozen. A whole quiz has no rating (owner, 27 Nov
 * 2026).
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
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table quiz_questions drop column if exists importance`.execute(
    database,
  );
}
