import type { Database, Json } from "@veolms/database";
import type { Kysely } from "kysely";

import { localDateInZone, type Clock } from "../../../lib/clock.ts";
import { AppError } from "../../../lib/errors.ts";
import type { LearningRewardSource } from "../../learning-progress/index.ts";

import { recordGamificationAudit } from "../gamification-audit.repository.ts";
import * as repository from "./achievement.repository.ts";
import {
  addDays,
  previousPeriod,
  weeklyAwardExpiry,
} from "../points/points-rules.ts";
import type { PointsRulesService } from "../points/points-rules.service.ts";
import * as pointsRepository from "../points/points.repository.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function positiveInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : null;
}

/**
 * The public shape of one award. The row's owner is deliberately omitted:
 * a badge list is served for the signed-in learner or a public profile, and
 * neither needs (or should receive) a user id.
 */
function presentAward(award: repository.AwardRow) {
  return {
    id: award.id,
    achievementKey: award.achievementKey,
    family: award.family,
    name: award.name,
    description: award.description,
    awardedAt: award.awardedAt,
    expiresAt: award.expiresAt,
    periodStart: award.periodStart,
    periodEnd: award.periodEnd,
    metadata: award.metadata,
  };
}

/**
 * Achievements are individual award rows, never a boolean on the user. A
 * stackable badge (Monthly Champion) gets one row per period, so the API can
 * show "Monthly Champion × 5" and keep the whole history.
 */
