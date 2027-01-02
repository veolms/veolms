import { sql } from "kysely";
import type { DatabaseExecutor } from "@veolms/database";

/** A request repeated this soon after the last adds nothing to the record. */
const REPEAT_WITHIN_SECONDS = 5;

/**
 * Notes that a learner was given a lesson's video. Time since the previous
 * request counts as playing only when it is no longer than `heldSeconds`
 * (how long a token lasts): a longer gap is the video opened again. With 0
 * no time is added.
 */
export async function upsertLessonPlayback(
  database: DatabaseExecutor,
  input: {
    userId: string;
    lessonId: string;
    courseId: string;
    heldSeconds: number;
  },
): Promise<void> {
  await sql`
    insert into lesson_playback_records
      (user_id, lesson_id, course_id, opens)
    values
      (${input.userId}::uuid, ${input.lessonId}::uuid, ${input.courseId}::uuid, 1)
    on conflict (user_id, lesson_id) do update set
      opens = lesson_playback_records.opens + 1,
      seconds = lesson_playback_records.seconds + case
        when lesson_playback_records.opens > 0
          and now() - lesson_playback_records.last_at
            <= make_interval(secs => ${input.heldSeconds})
        then greatest(
          0,
          extract(epoch from now() - lesson_playback_records.last_at)
        )::int
        else 0
      end,
      last_at = now()
    where lesson_playback_records.opens = 0
      or lesson_playback_records.last_at
        < now() - make_interval(secs => ${REPEAT_WITHIN_SECONDS})
  `.execute(database);
}

/**
 * How many different lessons an account was given the video of in the last
 * hour and the last day. A lesson has one row, so each counts once.
 */
export async function countLessonsOpened(
  database: DatabaseExecutor,
  userId: string,
): Promise<{ hour: number; day: number }> {
  const result = await sql<{ hour: number; day: number }>`
    select
      (count(*) filter (where last_at > now() - interval '1 hour'))::int
        as hour,
      count(*)::int as day
    from lesson_playback_records
    where user_id = ${userId}::uuid
      and opens > 0
      and last_at > now() - interval '1 day'
  `.execute(database);
  return result.rows[0] ?? { hour: 0, day: 0 };
}

export interface CourseWatchEvidence {
  /** The finished lessons that have a video of a known length. */
  finishedVideoLessons: number;
  /** Their videos' length, in seconds. */
  finishedVideoSeconds: number;
  /** Of those lessons, the ones whose video the server handed out. */
  openedVideoLessons: number;
  /** Playing time credited in this course, which the clock limits. */
  creditedSeconds: number;
  /** When the server first saw the learner in the course. */
  firstSeenAt: Date | null;
}

/**
 * What the server can tell of how a learner came to finish a course's
 * lessons. Which lessons are finished is what the page reported; the rest
 * is the server's own.
 */
export async function readCourseWatchEvidence(
  database: DatabaseExecutor,
  userId: string,
  courseId: string,
): Promise<CourseWatchEvidence> {
  const result = await sql<{
    finished_lessons: number | string;
    finished_seconds: number | string;
    opened_lessons: number | string;
    credited_seconds: number | string;
    first_seen_at: Date | null;
  }>`
    with finished as (
      select l.id as lesson_id, ma.duration_seconds
      from learning_progress lp
      join course_lessons l on l.id = lp.lesson_id
        and l.course_id = lp.course_id
        and l.deleted_at is null and l.is_published
        -- A reading may still carry the video it once had, and a quiz
        -- lesson is finished by passing its quiz.
        and l.content_type = 'video'
      join media_assets ma on ma.id = l.content_media_id
        and ma.type = 'video' and ma.duration_seconds > 0
      where lp.user_id = ${userId}::uuid
        and lp.course_id = ${courseId}::uuid
        and lp.progress_percent >= 99.5
    ),
    seen as (
      select min(created_at) as at from learning_progress
      where user_id = ${userId}::uuid and course_id = ${courseId}::uuid
      union all
      select min(first_at) from lesson_playback_records
      where user_id = ${userId}::uuid and course_id = ${courseId}::uuid
    )
    select
      (select count(*) from finished) as finished_lessons,
      (select coalesce(sum(duration_seconds), 0) from finished)
        as finished_seconds,
      (
        select count(*) from finished f
        join lesson_playback_records r
          on r.user_id = ${userId}::uuid and r.lesson_id = f.lesson_id
      ) as opened_lessons,
      -- The ledger also holds coding practice, which is not watching: what
      -- each question was credited is taken off.
      greatest(
        (
          select coalesce(sum(a.seconds), 0)
          from learning_daily_course_activity a
          where a.user_id = ${userId}::uuid and a.course_id = ${courseId}::uuid
        ) - (
          select coalesce(sum(s.active_seconds), 0)
          from coding_learner_states s
          join coding_assignments ca on ca.id = s.assignment_id
          where s.user_id = ${userId}::uuid and ca.course_id = ${courseId}::uuid
        ),
        0
      ) as credited_seconds,
      (select min(at) from seen) as first_seen_at
  `.execute(database);
  const row = result.rows[0];
  return {
    finishedVideoLessons: Number(row?.finished_lessons ?? 0),
    finishedVideoSeconds: Number(row?.finished_seconds ?? 0),
    openedVideoLessons: Number(row?.opened_lessons ?? 0),
    creditedSeconds: Number(row?.credited_seconds ?? 0),
    firstSeenAt: row?.first_seen_at ? new Date(row.first_seen_at) : null,
  };
}
