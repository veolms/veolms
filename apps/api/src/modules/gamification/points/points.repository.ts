import { sql, type Kysely, type Transaction } from "kysely";
import type { Database, DatabaseExecutor, Json } from "@veolms/database";

import type {
  GamificationPointCategory,
  GamificationPointsRules,
} from "@veolms/contracts";

import {
  periodKey,
  monthStart,
  weekStart,
  type GamificationStreakMilestone,
} from "./points-rules.ts";

export interface RuleVersionRow {
  id: string;
  version: number;
  status: "draft" | "active" | "retired";
  rules: unknown;
  effectiveFrom: string;
  effectiveTo: string | null;
  createdAt: string;
}

interface RawRuleVersionRow {
  id: string;
  version: number;
  status: "draft" | "active" | "retired";
  rules: unknown;
  effective_from: string;
  effective_to: string | null;
  created_at: string;
}

const RULE_VERSION_SELECT = sql`
  select
    v.id,
    v.version,
    v.status,
    v.rules,
    to_char(v.effective_from at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      as effective_from,
    case when v.effective_to is null then null else
      to_char(v.effective_to at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    end as effective_to,
    to_char(v.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      as created_at
  from points_rule_versions v
`;

function presentRuleVersion(row: RawRuleVersionRow): RuleVersionRow {
  return {
    id: row.id,
    version: Number(row.version),
    status: row.status,
    rules: row.rules,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    createdAt: row.created_at,
  };
}

export async function listRuleVersions(
  database: DatabaseExecutor,
): Promise<RuleVersionRow[]> {
  const result = await sql<RawRuleVersionRow>`
    ${RULE_VERSION_SELECT}
    order by v.version desc
  `.execute(database);
  return result.rows.map(presentRuleVersion);
}

export async function findActiveRuleVersion(
  database: DatabaseExecutor,
): Promise<RuleVersionRow | null> {
  const result = await sql<RawRuleVersionRow>`
    ${RULE_VERSION_SELECT}
    where v.status = 'active'
  `.execute(database);
  const row = result.rows[0];
  return row ? presentRuleVersion(row) : null;
}

export async function findActiveRuleVersionForDate(
  database: DatabaseExecutor,
  activityDate: string,
): Promise<RuleVersionRow | null> {
  const result = await sql<RawRuleVersionRow>`
    ${RULE_VERSION_SELECT}
    where v.status = 'active'
      and (v.effective_from at time zone 'UTC')::date <= ${activityDate}::date
  `.execute(database);
  const row = result.rows[0];
  return row ? presentRuleVersion(row) : null;
}

export type CreateRuleVersionResult =
  | { kind: "created"; version: RuleVersionRow }
  | { kind: "effective_range_inverted" }
  | { kind: "effective_from_in_future" };

export type ActivateRuleVersionResult =
  | { kind: "activated"; version: RuleVersionRow }
  | { kind: "not_found" }
  | { kind: "already_retired" }
  | { kind: "effective_range_inverted" }
  | { kind: "effective_from_in_future" };

/**
 * The database's current instant, for the date-ordering decisions above.
 */
async function currentTimestamp(database: DatabaseExecutor): Promise<Date> {
  const result = await sql<{ now: Date }>`
    select current_timestamp as now
  `.execute(database);
  return result.rows[0] ? new Date(result.rows[0].now) : new Date();
}

/**
 * Rule writes are serialized: two admins creating a rule version at the same
 * time must get distinct versions, and an activation must not interleave with
 * another one and leave two rows active.
 */
async function lockRuleVersions(database: DatabaseExecutor): Promise<void> {
  await sql`
    select pg_advisory_xact_lock(hashtext('veolms:points-rule-version'))
  `.execute(database);
}

/** The start of the currently active rule version, if any. */
async function activeRuleVersionStart(
  database: DatabaseExecutor,
): Promise<Date | null> {
  const result = await sql<{ effective_from: string }>`
    select
      to_char(effective_from at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        as effective_from
    from points_rule_versions
    where status = 'active'
  `.execute(database);
  const value = result.rows[0]?.effective_from;
  return value ? new Date(value) : null;
}

export async function findRuleVersionById(
  database: DatabaseExecutor,
  id: string,
): Promise<RuleVersionRow | null> {
  const result = await sql<RawRuleVersionRow>`
    ${RULE_VERSION_SELECT}
    where v.id = ${id}::uuid
  `.execute(database);
  const row = result.rows[0];
  return row ? presentRuleVersion(row) : null;
}

