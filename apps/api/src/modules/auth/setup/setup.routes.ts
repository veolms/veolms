import {
  academyRequestSchema,
  academyResponseSchema,
  authMessageResponseSchema,
  creatorRegisterRequestSchema,
  loginResponseSchema,
  setupTokenRequestSchema,
} from "@veolms/contracts";

import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { createAuthContext } from "../shared/auth.context.ts";
import { createSetupController } from "./setup.controller.ts";
import { perAddress } from "../../../lib/rate-limits.ts";

const setupRoutes: RoutePlugin = async (app, options) => {
  const context = createAuthContext(options);
  const controller = createSetupController(context);

  app.post(
    "/auth/verify-token",
    {
      // The setup token is the only thing protecting first-admin creation;
      // an unthrottled endpoint that says yes/no to a guess is an oracle.
      config: {
        rateLimit: {
          max: 5,
          timeWindow: "1 minute",
        },
      },
      schema: {
        operationId: "verifySetupToken",
        tags: ["Auth"],
        summary: "Verify setup token",
        description:
          "Checks if the provided token matches the installation setup token.",
        body: setupTokenRequestSchema,
        response: {
          200: jsonResponse(
            "Token verified successfully.",
            authMessageResponseSchema,
          ),
          401: errorResponse("Invalid setup token."),
          403: errorResponse("Setup already completed."),
        },
      },
    },
    controller.verifyToken,
  );

  app.post(
    "/auth/creator/register",
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: "1 minute",
        },
      },
      schema: {
        operationId: "registerInitialAdmin",
        tags: ["Auth"],
        summary: "Initial administrator onboarding",
        description:
          "Registers the first user on the platform as an administrator. Disallowed if accounts exist.",
        body: creatorRegisterRequestSchema,
        response: {
          201: jsonResponse(
            "Administrator initialized successfully.",
            loginResponseSchema,
          ),
          401: errorResponse("Setup session missing or expired."),
          403: errorResponse("Administrator already initialized."),
        },
      },
    },
    controller.registerCreator,
  );

  app.post(
    "/auth/academy",
    {
      config: { rateLimit: perAddress(5, "1 minute") },
      schema: {
        operationId: "setupAcademy",
        tags: ["Auth"],
        summary: "Configure academy brand details",
        description:
          "Saves the academy brand configuration during platform setup.",
        body: academyRequestSchema,
        response: {
          200: jsonResponse(
            "Academy brand saved successfully.",
            academyResponseSchema,
          ),
          401: errorResponse("Setup session missing or expired."),
          403: errorResponse("Setup already completed."),
        },
      },
    },
    controller.academy,
  );

  app.post(
    "/auth/setup/finish",
    {
      config: { rateLimit: perAddress(5, "1 minute") },
      schema: {
        operationId: "finalizeSetup",
        tags: ["Auth"],
        summary: "Finalize platform setup",
        description: "Locks the platform setup, completing installation.",
        response: {
          200: jsonResponse(
            "Setup finalized successfully.",
            authMessageResponseSchema,
          ),
          400: errorResponse("Academy configuration or administrator missing."),
          401: errorResponse("Setup session missing or expired."),
          403: errorResponse("Setup already completed."),
        },
      },
    },
    controller.finish,
  );
};

export default setupRoutes;
