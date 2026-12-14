import {
  connectedAccountsResponseSchema,
  googleOneTapLoginRequestSchema,
  googleOneTapNonceResponseSchema,
  loginResponseSchema,
  oauthLinkChallengeResponseSchema,
  oauthLinkConfirmRequestSchema,
  oauthCallbackRequestSchema,
  oauthRegisterRequestSchema,
  oauthUrlRequestSchema,
  oauthUrlResponseSchema,
} from "@veolms/contracts";

import { errorResponse } from "../../../lib/errors.ts";
import { jsonResponse } from "../../../lib/responses.ts";
import type { RoutePlugin } from "../../../lib/route-plugin.ts";
import { acceptTextJsonBody } from "../../../lib/text-json-body.ts";
import { createAuthContext } from "../shared/auth.context.ts";
import { createOauthController } from "./oauth.controller.ts";

/**
 * A Google account matched an account whose email was never proven here:
 * nobody is signed in, and a code went to that address (what the plan
 * calls GOOGLE_LINK_CONFIRMATION_REQUIRED; the success envelope has no
 * code field, so the 202 status says it). The body is the challenge.
 */
const linkChallengeResponse = jsonResponse(
  "A code was emailed to the account; Google is linked once it is confirmed.",
  oauthLinkChallengeResponseSchema,
);

