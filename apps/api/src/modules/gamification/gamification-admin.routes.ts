import {
  gamificationAchievementCatalogResponseSchema,
  gamificationAchievementDefinitionSchema,
  gamificationAchievementKeyParamsSchema,
  gamificationAdminActivateRuleVersionRequestSchema,
  gamificationAdminAdjustmentRequestSchema,
  gamificationAdminAdjustmentResponseSchema,
  gamificationAdminAwardHistoryResponseSchema,
  gamificationAdminAwardQuerySchema,
  gamificationAdminGrantAchievementRequestSchema,
  gamificationAdminGrantResponseSchema,
  gamificationAdminProcessRequestSchema,
  gamificationAdminProcessResponseSchema,
  gamificationAdminRebuildRequestSchema,
  gamificationAdminRebuildResponseSchema,
  gamificationAdminRuleVersionListResponseSchema,
  gamificationAdminUpdateAchievementRequestSchema,
  gamificationCreateRuleVersionRequestSchema,
  gamificationRuleVersionParamsSchema,
  gamificationRuleVersionSchema,
} from "@veolms/contracts";

import { errorResponse } from "../../lib/errors.ts";
import { perAccount } from "../../lib/rate-limits.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createPermissionPreHandlers } from "../authorization/index.ts";
import { createGamificationController } from "./gamification.controller.ts";
import { createGamificationService } from "./gamification.service.ts";

/**
 * Staff management of points rules and badges. Every mutation is validated
 * and written to `gamification_audit_events`.
 */
