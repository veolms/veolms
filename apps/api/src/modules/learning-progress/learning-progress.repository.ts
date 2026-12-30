import { sql, type RawBuilder } from "kysely";
import type { DatabaseExecutor } from "@veolms/database";

export type LearningProgressExecutor = DatabaseExecutor;

export function listUserCourseProgress(
  database: LearningProgressExecutor,
  userId: string,
  courseId: string,
) {
  return database
    .selectFrom("learning_progress")
    .select([
      "lesson_id",
      "progress_percent",
      "updated_at",
      "position_seconds",
      "position_updated_at",
    ])
    .where("user_id", "=", userId)
    .where("course_id", "=", courseId)
    .execute();
}

/** Where the learner last was in one lesson's video, and when. */
export function findLessonPosition(
  database: LearningProgressExecutor,
  userId: string,
  courseId: string,
  lessonId: string,
) {
  return database
    .selectFrom("learning_progress")
    .select(["position_seconds", "position_updated_at"])
    .where("user_id", "=", userId)
    .where("course_id", "=", courseId)
    .where("lesson_id", "=", lessonId)
    .where("position_seconds", "is not", null)
    .executeTakeFirst();
}

export type LearningProgressRow = Awaited<
  ReturnType<typeof listUserCourseProgress>
>[number];

/**
 * Removes learners' progress on one lesson and returns how many rows went:
 * everyone's, except the learners in `keepUserIds`, whose rows are left as
 * they are. Stored progress only ever rises (see the upsert below), so
 * removing the row is the one way a lesson stops counting as started or
 * finished; a learner's later progress on it is then recorded from nothing.
 */
/**
 * Removes everything one learner has recorded in one course, so the course
 * reads as never started for them; returns how many lessons were cleared.
 */
export async function deleteCourseProgressForUser(
  database: LearningProgressExecutor,
  userId: string,
  courseId: string,
): Promise<number> {
  const result = await database
    .deleteFrom("learning_progress")
    .where("user_id", "=", userId)
    .where("course_id", "=", courseId)
    .executeTakeFirst();
  return Number(result.numDeletedRows ?? 0);
}

/** Removes one learner's progress on one lesson; true when there was some. */
export async function deleteLessonProgressForUser(
  database: LearningProgressExecutor,
  userId: string,
  lessonId: string,
): Promise<boolean> {
  const result = await database
    .deleteFrom("learning_progress")
    .where("user_id", "=", userId)
    .where("lesson_id", "=", lessonId)
    .executeTakeFirst();
  return Number(result.numDeletedRows ?? 0) > 0;
}

export async function deleteLessonProgress(
  database: LearningProgressExecutor,
  lessonId: string,
  keepUserIds: readonly string[] = [],
): Promise<number> {
  let query = database
    .deleteFrom("learning_progress")
    .where("lesson_id", "=", lessonId);
  if (keepUserIds.length > 0) {
    // One array parameter, however many learners are kept.
    query = query.where(
      sql<boolean>`user_id <> all(${[...keepUserIds]}::uuid[])`,
    );
  }
  const result = await query.executeTakeFirst();
  return Number(result.numDeletedRows);
}

function toIdList(courseId: string | string[] | undefined): string[] {
  if (!courseId) return [];
  return Array.isArray(courseId) ? courseId : [courseId];
}

/** Same (user, course) grouping as above, reduced to two
 * scalars instead of buckets. `asOf`, when given, restricts to progress rows
 * first recorded by that date — an approximate "as it stood on that date"
 * snapshot, used to compare a completion rate now vs. at the start of the
 * previous period. */
export async function getAverageProgressAndCompletionRate(
  database: LearningProgressExecutor,
  filters: { courseId?: string | string[]; asOf?: Date } = {},
): Promise<{ averageProgressPercent: number; completionRate: number }> {
  const courseIds = toIdList(filters.courseId);

  // Both reductions happen in SQL. The previous shape returned one row per
  // (user, course) pair and reduced in JS — tens of thousands of rows PER
  // CALL at modest scale, and the dashboard/overview issue several of
  // these per request (measured: 1,200ms row-shipping vs 105ms SQL-side on
  // a 1M-row dataset). The math is identical: average of per-(user,course)
  // averages, completion = share of pairs at >= 100.
  let inner = database
    .selectFrom("learning_progress")
    .select([
      "user_id",
      "course_id",
      sql<number>`avg(progress_percent)`.as("avg_percent"),
    ])
    .groupBy(["user_id", "course_id"]);
  if (courseIds.length > 0) {
    inner = inner.where("course_id", "in", courseIds);
  }
  if (filters.asOf) {
    inner = inner.where("created_at", "<=", filters.asOf);
  }

  const row = await database
    .selectFrom(inner.as("per_user_course"))
    .select([
      sql<number>`coalesce(avg(avg_percent), 0)`.as("average_progress"),
      sql<number>`coalesce(
        100.0 * count(*) filter (where avg_percent >= 100) / nullif(count(*), 0),
        0
      )`.as("completion_rate"),
    ])
    .executeTakeFirst();

  return {
    averageProgressPercent: Number(row?.average_progress ?? 0),
    completionRate: Number(row?.completion_rate ?? 0),
  };
}

/**
 * Per-course variant of getAverageProgressAndCompletionRate, one grouped
 * query for the whole id list — the course-performance table previously
 * called the scalar variant once per course.
 */
export async function getAverageProgressAndCompletionRateByCourse(
  database: LearningProgressExecutor,
  courseId: string | string[],
): Promise<
  Array<{
    courseId: string;
    averageProgressPercent: number;
    completionRate: number;
  }>
