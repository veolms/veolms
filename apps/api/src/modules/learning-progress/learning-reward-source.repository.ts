import { sql } from "kysely";
import type { DatabaseExecutor } from "@veolms/database";

/**
 * Read-only access to the learning ledger for other modules that reward it.
 *
 * The learning-progress module owns `learning_daily_activity` and
 * `user_learning_streaks`; this file is the narrow public read surface other
 * modules use instead of querying those tables themselves. Nothing here
 * writes learning data.
 */

export interface LearningRewardActivityDay {
  userId: string;
  activityDate: string;
  seconds: number;
  completions: number;
  /** The goal recorded for that day; null only for very old rows. */
  goalMinutes: number | null;
  /** Whether the day counts towards the streak, by the rule frozen on it. */
  qualified: boolean;
  qualificationRule: string;
  streakThresholdPercent: number | null;
  /** The learner's stored IANA zone, used to label the points entry. */
  timeZone: string;
}

interface RawActivityDayRow {
  user_id: string;
  activity_date: string;
  seconds: number;
  completions: number;
  goal_minutes: number | null;
  qualified: boolean;
  qualification_rule: string;
  streak_threshold_percent: number | null;
  time_zone: string;
}

export interface ActivityDayCursor {
  activityDate: string;
  userId: string;
}

export async function listActivityDays(
  database: DatabaseExecutor,
  options: {
    fromDate: string;
    toDate: string;
    cursor?: ActivityDayCursor;
    limit: number;
  },
): Promise<LearningRewardActivityDay[]> {
  const cursor = options.cursor;
  const result = await sql<RawActivityDayRow>`
    select
      a.user_id,
      to_char(a.activity_date, 'YYYY-MM-DD') as activity_date,
      a.seconds,
      a.completions,
      a.goal_minutes,
      case
        when a.qualification_rule = 'legacy_v1'
          then (a.seconds >= 60 or a.completions >= 1)
        else a.qualified
      end as qualified,
      a.qualification_rule,
      a.streak_threshold_percent,
      coalesce(s.time_zone, 'UTC') as time_zone
    from learning_daily_activity a
    left join user_learning_settings s on s.user_id = a.user_id
    where a.activity_date between ${options.fromDate}::date and ${options.toDate}::date
      ${
        cursor
          ? sql`and (a.activity_date, a.user_id) >
              (${cursor.activityDate}::date, ${cursor.userId}::uuid)`
          : sql``
      }
    order by a.activity_date, a.user_id
    limit ${options.limit}
  `.execute(database);

  return result.rows.map((row) => ({
    userId: row.user_id,
    activityDate: row.activity_date,
    seconds: Number(row.seconds),
    completions: Number(row.completions),
    goalMinutes: row.goal_minutes === null ? null : Number(row.goal_minutes),
    qualified: row.qualified === true,
    qualificationRule: row.qualification_rule,
    streakThresholdPercent:
      row.streak_threshold_percent === null
        ? null
        : Number(row.streak_threshold_percent),
    timeZone: row.time_zone,
  }));
}

export interface LearningStreakRewardRow {
  userId: string;
  bestStreakDays: number;
  lastQualifiedDate: string | null;
  updatedAt: string;
}

interface RawStreakRewardRow {
  user_id: string;
  best_streak_days: number;
  last_qualified_date: string | null;
  updated_at: string;
}

export interface StreakCursor {
  updatedAt: string;
  userId: string;
}

export async function listStreaksUpdatedSince(
  database: DatabaseExecutor,
  options: {
    since: Date;
    cursor?: StreakCursor;
    limit: number;
  },
): Promise<LearningStreakRewardRow[]> {
  const cursor = options.cursor;
  const result = await sql<RawStreakRewardRow>`
    select
      s.user_id,
      s.best_streak_days,
      to_char(s.last_qualified_date, 'YYYY-MM-DD') as last_qualified_date,
      to_char(s.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        as updated_at
    from user_learning_streaks s
    where s.updated_at >= ${options.since}::timestamptz
      ${
        cursor
          ? sql`and (s.updated_at, s.user_id) >
              (${cursor.updatedAt}::timestamptz, ${cursor.userId}::uuid)`
          : sql``
      }
    order by s.updated_at, s.user_id
    limit ${options.limit}
  `.execute(database);

  return result.rows.map((row) => ({
    userId: row.user_id,
    bestStreakDays: Number(row.best_streak_days),
    lastQualifiedDate: row.last_qualified_date,
    updatedAt: row.updated_at,
  }));
}

export async function countQualifiedDays(
  database: DatabaseExecutor,
  userId: string,
  sinceDate?: string,
): Promise<number> {
  const result = await sql<{ count: number }>`
    select count(*)::int as count
    from learning_daily_activity a
    where a.user_id = ${userId}::uuid
      and case
        when a.qualification_rule = 'legacy_v1'
          then (a.seconds >= 60 or a.completions >= 1)
        else a.qualified
      end
      ${sinceDate ? sql`and a.activity_date >= ${sinceDate}::date` : sql``}
  `.execute(database);
  return Number(result.rows[0]?.count ?? 0);
}

export async function getBestStreak(
  database: DatabaseExecutor,
  userId: string,
): Promise<number> {
  const result = await sql<{ best_streak_days: number }>`
    select best_streak_days
    from user_learning_streaks
    where user_id = ${userId}::uuid
  `.execute(database);
  return Number(result.rows[0]?.best_streak_days ?? 0);
}

/** The learner's stored IANA zone; UTC until they have saved one. */
export async function findTimeZone(
  database: DatabaseExecutor,
  userId: string,
): Promise<string> {
  const result = await sql<{ time_zone: string }>`
    select time_zone
    from user_learning_settings
    where user_id = ${userId}::uuid
  `.execute(database);
  return result.rows[0]?.time_zone ?? "UTC";
}