export async function createRuleVersion(
  database: DatabaseExecutor,
  options: {
    rules: GamificationPointsRules;
    effectiveFrom: Date;
    activate: boolean;
    createdBy: string | null;
  },
): Promise<CreateRuleVersionResult> {
  await lockRuleVersions(database);

  if (options.activate) {
    const activeStart = await activeRuleVersionStart(database);
    // Retiring the current version at an earlier instant would invert the
    // stored effective window and rewrite what history was earned under.
    if (activeStart && options.effectiveFrom < activeStart) {
      return { kind: "effective_range_inverted" };
    }
  }

  // An activation that starts in the future would leave the current period
  // without an active version, so reject it. Draft versions may be future
  // dated; they become active through their own activation.
  if (
    options.activate &&
    options.effectiveFrom > (await currentTimestamp(database))
  ) {
    return { kind: "effective_from_in_future" };
  }

  const nextResult = await sql<{ version: number }>`
    select coalesce(max(version), 0) + 1 as version
    from points_rule_versions
  `.execute(database);
  const nextVersion = Number(nextResult.rows[0]?.version ?? 1);

  if (options.activate) {
    await sql`
      update points_rule_versions
      set status = 'retired',
          effective_to = ${options.effectiveFrom}::timestamptz,
          updated_at = current_timestamp
      where status = 'active'
    `.execute(database);
  }

  const result = await sql<RawRuleVersionRow>`
    insert into points_rule_versions
      (version, status, rules, effective_from, created_by)
    values (
      ${nextVersion},
      ${options.activate ? "active" : "draft"},
      ${JSON.stringify(options.rules)}::jsonb,
      ${options.effectiveFrom}::timestamptz,
      ${options.createdBy}::uuid
    )
    returning
      id,
      version,
      status,
      rules,
      to_char(effective_from at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        as effective_from,
      null::text as effective_to,
      to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        as created_at
  `.execute(database);

  return { kind: "created", version: presentRuleVersion(result.rows[0]!) };
}

export async function activateRuleVersion(
  database: DatabaseExecutor,
  options: {
    id: string;
    effectiveFrom: Date;
    actorId: string | null;
  },
): Promise<ActivateRuleVersionResult> {
  await lockRuleVersions(database);

  const target = await sql<{ status: "draft" | "active" | "retired" }>`
    select status from points_rule_versions where id = ${options.id}::uuid
  `.execute(database);
  const status = target.rows[0]?.status;
  if (!status) return { kind: "not_found" };
  // A retired version is history: activating it in place would rewrite the
  // window its ledger rows were earned under. Staff create a new version.
  if (status === "retired") return { kind: "already_retired" };
  if (status === "active") {
    // Already active: no-op, and never reset its start date.
    const version = await findRuleVersionById(database, options.id);
    return version ? { kind: "activated", version } : { kind: "not_found" };
  }

  const activeStart = await activeRuleVersionStart(database);
  if (activeStart && options.effectiveFrom < activeStart) {
    return { kind: "effective_range_inverted" };
  }
  // An activation that starts in the future would leave the current period
  // without an active version.
  if (options.effectiveFrom > (await currentTimestamp(database))) {
    return { kind: "effective_from_in_future" };
  }

  await sql`
    update points_rule_versions
    set status = 'retired',
        effective_to = ${options.effectiveFrom}::timestamptz,
        updated_at = current_timestamp
    where status = 'active' and id <> ${options.id}::uuid
  `.execute(database);

  const result = await sql<RawRuleVersionRow>`
    update points_rule_versions
    set status = 'active',
        effective_from = ${options.effectiveFrom}::timestamptz,
        effective_to = null,
        created_by = coalesce(created_by, ${options.actorId}::uuid),
        updated_at = current_timestamp
    where id = ${options.id}::uuid and status = 'draft'
    returning
      id,
      version,
      status,
      rules,
      to_char(effective_from at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        as effective_from,
      null::text as effective_to,
      to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        as created_at
  `.execute(database);

  const version = result.rows[0];
  return version
    ? { kind: "activated", version: presentRuleVersion(version) }
    : { kind: "not_found" };
}

