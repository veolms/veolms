import { sql } from "kysely";
import type { DatabaseExecutor, Json } from "@veolms/database";

export interface AchievementDefinitionRow {
  id: string;
  key: string;
  family: string;
  name: string;
  description: string;
  awardMode: "once" | "per_period" | "manual";
  isPermanent: boolean;
  isStackable: boolean;
  criteria: unknown;
  isActive: boolean;
  isPublic: boolean;
}

interface RawDefinitionRow {
  id: string;
  key: string;
  family: string;
  name: string;
  description: string;
  award_mode: "once" | "per_period" | "manual";
  is_permanent: boolean;
  is_stackable: boolean;
  criteria: unknown;
  is_active: boolean;
  is_public: boolean;
}

function presentDefinition(row: RawDefinitionRow): AchievementDefinitionRow {
  return {
    id: row.id,
    key: row.key,
    family: row.family,
    name: row.name,
    description: row.description,
    awardMode: row.award_mode,
    isPermanent: row.is_permanent,
    isStackable: row.is_stackable,
    criteria: row.criteria,
    isActive: row.is_active,
    isPublic: row.is_public,
  };
}

export async function listAchievementDefinitions(
  database: DatabaseExecutor,
  options: { activeOnly: boolean; publicOnly: boolean },
): Promise<AchievementDefinitionRow[]> {
  const result = await sql<RawDefinitionRow>`
    select id, key, family, name, description, award_mode, is_permanent,
           is_stackable, criteria, is_active, is_public
    from achievement_definitions
    where true
      ${options.activeOnly ? sql`and is_active = true` : sql``}
      ${options.publicOnly ? sql`and is_public = true` : sql``}
    order by family, key
  `.execute(database);
  return result.rows.map(presentDefinition);
}

export async function findAchievementDefinitionByKey(
  database: DatabaseExecutor,
  key: string,
): Promise<AchievementDefinitionRow | null> {
  const result = await sql<RawDefinitionRow>`
    select id, key, family, name, description, award_mode, is_permanent,
           is_stackable, criteria, is_active, is_public
    from achievement_definitions
    where key = ${key}
  `.execute(database);
  const row = result.rows[0];
  return row ? presentDefinition(row) : null;
}

export async function updateAchievementDefinition(
  database: DatabaseExecutor,
  key: string,
  patch: {
    name?: string;
    description?: string;
    criteria?: Json;
    isActive?: boolean;
    isPublic?: boolean;
  },
): Promise<AchievementDefinitionRow | null> {
  const result = await sql<RawDefinitionRow>`
    update achievement_definitions
    set
      name = coalesce(${patch.name ?? null}, name),
      description = coalesce(${patch.description ?? null}, description),
      criteria = coalesce(${patch.criteria ? JSON.stringify(patch.criteria) : null}::jsonb, criteria),
      is_active = coalesce(${patch.isActive ?? null}, is_active),
      is_public = coalesce(${patch.isPublic ?? null}, is_public),
      updated_at = current_timestamp
    where key = ${key}
    returning id, key, family, name, description, award_mode, is_permanent,
              is_stackable, criteria, is_active, is_public
  `.execute(database);
  const row = result.rows[0];
  return row ? presentDefinition(row) : null;
}

export interface AwardRow {
  id: string;
  userId: string;
  achievementKey: string;
  family: string;
  name: string;
  description: string;
  awardedAt: string;
  expiresAt: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  metadata: Record<string, unknown>;
}

interface RawAwardRow {
  id: string;
  user_id: string;
  achievement_key: string;
  family: string;
  name: string;
  description: string;
  awarded_at: string;
  expires_at: string | null;
  period_start: string | null;
  period_end: string | null;
  metadata: Json;
}

const AWARD_SELECT = sql`
  select
    a.id,
    a.user_id,
    d.key as achievement_key,
    d.family,
    d.name,
    d.description,
    to_char(a.awarded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      as awarded_at,
    case when a.expires_at is null then null else
      to_char(a.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    end as expires_at,
    to_char(a.award_period_start, 'YYYY-MM-DD') as period_start,
    to_char(a.award_period_end, 'YYYY-MM-DD') as period_end,
    a.metadata
  from user_achievement_awards a
  join achievement_definitions d on d.id = a.achievement_id
`;