const gamificationAdminRoutes: RoutePlugin = async (app, options) => {
  const { requires } = createPermissionPreHandlers(options.database);
  const read = requires("gamification.read");
  const manage = requires("gamification.manage");
  const service = createGamificationService({
    database: options.database,
    clock: options.clock,
  });
  const controller = createGamificationController({ service });

  app.get(
    "/gamification/admin/rules",
    {
      preHandler: read,
      config: { rateLimit: perAccount(60, "1 minute") },
      schema: {
        operationId: "listGamificationRuleVersions",
        tags: ["Gamification Admin"],
        summary: "List points rule versions",
        response: {
          200: jsonResponse(
            "Every rule version, newest first.",
            gamificationAdminRuleVersionListResponseSchema,
          ),
          401: errorResponse("Authentication required"),
          403: errorResponse("Permission denied"),
        },
      },
    },
    controller.admin.listRuleVersions,
  );

  app.post(
    "/gamification/admin/rules",
    {
      preHandler: manage,
      config: { rateLimit: perAccount(30, "1 minute") },
      schema: {
        operationId: "createGamificationRuleVersion",
        tags: ["Gamification Admin"],
        summary: "Create a points rule version",
        description:
          "A draft stays inactive. Activating it retires the current active version and freezes its effective period.",
        body: gamificationCreateRuleVersionRequestSchema,
        response: {
          200: jsonResponse(
            "The rule version that was created.",
            gamificationRuleVersionSchema,
          ),
          400: errorResponse("Invalid rules"),
          401: errorResponse("Authentication required"),
          403: errorResponse("Permission denied"),
        },
      },
    },
    controller.admin.createRuleVersion,
  );

  app.post(
    "/gamification/admin/rules/:id/activate",
    {
      preHandler: manage,
      config: { rateLimit: perAccount(30, "1 minute") },
      schema: {
        operationId: "activateGamificationRuleVersion",
        tags: ["Gamification Admin"],
        summary: "Activate a points rule version",
        params: gamificationRuleVersionParamsSchema,
        body: gamificationAdminActivateRuleVersionRequestSchema,
        response: {
          200: jsonResponse(
            "The version now active.",
            gamificationRuleVersionSchema,
          ),
          404: errorResponse("Rule version not found"),
          401: errorResponse("Authentication required"),
          403: errorResponse("Permission denied"),
        },
      },
    },
    controller.admin.activateRuleVersion,
  );

  app.get(
    "/gamification/admin/achievements",
    {
      preHandler: read,
      config: { rateLimit: perAccount(60, "1 minute") },
      schema: {
        operationId: "listGamificationAchievementDefinitions",
        tags: ["Gamification Admin"],
        summary: "List achievement definitions",
        response: {
          200: jsonResponse(
            "The whole badge catalogue, active or not.",
            gamificationAchievementCatalogResponseSchema,
          ),
          401: errorResponse("Authentication required"),
          403: errorResponse("Permission denied"),
        },
      },
    },
    controller.admin.listAchievementDefinitions,
  );

  app.patch(
    "/gamification/admin/achievements/:key",
    {
      preHandler: manage,
      config: { rateLimit: perAccount(30, "1 minute") },
      schema: {
        operationId: "updateGamificationAchievementDefinition",
        tags: ["Gamification Admin"],
        summary: "Change an achievement definition",
        params: gamificationAchievementKeyParamsSchema,
        body: gamificationAdminUpdateAchievementRequestSchema,
        response: {
          200: jsonResponse(
            "The definition now in force.",
            gamificationAchievementDefinitionSchema,
          ),
          404: errorResponse("Achievement not found"),
          401: errorResponse("Authentication required"),
          403: errorResponse("Permission denied"),
        },
      },
    },
    controller.admin.updateAchievementDefinition,
  );

  app.post(
    "/gamification/admin/achievements/grant",
    {
      preHandler: manage,
      config: { rateLimit: perAccount(60, "1 minute") },
      schema: {
        operationId: "grantGamificationAchievement",
        tags: ["Gamification Admin"],
        summary: "Grant a badge to a member by hand",
        body: gamificationAdminGrantAchievementRequestSchema,
        response: {
          200: jsonResponse(
            "Whether a new award was written.",
            gamificationAdminGrantResponseSchema,
          ),
          400: errorResponse("Invalid grant"),
          404: errorResponse("Achievement not found"),
          409: errorResponse("Achievement is not active"),
          401: errorResponse("Authentication required"),
          403: errorResponse("Permission denied"),
        },
      },
    },
    controller.admin.grantAchievement,
  );

  app.get(
    "/gamification/admin/awards",
    {
      preHandler: read,
      config: { rateLimit: perAccount(60, "1 minute") },
      schema: {
        operationId: "listGamificationAwards",
        tags: ["Gamification Admin"],
        summary: "List badge awards",
        querystring: gamificationAdminAwardQuerySchema,
        response: {
          200: jsonResponse(
            "A page of badge awards.",
            gamificationAdminAwardHistoryResponseSchema,
          ),
          401: errorResponse("Authentication required"),
          403: errorResponse("Permission denied"),
        },
      },
    },
    controller.admin.awardHistory,
  );

  app.post(
    "/gamification/admin/adjustments",
    {
      preHandler: manage,
      config: { rateLimit: perAccount(30, "1 minute") },
      schema: {
        operationId: "adjustGamificationPoints",
        tags: ["Gamification Admin"],
        summary: "Write a points correction",
        description:
          "Corrections are new, audited ledger entries. No past entry is changed.",
        body: gamificationAdminAdjustmentRequestSchema,
        response: {
          200: jsonResponse(
            "Whether a new adjustment was written.",
            gamificationAdminAdjustmentResponseSchema,
          ),
          401: errorResponse("Authentication required"),
          403: errorResponse("Permission denied"),
        },
      },
    },
    controller.admin.adjustPoints,
  );

  app.post(
    "/gamification/admin/rebuild",
    {
      preHandler: manage,
      config: { rateLimit: perAccount(5, "1 minute") },
      schema: {
        operationId: "rebuildGamificationReadModels",
        tags: ["Gamification Admin"],
        summary: "Rebuild points read models from the ledger",
        body: gamificationAdminRebuildRequestSchema,
        response: {
          200: jsonResponse(
            "The read models were rebuilt.",
            gamificationAdminRebuildResponseSchema,
          ),
          401: errorResponse("Authentication required"),
          403: errorResponse("Permission denied"),
        },
      },
    },
    controller.admin.rebuild,
  );

  app.post(
    "/gamification/admin/process",
    {
      preHandler: manage,
      config: { rateLimit: perAccount(10, "1 minute") },
      schema: {
        operationId: "processGamificationRewards",
        tags: ["Gamification Admin"],
        summary: "Run the reward scan now",
        body: gamificationAdminProcessRequestSchema,
        response: {
          200: jsonResponse(
            "What the cycle processed and awarded.",
            gamificationAdminProcessResponseSchema,
          ),
          401: errorResponse("Authentication required"),
          403: errorResponse("Permission denied"),
        },
      },
    },
    controller.admin.processNow,
  );
};

export default gamificationAdminRoutes;