> {
  const courseIds = toIdList(courseId);
  if (courseIds.length === 0) return [];

  const inner = database
    .selectFrom("learning_progress")
    .select([
      "course_id",
      "user_id",
      sql<number>`avg(progress_percent)`.as("avg_percent"),
    ])
    .where("course_id", "in", courseIds)
    .groupBy(["course_id", "user_id"]);

  const rows = await database
    .selectFrom(inner.as("per_user_course"))
    .select([
      "course_id",
      sql<number>`avg(avg_percent)`.as("average_progress"),
      sql<number>`100.0 * count(*) filter (where avg_percent >= 100) / count(*)`.as(
        "completion_rate",
      ),
    ])
    .groupBy("course_id")
    .execute();

  return rows.map((row) => ({
    courseId: row.course_id,
    averageProgressPercent: Number(row.average_progress),
    completionRate: Number(row.completion_rate),
  }));
}

export async function getAverageProgressByCourse(
  database: LearningProgressExecutor,
  filters: { courseId?: string | string[] } = {},
): Promise<Array<{ courseId: string; averageProgressPercent: number }>> {
  const courseIds = toIdList(filters.courseId);
  if (courseIds.length === 0) return [];

  // Outer average computed in SQL — see getAverageProgressAndCompletionRate
  // for why (this used to ship one row per user x course to Node).
  const inner = database
    .selectFrom("learning_progress")
    .select([
      "course_id",
      "user_id",
      sql<number>`avg(progress_percent)`.as("avg_percent"),
    ])
    .where("course_id", "in", courseIds)
    .groupBy(["course_id", "user_id"]);

  const rows = await database
    .selectFrom(inner.as("per_user_course"))
    .select(["course_id", sql<number>`avg(avg_percent)`.as("average_progress")])
    .groupBy("course_id")
    .execute();

  return rows.map((row) => ({
    courseId: row.course_id,
    averageProgressPercent: Number(row.average_progress),
  }));
}

/**
 * Distinct-user counts of progress *events* (not full-course averages) in a
 * date range — a simplified stand-in for a per-cohort "started"/"completed"
 * learning funnel: started = touched any lesson, completed = any lesson hit
 * 100% during the window.
 */
export async function getStartedAndCompletedCounts(
  database: LearningProgressExecutor,
  filters: { courseId?: string | string[]; from?: Date; to?: Date },
): Promise<{ started: number; completed: number }> {
  const courseIds = toIdList(filters.courseId);
  let query = database
    .selectFrom("learning_progress")
    .select([
      sql<number>`count(distinct user_id) filter (where progress_percent > 0)::int`.as(
        "started",
      ),
      sql<number>`count(distinct user_id) filter (where progress_percent >= 100)::int`.as(
        "completed",
      ),
    ]);
  if (courseIds.length > 0) {
    query = query.where("course_id", "in", courseIds);
  }
  if (filters.from) {
    query = query.where("updated_at", ">=", filters.from);
  }
  if (filters.to) {
    query = query.where("updated_at", "<=", filters.to);
  }
  const row = await query.executeTakeFirst();
  return {
    started: Number(row?.started ?? 0),
    completed: Number(row?.completed ?? 0),
  };
}

/**
 * Sum of (lesson duration * progress fraction) across matching progress
 * rows, in hours — an estimate derived from stored lesson durations and
 * recorded progress percentages, not real playback telemetry (VeoLMS
 * doesn't currently track actual seconds watched).
 */
export async function getEstimatedWatchHours(
  database: LearningProgressExecutor,
  filters: { courseId?: string | string[]; from?: Date; to?: Date },
): Promise<number> {
  const courseIds = toIdList(filters.courseId);
  let query = database
    .selectFrom("learning_progress as lp")
    .innerJoin("course_lessons as cl", "cl.id", "lp.lesson_id")
    .leftJoin("media_assets as ma", "ma.id", "cl.content_media_id")
    .select(
      sql<number>`coalesce(sum(coalesce(ma.duration_seconds, 0) * lp.progress_percent / 100.0), 0)`.as(
        "seconds",
      ),
    );
  if (courseIds.length > 0) {
    query = query.where("lp.course_id", "in", courseIds);
  }
  if (filters.from) {
    query = query.where("lp.updated_at", ">=", filters.from);
  }
  if (filters.to) {
    query = query.where("lp.updated_at", "<=", filters.to);
  }
  const row = await query.executeTakeFirst();
  return Number(row?.seconds ?? 0) / 3600;
}

// ---------------------------------------------------------------------------
// Learning goals & daily activity (approved PRD, 2026-10)
// ---------------------------------------------------------------------------

export interface AccrualThresholdPolicy {
  currentPercent: number;
  history: ReadonlyArray<{
    seq: number;
    percent: number;
    changedAt: Date | string;
  }>;
}

export interface DailyActivityAccrual {
  /** Learner-local day credited (YYYY-MM-DD). */
  activity_date: string;
  /** Day totals AFTER this batch (not the batch's own contribution). */
  seconds: number;
  completions: number;
  /** Day totals BEFORE this batch (0 on the day's first credit). */
  previous_seconds: number;
  previous_completions: number;
  /** Whether the day qualifies after this batch. */
  qualified: boolean;
  /** Whether it qualified before this batch. */
  previous_qualified: boolean;
  qualification_rule: string;
  /** The day's preserved goal, in minutes. */
  goal_minutes: number | null;
  /** The day's frozen threshold; null for a legacy day. */
  streak_threshold_percent: number | null;
}

