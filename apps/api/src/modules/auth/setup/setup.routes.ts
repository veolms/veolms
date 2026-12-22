import {
  academyRequestSchema,
  academyResponseSchema,
  authMessageResponseSchema,
  creatorRegisterRequestSchema,
  loginResponseSchema,
  setupGoogleCallbackQuerySchema,
  setupGoogleStartRequestSchema,
  setupGoogleStartResponseSchema,
  setupStatusResponseSchema,
  setupStorageRequestSchema,
  setupStorageResponseSchema,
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

  app.get(
    "/auth/setup/status",
    {
      config: { rateLimit: perAddress(60, "1 minute") },
      schema: {
        operationId: "getSetupStatus",
        tags: ["Auth"],
        summary: "Read platform setup status",
        description:
          "Returns how far setup has got, the academy name, whether this browser is unlocked, and whether storage and VeoLMS Google sign-in are ready.",
        response: {
          200: jsonResponse(
            "Platform setup status.",
            setupStatusResponseSchema,
          ),
        },
      },
    },
    controller.getStatus,
  );

  app.post(
    "/auth/setup/storage",
    {
      config: { rateLimit: perAddress(10, "1 minute") },
      schema: {
        operationId: "setupStorage",
        tags: ["Auth"],
        summary: "Test and save object storage during setup",
        description:
          "Verifies bucket write access and saves VeoLMS Media or S3-compatible storage credentials.",
        body: setupStorageRequestSchema,
        response: {
          200: jsonResponse(
            "Storage connected and verified.",
            setupStorageResponseSchema,
          ),
          400: errorResponse("Could not connect to the storage bucket."),
          401: errorResponse("Setup session missing or expired."),
          403: errorResponse("Setup already completed."),
          409: errorResponse("Storage is set in the server's settings file."),
        },
      },
    },
    controller.configureStorage,
  );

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

  app.post(
    "/auth/setup/google/start",
    {
      config: { rateLimit: perAddress(5, "1 minute") },
      schema: {
        operationId: "startGoogleSetup",
        tags: ["Auth"],
        summary: "Start the first administrator's Google sign-in",
        description:
          "With the setup token or a setup session, returns the link to sign in with Google through the VeoLMS sign-in service.",
        body: setupGoogleStartRequestSchema,
        response: {
          200: jsonResponse(
            "The sign-in link.",
            setupGoogleStartResponseSchema,
          ),
          401: errorResponse("Invalid setup token."),
          403: errorResponse("Setup already completed."),
          503: errorResponse("Sign in with Google is not available."),
        },
      },
    },
    controller.googleStart,
  );

  app.get(
    "/auth/setup/google/callback",
    {
      config: { rateLimit: perAddress(10, "1 minute") },
      schema: {
        operationId: "finishGoogleSetup",
        tags: ["Auth"],
        summary: "Finish the first administrator's Google sign-in",
        description:
          "The browser returns here from the VeoLMS sign-in service. Creates the owner, signs them in and redirects (302): to the academy with setup locked, or back to /setup when the setup page started the sign-in. A browser is sent to /setup?google=failed on failure.",
        querystring: setupGoogleCallbackQuerySchema,
        response: {
          401: errorResponse("The link expired or Google sign-in was refused."),
          403: errorResponse("Setup already completed."),
          503: errorResponse("Sign in with Google is not available."),
        },
      },
    },
    controller.googleCallback,
  );
};

export default setupRoutes;
