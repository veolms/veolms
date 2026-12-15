import {
  authMessageResponseSchema,
  editorEmbedCodeResponseSchema,
  editorEmbedQuerySchema,
  editorExchangeRequestSchema,
  editorExchangeResponseSchema,
  editorHandoffResponseSchema,
  editorTokenParamsSchema,
} from "@veolms/contracts";

import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createAuthContext } from "../shared/auth.context.ts";
import { createEditorTokenController } from "./editor-token.controller.ts";
import { createEditorSignInService } from "./editor-sign-in.service.ts";

const editorTokenRoutes: RoutePlugin = async (app, options) => {
  const context = createAuthContext(options);
  const { middleware } = context;
  const controller = createEditorTokenController(
    context,
    createEditorSignInService({
      database: options.database,
      sessionService: context.sessionService,
    }),
  );
  // A browser session or the extension's own token.
  const browserOrEditor = [
    middleware.authenticate,
    middleware.requireUserOrEditor,
  ];
  // The extension's own token only.
  const editorOnly = [middleware.authenticate, middleware.requireEditorToken];

  app.post(
    "/auth/editor/handoff",
    {
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      schema: {
        operationId: "startEditorSignIn",
        tags: ["Auth"],
        summary: "Hand a sign-in to the VS Code extension",
        description:
          "Returns a one-time code (60 seconds) the website passes to the editor. Needs a browser session; an editor token cannot call it.",
        response: {
          200: jsonResponse("One-time code.", editorHandoffResponseSchema),
          401: errorResponse("Unauthorized."),
        },
      },
      preHandler: context.browserMfaVerified,
    },
    controller.handoff,
  );

  app.post(
    "/auth/editor/exchange",
    {
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
      schema: {
        operationId: "exchangeEditorCode",
        tags: ["Auth"],
        summary: "Swap a handoff code for an editor token",
        body: editorExchangeRequestSchema,
        response: {
          200: jsonResponse("Editor token.", editorExchangeResponseSchema),
          401: errorResponse("The code is used, unknown or expired."),
          429: errorResponse("Rate limit exceeded."),
        },
      },
    },
    controller.exchange,
  );

  app.post(
    "/auth/editor/embed-code",
    {
      config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
      schema: {
        operationId: "createEditorEmbedCode",
        tags: ["Auth"],
        summary: "A one-time code to show a page inside the editor",
        response: {
          200: jsonResponse("One-time code.", editorEmbedCodeResponseSchema),
          401: errorResponse("Unauthorized."),
        },
      },
      preHandler: editorOnly,
    },
    controller.embedCode,
  );

  app.get(
    "/auth/editor/embed",
    {
      config: { rateLimit: { max: 60, timeWindow: "1 minute" } },
      schema: {
        operationId: "openEditorEmbed",
        tags: ["Auth"],
        summary: "Sign in an embedded page and send it to its page",
        description:
          "Uses a one-time embed code to start a login, sets a cookie made for a page shown inside the editor, and redirects to a path on this website.",
        querystring: editorEmbedQuerySchema,
        response: {
          400: errorResponse("The page is not a path on this website."),
          429: errorResponse("Rate limit exceeded."),
        },
      },
    },
    controller.embed,
  );

  app.delete(
    "/auth/editor/tokens/:id",
    {
      schema: {
        operationId: "revokeEditorToken",
        tags: ["Auth"],
        summary: "Sign out an editor token",
        description:
          "Signs out one of the caller's own editor tokens; another learner's id changes nothing.",
        params: editorTokenParamsSchema,
        response: {
          200: jsonResponse("Token signed out.", authMessageResponseSchema),
          401: errorResponse("Unauthorized."),
        },
      },
      preHandler: browserOrEditor,
    },
    controller.revoke,
  );
};

export default editorTokenRoutes;