const oauthRoutes: RoutePlugin = async (app, options) => {
  const context = createAuthContext(options);
  const controller = createOauthController(context);

  app.post(
    "/auth/oauth/url",
    {
      // Sign-in requests may arrive as text/plain (no CORS preflight).
      preValidation: acceptTextJsonBody,
      // Unauthenticated; each call stores a state. Capped per IP. Limits are
      // per process, like the others here.
      config: {
        rateLimit: {
          max: 30,
          timeWindow: "1 minute",
        },
      },
      schema: {
        operationId: "getOauthUrl",
        tags: ["Auth"],
        summary: "Get OAuth redirection URL",
        description:
          "Generates the OAuth redirection URL with state and optional PKCE verifier stored in a secure cookie.",
        body: oauthUrlRequestSchema,
        response: {
          200: jsonResponse(
            "URL generated successfully.",
            oauthUrlResponseSchema,
          ),
          400: errorResponse("The return address is not allowed."),
        },
      },
    },
    controller.getUrl,
  );

  app.post(
    "/auth/oauth/login",
    {
      // Sign-in requests may arrive as text/plain (no CORS preflight).
      preValidation: acceptTextJsonBody,
      // Unauthenticated; each call hits Google. Capped per IP. Limits are
      // per process.
      config: {
        rateLimit: {
          max: 20,
          timeWindow: "1 minute",
        },
      },
      schema: {
        operationId: "oauthLogin",
        tags: ["Auth"],
        summary: "OAuth Login",
        description:
          "Logs in a user with Google or GitHub OAuth, automatically creating an account if not already registered.",
        body: oauthCallbackRequestSchema,
        response: {
          200: jsonResponse("Login successful.", loginResponseSchema),
          202: linkChallengeResponse,
          409: errorResponse(
            "The account is linked to a different Google account.",
          ),
          400: errorResponse("Authentication failed."),
        },
      },
    },
    controller.login,
  );

  app.post(
    "/auth/oauth/google/nonce",
    {
      // Sign-in requests may arrive as text/plain (no CORS preflight).
      preValidation: acceptTextJsonBody,
      // Unauthenticated; each call writes one row to the DB. Cached per
      // tab on the client with in-flight deduplication; rate-limited to 60
      // per minute per IP for shared networks.
      config: {
        rateLimit: {
          max: 60,
          timeWindow: "1 minute",
        },
      },
      schema: {
        operationId: "getGoogleOneTapNonce",
        tags: ["Auth"],
        summary: "Get Google One Tap Nonce",
        description:
          "Generates a single-use cryptographic server nonce for Google One Tap sign-in. Embed the returned nonce in google.accounts.id.initialize() before prompting the user.",
        response: {
          200: jsonResponse(
            "Nonce generated.",
            googleOneTapNonceResponseSchema,
          ),
        },
      },
    },
    controller.getGoogleOneTapNonce,
  );

  app.post(
    "/auth/oauth/google/one-tap",
    {
      // Sign-in requests may arrive as text/plain (no CORS preflight).
      preValidation: acceptTextJsonBody,
      // Unauthenticated and each call hits Google + the DB, so cap per IP.
      config: {
        rateLimit: {
          max: 10,
          timeWindow: "1 minute",
        },
      },
      schema: {
        operationId: "googleOneTapLogin",
        tags: ["Auth"],
        summary: "Google One Tap login",
        description:
          "Verifies a Google One Tap ID token and logs the user in, creating or linking an account when needed.",
        body: googleOneTapLoginRequestSchema,
        response: {
          200: jsonResponse("Login successful.", loginResponseSchema),
          202: linkChallengeResponse,
          409: errorResponse(
            "The account is linked to a different Google account.",
          ),
          400: errorResponse("Authentication failed."),
        },
      },
    },
    controller.loginWithGoogleOneTap,
  );

  app.post(
    "/auth/oauth/register",
    {
      // Sign-in requests may arrive as text/plain (no CORS preflight).
      preValidation: acceptTextJsonBody,
      // Unauthenticated; each call hits Google. Capped per IP. Limits are
      // per process.
      config: {
        rateLimit: {
          max: 20,
          timeWindow: "1 minute",
        },
      },
      schema: {
        operationId: "oauthRegister",
        tags: ["Auth"],
        summary: "OAuth Register",
        description: "Registers a user with Google or GitHub OAuth.",
        body: oauthRegisterRequestSchema,
        response: {
          200: jsonResponse(
            "Existing account linked and logged in.",
            loginResponseSchema,
          ),
          201: jsonResponse("Registration successful.", loginResponseSchema),
          202: linkChallengeResponse,
          409: errorResponse(
            "The account is linked to a different Google account.",
          ),
          400: errorResponse(
            "Authentication failed, username taken, or account exists.",
          ),
        },
      },
    },
    controller.register,
  );

  app.post(
    "/auth/oauth/link/confirm",
    {
      // Sign-in requests may arrive as text/plain (no CORS preflight).
      preValidation: acceptTextJsonBody,
      // Unauthenticated guesses at a six-digit code: few per address. The
      // code's own attempt cap bounds the guesses at any one code.
      config: {
        rateLimit: {
          max: 10,
          timeWindow: "1 minute",
        },
      },
      schema: {
        operationId: "confirmOauthLink",
        tags: ["Auth"],
        summary: "Confirm a held Google link",
        description:
          "Links the Google account a sign-in held for an email code, once that code is entered, and signs in. The challenge comes from the 202 answer of the sign-in.",
        body: oauthLinkConfirmRequestSchema,
        response: {
          200: jsonResponse("Linked and signed in.", loginResponseSchema),
          400: errorResponse(
            "The code is wrong, or the challenge is unknown, used or expired.",
          ),
          403: errorResponse("The account cannot be signed in to."),
          409: errorResponse(
            "The account is linked to a different Google account.",
          ),
        },
      },
    },
    controller.confirmLink,
  );

  app.get(
    "/me/connected-accounts",
    {
      preHandler: context.authenticated,
      schema: {
        operationId: "listConnectedAccounts",
        tags: ["Auth"],
        summary: "List the sign-in accounts linked to the account",
        response: {
          200: jsonResponse(
            "The linked accounts.",
            connectedAccountsResponseSchema,
          ),
          401: errorResponse("Unauthorized."),
        },
      },
    },
    controller.listConnectedAccounts,
  );

  app.delete(
    "/me/connected-accounts/google",
    {
      preHandler: context.authenticated,
      schema: {
        operationId: "removeConnectedGoogleAccount",
        tags: ["Auth"],
        summary: "Remove the linked Google account",
        description:
          "Unlinks Google from the account. Signs nobody out; answers 204 also when none was linked.",
        response: {
          401: errorResponse("Unauthorized."),
        },
      },
    },
    controller.removeGoogleAccount,
  );
};

export default oauthRoutes;