/**
 * The heartbeat write path: one atomic statement that
 *  1. upserts progress with a monotonic GREATEST rule (a replayed batch, a
 *     retry or an older browser tab can never move a learner backwards),
 *     capturing each row's old/new percent (PostgreSQL 18
 *     `RETURNING old/new`);
 *  2. converts the percent gained into seconds via the lesson's media
 *     duration (delta% x duration, completions = newly reached 100);
 *  3. credits learning_daily_activity for the user's CURRENT local day,
 *     resolving the IANA zone from user_learning_settings inline (UTC
 *     when the user has no settings row), and stamps the day with the
 *     learner's goal as it stands (their own, or the default), so the
 *     day is judged against that goal from then on;
 *
 *  4. credits the same seconds and completions to the course they were
 *     earned in (learning_daily_course_activity), so a day's total and
 *     its split by course always agree;
 *
 *  5. queues the goal-completed event when this batch takes the day's
 *     total across the learner's goal, the default one included. Queued
 *     after the accrual had committed, a failure in between lost the
 *     event for good — the goal is only crossed once.
 *
 * Seconds credited are capped by the time that passed since the learner's
 * last counted batch (see ACCRUAL_* below). Progress is a position the
 * client reports, so without the cap a single request claiming 100% was
 * credited the whole lesson at once. What a batch leaves of the allowance is
 * kept for the next in learning_watch_allowances: a learner's second device
 * may report the same minutes a moment later. Its row lock makes batches sent
 * at the same moment take turns, so no time is credited twice.
 *
 * A replayed/retried batch yields old = new (delta 0), so its progress and
 * completions are not credited twice. Its watchedSeconds are: nothing tells
 * a resend of a batch whose answer was lost from a new one, so they are
 * added again, within the cap above. Single statement means atomicity
 * without transaction round-trips (measured: a separate read+BEGIN/COMMIT
 * flow cost ~12% heartbeat throughput).
 *
 * Returns the credited day's NEW totals, or null when the batch earned
 * nothing (no watched time, no new progress) — callers use this for
 * goal/streak threshold checks.
 */
/** Fastest preset the player offers: content watched per second of time. */
const ACCRUAL_MAX_PLAYBACK_RATE = 3;
/** Allowance for clock skew and the heartbeat's own latency, given once. */
const ACCRUAL_SLACK_SECONDS = 30;
/** A gap longer than this earns no more than the gap itself would. */
const ACCRUAL_MAX_GAP_SECONDS = 2 * 60 * 60;
/** The most a learner's allowance ever holds. */
const ACCRUAL_MAX_ALLOWANCE_SECONDS =
  ACCRUAL_MAX_GAP_SECONDS * ACCRUAL_MAX_PLAYBACK_RATE + ACCRUAL_SLACK_SECONDS;
/** What a learner's very first heartbeat may claim. */
const ACCRUAL_FIRST_HEARTBEAT_SECONDS = 5 * 60;