export interface LedgerEntryInput {
  userId: string;
  points: number;
  category: GamificationPointCategory;
  entryKind: "award" | "adjustment";
  reason: string;
  sourceType: string | null;
  sourceId: string | null;
  activityDate: string;
  timeZone: string;
  ruleVersionId: string | null;
  dedupeKey: string;
  adjustmentOfId: string | null;
  metadata: Json;
  createdBy: string | null;
}

export interface LedgerEntryResult {
  id: string;
  inserted: boolean;
}

/**
 * Serializes every ledger write with the admin read-model rebuild. Both must
 * agree on the same lock order: the advisory lock first, then the daily and
 * leaderboard rows. Taking row locks first and this lock second would let a
 * rebuild and an award deadlock.
 */
export async function lockPointsWrites(
  transaction: DatabaseExecutor,
): Promise<void> {
  await sql`
    select pg_advisory_xact_lock(hashtext('veolms:points-ledger'))
  `.execute(transaction);
}

/**
 * Writes one ledger row, if its dedupe key is new, and updates the derived
 * totals in the same transaction. Concurrent duplicates are serialized by
 * the unique key; only the insert that succeeds increments totals.
 *
 * Callers must hold `lockPointsWrites` for the transaction before locking a
 * daily row.
 */
export async function insertLedgerEntry(
  transaction: Transaction<Database>,
  entry: LedgerEntryInput,
): Promise<LedgerEntryResult | null> {
  const result = await transaction
    .insertInto("points_ledger")
    .values({
      user_id: entry.userId,
      points: entry.points,
      category: entry.category,
      entry_kind: entry.entryKind,
      reason: entry.reason,
      source_type: entry.sourceType,
      source_id: entry.sourceId,
      // Bind the same calendar string the totals use; handing PostgreSQL a
      // JS Date would apply the process time zone and could store a day off.
      activity_date: sql<Date>`${entry.activityDate}::date`,
      time_zone: entry.timeZone,
      rule_version_id: entry.ruleVersionId,
      dedupe_key: entry.dedupeKey,
      adjustment_of_id: entry.adjustmentOfId,
      metadata: entry.metadata,
      created_by: entry.createdBy,
    })
    .onConflict((conflict) => conflict.column("dedupe_key").doNothing())
    .returning("id")
    .executeTakeFirst();

  if (!result) return null;

  const id = result.id;
  const delta = entry.points;

  await sql`
    insert into points_daily_totals (user_id, activity_date, points, updated_at)
    values (${entry.userId}::uuid, ${entry.activityDate}::date, ${delta}, current_timestamp)
    on conflict (user_id, activity_date) do update set
      points = points_daily_totals.points + excluded.points,
      updated_at = current_timestamp
  `.execute(transaction);

  for (const [kind, key] of [
    ["week", periodKey("weekly", entry.activityDate)],
    ["month", periodKey("monthly", entry.activityDate)],
    ["all_time", "all"],
  ] as const) {
    await sql`
      insert into points_leaderboard_totals
        (period_kind, period_key, user_id, points, updated_at)
      values (${kind}, ${key}, ${entry.userId}::uuid, ${delta}, current_timestamp)
      on conflict (period_kind, period_key, user_id) do update set
        points = points_leaderboard_totals.points + excluded.points,
        updated_at = current_timestamp
    `.execute(transaction);
  }

  return { id, inserted: true };
}

/** Locks the learner's day, creating a zero row when it is the first award. */
export async function lockDailyTotal(
  transaction: Transaction<Database>,
  userId: string,
  activityDate: string,
): Promise<number> {
  await sql`
    insert into points_daily_totals (user_id, activity_date, points)
    values (${userId}::uuid, ${activityDate}::date, 0)
    on conflict (user_id, activity_date) do nothing
  `.execute(transaction);

  const result = await sql<{ points: number }>`
    select points
    from points_daily_totals
    where user_id = ${userId}::uuid and activity_date = ${activityDate}::date
    for update
  `.execute(transaction);
  return Number(result.rows[0]?.points ?? 0);
}

/** Points already awarded today, by category, ignoring admin adjustments. */
export async function earnedToday(
  database: DatabaseExecutor,
  userId: string,
  activityDate: string,
  category?: GamificationPointCategory,
): Promise<number> {
  const result = await sql<{ points: number }>`
    select coalesce(sum(points), 0)::bigint as points
    from points_ledger
    where user_id = ${userId}::uuid
      and activity_date = ${activityDate}::date
      and entry_kind = 'award'
      ${category ? sql`and category = ${category}` : sql``}
  `.execute(database);
  return Number(result.rows[0]?.points ?? 0);
}

