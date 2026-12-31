import { sql, type Kysely } from "kysely";

/**
 * VeoAI P4 (chat-first design 1A, 3.3): `veo_ai_drafts`. One row per draft
 * an AI app saved: which part of the video each item comes from, and the
 * notes draft it replaced, so a person's own words are never lost. No foreign
 * keys, as in the audit tables.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists veo_ai_drafts (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null,
      connection_id uuid,
      kind text not null check (kind in ('quiz', 'note', 'lab')),
      course_id uuid not null,
      lesson_id uuid not null,
      item_id uuid not null,
      sources jsonb not null,
      without_transcript boolean not null,
      previous jsonb,
      created_at timestamptz not null default clock_timestamp()
    )
  `.execute(database);
  await sql`
    create index if not exists veo_ai_drafts_lesson_idx
      on veo_ai_drafts (lesson_id, kind, created_at desc)
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists veo_ai_drafts`.execute(database);
}
