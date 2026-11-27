import { sql, type Kysely } from "kysely";

/**
 * A lesson's notes, written by its course's owner (often pasted from
 * Notion) and read by learners beside the video. One row per lesson: the
 * draft the owner is editing (`doc`, with its words in `plain_text`), and
 * the copy learners read (`published_doc`), set only by publishing.
 * `status` is `published` while the two are the same and `draft` once the
 * owner saves changes after publishing (or before the first publish).
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists course_lesson_notes (
      lesson_id uuid primary key references course_lessons(id) on delete cascade,
      doc jsonb not null,
      plain_text text not null,
      schema_version smallint not null default 1,
      status text not null check (status in ('draft', 'published')),
      published_doc jsonb,
      updated_by uuid references users(id) on delete set null,
      created_at timestamptz not null default current_timestamp,
      updated_at timestamptz not null default current_timestamp,
      published_at timestamptz
    )
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists course_lesson_notes`.execute(database);
}
