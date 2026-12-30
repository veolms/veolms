import {
  aiConnectionCallsResponseSchema,
  aiConnectionParamsSchema,
  aiConnectionRevokedResponseSchema,
  aiConnectionsResponseSchema,
  aiConsentPreviewRequestSchema,
  allAiConnectionsResponseSchema,
  aiConsentPreviewResponseSchema,
  aiConsentRequestSchema,
  aiConsentResponseSchema,
  createAiKeyRequestSchema,
  createAiKeyResponseSchema,
} from "@veolms/contracts";
import { config } from "../../../config.ts";
import { errorResponse } from "../../../lib/errors.ts";
import { perAccount } from "../../../lib/rate-limits.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { mcpAddresses } from "../../veo-ai/mcp/address.ts";
import { createOAuthService } from "../oauth-server/oauth-server.service.ts";
import { createPermissionPreHandlers } from "../../authorization/index.ts";
import { createAuthContext } from "../shared/auth.context.ts";
import { createAiConnectionsController } from "./ai-connections.controller.ts";
import { createAiConnectionService } from "./ai-connections.service.ts";
import { createConnectService } from "./connect.service.ts";

const tags = ["AI connections"];

/** A person's own connected AI apps and personal keys. Their browser
 * sign-in only: not a page inside VS Code, and never an AI app itself. */
const aiConnectionsRoutes: RoutePlugin = async (app, options) => {
  if (!config.MCP_ENABLED) return;
  const { sessionService, mfaService, platformSettings, browserMfaVerified } =
    createAuthContext(options);
  const { database } = options;
  const connections = createAiConnectionService({ database, sessionService });
  const { issuer, resource } = mcpAddresses(config);
  const controller = createAiConnectionsController({
    connections,
    connect: createConnectService({
      database,
      connections,
      oauth: createOAuthService({
        database,
        connections,
        resource,
      }),
      mfaService,
      platformSettings,
      issuer,
    }),
  });
  const { requires } = createPermissionPreHandlers(database);
  const reading = { rateLimit: perAccount(60, "1 minute") };
  const changing = { rateLimit: perAccount(10, "1 minute") };

  app.get(
    "/ai-connections",
    {
      config: reading,
      preHandler: browserMfaVerified,
      schema: {
        operationId: "listMyAiConnections",
        tags,
        summary: "List my connected AI apps and personal keys",
        response: {
          200: jsonResponse("The live ones", aiConnectionsResponseSchema),
          401: errorResponse("Sign in with a browser."),
        },
      },
    },
    controller.list,
  );

  app.get(
    "/ai-connections/:id/calls",
    {
      config: reading,
      preHandler: browserMfaVerified,
      schema: {
        operationId: "listAiConnectionCalls",
        tags,
        summary: "The newest 50 calls of one of my connected AI apps",
        params: aiConnectionParamsSchema,
        response: {
          200: jsonResponse("Newest first", aiConnectionCallsResponseSchema),
          401: errorResponse("Sign in with a browser."),
          404: errorResponse("No such connection of mine."),
        },
      },
    },
    controller.calls,
  );

  app.post(
    "/ai-connections/keys",
    {
      config: changing,
      preHandler: browserMfaVerified,
      schema: {
        operationId: "createAiKey",
        tags,
        summary: "Make a personal key for an AI app",
        description:
          "For staff with a passkey or authenticator app, who prove it again here. The key is shown this once and works for at most 90 days, on /mcp only.",
        body: createAiKeyRequestSchema,
        response: {
          201: jsonResponse("The key, once", createAiKeyResponseSchema),
          400: errorResponse("Invalid input"),
          401: errorResponse("Sign in with a browser, or a wrong code."),
          403: errorResponse("Not staff, no second step, or turned off."),
          429: errorResponse("Too many tries."),
        },
      },
    },
    controller.makeKey,
  );

  app.post(
    "/ai-connections/consent/preview",
    {
      config: changing,
      preHandler: browserMfaVerified,
      schema: {
        operationId: "previewAiAppConsent",
        tags,
        summary: "What an AI app asks for, before I allow it",
        description:
          "400 when the app or its return address is not valid: the page then shows a message and never goes to that address.",
        body: aiConsentPreviewRequestSchema,
        response: {
          200: jsonResponse("The app", aiConsentPreviewResponseSchema),
          400: errorResponse("Unknown app or return address."),
          401: errorResponse("Sign in with a browser."),
          429: errorResponse("Too many tries."),
        },
      },
    },
    controller.previewConsent,
  );

  app.post(
    "/ai-connections/consent",
    {
      config: changing,
      preHandler: browserMfaVerified,
      schema: {
        operationId: "answerAiAppConsent",
        tags,
        summary: "Allow an AI app, or cancel",
        description:
          "Allowing takes a fresh code or passkey. The answer is where the browser goes next: back to the app.",
        body: aiConsentRequestSchema,
        response: {
          200: jsonResponse("Where to go", aiConsentResponseSchema),
          400: errorResponse("Unknown app or return address, or no proof."),
          401: errorResponse("Sign in with a browser, or a wrong code."),
          403: errorResponse("Not staff, no second step, or turned off."),
          429: errorResponse("Too many tries."),
        },
      },
    },
    controller.answerConsent,
  );

  app.delete(
    "/ai-connections/:id",
    {
      config: changing,
      preHandler: browserMfaVerified,
      schema: {
        operationId: "revokeAiConnection",
        tags,
        summary: "Disconnect one of my AI apps or keys",
        params: aiConnectionParamsSchema,
        response: {
          200: jsonResponse("Ended", aiConnectionRevokedResponseSchema),
          401: errorResponse("Sign in with a browser."),
          404: errorResponse("No such connection of mine."),
        },
      },
    },
    controller.revoke,
  );

  // An admin's view of everyone's: the browser sign-in too, so no AI app
  // can see or end another.
  app.get(
    "/platform/ai-connections",
    {
      config: reading,
      preHandler: [
        ...browserMfaVerified,
        ...requires("platform.settings.update"),
      ],
      schema: {
        operationId: "listAllAiConnections",
        tags,
        summary: "Everyone's connected AI apps and personal keys",
        response: {
          200: jsonResponse("The live ones", allAiConnectionsResponseSchema),
          401: errorResponse("Sign in with a browser."),
          403: errorResponse("Not an admin."),
        },
      },
    },
    controller.listAll,
  );

  app.delete(
    "/platform/ai-connections/:id",
    {
      config: changing,
      preHandler: [
        ...browserMfaVerified,
        ...requires("platform.settings.update"),
      ],
      schema: {
        operationId: "revokeAnyAiConnection",
        tags,
        summary: "Disconnect someone's AI app or key",
        params: aiConnectionParamsSchema,
        response: {
          200: jsonResponse("Ended", aiConnectionRevokedResponseSchema),
          401: errorResponse("Sign in with a browser."),
          403: errorResponse("Not an admin."),
          404: errorResponse("No such live connection."),
        },
      },
    },
    controller.revokeAny,
  );
};

export default aiConnectionsRoutes;
