import {
  aiConnectionCallsResponseSchema,
  aiConnectionParamsSchema,
  aiConnectionRevokedResponseSchema,
  aiConnectionsResponseSchema,
  createAiKeyRequestSchema,
  createAiKeyResponseSchema,
} from "@veolms/contracts";
import { config } from "../../../config.ts";
import { errorResponse } from "../../../lib/errors.ts";
import { perAccount } from "../../../lib/rate-limits.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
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
  const controller = createAiConnectionsController({
    connections,
    connect: createConnectService({
      database,
      connections,
      mfaService,
      platformSettings,
    }),
  });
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
};

export default aiConnectionsRoutes;
