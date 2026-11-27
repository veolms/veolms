import { sql, type Kysely } from "kysely";

/**
 * What kind of question a quiz question is: "core" (Must know), "interview",
 * "real_world" or "optional" (Extra practice). Null means not set. A later
 * leaderboard weights points by it; today it is only shown.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table quiz_questions
      add column if not exists category text
        constraint quiz_questions_category_check
        check (category in ('core', 'interview', 'real_world', 'optional'))
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`alter table quiz_questions drop column if exists category`.execute(
    database,
  );
}