export function createAchievementService({
  database,
  clock,
  learning,
  rules,
}: {
  database: Kysely<Database>;
  clock: Clock;
  learning: LearningRewardSource;
  rules: PointsRulesService;
}) {
  async function catalog(options: {
    activeOnly: boolean;
    publicOnly: boolean;
  }) {
    const definitions = await repository.listAchievementDefinitions(
      database,
      options,
    );
    return definitions.map((definition) => ({
      id: definition.id,
      key: definition.key,
      family: definition.family,
      name: definition.name,
      description: definition.description,
      awardMode: definition.awardMode,
      isPermanent: definition.isPermanent,
      isStackable: definition.isStackable,
      isActive: definition.isActive,
      isPublic: definition.isPublic,
    }));
  }

  async function userAwards(userId: string) {
    const awards = await repository.listAwardsForUser(database, userId);
    const now = clock.now();
    const active = awards.filter(
      (award) => award.expiresAt === null || new Date(award.expiresAt) > now,
    );
    const counts = new Map<string, { name: string; count: number }>();
    for (const award of awards) {
      const current = counts.get(award.achievementKey);
      counts.set(award.achievementKey, {
        name: award.name,
        count: (current?.count ?? 0) + 1,
      });
    }
    return {
      active: active.map(presentAward),
      history: awards.map(presentAward),
      counts: [...counts.entries()].map(([achievementKey, value]) => ({
        achievementKey,
        name: value.name,
        count: value.count,
      })),
    };
  }

  async function badgesForUsers(userIds: readonly string[]) {
    const awards = await repository.listActiveAwardsForUsers(
      database,
      userIds,
      clock.now(),
    );
    const byUser = new Map<string, { key: string; name: string }[]>();
    for (const award of awards) {
      const list = byUser.get(award.userId) ?? [];
      list.push({ key: award.achievementKey, name: award.name });
      byUser.set(award.userId, list);
    }
    return byUser;
  }

  async function updateDefinition(options: {
    actorId: string;
    key: string;
    patch: {
      name?: string;
      description?: string;
      criteria?: Json;
      isActive?: boolean;
      isPublic?: boolean;
    };
    ipAddress?: string | null;
    userAgent?: string | null;
  }) {
    // The definition update and its audit row share one transaction.
    return await database.transaction().execute(async (transaction) => {
      const definition = await repository.updateAchievementDefinition(
        transaction,
        options.key,
        options.patch,
      );
      if (!definition) {
        throw new AppError(
          404,
          "ACHIEVEMENT_NOT_FOUND",
          "That achievement does not exist.",
        );
      }
      await recordGamificationAudit(transaction, {
        actorUserId: options.actorId,
        action: "gamification.achievement.update",
        targetType: "achievement",
        targetId: options.key,
        details: options.patch as Json,
        ipAddress: options.ipAddress,
        userAgent: options.userAgent,
      });
      return definition;
    });
  }

  async function grant(options: {
    actorId: string;
    userId: string;
    achievementKey: string;
    periodStart?: string;
    periodEnd?: string;
    expiresAt?: string;
    evidence?: Json;
    idempotencyKey: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }) {
    // Definition checks, the award and its audit row share one transaction.
    return await database.transaction().execute(async (transaction) => {
      const definition = await repository.findAchievementDefinitionByKey(
        transaction,
        options.achievementKey,
      );
      if (!definition) {
        throw new AppError(
          404,
          "ACHIEVEMENT_NOT_FOUND",
          "That achievement does not exist.",
        );
      }
      if (!definition.isActive) {
        throw new AppError(
          409,
          "ACHIEVEMENT_INACTIVE",
          "That achievement is not active yet.",
        );
      }
      if (!definition.isPermanent && !options.expiresAt) {
        throw new AppError(
          400,
          "ACHIEVEMENT_EXPIRY_REQUIRED",
          "A temporary achievement needs an expiry.",
        );
      }

      // A "once" achievement has one award per user regardless of the
      // idempotency key; the unique award key is the guarantee.
      const awardKey =
        definition.awardMode === "once"
          ? `${definition.key}:${options.userId}`
          : `manual:${definition.key}:${options.userId}:${options.idempotencyKey}`;
      const awarded = await repository.insertAchievementAward(transaction, {
        userId: options.userId,
        achievementId: definition.id,
        awardKey,
        periodStart: options.periodStart ?? null,
        periodEnd: options.periodEnd ?? null,
        expiresAt: options.expiresAt ? new Date(options.expiresAt) : null,
        evidence: options.evidence ?? {},
        metadata: { grantedByAdmin: true },
        awardedBy: options.actorId,
      });

      await recordGamificationAudit(transaction, {
        actorUserId: options.actorId,
        action: "gamification.achievement.grant",
        targetType: "user",
        targetId: options.userId,
        details: {
          achievementKey: definition.key,
          periodStart: options.periodStart ?? null,
          periodEnd: options.periodEnd ?? null,
          expiresAt: options.expiresAt ?? null,
          idempotencyKey: options.idempotencyKey,
          awarded: awarded !== null,
        },
        ipAddress: options.ipAddress,
        userAgent: options.userAgent,
      });

      return { awarded: awarded !== null };
    });
  }

  /**
   * Finalizes complete weeks and months. A finalization row is inserted
   * first, in the same transaction as the badges; a duplicate worker gets
   * nothing from the insert and awards nothing.
   */
  async function finalizePeriods(options: { maxLookback: number }) {
    const active = await rules.getActive();
    if (!active) return { finalized: 0, awards: 0 };
    const today = localDateInZone(clock.now(), "UTC");
    let finalized = 0;
    let awards = 0;

    for (const periodKind of ["week", "month"] as const) {
      const winnerCount =
        periodKind === "week"
          ? active.rules.leaderboard.weeklyWinnerCount
          : active.rules.leaderboard.monthlyWinnerCount;
      if (winnerCount <= 0) continue;

      const definitionKey =
        periodKind === "week" ? "weekly_elite" : "monthly_champion";
      const definition = await repository.findAchievementDefinitionByKey(
        database,
        definitionKey,
      );
      if (!definition || !definition.isActive) continue;

      let cursorDate = today;
      for (let index = 0; index < options.maxLookback; index += 1) {
        const period = previousPeriod(
          periodKind,
          cursorDate,
          active.rules.leaderboard.finalizeGraceHours,
        );
        if (!period) break;
        cursorDate = period.start;

        if (clock.now() < period.graceEndsAt) continue;

        const already = await repository.isPeriodFinalized(
          database,
          periodKind,
          period.key,
        );
        if (already) continue;

        const winners = await pointsRepository.listPeriodWinners(
          database,
          periodKind,
          period.key,
          winnerCount,
        );
        if (winners.length === 0) continue;

        await database.transaction().execute(async (transaction) => {
          const inserted = await repository.insertPeriodFinalization(
            transaction,
            {
              periodKind,
              periodKey: period.key,
              winnerCount,
              ruleVersionId: active.id,
            },
          );
          if (!inserted) return;
          finalized += 1;
          for (const winner of winners) {
            const awardId = await repository.insertAchievementAward(
              transaction,
              {
                userId: winner.userId,
                achievementId: definition.id,
                awardKey: `${definition.key}:${period.key}:${winner.userId}`,
                periodStart: period.start,
                periodEnd: period.end,
                expiresAt:
                  periodKind === "week"
                    ? weeklyAwardExpiry(period.key, clock.now())
                    : null,
                evidence: {
                  periodKind,
                  periodKey: period.key,
                  rank: winner.rank,
                  points: winner.points,
                },
                metadata: { source: "period_finalization" },
                awardedBy: null,
              },
            );
            if (awardId) awards += 1;
          }
        });
      }
    }

    return { finalized, awards };
  }

  /**
   * Evaluates the opt-in consistency achievements for one learner. Their
   * definitions ship inactive with `{"status":"pending_approval"}`; this
   * only runs once an admin has approved and activated a definition.
   */
  async function evaluateForUser(userId: string) {
    const definitions = await repository.listAchievementDefinitions(database, {
      activeOnly: true,
      publicOnly: false,
    });
    const awarded: string[] = [];

    for (const definition of definitions) {
      const criteria = definition.criteria;
      if (!isRecord(criteria) || criteria["status"] === "pending_approval") {
        continue;
      }
      if (criteria["type"] === "qualified_days") {
        const requiredDays = positiveInteger(criteria["requiredDays"]);
        if (requiredDays === null) continue;
        const windowDays = positiveInteger(criteria["windowDays"]);
        const sinceDate =
          windowDays === null
            ? undefined
            : new Date(clock.now().getTime() - windowDays * 24 * 60 * 60 * 1000)
                .toISOString()
                .slice(0, 10);
        const qualifiedDays = await learning.countQualifiedDays(
          userId,
          sinceDate,
        );
        if (qualifiedDays < requiredDays) continue;
        const awardId = await repository.insertAchievementAward(database, {
          userId,
          achievementId: definition.id,
          awardKey: `${definition.key}:${userId}`,
          periodStart: null,
          periodEnd: null,
          expiresAt: null,
          evidence: { qualifiedDays, requiredDays, windowDays },
          metadata: { source: "criteria_evaluation" },
          awardedBy: null,
        });
        if (awardId) awarded.push(definition.key);
      } else if (criteria["type"] === "streak_days") {
        const requiredDays = positiveInteger(criteria["requiredDays"]);
        if (requiredDays === null) continue;
        const bestStreak = await learning.getBestStreak(userId);
        if (bestStreak < requiredDays) continue;
        const awardId = await repository.insertAchievementAward(database, {
          userId,
          achievementId: definition.id,
          awardKey: `${definition.key}:${userId}`,
          periodStart: null,
          periodEnd: null,
          expiresAt: null,
          evidence: { bestStreak, requiredDays },
          metadata: { source: "criteria_evaluation" },
          awardedBy: null,
        });
        if (awardId) awarded.push(definition.key);
      }
    }

    return awarded;
  }

  async function evaluateRecent(options: {
    sinceDate: string;
    pageSize?: number;
  }) {
    const definitions = await repository.listAchievementDefinitions(database, {
      activeOnly: true,
      publicOnly: false,
    });
    const hasCriteria = definitions.some((definition) => {
      const criteria = definition.criteria;
      return (
        isRecord(criteria) &&
        criteria["status"] !== "pending_approval" &&
        (criteria["type"] === "qualified_days" ||
          criteria["type"] === "streak_days")
      );
    });
    if (!hasCriteria) return { users: 0, awards: 0 };

    const pageSize = options.pageSize ?? 500;
    const seen = new Set<string>();
    let cursor: { activityDate: string; userId: string } | undefined;
    let awards = 0;
    for (;;) {
      const rows = await learning.listActivityDays({
        fromDate: options.sinceDate,
        // One local day past UTC today: a learner ahead of UTC can already
        // be on tomorrow's date. Dedupe keys make the overlap free.
        toDate: addDays(localDateInZone(clock.now(), "UTC"), 1),
        cursor,
        limit: pageSize,
      });
      for (const row of rows) {
        if (seen.has(row.userId)) continue;
        seen.add(row.userId);
        awards += (await evaluateForUser(row.userId)).length;
      }
      if (rows.length < pageSize) break;
      const last = rows.at(-1)!;
      cursor = { activityDate: last.activityDate, userId: last.userId };
    }
    return { users: seen.size, awards };
  }

  async function awardHistory(options: {
    userId?: string;
    achievementKey?: string;
    limit: number;
    offset: number;
  }) {
    const { awards, total } = await repository.listAwardHistory(database, {
      userId: options.userId,
      achievementKey: options.achievementKey,
      limit: options.limit,
      offset: options.offset,
    });
    return {
      awards: awards.map((award) => ({
        id: award.id,
        userId: award.user_id,
        achievementKey: award.achievement_key,
        name: award.name,
        awardedAt: award.awarded_at,
        expiresAt: award.expires_at,
        periodStart: award.period_start,
        periodEnd: award.period_end,
      })),
      total,
    };
  }

  return {
    catalog,
    userAwards,
    badgesForUsers,
    updateDefinition,
    grant,
    finalizePeriods,
    evaluateForUser,
    evaluateRecent,
    awardHistory,
  };
}

export type AchievementService = ReturnType<typeof createAchievementService>;
