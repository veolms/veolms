import type { Database, Json } from "@veolms/database";
import type {
  GamificationAdminAdjustmentRequest,
  GamificationAdminGrantAchievementRequest,
  GamificationLeaderboardPeriod,
  GamificationPointCategory,
  GamificationPointsRules,
  GamificationSettings,
} from "@veolms/contracts";
import type { Kysely } from "kysely";

import { localDateInZone, type Clock } from "../../lib/clock.ts";
import { createUserCardService } from "../auth/index.ts";
import { createLearningRewardSource } from "../learning-progress/index.ts";
import { createQuizRewardSource } from "../quizzes/index.ts";

import { createAchievementService } from "./achievements/achievement.service.ts";
import { createLeaderboardService } from "./leaderboard/leaderboard.service.ts";
import { createPointsRulesService } from "./points/points-rules.service.ts";
import { createPointsService } from "./points/points.service.ts";
import { recordGamificationAudit } from "./gamification-audit.repository.ts";

export interface GamificationActor {
  id: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/**
 * The module's public use cases. Routes and the worker depend on this, not
 * on the engines' repositories.
 */
export function createGamificationService({
  database,
  clock,
}: {
  database: Kysely<Database>;
  clock: Clock;
}) {
  const learning = createLearningRewardSource({ database });
  const quizzes = createQuizRewardSource({ database });
  const users = createUserCardService({ database });
  const rules = createPointsRulesService({ database });
  const points = createPointsService({
    database,
    clock,
    learning,
    quizzes,
    rules,
  });
  const achievements = createAchievementService({
    database,
    clock,
    learning,
    rules,
  });
  const leaderboard = createLeaderboardService({
    database,
    clock,
    learning,
    achievements,
    points,
    users,
  });

  async function pointsSummary(userId: string) {
    return await points.summary(userId);
  }

  async function pointsHistory(
    userId: string,
    options: {
      category?: GamificationPointCategory;
      from?: string;
      to?: string;
      cursor?: string;
      limit: number;
    },
  ) {
    return await points.history(userId, options);
  }

  async function settings(userId: string) {
    return await points.getSettings(userId);
  }

  async function updateSettings(userId: string, next: GamificationSettings) {
    return await points.updateSettings(userId, next);
  }

  async function leaderboardPage(
    viewerId: string,
    options: {
      period: GamificationLeaderboardPeriod;
      cursor?: string;
      limit: number;
    },
  ) {
    return await leaderboard.get({ viewerId, ...options });
  }

  async function myAchievements(userId: string) {
    return await achievements.userAwards(userId);
  }

  async function publicAchievementCatalog() {
    return {
      achievements: await achievements.catalog({
        activeOnly: true,
        publicOnly: true,
      }),
    };
  }

  async function publicProfileByUsername(username: string) {
    const card = await users.findByUsername(username);
    if (!card) return null;
    return await leaderboard.getPublicProfile(card.id);
  }

  async function publicProfileByUserId(userId: string) {
    return await leaderboard.getPublicProfile(userId);
  }

  /* ------------------------- administration ------------------------- */

  async function listRuleVersions() {
    const versions = await rules.listVersions();
    const active = versions.find((version) => version.status === "active");
    return { versions, activeVersionId: active?.id ?? null };
  }

  async function createRuleVersion(
    actor: GamificationActor,
    request: {
      rules: GamificationPointsRules;
      effectiveFrom?: string;
      activate: boolean;
    },
  ) {
    const effectiveFrom = request.effectiveFrom
      ? new Date(request.effectiveFrom)
      : clock.now();
    // The version write and its audit row share one transaction.
    return await database.transaction().execute(async (transaction) => {
      const version = await rules.createVersion(
        {
          rules: request.rules,
          effectiveFrom,
          activate: request.activate,
          createdBy: actor.id,
        },
        transaction,
      );
      await recordGamificationAudit(transaction, {
        actorUserId: actor.id,
        action: "gamification.rules.create",
        targetType: "points_rule_version",
        targetId: version.id,
        details: {
          version: version.version,
          activate: request.activate,
          effectiveFrom: version.effectiveFrom,
        },
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
      });
      return version;
    });
  }

  async function activateRuleVersion(
    actor: GamificationActor,
    id: string,
    options: { effectiveFrom?: string },
  ) {
    const effectiveFrom = options.effectiveFrom
      ? new Date(options.effectiveFrom)
      : clock.now();
    // The version write and its audit row share one transaction.
    return await database.transaction().execute(async (transaction) => {
      const version = await rules.activateVersion(
        {
          id,
          effectiveFrom,
          actorId: actor.id,
        },
        transaction,
      );
      await recordGamificationAudit(transaction, {
        actorUserId: actor.id,
        action: "gamification.rules.activate",
        targetType: "points_rule_version",
        targetId: version.id,
        details: { version: version.version },
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
      });
      return version;
    });
  }

  async function listAchievementDefinitions() {
    return {
      achievements: await achievements.catalog({
        activeOnly: false,
        publicOnly: false,
      }),
    };
  }

  async function updateAchievementDefinition(
    actor: GamificationActor,
    key: string,
    patch: {
      name?: string;
      description?: string;
      criteria?: Record<string, unknown>;
      isActive?: boolean;
      isPublic?: boolean;
    },
  ) {
    return await achievements.updateDefinition({
      actorId: actor.id,
      key,
      patch: {
        ...patch,
        criteria: patch.criteria as Json | undefined,
      },
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });
  }

  async function grantAchievement(
    actor: GamificationActor,
    request: GamificationAdminGrantAchievementRequest,
  ) {
    return await achievements.grant({
      actorId: actor.id,
      userId: request.userId,
      achievementKey: request.achievementKey,
      periodStart: request.periodStart,
      periodEnd: request.periodEnd,
      expiresAt: request.expiresAt,
      evidence: request.evidence as Json | undefined,
      idempotencyKey: request.idempotencyKey,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });
  }

  async function awardHistory(options: {
    userId?: string;
    achievementKey?: string;
    limit: number;
    offset: number;
  }) {
    return await achievements.awardHistory(options);
  }

  async function adjustPoints(
    actor: GamificationActor,
    request: GamificationAdminAdjustmentRequest,
  ) {
    const result = await points.writeAdjustment({
      actorId: actor.id,
      userId: request.userId,
      points: request.points,
      reason: request.reason,
      activityDate: request.activityDate,
      timeZone: request.timeZone,
      idempotencyKey: request.idempotencyKey,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });
    return { awarded: result !== null, ledgerEntryId: result?.id ?? null };
  }

  async function rebuild(actor: GamificationActor) {
    await points.rebuildReadModels({
      actorId: actor.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });
    return { rebuilt: true };
  }

  /**
   * One full cycle. The worker and the admin "process now" button call this
   * same function, so a manual run and a scheduled run cannot diverge.
   */
  async function runCycle(options: {
    lookbackDays: number;
    finalizeLookback: number;
  }) {
    const processed = await points.processRecent({
      lookbackDays: options.lookbackDays,
    });

    const since = new Date(
      clock.now().getTime() - options.lookbackDays * 24 * 60 * 60 * 1000,
    )
      .toISOString()
      .slice(0, 10);
    const evaluated = await achievements.evaluateRecent({ sinceDate: since });
    const finalized = await achievements.finalizePeriods({
      maxLookback: options.finalizeLookback,
    });

    return {
      ...processed,
      users: evaluated.users,
      awards: evaluated.awards + finalized.awards,
      finalized: finalized.finalized,
    };
  }

  async function processNow(actor: GamificationActor) {
    const result = await runCycle({
      lookbackDays: 14,
      finalizeLookback: 12,
    });
    await recordGamificationAudit(database, {
      actorUserId: actor.id,
      action: "gamification.process",
      details: { ...result },
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });
    return result;
  }

  /** For the public profile page's own local-day display. */
  function localToday(userId: string) {
    return learning
      .findTimeZone(userId)
      .then((zone) => localDateInZone(clock.now(), zone));
  }

  return {
    pointsSummary,
    pointsHistory,
    settings,
    updateSettings,
    leaderboardPage,
    myAchievements,
    publicAchievementCatalog,
    publicProfileByUsername,
    publicProfileByUserId,
    localToday,
    admin: {
      listRuleVersions,
      createRuleVersion,
      activateRuleVersion,
      listAchievementDefinitions,
      updateAchievementDefinition,
      grantAchievement,
      awardHistory,
      adjustPoints,
      rebuild,
      processNow,
    },
    runCycle,
  };
}

export type GamificationService = ReturnType<typeof createGamificationService>;