export interface PointsSummaryRow {
  allTimePoints: number;
  weeklyPoints: number;
  monthlyPoints: number;
  todayPoints: number;
  breakdown: { category: GamificationPointCategory; points: number }[];
}

export async function getPointsSummary(
  database: DatabaseExecutor,
  options: {
    userId: string;
    today: string;
    weekStart: string;
    weekEnd: string;
    monthStart: string;
    monthEnd: string;
  },
): Promise<PointsSummaryRow> {
  // One statement, one snapshot: a concurrent award cannot make the totals
  // and the category breakdown disagree.
  const result = await sql<{
    all_time: number;
    weekly: number;
    monthly: number;
    today: number;
    items: { category: GamificationPointCategory; points: number }[];
  }>`
    with scoped as (
      select points, category, activity_date
      from points_ledger
      where user_id = ${options.userId}::uuid
    ),
    totals as (
      select
        coalesce(sum(points), 0)::bigint as all_time,
        coalesce(sum(points) filter (
          where activity_date between ${options.weekStart}::date and ${options.weekEnd}::date
        ), 0)::bigint as weekly,
        coalesce(sum(points) filter (
          where activity_date between ${options.monthStart}::date and ${options.monthEnd}::date
        ), 0)::bigint as monthly,
        coalesce(sum(points) filter (
          where activity_date = ${options.today}::date
        ), 0)::bigint as today
      from scoped
    ),
    by_category as (
      select category, sum(points)::bigint as points
      from scoped
      group by category
      having sum(points) <> 0
    ),
    breakdown as (
      select coalesce(
        json_agg(
          json_build_object('category', category, 'points', points)
          order by points desc, category
        ),
        '[]'::json
      ) as items
      from by_category
    )
    select totals.*, breakdown.items
    from totals
    cross join breakdown
  `.execute(database);

  const row = result.rows[0];
  const items = Array.isArray(row?.items) ? row.items : [];
  return {
    allTimePoints: Number(row?.all_time ?? 0),
    weeklyPoints: Number(row?.weekly ?? 0),
    monthlyPoints: Number(row?.monthly ?? 0),
    todayPoints: Number(row?.today ?? 0),
    breakdown: items.map((item) => ({
      category: item.category,
      points: Number(item.points),
    })),
  };
}

export interface HistoryCursor {
  createdAt: string;
  id: string;
}

export interface HistoryEntryRow {
  id: string;
  points: number;
  category: GamificationPointCategory;
  entryKind: "award" | "adjustment";
  reason: string;
  sourceType: string | null;
  sourceId: string | null;
  activityDate: string;
  ruleVersion: number | null;
  createdAt: string;
  /**
   * The same instant at full (microsecond) precision. `createdAt` is a
   * display value; using its millisecond truncation as the keyset cursor
   * would skip rows that share a millisecond. Not part of the API response.
   */
  cursorCreatedAt: string;
}

export async function listPointsHistory(
  database: DatabaseExecutor,
  options: {
    userId: string;
    category?: GamificationPointCategory;
    from?: string;
    to?: string;
    cursor?: HistoryCursor;
    limit: number;
  },
): Promise<HistoryEntryRow[]> {
  const result = await sql<{
    id: string;
    points: number;
    category: GamificationPointCategory;
    entry_kind: "award" | "adjustment";
    reason: string;
    source_type: string | null;
    source_id: string | null;
    activity_date: string;
    rule_version: number | null;
    created_at: string;
    cursor_created_at: string;
  }>`
    select
      l.id,
      l.points,
      l.category,
      l.entry_kind,
      l.reason,
      l.source_type,
      l.source_id,
      to_char(l.activity_date, 'YYYY-MM-DD') as activity_date,
      v.version as rule_version,
      to_char(l.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        as created_at,
      to_char(l.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
        as cursor_created_at
    from points_ledger l
    left join points_rule_versions v on v.id = l.rule_version_id
    where l.user_id = ${options.userId}::uuid
      ${options.category ? sql`and l.category = ${options.category}` : sql``}
      ${options.from ? sql`and l.activity_date >= ${options.from}::date` : sql``}
      ${options.to ? sql`and l.activity_date <= ${options.to}::date` : sql``}
      ${
        options.cursor
          ? sql`and (l.created_at, l.id) <
              (${options.cursor.createdAt}::timestamptz, ${options.cursor.id}::uuid)`
          : sql``
      }
    order by l.created_at desc, l.id desc
    limit ${options.limit}
  `.execute(database);

  return result.rows.map((row) => ({
    id: row.id,
    points: Number(row.points),
    category: row.category,
    entryKind: row.entry_kind,
    reason: row.reason,
    sourceType: row.source_type,
    sourceId: row.source_id,
    activityDate: row.activity_date,
    ruleVersion: row.rule_version === null ? null : Number(row.rule_version),
    createdAt: row.created_at,
    cursorCreatedAt: row.cursor_created_at,
  }));
}

