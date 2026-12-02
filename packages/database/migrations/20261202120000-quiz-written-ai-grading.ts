import { sql, type Kysely } from "kysely";

/**
 * Written quiz answers are scored by AI (Platform → AI, Written answers).
 *
 * `quiz_attempt_answers`:
 * - `grade_source`: how the answer got its score. `key` (a choice question's
 *   answer key), `rule` (a written answer scored without AI: anything within
 *   the limits earned the points), `ai`, or null while it waits for the AI.
 * - `ai_score` (0, 25, 50, 75 or 100), `ai_confidence` (0–1), `ai_feedback`
 *   (the AI's reason, when the model writes one), `ai_unsure` (still unsure
 *   after the re-check), `graded_at`.
 *
 * `quiz_attempts`: an attempt whose written answers wait for the AI has
 * status `submitted`. The worker that finishes it keeps its tries, the
 * time of its next try, and a lease so only one server works on it.
 *
 * Existing answers are marked as they were scored: written answers of
 * graded attempts that got points `rule`, other scored answers `key`. The
 * command that re-scores old answers with AI looks for `rule`.
 *
 * TypeSafe (Jev) joins the providers a key or custom model may be for.
 */
const PROVIDER_CHECKS = [
  ["ai_provider_keys", "ai_provider_keys_provider_valid"],
  ["ai_custom_models", "ai_custom_models_provider_valid"],
] as const;

async function allowProviders(
  database: Kysely<unknown>,
  providers: readonly string[],
) {
  const list = sql.join(providers.map((provider) => sql.lit(provider)));
  for (const [table, constraint] of PROVIDER_CHECKS) {
    await sql`
      alter table ${sql.table(table)}
        drop constraint if exists ${sql.ref(constraint)},
        add constraint ${sql.ref(constraint)} check (provider in (${list}))
    `.execute(database);
  }
}

export async function up(database: Kysely<unknown>): Promise<void> {
  await allowProviders(database, [
    "anthropic",
    "openai",
    "gemini",
    "xai",
    "typesafe",
  ]);
  await sql`
    alter table quiz_attempt_answers
      add column if not exists grade_source text
        constraint quiz_attempt_answers_grade_source_check
          check (grade_source in ('key', 'rule', 'ai')),
      add column if not exists ai_score smallint
        constraint quiz_attempt_answers_ai_score_check
          check (ai_score in (0, 25, 50, 75, 100)),
      add column if not exists ai_confidence numeric(4, 3)
        constraint quiz_attempt_answers_ai_confidence_check
          check (ai_confidence >= 0 and ai_confidence <= 1),
      add column if not exists ai_feedback text,
      add column if not exists ai_unsure boolean not null default false,
      add column if not exists graded_at timestamptz
  `.execute(database);
  await sql`
    alter table quiz_attempts
      add column if not exists grading_tries integer not null default 0,
      add column if not exists grading_next_at timestamptz,
      add column if not exists grading_lease_until timestamptz
  `.execute(database);
  await sql`
    create index if not exists quiz_attempts_being_checked_idx
      on quiz_attempts (grading_next_at)
      where status = 'submitted'
  `.execute(database);
  await sql`
    update quiz_attempt_answers as answer
    set grade_source = case
      when question.question_type = 'short_answer' and answer.points_awarded > 0
        then 'rule'
      else 'key'
    end
    from quiz_questions as question, quiz_attempts as attempt
    where question.id = answer.question_id
      and attempt.id = answer.attempt_id
      and attempt.status = 'graded'
      and answer.is_correct is not null
      and answer.grade_source is null
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  // A Jev key or custom model would break the old check: they go first.
  await sql`delete from ai_provider_keys where provider = 'typesafe'`.execute(
    database,
  );
  await sql`delete from ai_custom_models where provider = 'typesafe'`.execute(
    database,
  );
  await allowProviders(database, ["anthropic", "openai", "gemini", "xai"]);
  await sql`drop index if exists quiz_attempts_being_checked_idx`.execute(
    database,
  );
  await sql`
    alter table quiz_attempts
      drop column if exists grading_tries,
      drop column if exists grading_next_at,
      drop column if exists grading_lease_until
  `.execute(database);
  await sql`
    alter table quiz_attempt_answers
      drop column if exists grade_source,
      drop column if exists ai_score,
      drop column if exists ai_confidence,
      drop column if exists ai_feedback,
      drop column if exists ai_unsure,
      drop column if exists graded_at
  `.execute(database);
}