export async function upsertProgressAndAccrueActivity(
  database: LearningProgressExecutor,
  userId: string,
  /** The course the batch is for: where the day's time is filed. */
  courseId: string,
  /** The goal of a learner who has not chosen one, in minutes. */
  defaultGoalMinutes: number,
  values: Array<{
    id: string;
    user_id: string;
    course_id: string;
    lesson_id: string;
    progress_percent: number;
    /** Null leaves the stored position as it is. */
    position_seconds: number | null;
    position_updated_at: Date | null;
    created_at: Date;
    updated_at: Date;
  }>,
  /**
   * Seconds of video the page reports as actually played (media time) since
   * its last report. When given, this is what the day is credited with, and
   * progress earns nothing by itself: skipping ahead on the timeline raises
   * progress without a second being watched. When undefined the page is an
   * older one that does not measure it, and the day is credited from the
   * progress gained, as before. Either way the allowance below caps it.
   */
  watchedSeconds: number | undefined,
  /** The admin threshold in force, and its history for the day's start. */
  thresholdPolicy: AccrualThresholdPolicy,
  /** The instant the request is handled; day buckets and allowances use it. */
  now: Date,
): Promise<DailyActivityAccrual | null> {
  const reportsWatchTime = watchedSeconds !== undefined;
  if (values.length === 0 && !(reportsWatchTime && watchedSeconds >= 1)) {
    return null;
  }

  // A batch may carry watch time alone (a lesson replayed after it is
  // complete moves no progress): then there is nothing to upsert.
  const upserted =
    values.length > 0
      ? sql`
      insert into learning_progress
        (id, user_id, course_id, lesson_id, progress_percent, position_seconds, position_updated_at, created_at, updated_at)
      values ${sql.join(
        values.map(
          (v) =>
            sql`(${v.id}::uuid, ${v.user_id}::uuid, ${v.course_id}::uuid, ${v.lesson_id}::uuid, ${v.progress_percent}::int, ${v.position_seconds}::int, ${v.position_updated_at}::timestamptz, ${v.created_at}::timestamptz, ${v.updated_at}::timestamptz)`,
        ),
      )}
      on conflict (user_id, course_id, lesson_id) do update set
        progress_percent = GREATEST(learning_progress.progress_percent, EXCLUDED.progress_percent),
        -- The last point watched, not the furthest: a part watched again
        -- moves it back. A row sent without one keeps the stored position,
        -- and so does one older than it: a position another device held
        -- back (offline, a failed request) and sent late does not replace
        -- where the learner has been since. GREATEST skips a NULL.
        position_seconds = CASE
          WHEN EXCLUDED.position_updated_at IS NOT NULL
            AND (
              learning_progress.position_updated_at IS NULL
              OR EXCLUDED.position_updated_at >= learning_progress.position_updated_at
            )
          THEN EXCLUDED.position_seconds
          ELSE learning_progress.position_seconds
        END,
        position_updated_at = GREATEST(learning_progress.position_updated_at, EXCLUDED.position_updated_at),
        updated_at = EXCLUDED.updated_at
      returning
        new.lesson_id as lesson_id,
        old.progress_percent as previous_percent,
        new.progress_percent as current_percent`
      : sql`
      select
        null::uuid as lesson_id,
        null::int as previous_percent,
        null::int as current_percent
      where false`;
  // What the batch claims to have earned, before the allowance caps it.
  const claimedSeconds = reportsWatchTime
    ? sql`${watchedSeconds}::numeric`
    : sql`coalesce(sum(
            greatest(0, u.current_percent - coalesce(u.previous_percent, 0)) / 100.0
              * coalesce(ma.duration_seconds, 0)
          ), 0)`;

  /** What may be credited: the time since `since`, plus what was `spare`. */
  const allowanceSince = (
    since: RawBuilder<unknown>,
    spare: RawBuilder<unknown>,
  ) =>
    sql`least(
          greatest(extract(epoch from (${now}::timestamptz - ${since})), 0)
            * ${ACCRUAL_MAX_PLAYBACK_RATE} + ${spare},
          ${ACCRUAL_MAX_ALLOWANCE_SECONDS}
        )`;
  const storedAllowance = allowanceSince(
    sql`learning_watch_allowances.counted_until`,
    sql`learning_watch_allowances.spare_seconds`,
  );

  const result = await sql<DailyActivityAccrual>`
    with settings as (
      select s.time_zone, s.daily_goal_minutes, s.accrual_floor_date
      from user_learning_settings s
      where s.user_id = ${userId}::uuid
    ),
    day as (
      select
        -- The learner's local day, but never one before the day it was
        -- when they last changed time zone (see accrual_floor_date). With no
        -- settings row yet, the day is UTC's.
        greatest(
          (${now}::timestamptz at time zone coalesce(settings.time_zone, 'UTC'))::date,
          coalesce(settings.accrual_floor_date, '-infinity'::date)
        ) as activity_date,
        coalesce(
          settings.daily_goal_minutes,
          ${defaultGoalMinutes}::int
        ) as goal_minutes,
        coalesce(settings.time_zone, 'UTC') as time_zone
      from (select 1) one
      left join settings on true
    ),
    day_threshold as (
      -- The threshold in force at the day's local midnight. A change later
      -- in the day applies from the learner's next local day.
      select coalesce(
        (
          select h.percent
          from jsonb_to_recordset(
            ${JSON.stringify(thresholdPolicy.history)}::jsonb
          ) as h(seq int, percent int, "changedAt" timestamptz)
          where h."changedAt" <=
            (day.activity_date::timestamp at time zone day.time_zone)
          order by h."changedAt" desc, h.seq desc
          limit 1
        ),
        ${thresholdPolicy.currentPercent}::int
      ) as percent
      from day
    ),
    previous as (
      -- Read before the upsert below takes effect: every part of one
      -- statement sees the same snapshot.
      select max(updated_at) as last_at
      from learning_progress
      where user_id = ${userId}::uuid
    ),
    first_allowance as (
      -- For a learner with no stored allowance yet.
      select case
        when last_at is null then ${ACCRUAL_FIRST_HEARTBEAT_SECONDS}::numeric
        else ${allowanceSince(sql`last_at`, sql`${ACCRUAL_SLACK_SECONDS}`)}
      end as seconds
      from previous
    ),
    upserted as (${upserted}
    ),
    claim as (
      select
        ${claimedSeconds} as seconds,
        count(*) filter (
          where u.current_percent >= 100 and coalesce(u.previous_percent, 0) < 100
        ) as completions
      from upserted u
      left join course_lessons cl on cl.id = u.lesson_id
      left join media_assets ma on ma.id = cl.content_media_id
    ),
    granted as (
      -- On conflict the stored row is locked and read as it is now, not as
      -- it was in this statement's snapshot: a batch sent at the same moment
      -- finds what the one before it left.
      insert into learning_watch_allowances
        (user_id, counted_until, spare_seconds)
      select
        ${userId}::uuid,
        ${now}::timestamptz,
        greatest(f.seconds - claim.seconds, 0)
      from claim, first_allowance f
      where claim.seconds > 0
      on conflict (user_id) do update set
        counted_until = greatest(
          learning_watch_allowances.counted_until,
          EXCLUDED.counted_until
        ),
        spare_seconds = greatest(
          ${storedAllowance} - (select seconds from claim),
          0
        )
      returning least(
        (select seconds from claim),
        case
          when old.user_id is null then (select seconds from first_allowance)
          else ${allowanceSince(sql`old.counted_until`, sql`old.spare_seconds`)}
        end
      ) as seconds
    ),
    credit as (
      select
        coalesce(granted.seconds, 0) as earned_seconds,
        claim.completions
      from claim
      left join granted on true
    ),
    target as (
      select
        day.activity_date,
        day.goal_minutes,
        day_threshold.percent as threshold_percent,
        floor(credit.earned_seconds)::int as earned_seconds,
        credit.completions::int as completions
      from credit, day, day_threshold
      where credit.earned_seconds >= 1 or credit.completions > 0
    ),
    accrued as (
    insert into learning_daily_activity
      (user_id, activity_date, seconds, completions, goal_minutes,
       streak_threshold_percent, qualification_rule, qualified, qualified_at)
    select
      ${userId}::uuid,
      t.activity_date,
      t.earned_seconds,
      t.completions,
      t.goal_minutes,
      t.threshold_percent,
      'percentage_v1',
      t.earned_seconds >= ceil(t.goal_minutes * 60 * t.threshold_percent / 100.0),
      case
        when t.earned_seconds >= ceil(
          t.goal_minutes * 60 * t.threshold_percent / 100.0
        ) then ${now}::timestamptz
        else null
      end
    from target t
    on conflict (user_id, activity_date) do update set
      seconds = learning_daily_activity.seconds + EXCLUDED.seconds,
      completions =
        learning_daily_activity.completions + EXCLUDED.completions,
      -- The goal the day began with is the one it is judged by; a later
      -- change does not move it.
      goal_minutes = coalesce(
        learning_daily_activity.goal_minutes,
        EXCLUDED.goal_minutes
      ),
      -- A legacy day keeps its null threshold and its rule forever.
      streak_threshold_percent = case
        when learning_daily_activity.qualification_rule = 'legacy_v1'
          then learning_daily_activity.streak_threshold_percent
        else coalesce(
          learning_daily_activity.streak_threshold_percent,
          EXCLUDED.streak_threshold_percent
        )
      end,
      qualified = case
        when learning_daily_activity.qualification_rule = 'legacy_v1'
          then (
            learning_daily_activity.seconds + EXCLUDED.seconds >= 60
            or learning_daily_activity.completions + EXCLUDED.completions >= 1
          )
        else (
          learning_daily_activity.seconds + EXCLUDED.seconds
        ) >= ceil(
          coalesce(
            learning_daily_activity.goal_minutes,
            EXCLUDED.goal_minutes
          ) * 60 * coalesce(
            learning_daily_activity.streak_threshold_percent,
            EXCLUDED.streak_threshold_percent
          ) / 100.0
        )
      end,
      qualified_at = case
        when not learning_daily_activity.qualified and (
          case
            when learning_daily_activity.qualification_rule = 'legacy_v1'
              then (
                learning_daily_activity.seconds + EXCLUDED.seconds >= 60
                or learning_daily_activity.completions
                  + EXCLUDED.completions >= 1
              )
            else (
              learning_daily_activity.seconds + EXCLUDED.seconds
            ) >= ceil(
              coalesce(
                learning_daily_activity.goal_minutes,
                EXCLUDED.goal_minutes
              ) * 60 * coalesce(
                learning_daily_activity.streak_threshold_percent,
                EXCLUDED.streak_threshold_percent
              ) / 100.0
            )
          end
        ) then ${now}::timestamptz
        else learning_daily_activity.qualified_at
      end
    returning
      to_char(new.activity_date, 'YYYY-MM-DD') as activity_date,
      new.seconds as seconds,
      new.completions as completions,
      coalesce(old.seconds, 0) as previous_seconds,
      coalesce(old.completions, 0) as previous_completions,
      new.qualified as qualified,
      case
        when old.qualification_rule = 'legacy_v1'
          then (
            coalesce(old.seconds, 0) >= 60
            or coalesce(old.completions, 0) >= 1
          )
        else coalesce(old.qualified, false)
      end as previous_qualified,
      new.qualification_rule as qualification_rule,
      new.goal_minutes as goal_minutes,
      new.streak_threshold_percent as streak_threshold_percent
    ),
    course_accrued as (
      -- The same credit, filed under its course. It follows the accrual
      -- above, so a batch that earned nothing writes nothing here either.
      insert into learning_daily_course_activity
        (user_id, activity_date, course_id, seconds, completions)
      select
        ${userId}::uuid,
        a.activity_date::date,
        ${courseId}::uuid,
        floor(credit.earned_seconds)::int,
        credit.completions::int
      from accrued a
      cross join credit
      on conflict (user_id, activity_date, course_id) do update set
        seconds = learning_daily_course_activity.seconds + EXCLUDED.seconds,
        completions =
          learning_daily_course_activity.completions + EXCLUDED.completions
    ),
    goal_event as (
      -- Same row shape as the outbox's own createEvent; the dedupe key
      -- makes it once per learner per local day. The day's preserved goal
      -- is the one the event names.
      insert into outbox_events
        (id, event_type, event_version, dedupe_key, payload, occurred_at)
      select
        gen_random_uuid(),
        'learning.goal_completed',
        1,
        'learning.goal_completed:' || ${userId}::text || ':' || a.activity_date,
        jsonb_build_object(
          'recipientUserId', ${userId}::text,
          'dailyGoalMinutes', coalesce(a.goal_minutes, ${defaultGoalMinutes}::int),
          'localDate', a.activity_date
        ),
        ${now}::timestamptz
      from accrued a
      where a.previous_seconds < coalesce(a.goal_minutes, ${defaultGoalMinutes}::int) * 60
        and a.seconds >= coalesce(a.goal_minutes, ${defaultGoalMinutes}::int) * 60
      on conflict (dedupe_key) do nothing
    )
    -- Always one row, so the setting is always made: it holds for this commit
    -- only, as \`withLocalCommit\` does, without that one's three round trips.
    select accrued.*, set_config('synchronous_commit', 'local', true) as commit
    from (select) as always
    left join accrued on true
  `.execute(database);

  const accrual = result.rows[0];
  if (!accrual?.activity_date) return null;
  return {
    activity_date: accrual.activity_date,
    seconds: Number(accrual.seconds),
    completions: Number(accrual.completions),
    previous_seconds: Number(accrual.previous_seconds),
    previous_completions: Number(accrual.previous_completions),
    qualified: accrual.qualified === true,
    previous_qualified:
      (accrual as { previous_qualified?: boolean }).previous_qualified === true,
    qualification_rule:
      (accrual as { qualification_rule?: string }).qualification_rule ??
      "percentage_v1",
    goal_minutes:
      (accrual as { goal_minutes?: number | null }).goal_minutes === null ||
      (accrual as { goal_minutes?: number | null }).goal_minutes === undefined
        ? null
        : Number((accrual as { goal_minutes?: number | null }).goal_minutes),
    streak_threshold_percent:
      (accrual as { streak_threshold_percent?: number | null })
        .streak_threshold_percent === null ||
      (accrual as { streak_threshold_percent?: number | null })
        .streak_threshold_percent === undefined
        ? null
        : Number(
            (accrual as { streak_threshold_percent?: number | null })
              .streak_threshold_percent,
          ),
  };
}

