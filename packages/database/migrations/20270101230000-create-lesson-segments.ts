import { sql, type Kysely } from "kysely";

/**
 * What is said in each lesson's video, in pieces of about a minute, for the
 * search in a course's lesson list. A piece belongs to one video: when the
 * lesson gets a new video, the pieces of the old one are not searched.
 *
 * `words` is written by the API (see lesson-search-words.ts), not generated
 * here: PostgreSQL's own parser keeps `React.useEffect` as one word, so a
 * search for `useEffect` would miss it.
 *
 * The `search_` columns of `lesson_subtitles` say which file was read, and
 * when it is looked at again (see lesson-search.repository.ts).
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists lesson_segments (
      id bigint generated always as identity primary key,
      lesson_id uuid not null
        references course_lessons (id) on delete cascade,
      media_asset_id uuid not null
        references media_assets (id) on delete cascade,
      subtitle_id uuid
        references lesson_subtitles (id) on delete cascade,
      language text not null,
      source text not null,
      start_seconds real not null,
      end_seconds real not null,
      body text not null,
      words tsvector not null,
      constraint lesson_segments_source_check
        check (source in ('speech', 'screen')),
      constraint lesson_segments_time_check
        check (start_seconds >= 0 and end_seconds >= start_seconds),
      constraint lesson_segments_speech_file_check
        check (source <> 'speech' or subtitle_id is not null)
    )
  `.execute(database);
  await sql`
    create index if not exists lesson_segments_words_idx
      on lesson_segments using gin (words)
  `.execute(database);
  await sql`
    create index if not exists lesson_segments_lesson_id_idx
      on lesson_segments (lesson_id)
  `.execute(database);
  await sql`
    create index if not exists lesson_segments_subtitle_id_idx
      on lesson_segments (subtitle_id)
  `.execute(database);
  await sql`
    create index if not exists lesson_segments_media_asset_id_idx
      on lesson_segments (media_asset_id)
  `.execute(database);
  await sql`
    alter table lesson_subtitles
      add column if not exists search_checked_key text,
      add column if not exists search_read_version text,
      add column if not exists search_check_at timestamptz,
      add column if not exists search_failures integer not null default 0
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`
    alter table lesson_subtitles
      drop column if exists search_checked_key,
      drop column if exists search_read_version,
      drop column if exists search_check_at,
      drop column if exists search_failures
  `.execute(database);
  await sql`drop table if exists lesson_segments`.execute(database);
}
