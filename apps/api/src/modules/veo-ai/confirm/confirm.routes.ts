import {
  aiActionDetailSchema,
  aiActionParamsSchema,
  aiActionSchema,
  aiActionsResponseSchema,
  confirmAiActionRequestSchema,
} from "@veolms/contracts";
import { config } from "../../../config.ts";
import { errorResponse } from "../../../lib/errors.ts";
import { perAccount } from "../../../lib/rate-limits.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createAiConnectionService } from "../../auth/ai-connections/ai-connections.service.ts";
import { createProofCheck } from "../../auth/ai-connections/fresh-proof.ts";
import { createAuthContext } from "../../auth/shared/auth.context.ts";
import { createVeoAiRunnerDeps } from "../tools/runner-deps.ts";
import { createConfirmController } from "./confirm.controller.ts";
import { createConfirmService } from "./confirm.service.ts";
import { createPendingActionService } from "./pending-actions.service.ts";

const tags = ["AI confirms"];

/** What a person's AI app asked them to confirm. Their own browser sign-in
 * only: never an AI app's token, nor a page inside VS Code. */
const confirmRoutes: RoutePlugin = async (app, options) => {
  if (!config.MCP_ENABLED) return;
  const { database } = options;
  const { sessionService, mfaService, platformSettings, browserMfaVerified } =
    createAuthContext(options);
  const controller = createConfirmController(
    createConfirmService({
      database,
      jobs: createVeoAiRunnerDeps(app, options),
      pending: createPendingActionService({ database }),
      connections: createAiConnectionService({ database, sessionService }),
      platformSettings,
      checkProof: createProofCheck(mfaService),
      logger: app.log,
    }),
  );
  const reading = { rateLimit: perAccount(60, "1 minute") };
  const deciding = { rateLimit: perAccount(20, "1 minute") };
  const refusals = {
    401: errorResponse("Sign in with a browser, or a wrong code."),
    404: errorResponse("No such request of mine."),
    409: errorResponse("Already decided, changed since, or too late."),
    429: errorResponse("Too many tries."),
  };

  app.get(
    "/ai-actions",
    {
      config: reading,
      preHandler: browserMfaVerified,
      schema: {
        operationId: "listMyAiActions",
        tags,
        summary: "What my AI apps ask me to confirm, and what I decided today",
        response: {
          200: jsonResponse("Waiting and recent", aiActionsResponseSchema),
          401: refusals[401],
        },
      },
    },
    controller.list,
  );

  app.get(
    "/ai-actions/:id",
    {
      config: reading,
      preHandler: browserMfaVerified,
      schema: {
        operationId: "getAiAction",
        tags,
        summary: "One request, with exactly what it will change",
        params: aiActionParamsSchema,
        response: {
          200: jsonResponse("The request", aiActionDetailSchema),
          401: refusals[401],
          404: refusals[404],
        },
      },
    },
    controller.detail,
  );

  app.post(
    "/ai-actions/:id/confirm",
    {
      config: deciding,
      preHandler: browserMfaVerified,
      schema: {
        operationId: "confirmAiAction",
        tags,
        summary: "Do what my AI app asked",
        description:
          "Runs once, and only if nothing changed since it was asked. Money and access take a fresh code or passkey. A request that was allowed but did not work comes back as failed, with why.",
        params: aiActionParamsSchema,
        body: confirmAiActionRequestSchema,
        response: {
          200: jsonResponse("Done or failed", aiActionSchema),
          400: errorResponse("A code or passkey is needed."),
          403: errorResponse("Turned off, or no longer allowed."),
          ...refusals,
        },
      },
    },
    controller.confirm,
  );

  app.post(
    "/ai-actions/:id/cancel",
    {
      config: deciding,
      preHandler: browserMfaVerified,
      schema: {
        operationId: "cancelAiAction",
        tags,
        summary: "Turn down what my AI app asked",
        params: aiActionParamsSchema,
        response: {
          200: jsonResponse("Cancelled", aiActionSchema),
          ...refusals,
        },
      },
    },
    controller.cancel,
  );

  app.post(
    "/ai-actions/:id/undo",
    {
      config: deciding,
      preHandler: browserMfaVerified,
      schema: {
        operationId: "undoAiAction",
        tags,
        summary: "Take back a delete, within 10 minutes",
        params: aiActionParamsSchema,
        response: {
          200: jsonResponse("Undone", aiActionSchema),
          ...refusals,
        },
      },
    },
    controller.undo,
  );
};

export default confirmRoutes;