function presentAward(row: RawAwardRow): AwardRow {
  return {
    id: row.id,
    userId: row.user_id,
    achievementKey: row.achievement_key,
    family: row.family,
    name: row.name,
    description: row.description,
    awardedAt: row.awarded_at,
    expiresAt: row.expires_at,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    metadata:
      typeof row.metadata === "object" &&
      row.metadata !== null &&
      !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : {},
  };
}

export async function listAwardsForUser(
  database: DatabaseExecutor,
  userId: string,
): Promise<AwardRow[]> {
  const result = await sql<RawAwardRow>`
    ${AWARD_SELECT}
    where a.user_id = ${userId}::uuid
    order by a.awarded_at desc, a.id desc
  `.execute(database);
  return result.rows.map(presentAward);
}

export async function listActiveAwardsForUsers(
  database: DatabaseExecutor,
  userIds: readonly string[],
  now: Date,
): Promise<AwardRow[]> {
  if (userIds.length === 0) return [];
  const result = await sql<RawAwardRow>`
    ${AWARD_SELECT}
    where a.user_id in (${sql.join(userIds.map((id) => sql`${id}::uuid`))})
      and (a.expires_at is null or a.expires_at > ${now}::timestamptz)
    order by a.awarded_at desc
  `.execute(database);
  return result.rows.map(presentAward);
}

export async function insertAchievementAward(
  database: DatabaseExecutor,
  award: {
    userId: string;
    achievementId: string;
    awardKey: string;
    periodStart: string | null;
    periodEnd: string | null;
    expiresAt: Date | null;
    evidence: Json;
    metadata: Json;
    awardedBy: string | null;
  },
): Promise<string | null> {
  const result = await sql<{ id: string }>`
    insert into user_achievement_awards
      (user_id, achievement_id, award_key, award_period_start,
       award_period_end, expires_at, evidence, metadata, awarded_by)
    values (
      ${award.userId}::uuid,
      ${award.achievementId}::uuid,
      ${award.awardKey},
      ${award.periodStart}::date,
      ${award.periodEnd}::date,
      ${award.expiresAt}::timestamptz,
      ${JSON.stringify(award.evidence)}::jsonb,
      ${JSON.stringify(award.metadata)}::jsonb,
      ${award.awardedBy}::uuid
    )
    on conflict (award_key) do nothing
    returning id
  `.execute(database);
  return result.rows[0]?.id ?? null;
}

export async function listAwardHistory(
  database: DatabaseExecutor,
  options: {
    userId?: string;
    achievementKey?: string;
    limit: number;
    offset: number;
  },
): Promise<{ awards: RawAwardRow[]; total: number }> {
  const filters = sql`
    where true
      ${options.userId ? sql`and a.user_id = ${options.userId}::uuid` : sql``}
      ${options.achievementKey ? sql`and d.key = ${options.achievementKey}` : sql``}
  `;
  const rows = await sql<RawAwardRow>`
    ${AWARD_SELECT}
    ${filters}
    order by a.awarded_at desc, a.id desc
    limit ${options.limit} offset ${options.offset}
  `.execute(database);
  const total = await sql<{ count: number }>`
    select count(*)::int as count
    from user_achievement_awards a
    join achievement_definitions d on d.id = a.achievement_id
    ${filters}
  `.execute(database);
  return { awards: rows.rows, total: Number(total.rows[0]?.count ?? 0) };
}

export async function insertPeriodFinalization(
  database: DatabaseExecutor,
  options: {
    periodKind: "week" | "month";
    periodKey: string;
    winnerCount: number;
    ruleVersionId: string | null;
  },
): Promise<boolean> {
  const result = await sql<{ period_key: string }>`
    insert into gamification_period_finalizations
      (period_kind, period_key, winner_count, rule_version_id)
    values (
      ${options.periodKind},
      ${options.periodKey},
      ${options.winnerCount},
      ${options.ruleVersionId}::uuid
    )
    on conflict (period_kind, period_key) do nothing
    returning period_key
  `.execute(database);
  return result.rows.length > 0;
}

export async function isPeriodFinalized(
  database: DatabaseExecutor,
  periodKind: "week" | "month",
  periodKey: string,
): Promise<boolean> {
  const result = await sql<{ period_key: string }>`
    select period_key
    from gamification_period_finalizations
    where period_kind = ${periodKind} and period_key = ${periodKey}
  `.execute(database);
  return result.rows.length > 0;
}

export { presentAward as presentAchievementAward };
