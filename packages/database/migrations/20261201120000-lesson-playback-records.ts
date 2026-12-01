import { sql, type Kysely } from "kysely";

/**
 * What the server itself saw of a learner playing a lesson's video: written
 * when it hands out the video's address or a token for it, never from what
 * the page reports. Read where reported progress is worth something: a
 * certificate, and a refund made without staff.
 *
 * - `opens`: how often the video was asked for. 0 on a row carried over from
 *   progress recorded before this table existed.
 * - `seconds`: the time a token was held by renewing it, which a player does
 *   only while it plays.
 *
 * Progress recorded so far is carried over, so learners part of the way
 * through a course are not asked to show again what they watched.
 */
export async function up(database: Kysely<unknown>): Promise<void> {
  await sql`
    create table if not exists lesson_playback_records (
      user_id uuid not null references users(id) on delete cascade,
      lesson_id uuid not null references course_lessons(id) on delete cascade,
      course_id uuid not null references courses(id) on delete cascade,
      first_at timestamptz not null default current_timestamp,
      last_at timestamptz not null default current_timestamp,
      opens integer not null default 0,
      seconds integer not null default 0,
      primary key (user_id, lesson_id)
    ) with (fillfactor = 85)
  `.execute(database);
  // Removing a lesson or a course removes its rows here.
  await sql`
    create index if not exists idx_lesson_playback_records_lesson
      on lesson_playback_records (lesson_id)
  `.execute(database);
  await sql`
    create index if not exists idx_lesson_playback_records_course
      on lesson_playback_records (course_id)
  `.execute(database);

  await sql`
    insert into lesson_playback_records
      (user_id, lesson_id, course_id, first_at, last_at)
    select user_id, lesson_id, course_id, min(created_at), max(updated_at)
    from learning_progress
    group by user_id, lesson_id, course_id
    on conflict (user_id, lesson_id) do nothing
  `.execute(database);
}

export async function down(database: Kysely<unknown>): Promise<void> {
  await sql`drop table if exists lesson_playback_records`.execute(database);
}
