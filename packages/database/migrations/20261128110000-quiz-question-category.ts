import { sql, type Kysely } from "kysely";

/**
 * How much the course builds on a quiz question, as a three-step hierarchy:
 * "core" (Must know: later topics build on it), "important" (needed, but
 * less builds on it) and "optional" (Extra practice of an idea already
 * tested). Null means not set. A later leaderboard may weight points by it,
 * beside the question's stars; today it is only shown.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table quiz_questions
      add column if not exists category text
        constraint quiz_questions_category_check
        check (category in ('core', 'important', 'optional'))
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table quiz_questions drop column if exists category`.execute(
    database,
  );
}
