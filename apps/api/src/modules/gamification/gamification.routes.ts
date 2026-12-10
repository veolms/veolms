import {
  gamificationAchievementsResponseSchema,
  gamificationAchievementCatalogResponseSchema,
  gamificationLeaderboardQuerySchema,
  gamificationLeaderboardResponseSchema,
  gamificationPointsHistoryQuerySchema,
  gamificationPointsHistoryResponseSchema,
  gamificationPointsSummarySchema,
  gamificationPublicProfileParamsSchema,
  gamificationPublicProfileResponseSchema,
  gamificationSettingsSchema,
  gamificationUpdateSettingsRequestSchema,
} from "@veolms/contracts";

import { errorResponse } from "../../lib/errors.ts";
import { perAccount, perAddress } from "../../lib/rate-limits.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createAuthMiddleware } from "../../middlewares/auth.middleware.ts";
import { createSessionService } from "../auth/index.ts";
import { createGamificationController } from "./gamification.controller.ts";
import { createGamificationService } from "./gamification.service.ts";

/**
 * A learner's own points, badges and place on the leaderboard.
 *
 * Nothing here writes points: the engine awards them from the learning,
 * quiz and streak ledgers. The only learner write is the privacy setting.
 */
const gamificationRoutes: RoutePlugin = async (app, options) => {
  const sessionService = createSessionService({ database: options.database });
  const middleware = createAuthMiddleware(sessionService);
  const requireAuthenticated = [
    middleware.authenticate,
    middleware.requireAuthenticated,
    middleware.requireMfaVerified,
  ];
  const service = createGamificationService({
    database: options.database,
    clock: options.clock,
  });
  const controller = createGamificationController({ service });

  app.get(
    "/gamification/points/summary",
    {
      preHandler: requireAuthenticated,
      config: { rateLimit: perAccount(120, "1 minute") },
      schema: {
        operationId: "getGamificationPointsSummary",
        tags: ["Gamification"],
        summary: "Get the learner's points summary",
        response: {
          200: jsonResponse(
            "Points earned all-time, this week, this month and today.",
            gamificationPointsSummarySchema,
          ),
          401: errorResponse("Authentication required"),
        },
      },
    },
    controller.pointsSummary,
  );

  app.get(
    "/gamification/points/history",
    {
      preHandler: requireAuthenticated,
      config: { rateLimit: perAccount(120, "1 minute") },
      schema: {
        operationId: "getGamificationPointsHistory",
        tags: ["Gamification"],
        summary: "List the learner's points entries",
        querystring: gamificationPointsHistoryQuerySchema,
        response: {
          200: jsonResponse(
            "A page of the learner's ledger entries.",
            gamificationPointsHistoryResponseSchema,
          ),
          400: errorResponse("Invalid cursor or filters"),
          401: errorResponse("Authentication required"),
        },
      },
    },
    controller.pointsHistory,
  );

  app.get(
    "/gamification/leaderboard",
    {
      preHandler: requireAuthenticated,
      config: { rateLimit: perAccount(120, "1 minute") },
      schema: {
        operationId: "getGamificationLeaderboard",
        tags: ["Gamification"],
        summary: "Get a points leaderboard",
        querystring: gamificationLeaderboardQuerySchema,
        response: {
          200: jsonResponse(
            "The requested leaderboard page, with the viewer's own rank.",
            gamificationLeaderboardResponseSchema,
          ),
          400: errorResponse("Invalid cursor"),
          401: errorResponse("Authentication required"),
        },
      },
    },
    controller.leaderboard,
  );

  app.get(
    "/gamification/achievements",
    {
      preHandler: requireAuthenticated,
      config: { rateLimit: perAccount(60, "1 minute") },
      schema: {
        operationId: "getGamificationAchievements",
        tags: ["Gamification"],
        summary: "Get the learner's badges",
        response: {
          200: jsonResponse(
            "Active and past badges, with counts by type.",
            gamificationAchievementsResponseSchema,
          ),
          401: errorResponse("Authentication required"),
        },
      },
    },
    controller.achievements,
  );

  app.get(
    "/gamification/achievements/catalog",
    {
      preHandler: requireAuthenticated,
      config: { rateLimit: perAccount(60, "1 minute") },
      schema: {
        operationId: "getGamificationAchievementCatalog",
        tags: ["Gamification"],
        summary: "List the badges a learner can see",
        response: {
          200: jsonResponse(
            "The public badge catalogue.",
            gamificationAchievementCatalogResponseSchema,
          ),
          401: errorResponse("Authentication required"),
        },
      },
    },
    controller.achievementCatalog,
  );

  app.get(
    "/gamification/settings",
    {
      preHandler: requireAuthenticated,
      config: { rateLimit: perAccount(60, "1 minute") },
      schema: {
        operationId: "getGamificationSettings",
        tags: ["Gamification"],
        summary: "Get the learner's gamification privacy settings",
        response: {
          200: jsonResponse(
            "Whether the learner appears on leaderboards and public profiles.",
            gamificationSettingsSchema,
          ),
          401: errorResponse("Authentication required"),
        },
      },
    },
    controller.getSettings,
  );

  app.put(
    "/gamification/settings",
    {
      preHandler: requireAuthenticated,
      config: { rateLimit: perAccount(30, "1 minute") },
      schema: {
        operationId: "updateGamificationSettings",
        tags: ["Gamification"],
        summary: "Change the learner's gamification privacy settings",
        body: gamificationUpdateSettingsRequestSchema,
        response: {
          200: jsonResponse(
            "The settings now in force.",
            gamificationSettingsSchema,
          ),
          400: errorResponse("Invalid settings"),
          401: errorResponse("Authentication required"),
        },
      },
    },
    controller.updateSettings,
  );

  app.get(
    "/gamification/public/:username",
    {
      // Unauthenticated and keyed by a username: cap per address like the
      // other public profile route.
      config: { rateLimit: perAddress(60, "1 minute") },
      schema: {
        operationId: "getPublicGamificationProfile",
        tags: ["Gamification"],
        summary: "Get a member's public points and badges",
        description:
          "Only members who opted into the leaderboard or public badges are shown.",
        params: gamificationPublicProfileParamsSchema,
        response: {
          200: jsonResponse(
            "The member's public points and badges.",
            gamificationPublicProfileResponseSchema,
          ),
          404: errorResponse("Profile not available"),
        },
      },
    },
    controller.publicProfile,
  );
};

export default gamificationRoutes;