/** What the service reads of a learner's settings, on reads and after a save. */
const USER_LEARNING_SETTINGS_COLUMNS = [
  "daily_goal_minutes",
  "reminders_enabled",
  "reminder_days",
  "reminder_time",
  "time_zone",
  "accrual_floor_date",
  "progress_shared",
] as const;

export async function findUserLearningSettings(
  database: LearningProgressExecutor,
  userId: string,
) {
  return database
    .selectFrom("user_learning_settings")
    .select(USER_LEARNING_SETTINGS_COLUMNS)
    .where("user_id", "=", userId)
    .executeTakeFirst();
}

export async function upsertUserLearningSettings(
  database: LearningProgressExecutor,
  values: {
    user_id: string;
    daily_goal_minutes: number | null;
    reminders_enabled: boolean;
    reminder_days: string[];
    reminder_time: string;
    time_zone: string;
  },
  now: Date,
) {
  return database
    .insertInto("user_learning_settings")
    .values(values)
    .onConflict((conflict) =>
      conflict.column("user_id").doUpdateSet({
        daily_goal_minutes: values.daily_goal_minutes,
        reminders_enabled: values.reminders_enabled,
        reminder_days: values.reminder_days,
        reminder_time: values.reminder_time,
        time_zone: values.time_zone,
        // A zone change pins the floor to the day it is in the zone being
        // left, so the new zone cannot reopen a day that has already ended.
        accrual_floor_date: sql<Date | null>`
          case
            when user_learning_settings.time_zone is distinct from excluded.time_zone
            then greatest(
              coalesce(user_learning_settings.accrual_floor_date, '-infinity'::date),
              (${now}::timestamptz at time zone user_learning_settings.time_zone)::date
            )
            else user_learning_settings.accrual_floor_date
          end`,
        updated_at: now,
      }),
    )
    .returning(USER_LEARNING_SETTINGS_COLUMNS)
    .executeTakeFirstOrThrow();
}

