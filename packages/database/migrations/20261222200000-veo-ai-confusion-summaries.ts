import { sql, type Kysely } from "kysely";

/**
 * VeoAI, phase 1A: what confuses a lecture's learners (design "VeoAI teacher
 * agents", 11 Dec 2026).
 *
 * - `lesson_confusion_summaries`: one row per lecture. A short list of the
 *   concepts learners get wrong, made by one AI call from their comments
 *   (names removed) and their quiz answers. Kept so the call is made again
 *   only when the row is old or enough new comments arrived. Holds no learner
 *   text and no names.
 * - `ai_settings.use_learner_comments`: the platform's switch for sending
 *   learner comments (names removed) to the AI provider. On by default.
 * - `ai_usage.via`: where a call came from, the app or a teacher's own
 *   assistant (MCP). `ai_usage.recipe_version`: which version of the
 *   instructions wrote the answer, so quality can be compared over time.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists lesson_confusion_summaries (
      lesson_id uuid primary key references course_lessons (id) on delete cascade,
      course_id uuid not null,
      summary jsonb not null,
      comment_count integer not null,
      answer_count integer not null,
      input_hash text not null,
      model text,
      built_by uuid references users (id) on delete set null,
      built_at timestamptz not null default current_timestamp
    )
  `.execute(database);

  await sql`
    alter table ai_settings
      add column if not exists use_learner_comments boolean not null default true
  `.execute(database);

  await sql`
    alter table ai_usage
      add column if not exists via text not null default 'app',
      add column if not exists recipe_version text
  `.execute(database);
  await sql`
    alter table ai_usage
      drop constraint if exists ai_usage_via_known,
      add constraint ai_usage_via_known check (via in ('app', 'mcp'))
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table ai_usage
      drop constraint if exists ai_usage_via_known,
      drop column if exists recipe_version,
      drop column if exists via
  `.execute(database);
  await sql`
    alter table ai_settings
      drop column if exists use_learner_comments
  `.execute(database);
  await sql`drop table if exists lesson_confusion_summaries`.execute(database);
}
