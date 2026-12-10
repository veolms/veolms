import { sql } from "kysely";
import type { DatabaseExecutor } from "@veolms/database";

/**
 * The durable streak read model. It is derived from
 * `learning_daily_activity` and can always be rebuilt from it, so a lost row
 * costs one query, never data.
 */
export interface UserLearningStreak {
  currentStreakDays: number;
  bestStreakDays: number;
  currentStreakStartDate: string | null;
  bestStreakStartDate: string | null;
  bestStreakEndDate: string | null;
  lastQualifiedDate: string | null;
  totalQualifiedDays: number;
}

interface RawStreakRow {
  current_streak_days: number;
  best_streak_days: number;
  current_streak_start_date: string | null;
  best_streak_start_date: string | null;
  best_streak_end_date: string | null;
  last_qualified_date: string | null;
  total_qualified_days: number;
}

function present(row: RawStreakRow): UserLearningStreak {
  return {
    currentStreakDays: Number(row.current_streak_days),
    bestStreakDays: Number(row.best_streak_days),
    currentStreakStartDate: row.current_streak_start_date,
    bestStreakStartDate: row.best_streak_start_date,
    bestStreakEndDate: row.best_streak_end_date,
    lastQualifiedDate: row.last_qualified_date,
    totalQualifiedDays: Number(row.total_qualified_days),
  };
}

/**
 * The stored row, plus whether a day has qualified since it was calculated.
 * The second flag is what makes the read model self-healing: if the rebuild
 * after an accrual failed, the next read notices and rebuilds instead of
 * serving a stale streak forever.
 */
export async function findUserLearningStreak(
  database: DatabaseExecutor,
  userId: string,
): Promise<{ snapshot: UserLearningStreak; stale: boolean } | null> {
  const result = await sql<RawStreakRow & { stale: boolean }>`
    select
      s.current_streak_days,
      s.best_streak_days,
      to_char(s.current_streak_start_date, 'YYYY-MM-DD')
        as current_streak_start_date,
      to_char(s.best_streak_start_date, 'YYYY-MM-DD')
        as best_streak_start_date,
      to_char(s.best_streak_end_date, 'YYYY-MM-DD') as best_streak_end_date,
      to_char(s.last_qualified_date, 'YYYY-MM-DD') as last_qualified_date,
      s.total_qualified_days,
      -- Compare against the ledger itself, not the last calculation time: a
      -- row can commit after the snapshot with an older qualified_at (its
      -- request began earlier), and a timestamp check would miss it. A new
      -- or removed qualifying day is what changes a run, and that changes
      -- the count. This also catches a rebuild that never committed.
      (
        select count(*)::int
        from learning_daily_activity a
        where a.user_id = s.user_id
          and case
            when a.qualification_rule = 'legacy_v1'
              then (a.seconds >= 60 or a.completions >= 1)
            else a.qualified
          end
      ) is distinct from s.total_qualified_days as stale
    from user_learning_streaks s
    where s.user_id = ${userId}::uuid
  `.execute(database);
  const row = result.rows[0];
  return row ? { snapshot: present(row), stale: row.stale === true } : null;
}

/**
 * Recomputes a learner's streaks from every ledger row, each judged by the
 * rule stored on it, and upserts the durable row. Idempotent and safe to run
 * after any accrual; a replay produces the same values.
 */
export async function rebuildUserLearningStreak(
  database: DatabaseExecutor,
  userId: string,
  now: Date,
): Promise<UserLearningStreak> {
  const result = await sql<RawStreakRow>`
    with qualifying as (
      select a.activity_date
      from learning_daily_activity a
      where a.user_id = ${userId}::uuid
        and case
          when a.qualification_rule = 'legacy_v1'
            then (a.seconds >= 60 or a.completions >= 1)
          else a.qualified
        end
    ),
    islands as (
      select
        activity_date,
        activity_date - (row_number() over (order by activity_date))::int
          as grp
      from qualifying
    ),
    runs as (
      select
        min(activity_date) as start_date,
        max(activity_date) as end_date,
        count(*)::int as len
      from islands
      group by grp
    ),
    last_run as (
      select * from runs order by end_date desc limit 1
    ),
    best_run as (
      select * from runs order by len desc, end_date desc limit 1
    ),
    rebuilt as (
      select
        coalesce((select len from last_run), 0)::int as current_streak_days,
        coalesce((select len from best_run), 0)::int as best_streak_days,
        (select start_date from last_run) as current_streak_start_date,
        (select start_date from best_run) as best_streak_start_date,
        (select end_date from best_run) as best_streak_end_date,
        (select end_date from last_run) as last_qualified_date,
        (select count(*) from qualifying)::int as total_qualified_days
    )
    insert into user_learning_streaks
      (user_id, current_streak_days, best_streak_days,
       current_streak_start_date, best_streak_start_date,
       best_streak_end_date, last_qualified_date, total_qualified_days,
       rule_version, last_calculated_at, updated_at)
    select
      ${userId}::uuid,
      r.current_streak_days,
      r.best_streak_days,
      r.current_streak_start_date,
      r.best_streak_start_date,
      r.best_streak_end_date,
      r.last_qualified_date,
      r.total_qualified_days,
      'mixed_v1',
      ${now}::timestamptz,
      ${now}::timestamptz
    from rebuilt r
    on conflict (user_id) do update set
      current_streak_days = excluded.current_streak_days,
      best_streak_days = excluded.best_streak_days,
      current_streak_start_date = excluded.current_streak_start_date,
      best_streak_start_date = excluded.best_streak_start_date,
      best_streak_end_date = excluded.best_streak_end_date,
      last_qualified_date = excluded.last_qualified_date,
      total_qualified_days = excluded.total_qualified_days,
      last_calculated_at = excluded.last_calculated_at,
      updated_at = excluded.updated_at
    returning
      current_streak_days,
      best_streak_days,
      to_char(current_streak_start_date, 'YYYY-MM-DD')
        as current_streak_start_date,
      to_char(best_streak_start_date, 'YYYY-MM-DD')
        as best_streak_start_date,
      to_char(best_streak_end_date, 'YYYY-MM-DD') as best_streak_end_date,
      to_char(last_qualified_date, 'YYYY-MM-DD') as last_qualified_date,
      total_qualified_days
  `.execute(database);
  return present(result.rows[0]!);
}