/**
 * Gives today's row the goal the learner has just chosen, so the day is
 * judged against it even if they learn no more today. Earlier days keep
 * the goal they ended with.
 */
export async function stampTodayGoal(
  database: LearningProgressExecutor,
  input: {
    userId: string;
    goalMinutes: number;
    timeZone: string;
    floorDate?: Date | null;
  },
  now: Date,
) {
  await sql`
    update learning_daily_activity
    set goal_minutes = coalesce(goal_minutes, ${input.goalMinutes}::int)
    where user_id = ${input.userId}::uuid
      and activity_date = greatest(
        (${now}::timestamptz at time zone ${input.timeZone})::date,
        coalesce(${input.floorDate ?? null}::date, '-infinity'::date)
      )
  `.execute(database);
}

/**
 * Sets the learner's zone only if they have no settings row yet. Returns
 * whether a row was created.
 */
export async function seedUserTimeZone(
  database: LearningProgressExecutor,
  userId: string,
  timeZone: string,
): Promise<boolean> {
  const inserted = await database
    .insertInto("user_learning_settings")
    .values({ user_id: userId, daily_goal_minutes: null, time_zone: timeZone })
    .onConflict((conflict) => conflict.column("user_id").doNothing())
    .returning("user_id")
    .executeTakeFirst();
  return inserted !== undefined;
}

/**
 * Which of these zone ids Postgres can bucket days in. JavaScript's `Intl`
 * accepts ids Postgres rejects ("CTT"), and `at time zone` throws on those.
 */
export async function listSupportedTimeZones(
  database: LearningProgressExecutor,
  candidates: readonly string[],
): Promise<string[]> {
  if (candidates.length === 0) return [];
  const result = await sql<{ name: string }>`
    select name from pg_timezone_names
    where name = any(${[...candidates]}::text[])
  `.execute(database);
  return result.rows.map((row) => row.name);
}

/**
 * Today's and the last seven days' totals, and what today is judged by, in
 * ONE round trip, in the user's local calendar. The streak itself comes from
 * the durable `user_learning_streaks` row; this query supplies the day's
 * preserved goal and frozen threshold.
 */
export async function getLearningSummaryAggregates(
  database: LearningProgressExecutor,
  input: {
    userId: string;
    timeZone: string;
    /** `accrual_floor_date` — "today" is never before it. */
    floorDate?: Date | null;
    /** The learner's current goal, used when today has no row yet. */
    goalMinutesFallback: number;
    thresholdPolicy: AccrualThresholdPolicy;
    /** The instant the request is handled. */
    now: Date;
  },
): Promise<{
  /** Today in the learner's calendar, `YYYY-MM-DD`. */
  today: string;
  todaySeconds: number;
  /** Lessons and quizzes that reached 100% today. */
  todayCompletions: number;
  weekSeconds: number;
  /** The day's preserved goal, or null when today has no row. */
  todayGoalMinutes: number | null;
  todayThresholdPercent: number | null;
  todayQualificationRule: string | null;
  todayQualified: boolean;
  todayRequiredSeconds: number | null;
  /** The last day with something recorded, or null. */
  lastActivityDate: string | null;
  /** Every second credited, all time. */
  totalSeconds: number;
}> {
  const result = await sql<{
    today: string;
    today_seconds: number;
    today_completions: number;
    week_seconds: number;
    today_goal_minutes: number | null;
    today_threshold_percent: number | null;
    today_qualification_rule: string | null;
    today_qualified: boolean;
    today_required_seconds: number | null;
    last_activity_date: string | null;
    total_seconds: number;
  }>`
    with local_today as (
      -- Same day the accrual credits to, so today's ring shows it.
      select
        greatest(
          (${input.now}::timestamptz at time zone ${input.timeZone})::date,
          coalesce(${input.floorDate ?? null}::date, '-infinity'::date)
        ) as today,
        ${input.timeZone}::text as zone
    ),
    day_threshold as (
      select coalesce(
        (
          select h.percent
          from jsonb_to_recordset(
            ${JSON.stringify(input.thresholdPolicy.history)}::jsonb
          ) as h(seq int, percent int, "changedAt" timestamptz)
          where h."changedAt" <= (lt.today::timestamp at time zone lt.zone)
          order by h."changedAt" desc, h.seq desc
          limit 1
        ),
        ${input.thresholdPolicy.currentPercent}::int
      ) as percent
      from local_today lt
    ),
    today_row as (
      select a.*
      from learning_daily_activity a, local_today lt
      where a.user_id = ${input.userId}::uuid
        and a.activity_date = lt.today
    )
    select
      to_char(lt.today, 'YYYY-MM-DD') as today,
      coalesce((select seconds from today_row), 0)::int as today_seconds,
      coalesce((select completions from today_row), 0)::int as today_completions,
      coalesce((
        select sum(seconds) from learning_daily_activity
        where user_id = ${input.userId}::uuid
          and activity_date >= lt.today - 6
          and activity_date <= lt.today
      ), 0)::int as week_seconds,
      (select goal_minutes from today_row) as today_goal_minutes,
      case
        when exists(
          select 1 from today_row where qualification_rule = 'legacy_v1'
        ) then null
        when exists(select 1 from today_row) then
          (select streak_threshold_percent from today_row)
        else (select percent from day_threshold)
      end as today_threshold_percent,
      (select qualification_rule from today_row) as today_qualification_rule,
      coalesce((
        select case
          when qualification_rule = 'legacy_v1'
            then (seconds >= 60 or completions >= 1)
          else qualified
        end
        from today_row
      ), false) as today_qualified,
      case
        when exists(
          select 1 from today_row where qualification_rule = 'legacy_v1'
        ) then null
        when exists(select 1 from today_row) then
          ceil(
            coalesce(
              (select goal_minutes from today_row),
              ${input.goalMinutesFallback}::int
            ) * 60 * coalesce(
              (select streak_threshold_percent from today_row),
              (select percent from day_threshold)
            ) / 100.0
          )::int
        else
          ceil(
            ${input.goalMinutesFallback}::int * 60
            * (select percent from day_threshold) / 100.0
          )::int
      end as today_required_seconds,
      (
        select to_char(max(a.activity_date), 'YYYY-MM-DD')
        from learning_daily_activity a
        where a.user_id = ${input.userId}::uuid
          and (a.seconds > 0 or a.completions > 0)
      ) as last_activity_date,
      coalesce((
        select sum(a.seconds)
        from learning_daily_activity a
        where a.user_id = ${input.userId}::uuid
      ), 0)::bigint as total_seconds
    from local_today lt
  `.execute(database);

  const row = result.rows[0];
  return {
    today: row?.today ?? "",
    todaySeconds: Number(row?.today_seconds ?? 0),
    todayCompletions: Number(row?.today_completions ?? 0),
    weekSeconds: Number(row?.week_seconds ?? 0),
    todayGoalMinutes:
      row?.today_goal_minutes === null || row?.today_goal_minutes === undefined
        ? null
        : Number(row.today_goal_minutes),
    todayThresholdPercent:
      row?.today_threshold_percent === null ||
      row?.today_threshold_percent === undefined
        ? null
        : Number(row.today_threshold_percent),
    todayQualificationRule: row?.today_qualification_rule ?? null,
    todayQualified: row?.today_qualified === true,
    todayRequiredSeconds:
      row?.today_required_seconds === null ||
      row?.today_required_seconds === undefined
        ? null
        : Number(row.today_required_seconds),
    lastActivityDate: row?.last_activity_date ?? null,
    totalSeconds: Number(row?.total_seconds ?? 0),
  };
}

