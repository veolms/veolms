import { sql, type Kysely } from "kysely";

/**
 * Remembers which submission set a learner's first pass (18 Dec 2026), so
 * "was this the first pass" and "attempts before the first pass" no longer
 * rest on comparing timestamps. Older rows stay empty: they fall back to
 * `first_passed_at`.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table coding_learner_states
      add column if not exists first_pass_submission_id uuid
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table coding_learner_states
      drop column if exists first_pass_submission_id
  `.execute(database);
}