export interface GamificationSettingsRow {
  leaderboardVisible: boolean;
  showAchievements: boolean;
}

export async function findUserGamificationSettings(
  database: DatabaseExecutor,
  userId: string,
): Promise<GamificationSettingsRow> {
  const result = await sql<{
    leaderboard_visible: boolean;
    show_achievements: boolean;
  }>`
    select leaderboard_visible, show_achievements
    from user_gamification_settings
    where user_id = ${userId}::uuid
  `.execute(database);
  const row = result.rows[0];
  return {
    leaderboardVisible: row?.leaderboard_visible === true,
    showAchievements: row?.show_achievements === true,
  };
}

export async function upsertUserGamificationSettings(
  database: DatabaseExecutor,
  userId: string,
  settings: GamificationSettingsRow,
): Promise<GamificationSettingsRow> {
  await sql`
    insert into user_gamification_settings
      (user_id, leaderboard_visible, show_achievements)
    values (
      ${userId}::uuid,
      ${settings.leaderboardVisible},
      ${settings.showAchievements}
    )
    on conflict (user_id) do update set
      leaderboard_visible = excluded.leaderboard_visible,
      show_achievements = excluded.show_achievements,
      updated_at = current_timestamp
  `.execute(database);
  return settings;
}

export interface LeaderboardTotalRow {
  userId: string;
  points: number;
  rank: number;
}

async function visibleRankQuery(
  database: DatabaseExecutor,
  kind: "week" | "month" | "all_time",
  key: string,
  options: { cursor?: { points: number; userId: string }; limit: number },
): Promise<LeaderboardTotalRow[]> {
  const cursor = options.cursor;
  const result = await sql<{
    user_id: string;
    points: number;
    rank: number;
  }>`
    with ranked as (
      select
        t.user_id,
        t.points,
        row_number() over (order by t.points desc, t.user_id asc)::int as rank
      from points_leaderboard_totals t
      join user_gamification_settings s on s.user_id = t.user_id
      where t.period_kind = ${kind}
        and t.period_key = ${key}
        and s.leaderboard_visible = true
    )
    select user_id, points, rank
    from ranked
    ${
      cursor
        ? sql`where points < ${cursor.points}::bigint
            or (points = ${cursor.points}::bigint
              and user_id > ${cursor.userId}::uuid)`
        : sql``
    }
    order by points desc, user_id asc
    limit ${options.limit}
  `.execute(database);

  return result.rows.map((row) => ({
    userId: row.user_id,
    points: Number(row.points),
    rank: Number(row.rank),
  }));
}

export async function listLeaderboardPage(
  database: DatabaseExecutor,
  kind: "week" | "month" | "all_time",
  key: string,
  options: { cursor?: { points: number; userId: string }; limit: number },
): Promise<LeaderboardTotalRow[]> {
  return await visibleRankQuery(database, kind, key, options);
}

export async function findOwnRank(
  database: DatabaseExecutor,
  kind: "week" | "month" | "all_time",
  key: string,
  userId: string,
): Promise<{ rank: number; points: number } | null> {
  const result = await sql<{ rank: number; points: number }>`
    with own as (
      select t.points
      from points_leaderboard_totals t
      join user_gamification_settings s on s.user_id = t.user_id
      where t.period_kind = ${kind}
        and t.period_key = ${key}
        and t.user_id = ${userId}::uuid
        and s.leaderboard_visible = true
    )
    select
      (count(t.user_id) + 1)::int as rank,
      own.points
    from own
    left join points_leaderboard_totals t
      on t.period_kind = ${kind}
        and t.period_key = ${key}
        and exists (
          select 1 from user_gamification_settings s
          where s.user_id = t.user_id and s.leaderboard_visible = true
        )
        and (
          t.points > own.points
          or (t.points = own.points and t.user_id < ${userId}::uuid)
        )
    group by own.points
  `.execute(database);
  const row = result.rows[0];
  return row ? { rank: Number(row.rank), points: Number(row.points) } : null;
}