/**
 * Credits time and completions earned outside a video (coding practice) to
 * the learner's day, the same way `upsertProgressAndAccrueActivity` does
 * for watched lessons: the learner's local day (never before their
 * accrual floor), the day's goal stamped, the course split, and the
 * goal-completed event when this credit takes the day across the goal. The
 * caller has already capped `seconds` by the time that really passed.
 */
export async function accrueDailyActivity(
  database: LearningProgressExecutor,
  input: {
    userId: string;
    courseId: string;
    seconds: number;
    completions: number;
    defaultGoalMinutes: number;
    /** The admin threshold in force, and its history for the day's start. */
    thresholdPolicy: AccrualThresholdPolicy;
    /** The instant the credit is handled. */
    now: Date;
  },
): Promise<DailyActivityAccrual | null> {
  const seconds = Math.max(0, Math.floor(input.seconds));
  const completions = Math.max(0, Math.floor(input.completions));
  if (seconds < 1 && completions < 1) return null;
  const { userId, courseId, defaultGoalMinutes, now } = input;
  const result = await sql<DailyActivityAccrual>`
    with settings as (
      select s.time_zone, s.daily_goal_minutes, s.accrual_floor_date
      from user_learning_settings s
      where s.user_id = ${userId}::uuid
    ),
    day as (
      select
        -- With no settings row yet, the day is UTC's.
        greatest(
          (${now}::timestamptz at time zone coalesce(settings.time_zone, 'UTC'))::date,
          coalesce(settings.accrual_floor_date, '-infinity'::date)
        ) as activity_date,
        coalesce(
          settings.daily_goal_minutes,
          ${defaultGoalMinutes}::int
        ) as goal_minutes,
        coalesce(settings.time_zone, 'UTC') as time_zone
      from (select 1) one
      left join settings on true
    ),
    day_threshold as (
      select coalesce(
        (
          select h.percent
          from jsonb_to_recordset(
            ${JSON.stringify(input.thresholdPolicy.history)}::jsonb
          ) as h(seq int, percent int, "changedAt" timestamptz)
          where h."changedAt" <=
            (day.activity_date::timestamp at time zone day.time_zone)
          order by h."changedAt" desc, h.seq desc
          limit 1
        ),
        ${input.thresholdPolicy.currentPercent}::int
      ) as percent
      from day
    ),
    target as (
      select
        day.activity_date,
        day.goal_minutes,
        day_threshold.percent as threshold_percent,
        ${seconds}::int as earned_seconds,
        ${completions}::int as completions
      from day, day_threshold
    ),
    accrued as (
    insert into learning_daily_activity
      (user_id, activity_date, seconds, completions, goal_minutes,
       streak_threshold_percent, qualification_rule, qualified, qualified_at)
    select
      ${userId}::uuid,
      t.activity_date,
      t.earned_seconds,
      t.completions,
      t.goal_minutes,
      t.threshold_percent,
      'percentage_v1',
      t.earned_seconds >= ceil(t.goal_minutes * 60 * t.threshold_percent / 100.0),
      case
        when t.earned_seconds >= ceil(
          t.goal_minutes * 60 * t.threshold_percent / 100.0
        ) then ${now}::timestamptz
        else null
      end
    from target t
    on conflict (user_id, activity_date) do update set
      seconds = learning_daily_activity.seconds + EXCLUDED.seconds,
      completions =
        learning_daily_activity.completions + EXCLUDED.completions,
      goal_minutes = coalesce(
        learning_daily_activity.goal_minutes,
        EXCLUDED.goal_minutes
      ),
      streak_threshold_percent = case
        when learning_daily_activity.qualification_rule = 'legacy_v1'
          then learning_daily_activity.streak_threshold_percent
        else coalesce(
          learning_daily_activity.streak_threshold_percent,
          EXCLUDED.streak_threshold_percent
        )
      end,
      qualified = case
        when learning_daily_activity.qualification_rule = 'legacy_v1'
          then (
            learning_daily_activity.seconds + EXCLUDED.seconds >= 60
            or learning_daily_activity.completions + EXCLUDED.completions >= 1
          )
        else (
          learning_daily_activity.seconds + EXCLUDED.seconds
        ) >= ceil(
          coalesce(
            learning_daily_activity.goal_minutes,
            EXCLUDED.goal_minutes
          ) * 60 * coalesce(
            learning_daily_activity.streak_threshold_percent,
            EXCLUDED.streak_threshold_percent
          ) / 100.0
        )
      end,
      qualified_at = case
        when not learning_daily_activity.qualified and (
          case
            when learning_daily_activity.qualification_rule = 'legacy_v1'
              then (
                learning_daily_activity.seconds + EXCLUDED.seconds >= 60
                or learning_daily_activity.completions
                  + EXCLUDED.completions >= 1
              )
            else (
              learning_daily_activity.seconds + EXCLUDED.seconds
            ) >= ceil(
              coalesce(
                learning_daily_activity.goal_minutes,
                EXCLUDED.goal_minutes
              ) * 60 * coalesce(
                learning_daily_activity.streak_threshold_percent,
                EXCLUDED.streak_threshold_percent
              ) / 100.0
            )
          end
        ) then ${now}::timestamptz
        else learning_daily_activity.qualified_at
      end
    returning
      to_char(new.activity_date, 'YYYY-MM-DD') as activity_date,
      new.seconds as seconds,
      new.completions as completions,
      coalesce(old.seconds, 0) as previous_seconds,
      coalesce(old.completions, 0) as previous_completions,
      new.qualified as qualified,
      case
        when old.qualification_rule = 'legacy_v1'
          then (
            coalesce(old.seconds, 0) >= 60
            or coalesce(old.completions, 0) >= 1
          )
        else coalesce(old.qualified, false)
      end as previous_qualified,
      new.qualification_rule as qualification_rule,
      new.goal_minutes as goal_minutes,
      new.streak_threshold_percent as streak_threshold_percent
    ),
    course_accrued as (
      insert into learning_daily_course_activity
        (user_id, activity_date, course_id, seconds, completions)
      select
        ${userId}::uuid,
        a.activity_date::date,
        ${courseId}::uuid,
        ${seconds}::int,
        ${completions}::int
      from accrued a
      on conflict (user_id, activity_date, course_id) do update set
        seconds = learning_daily_course_activity.seconds + EXCLUDED.seconds,
        completions =
          learning_daily_course_activity.completions + EXCLUDED.completions
    ),
    goal_event as (
      insert into outbox_events
        (id, event_type, event_version, dedupe_key, payload, occurred_at)
      select
        gen_random_uuid(),
        'learning.goal_completed',
        1,
        'learning.goal_completed:' || ${userId}::text || ':' || a.activity_date,
        jsonb_build_object(
          'recipientUserId', ${userId}::text,
          'dailyGoalMinutes', coalesce(a.goal_minutes, ${defaultGoalMinutes}::int),
          'localDate', a.activity_date
        ),
        ${now}::timestamptz
      from accrued a
      where a.previous_seconds < coalesce(a.goal_minutes, ${defaultGoalMinutes}::int) * 60
        and a.seconds >= coalesce(a.goal_minutes, ${defaultGoalMinutes}::int) * 60
      on conflict (dedupe_key) do nothing
    )
    select * from accrued
  `.execute(database);
  const accrual = result.rows[0];
  if (!accrual) return null;
  return {
    activity_date: accrual.activity_date,
    seconds: Number(accrual.seconds),
    completions: Number(accrual.completions),
    previous_seconds: Number(accrual.previous_seconds),
    previous_completions: Number(accrual.previous_completions),
    qualified: accrual.qualified === true,
    previous_qualified: accrual.previous_qualified === true,
    qualification_rule: accrual.qualification_rule,
    goal_minutes:
      accrual.goal_minutes === null ? null : Number(accrual.goal_minutes),
    streak_threshold_percent:
      accrual.streak_threshold_percent === null
        ? null
        : Number(accrual.streak_threshold_percent),
  };
}

