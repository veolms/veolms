import type { Generated } from "kysely";
import type { Json } from "./json.schema.ts";

/**
 * Versioned points rules. At most one row is `active` at a time; a rule
 * change retires the current row and activates a new one, so every ledger
 * entry keeps the rules it was earned under.
 */
export interface PointsRuleVersionTable {
  id: Generated<string>;
  version: number;
  status: "draft" | "active" | "retired";
  /** Validated by `gamificationPointsRulesSchema` before it is written. */
  rules: Json;
  effective_from: Generated<Date>;
  effective_to: Date | null;
  created_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * The append-only points ledger. It is the authoritative record of every
 * point ever earned, adjusted or granted; balances and leaderboards are
 * derived from it.
 */
export interface PointsLedgerTable {
  id: Generated<string>;
  user_id: string;
  points: number;
  category:
    | "DAILY_LEARNING"
    | "EXTRA_STUDY"
    | "QUIZ_PARTICIPATION"
    | "QUIZ_ACCURACY"
    | "STREAK_REWARD"
    | "ACHIEVEMENT_REWARD"
    | "ADMIN_ADJUSTMENT";
  entry_kind: Generated<"award" | "adjustment">;
  reason: string;
  source_type: string | null;
  source_id: string | null;
  /** The learner's local calendar day the points belong to. */
  activity_date: Date;
  time_zone: string;
  rule_version_id: string | null;
  /** Unique: the same qualifying event can never be written twice. */
  dedupe_key: string;
  /** For corrections: the entry this one corrects. */
  adjustment_of_id: string | null;
  metadata: Generated<Json>;
  created_by: string | null;
  created_at: Generated<Date>;
}

/** Per-user, per-day total, derived from the ledger and safe to rebuild. */
export interface PointsDailyTotalTable {
  user_id: string;
  activity_date: Date;
  points: Generated<number>;
  updated_at: Generated<Date>;
}

/** Derived ranking totals, one row per period and learner. */
export interface PointsLeaderboardTotalTable {
  period_kind: "week" | "month" | "all_time";
  /** Week start, month start, or `all`. */
  period_key: string;
  user_id: string;
  points: Generated<number>;
  updated_at: Generated<Date>;
}

/** The catalogue of badges. Definitions are managed by admins. */
export interface AchievementDefinitionTable {
  id: Generated<string>;
  key: string;
  family: string;
  name: string;
  description: string;
  award_mode: "once" | "per_period" | "manual";
  is_permanent: boolean;
  is_stackable: boolean;
  /** Eligibility rules; `{ "status": "pending_approval" }` until approved. */
  criteria: Generated<Json>;
  is_active: Generated<boolean>;
  is_public: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/**
 * One badge a learner owns. Stackable badges have one row per period, so a
 * learner who wins five months has five rows rather than a counter.
 */
export interface UserAchievementAwardTable {
  id: Generated<string>;
  user_id: string;
  achievement_id: string;
  /** Unique per user, badge and period; retries cannot duplicate it. */
  award_key: string;
  award_period_start: Date | null;
  award_period_end: Date | null;
  awarded_at: Generated<Date>;
  /** Null for permanent badges; expired rows stay for history. */
  expires_at: Date | null;
  evidence: Generated<Json>;
  metadata: Generated<Json>;
  /** Set when an admin granted it by hand, not when the worker did. */
  awarded_by: string | null;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** One row per finalized period, so winners are never awarded twice. */
export interface GamificationPeriodFinalizationTable {
  period_kind: "week" | "month";
  period_key: string;
  finalized_at: Generated<Date>;
  winner_count: number;
  rule_version_id: string | null;
}

/**
 * Leaderboard privacy, deliberately separate from `progress_shared`: a
 * learner who shares their learning history has not agreed to be ranked.
 * Both default off.
 */
export interface UserGamificationSettingsTable {
  user_id: string;
  leaderboard_visible: Generated<boolean>;
  show_achievements: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Who changed a points rule or badge, and what they changed. */
export interface GamificationAuditEventTable {
  id: Generated<string>;
  actor_user_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  details: Generated<Json>;
  ip_address: string | null;
  user_agent: string | null;
  created_at: Generated<Date>;
}
