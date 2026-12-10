import type {
  GamificationAchievementKeyParams,
  GamificationAdminAdjustmentRequest,
  GamificationAdminAwardQuery,
  GamificationAdminGrantAchievementRequest,
  GamificationAdminUpdateAchievementRequest,
  GamificationCreateRuleVersionRequest,
  GamificationLeaderboardQuery,
  GamificationPointsHistoryQuery,
  GamificationPublicProfileParams,
  GamificationRuleVersionParams,
  GamificationUpdateSettingsRequest,
} from "@veolms/contracts";
import type { FastifyRequest } from "fastify";

import { AppError } from "../../lib/errors.ts";

import type {
  GamificationActor,
  GamificationService,
} from "./gamification.service.ts";

function actorOf(request: FastifyRequest): GamificationActor {
  return {
    id: request.user!.id,
    ipAddress: request.ip,
    userAgent:
      typeof request.headers["user-agent"] === "string"
        ? request.headers["user-agent"]
        : null,
  };
}

export function createGamificationController({
  service,
}: {
  service: GamificationService;
}) {
  async function pointsSummary(request: FastifyRequest) {
    return await service.pointsSummary(request.user!.id);
  }

  async function pointsHistory(
    request: FastifyRequest<{ Querystring: GamificationPointsHistoryQuery }>,
  ) {
    return await service.pointsHistory(request.user!.id, request.query);
  }

  async function leaderboard(
    request: FastifyRequest<{ Querystring: GamificationLeaderboardQuery }>,
  ) {
    return await service.leaderboardPage(request.user!.id, request.query);
  }

  async function achievements(request: FastifyRequest) {
    return await service.myAchievements(request.user!.id);
  }

  async function achievementCatalog() {
    return await service.publicAchievementCatalog();
  }

  async function getSettings(request: FastifyRequest) {
    return await service.settings(request.user!.id);
  }

  async function updateSettings(
    request: FastifyRequest<{ Body: GamificationUpdateSettingsRequest }>,
  ) {
    return await service.updateSettings(request.user!.id, request.body);
  }

  async function publicProfile(
    request: FastifyRequest<{ Params: GamificationPublicProfileParams }>,
  ) {
    const profile = await service.publicProfileByUsername(
      request.params.username,
    );
    if (!profile) {
      throw new AppError(
        404,
        "GAMIFICATION_PROFILE_NOT_FOUND",
        "This profile isn't available.",
      );
    }
    return profile;
  }

  /* ------------------------- administration ------------------------- */

  async function listRuleVersions() {
    return await service.admin.listRuleVersions();
  }

  async function createRuleVersion(
    request: FastifyRequest<{ Body: GamificationCreateRuleVersionRequest }>,
  ) {
    return await service.admin.createRuleVersion(
      actorOf(request),
      request.body,
    );
  }

  async function activateRuleVersion(
    request: FastifyRequest<{
      Params: GamificationRuleVersionParams;
      Body: { effectiveFrom?: string };
    }>,
  ) {
    return await service.admin.activateRuleVersion(
      actorOf(request),
      request.params.id,
      request.body,
    );
  }

  async function listAchievementDefinitions() {
    return await service.admin.listAchievementDefinitions();
  }

  async function updateAchievementDefinition(
    request: FastifyRequest<{
      Params: GamificationAchievementKeyParams;
      Body: GamificationAdminUpdateAchievementRequest;
    }>,
  ) {
    const definition = await service.admin.updateAchievementDefinition(
      actorOf(request),
      request.params.key,
      request.body,
    );
    return {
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
    };
  }

  async function grantAchievement(
    request: FastifyRequest<{
      Body: GamificationAdminGrantAchievementRequest;
    }>,
  ) {
    return await service.admin.grantAchievement(actorOf(request), request.body);
  }

  async function awardHistory(
    request: FastifyRequest<{ Querystring: GamificationAdminAwardQuery }>,
  ) {
    return await service.admin.awardHistory(request.query);
  }

  async function adjustPoints(
    request: FastifyRequest<{ Body: GamificationAdminAdjustmentRequest }>,
  ) {
    return await service.admin.adjustPoints(actorOf(request), request.body);
  }

  async function rebuild(request: FastifyRequest) {
    return await service.admin.rebuild(actorOf(request));
  }

  async function processNow(request: FastifyRequest) {
    return await service.admin.processNow(actorOf(request));
  }

  return {
    pointsSummary,
    pointsHistory,
    leaderboard,
    achievements,
    achievementCatalog,
    getSettings,
    updateSettings,
    publicProfile,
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
  };
}

export type GamificationController = ReturnType<
  typeof createGamificationController
>;