/**
 * How many of a course's published lessons there are, and how many of them
 * a learner has finished (99.5% or more: what the curriculum shows as
 * done). A quiz lesson only reaches 100 once its quiz is passed. For the
 * course certificate, which asks for a share of the lessons finished.
 */
export async function countCourseCompletion(
  database: LearningProgressExecutor,
  userId: string,
  courseId: string,
): Promise<{ totalLessons: number; completedLessons: number }> {
  const row = await database
    .selectFrom("course_lessons as lesson")
    .leftJoin("learning_progress as lp", (join) =>
      join
        .onRef("lp.lesson_id", "=", "lesson.id")
        .onRef("lp.course_id", "=", "lesson.course_id")
        .on("lp.user_id", "=", userId),
    )
    .select([
      sql<number>`count(*)::int`.as("total_lessons"),
      sql<number>`(count(*) filter (where lp.progress_percent >= 99.5))::int`.as(
        "completed_lessons",
      ),
    ])
    .where("lesson.course_id", "=", courseId)
    .where("lesson.is_published", "=", true)
    .where("lesson.deleted_at", "is", null)
    .executeTakeFirst();
  return {
    totalLessons: Number(row?.total_lessons ?? 0),
    completedLessons: Number(row?.completed_lessons ?? 0),
  };
}

/** Learners with progress on the lesson, each once. */
export async function countLessonLearners(
  database: LearningProgressExecutor,
  lessonId: string,
): Promise<number> {
  const row = await database
    .selectFrom("learning_progress")
    .select(sql<number>`count(distinct user_id)::int`.as("count"))
    .where("lesson_id", "=", lessonId)
    .executeTakeFirst();
  return row?.count ?? 0;
}
