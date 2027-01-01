import {
  SETTINGS_DOCUMENT_MAX_BYTES,
  createSettingsRequestSchema,
  settingsJsonSchemaResponseSchema,
  settingsRecordSchema,
  settingsResponseSchema,
  settingsRevisionDetailResponseSchema,
  settingsRevisionListResponseSchema,
  settingsRevisionParamsSchema,
  settingsRevisionSummarySchema,
  renameSettingsRevisionRequestSchema,
  themeJsonSchemaResponseSchema,
  updateSettingsRequestSchema,
} from "@veolms/contracts";

import { errorResponse } from "../../lib/errors.ts";
import { perAccount } from "../../lib/rate-limits.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createAuthMiddleware } from "../../middlewares/auth.middleware.ts";
import { createSessionService } from "../auth/index.ts";
import { createSettingsController } from "./settings.controller.ts";
import { createSettingsService } from "./settings.service.ts";

/**
 * The body limit leaves room for the envelope and for an over-size document
 * to reach the service, which answers it with the stable
 * SETTINGS_DOCUMENT_TOO_LARGE code rather than the parser's generic 413.
 */
const SETTINGS_REQUEST_BODY_LIMIT = SETTINGS_DOCUMENT_MAX_BYTES * 2;

const settingsRoutes: RoutePlugin = async (app, options) => {
  const sessionService = createSessionService({ database: options.database });
  const middleware = createAuthMiddleware(sessionService);
  const requireAuthenticated = [
    middleware.authenticate,
    middleware.requireAuthenticated,
    middleware.requireMfaVerified,
  ];

  const service = createSettingsService({ database: options.database });
  const controller = createSettingsController({ service });

  app.get(
    "/settings",
    {
      preHandler: requireAuthenticated,
      schema: {
        operationId: "getSettings",
        tags: ["Settings"],
        summary: "Read the signed-in learner's settings.json",
        description:
          "Returns the account's one settings document, or `settings: null` until it first saves one.",
        response: {
          200: jsonResponse(
            "The caller's settings.json, or null.",
            settingsResponseSchema,
          ),
          401: errorResponse("Authentication required"),
          409: errorResponse(
            "The request named a different account than the signed-in session (SETTINGS_ACCOUNT_MISMATCH)",
          ),
        },
      },
    },
    controller.get,
  );

  app.post(
    "/settings",
    {
      bodyLimit: SETTINGS_REQUEST_BODY_LIMIT,
      config: { rateLimit: perAccount(30, "1 minute") },
      preHandler: requireAuthenticated,
      schema: {
        operationId: "createSettings",
        tags: ["Settings"],
        summary:
          "Save the signed-in learner's settings.json for the first time",
        description:
          "Creates the account's one settings document. The theme method must supply a complete light variant, a complete dark variant, or both. Every one of the 36 palette tokens is required. A second create answers 409.",
        body: createSettingsRequestSchema,
        response: {
          201: jsonResponse("settings.json was saved.", settingsRecordSchema),
          400: errorResponse(
            "The document is invalid (SETTINGS_DOCUMENT_INVALID), an envelope version is unsupported (SETTINGS_SCHEMA_VERSION_UNSUPPORTED, THEME_SCHEMA_VERSION_UNSUPPORTED), or it nests too deeply (SETTINGS_DOCUMENT_TOO_DEEP)",
          ),
          401: errorResponse("Authentication required"),
          409: errorResponse(
            "settings.json already exists for this account (SETTINGS_ALREADY_EXISTS), or the request named a different account than the signed-in session (SETTINGS_ACCOUNT_MISMATCH)",
          ),
          413: errorResponse(
            "The document is too large (SETTINGS_DOCUMENT_TOO_LARGE)",
          ),
          429: errorResponse("Too many requests"),
        },
      },
    },
    controller.create,
  );

  app.put(
    "/settings",
    {
      bodyLimit: SETTINGS_REQUEST_BODY_LIMIT,
      config: { rateLimit: perAccount(30, "1 minute") },
      preHandler: requireAuthenticated,
      schema: {
        operationId: "updateSettings",
        tags: ["Settings"],
        summary: "Replace the signed-in learner's settings.json",
        description:
          "A complete replacement document, guarded by the `revision` the client loaded. A stale revision answers 409 (SETTINGS_REVISION_CONFLICT).",
        body: updateSettingsRequestSchema,
        response: {
          200: jsonResponse("The saved settings.json.", settingsRecordSchema),
          400: errorResponse(
            "The document is invalid (SETTINGS_DOCUMENT_INVALID), an envelope version is unsupported (SETTINGS_SCHEMA_VERSION_UNSUPPORTED, THEME_SCHEMA_VERSION_UNSUPPORTED), or it nests too deeply (SETTINGS_DOCUMENT_TOO_DEEP)",
          ),
          401: errorResponse("Authentication required"),
          404: errorResponse(
            "settings.json has not been saved (SETTINGS_NOT_FOUND)",
          ),
          409: errorResponse(
            "The file changed since it was loaded (SETTINGS_REVISION_CONFLICT), or the request named a different account than the signed-in session (SETTINGS_ACCOUNT_MISMATCH)",
          ),
          413: errorResponse(
            "The document is too large (SETTINGS_DOCUMENT_TOO_LARGE)",
          ),
          429: errorResponse("Too many requests"),
        },
      },
    },
    controller.update,
  );

  app.post(
    "/settings/apply",
    {
      bodyLimit: SETTINGS_REQUEST_BODY_LIMIT,
      config: { rateLimit: perAccount(30, "1 minute") },
      preHandler: requireAuthenticated,
      schema: {
        operationId: "applySettings",
        tags: ["Settings"],
        summary:
          "Apply the signed-in learner's settings.json and record a revision",
        body: updateSettingsRequestSchema,
        response: {
          200: jsonResponse("The applied settings.json.", settingsRecordSchema),
          400: errorResponse("Invalid settings document"),
          401: errorResponse("Authentication required"),
          404: errorResponse("settings.json has not been saved"),
          409: errorResponse("Revision conflict or account mismatch"),
          413: errorResponse("Document too large"),
          429: errorResponse("Too many requests"),
        },
      },
    },
    controller.apply,
  );

  app.get(
    "/settings/revisions",
    {
      preHandler: requireAuthenticated,
      schema: {
        operationId: "listSettingsRevisions",
        tags: ["Settings"],
        summary: "List the signed-in learner's settings revisions",
        response: {
          200: jsonResponse(
            "Revision summaries, newest first.",
            settingsRevisionListResponseSchema,
          ),
          401: errorResponse("Authentication required"),
          409: errorResponse("Account mismatch"),
        },
      },
    },
    controller.listRevisions,
  );

  app.get(
    "/settings/revisions/:id",
    {
      preHandler: requireAuthenticated,
      schema: {
        operationId: "getSettingsRevision",
        tags: ["Settings"],
        summary: "Read one of the signed-in learner's settings revisions",
        params: settingsRevisionParamsSchema,
        response: {
          200: jsonResponse(
            "The complete historical settings snapshot.",
            settingsRevisionDetailResponseSchema,
          ),
          400: errorResponse("Invalid revision id"),
          401: errorResponse("Authentication required"),
          404: errorResponse("Revision not found"),
          409: errorResponse("Account mismatch"),
        },
      },
    },
    controller.getRevision,
  );

  app.patch(
    "/settings/revisions/:id",
    {
      bodyLimit: SETTINGS_REQUEST_BODY_LIMIT,
      config: { rateLimit: perAccount(30, "1 minute") },
      preHandler: requireAuthenticated,
      schema: {
        operationId: "renameSettingsRevision",
        tags: ["Settings"],
        summary: "Rename a settings revision",
        params: settingsRevisionParamsSchema,
        body: renameSettingsRevisionRequestSchema,
        response: {
          200: jsonResponse(
            "The renamed revision summary.",
            settingsRevisionSummarySchema,
          ),
          400: errorResponse("Invalid revision name"),
          401: errorResponse("Authentication required"),
          404: errorResponse("Revision not found"),
          409: errorResponse("Account mismatch"),
          429: errorResponse("Too many requests"),
        },
      },
    },
    controller.renameRevision,
  );

  // Public and immutable: an editor can fetch these before signing in, and
  // neither generated document has private data.
  app.get(
    "/settings-schema/v1",
    {
      schema: {
        operationId: "getSettingsJsonSchema",
        tags: ["Settings"],
        summary: "The JSON Schema for settings.json, version 1",
        description:
          "Generated from the same Zod schema the API validates with. Read-only, deterministic, and safe to cache.",
        response: {
          200: jsonResponse(
            "The settings.json JSON Schema.",
            settingsJsonSchemaResponseSchema,
          ),
        },
      },
    },
    controller.settingsJsonSchema,
  );

  app.get(
    "/theme-schema/v1",
    {
      schema: {
        operationId: "getThemeJsonSchema",
        tags: ["Settings"],
        summary: "The JSON Schema for theme documents, version 1",
        description:
          "Generated from the same Zod schema the API validates `methods.theme` with. Read-only, deterministic, and safe to cache.",
        response: {
          200: jsonResponse(
            "The theme-document JSON Schema.",
            themeJsonSchemaResponseSchema,
          ),
        },
      },
    },
    controller.themeJsonSchema,
  );
};

export default settingsRoutes;