export async function findNeighbour(
  database: DatabaseExecutor,
  kind: "week" | "month" | "all_time",
  key: string,
  options: {
    points: number;
    userId: string;
    direction: "above" | "below";
  },
): Promise<LeaderboardTotalRow | null> {
  const above = options.direction === "above";
  const result = await sql<{
    user_id: string;
    points: number;
    rank: number;
  }>`
    with ranked as (
      select
        t.user_id,
        t.points,
        row_number() over (order by t.points desc, t.user_id asc)::int as rank
      from points_leaderboard_totals t
      join user_gamification_settings s on s.user_id = t.user_id
      where t.period_kind = ${kind}
        and t.period_key = ${key}
        and s.leaderboard_visible = true
    )
    select user_id, points, rank
    from ranked
    where ${
      above
        ? sql`(points > ${options.points}::bigint
            or (points = ${options.points}::bigint and user_id < ${options.userId}::uuid))`
        : sql`(points < ${options.points}::bigint
            or (points = ${options.points}::bigint and user_id > ${options.userId}::uuid))`
    }
    order by ${
      above ? sql`points asc, user_id desc` : sql`points desc, user_id asc`
    }
    limit 1
  `.execute(database);
  const row = result.rows[0];
  return row
    ? {
        userId: row.user_id,
        points: Number(row.points),
        rank: Number(row.rank),
      }
    : null;
}

export async function listPeriodWinners(
  database: DatabaseExecutor,
  kind: "week" | "month",
  key: string,
  limit: number,
): Promise<LeaderboardTotalRow[]> {
  if (limit <= 0) return [];
  const result = await sql<{ user_id: string; points: number; rank: number }>`
    with ranked as (
      select
        t.user_id,
        t.points,
        row_number() over (order by t.points desc, t.user_id asc)::int as rank
      from points_leaderboard_totals t
      join user_gamification_settings s on s.user_id = t.user_id
      where t.period_kind = ${kind}
        and t.period_key = ${key}
        and t.points > 0
        and s.leaderboard_visible = true
    )
    select user_id, points, rank
    from ranked
    order by rank
    limit ${limit}
  `.execute(database);
  return result.rows.map((row) => ({
    userId: row.user_id,
    points: Number(row.points),
    rank: Number(row.rank),
  }));
}

/**
 * Rebuilds both derived read models from the authoritative ledger. Ledger
 * rows are never touched.
 */
export async function rebuildPointsReadModels(
  transaction: Transaction<Database>,
): Promise<void> {
  // Same lock order as the award paths: advisory lock first, then the
  // derived row locks.
  await lockPointsWrites(transaction);
  await sql`delete from points_daily_totals`.execute(transaction);
  await sql`
    insert into points_daily_totals (user_id, activity_date, points)
    select user_id, activity_date, sum(points)::bigint
    from points_ledger
    group by user_id, activity_date
  `.execute(transaction);

  await sql`delete from points_leaderboard_totals`.execute(transaction);
  await sql`
    insert into points_leaderboard_totals
      (period_kind, period_key, user_id, points)
    select 'week', to_char(date_trunc('week', activity_date), 'YYYY-MM-DD'),
           user_id, sum(points)::bigint
    from points_ledger
    group by date_trunc('week', activity_date), user_id

    union all

    select 'month', to_char(date_trunc('month', activity_date), 'YYYY-MM-DD'),
           user_id, sum(points)::bigint
    from points_ledger
    group by date_trunc('month', activity_date), user_id

    union all

    select 'all_time', 'all', user_id, sum(points)::bigint
    from points_ledger
    group by user_id
  `.execute(transaction);
}

/** Convenience for tests and admin screens. */
export function currentPeriodLabels(today: string): {
  week: string;
  month: string;
} {
  return { week: weekStart(today), month: monthStart(today) };
}

export type { GamificationStreakMilestone };
export type PointsTransaction = Transaction<Database>;
export type PointsDatabase = Kysely<Database>;
