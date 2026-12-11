import {
  THEME_DOCUMENT_MAX_BYTES,
  createThemeRequestSchema,
  deleteThemeResponseSchema,
  themeIdParamsSchema,
  themeJsonSchemaResponseSchema,
  themeListResponseSchema,
  themeRecordSchema,
  updateThemeRequestSchema,
} from "@veolms/contracts";

import { errorResponse } from "../../lib/errors.ts";
import { perAccount } from "../../lib/rate-limits.ts";
import { jsonResponse } from "../../lib/responses.ts";
import type { RoutePlugin } from "../../lib/route-plugin.ts";
import { createAuthMiddleware } from "../../middlewares/auth.middleware.ts";
import { createSessionService } from "../auth/index.ts";
import { createThemesController } from "./themes.controller.ts";
import { createThemesService } from "./themes.service.ts";

/**
 * The body limit leaves room for the envelope and for an over-size document
 * to reach the service, which answers it with the stable
 * THEME_DOCUMENT_TOO_LARGE code rather than the parser's generic 413.
 */
const THEME_REQUEST_BODY_LIMIT = THEME_DOCUMENT_MAX_BYTES * 2;

const themesRoutes: RoutePlugin = async (app, options) => {
  const sessionService = createSessionService({ database: options.database });
  const middleware = createAuthMiddleware(sessionService);
  const requireAuthenticated = [
    middleware.authenticate,
    middleware.requireAuthenticated,
    middleware.requireMfaVerified,
  ];

  const service = createThemesService({ database: options.database });
  const controller = createThemesController({ service });

  app.get(
    "/themes",
    {
      preHandler: requireAuthenticated,
      schema: {
        operationId: "listThemes",
        tags: ["Themes"],
        summary: "List the signed-in learner's custom themes",
        description:
          "Only the caller's themes, most recently saved first. The list carries no tokens; fetch one theme for its full document.",
        response: {
          200: jsonResponse("The caller's themes.", themeListResponseSchema),
          401: errorResponse("Authentication required"),
        },
      },
    },
    controller.list,
  );

  app.post(
    "/themes",
    {
      bodyLimit: THEME_REQUEST_BODY_LIMIT,
      config: { rateLimit: perAccount(30, "1 minute") },
      preHandler: requireAuthenticated,
      schema: {
        operationId: "createTheme",
        tags: ["Themes"],
        summary: "Create a private custom theme",
        description:
          "The document must supply a complete light variant, a complete dark variant, or both. Every one of the 36 palette tokens is required; nothing is inherited from `basedOn`. The name must be unique for this learner, ignoring case. New themes are private and start at revision 1.",
        body: createThemeRequestSchema,
        response: {
          201: jsonResponse("The theme was created.", themeRecordSchema),
          400: errorResponse(
            "The document is invalid (THEME_DOCUMENT_INVALID), its schema version is unsupported (THEME_SCHEMA_VERSION_UNSUPPORTED), or it nests too deeply (THEME_DOCUMENT_TOO_DEEP)",
          ),
          401: errorResponse("Authentication required"),
          409: errorResponse(
            "The learner already has a theme with this name (THEME_NAME_TAKEN)",
          ),
          413: errorResponse(
            "The document is too large (THEME_DOCUMENT_TOO_LARGE)",
          ),
          429: errorResponse("Too many requests"),
        },
      },
    },
    controller.create,
  );

  app.get(
    "/themes/:themeId",
    {
      preHandler: requireAuthenticated,
      schema: {
        operationId: "getTheme",
        tags: ["Themes"],
        summary: "Read one of the signed-in learner's custom themes",
        description:
          "Another learner's theme, or an id that does not exist, answers 404.",
        params: themeIdParamsSchema,
        response: {
          200: jsonResponse("The theme.", themeRecordSchema),
          401: errorResponse("Authentication required"),
          404: errorResponse("Theme not found (THEME_NOT_FOUND)"),
        },
      },
    },
    controller.get,
  );

  app.put(
    "/themes/:themeId",
    {
      bodyLimit: THEME_REQUEST_BODY_LIMIT,
      config: { rateLimit: perAccount(30, "1 minute") },
      preHandler: requireAuthenticated,
      schema: {
        operationId: "updateTheme",
        tags: ["Themes"],
        summary: "Replace one of the signed-in learner's custom themes",
        description:
          "A complete replacement document, guarded by the `revision` the client loaded. A stale revision answers 409 (THEME_REVISION_CONFLICT). Visibility cannot be changed here.",
        params: themeIdParamsSchema,
        body: updateThemeRequestSchema,
        response: {
          200: jsonResponse("The saved theme.", themeRecordSchema),
          400: errorResponse(
            "The document is invalid (THEME_DOCUMENT_INVALID), its schema version is unsupported (THEME_SCHEMA_VERSION_UNSUPPORTED), or it nests too deeply (THEME_DOCUMENT_TOO_DEEP)",
          ),
          401: errorResponse("Authentication required"),
          404: errorResponse("Theme not found (THEME_NOT_FOUND)"),
          409: errorResponse(
            "The theme changed since it was loaded (THEME_REVISION_CONFLICT), or another theme already has this name (THEME_NAME_TAKEN)",
          ),
          413: errorResponse(
            "The document is too large (THEME_DOCUMENT_TOO_LARGE)",
          ),
          429: errorResponse("Too many requests"),
        },
      },
    },
    controller.update,
  );

  app.delete(
    "/themes/:themeId",
    {
      preHandler: requireAuthenticated,
      schema: {
        operationId: "deleteTheme",
        tags: ["Themes"],
        summary: "Delete one of the signed-in learner's custom themes",
        description:
          "Another learner's theme, or an id that does not exist, answers 404.",
        params: themeIdParamsSchema,
        response: {
          200: jsonResponse(
            "The theme was deleted.",
            deleteThemeResponseSchema,
          ),
          401: errorResponse("Authentication required"),
          404: errorResponse("Theme not found (THEME_NOT_FOUND)"),
        },
      },
    },
    controller.remove,
  );

  // Public and immutable: the editor can fetch this before signing in, and
  // the generated document has no private data.
  app.get(
    "/theme-schema/v1",
    {
      schema: {
        operationId: "getThemeJsonSchema",
        tags: ["Themes"],
        summary: "The JSON Schema for theme documents, version 1",
        description:
          "Generated from the same Zod schema the API validates with. Read-only, deterministic, and safe to cache.",
        response: {
          200: jsonResponse(
            "The theme-document JSON Schema.",
            themeJsonSchemaResponseSchema,
          ),
        },
      },
    },
    controller.jsonSchema,
  );
};

export default themesRoutes;
