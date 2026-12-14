import type {
  OauthCallbackRequest,
  OauthProvider,
  OauthRegisterRequest,
} from "@veolms/contracts";
import { createCorsMatcher } from "@veolms/api-core";
import { googleSignIn } from "@veolms/config";

import { isFeatureOn } from "../../authorization/permission-cache.ts";

import { config } from "../../../config.ts";
import { AppError } from "../../../lib/errors.ts";
import type { OtpService } from "../otp/otp.service.ts";
import { OAUTH_STATE_COOKIE } from "../shared/auth.constants.ts";
import type {
  AuthLogger,
  EstablishedSession,
  SessionUser,
} from "../shared/auth.types.ts";
import {
  generatePkce,
  pkceChallenge,
  generateRandomToken,
  hashToken,
} from "../shared/auth.utils.ts";
import {
  fetchOauthProfile,
  verifyGoogleIdToken,
  verifyOauthState,
  type OauthProfile,
  type OauthProviderName,
} from "./oauth.provider.ts";
import {
  assertGoogleSignInAvailable,
  resolveGoogleSignInStatus,
} from "./google-availability.ts";
import { consumeOauthNonce, insertOauthNonce } from "./oauth.repository.ts";
import {
  listConnectedAccounts,
  removeConnectedAccount,
} from "./connected-accounts.ts";
import { createOauthLinkConfirm } from "./oauth-link-confirm.ts";
import {
  createOauthSignIn,
  type OauthLinkChallenge,
  type OauthSignInOptions,
  type OauthSignInRequest,
} from "./oauth-sign-in.ts";

const ALLOW_MOCK_OAUTH =
  config.NODE_ENV === "development" && config.OAUTH_ALLOW_MOCK_CODES;

const corsMatcher = createCorsMatcher(config);

/**
 * The address the provider sends the visitor back to must be a page of this
 * platform's own web app: an http(s) URL on an origin the API already
 * accepts requests from, or one Google sign-in names as the site's own
 * (`returnOrigins`). The provider checks the address against its own list
 * too; this stops the API handing out a sign-in link to anywhere else.
 */
function assertAllowedRedirectUri(
  redirectUri: string,
  returnOrigins: readonly string[],
  logger?: AuthLogger,
): void {
  let url: URL | undefined;
  try {
    url = new URL(redirectUri);
  } catch {
    url = undefined;
  }

  if (
    !url ||
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    !(
      corsMatcher.isAllowedOrigin(url.origin) ||
      returnOrigins.includes(url.origin)
    )
  ) {
    // An operator who serves the web app from an origin missing from
    // WEB_URL / CORS_ORIGINS sees why social sign-in stopped there.
    logger?.warn(
      { origin: url?.origin ?? null },
      "Refused an OAuth return address outside the allowed origins",
    );
    throw new AppError(
      400,
      "INVALID_REDIRECT_URI",
      "This sign-in return address is not allowed.",
    );
  }
}

/** A signed-in person, or a link held for an email code (202). */
export type OauthLoginResult =
  | { user: SessionUser & { roles: string[] }; session: EstablishedSession }
  | { challenge: OauthLinkChallenge };

export type OauthRegisterResult =
  | {
      statusCode: 200 | 201;
      user: SessionUser & { roles: string[] };
      session: EstablishedSession;
    }
  | { challenge: OauthLinkChallenge };

export interface OauthServiceOptions extends Omit<
  OauthSignInOptions,
  "otpService"
> {
  /** Sends the code that confirms a held link, and checks it. */
  otpService: Pick<
    OtpService,
    "sendOauthLinkOtp" | "assertOtpMatches" | "consumeOtpWithin"
  >;
  /** The academy's own setting (Platform > Security) for Google sign-in. */
  googleSignInEnabled: () => Promise<boolean>;
}

export function createOauthService({
  database,
  googleSignInEnabled,
  ...signInDependencies
}: OauthServiceOptions) {
  const { signInWithProvider } = createOauthSignIn({
    database,
    ...signInDependencies,
  });
  const { confirmOauthLink } = createOauthLinkConfirm({
    database,
    authService: signInDependencies.authService,
    sessionService: signInDependencies.sessionService,
    otpService: signInDependencies.otpService,
    // A link held while Google was on is not made once it is off.
    assertProviderAvailable: async (provider) => {
      if (provider === "google") {
        assertGoogleSignInAvailable(await googleStatus());
      }
    },
  });

  /** Whether Google sign-in may be used on this site right now. */
  async function googleStatus() {
    return await resolveGoogleSignInStatus({
      featureOn: () => isFeatureOn(database, "google_sign_in"),
      academyEnabled: googleSignInEnabled,
      google: googleSignIn(config),
    });
  }

  /** The providers' clients for this request (Google's may vary by site). */
  function providerCredentials() {
    const google = googleSignIn(config);
    return {
      googleClientId: google.clientId,
      googleClientSecret: google.clientSecret,
      githubClientId: config.GITHUB_CLIENT_ID,
      githubClientSecret: config.GITHUB_CLIENT_SECRET,
    };
  }

  async function getPublicConfig() {
    const google = googleSignIn(config);
    const status = await googleStatus();
    return {
      // No client is handed out for a site where Google is off.
      googleClientId: status.available ? google.clientId : "",
      googlePromptsOnPage: google.promptsOnPage,
      googleSignInAvailable: status.available,
    };
  }

  async function createAuthorizationUrl(
    provider: OauthProvider,
    redirectUri: string,
    logger?: AuthLogger,
  ) {
    if (provider === "google")
      assertGoogleSignInAvailable(await googleStatus());
    const google = googleSignIn(config);
    assertAllowedRedirectUri(redirectUri, google.returnOrigins, logger);

    const state =
      (provider === "google" ? google.relay?.newState?.() : undefined) ??
      generateRandomToken();
    let url: string;
    let codeVerifier: string | undefined;

    if (provider === "google") {
      // A relay may make the secret itself (see GoogleSignInRelay): then it
      // is not put in the cookie, and is made again when the code returns.
      const derived = google.relay?.codeVerifier?.(state);
      const pkce = derived
        ? { verifier: derived, challenge: pkceChallenge(derived) }
        : generatePkce();
      codeVerifier = derived ? undefined : pkce.verifier;
      // Through a relay, Google returns to the relay with the state sealed
      // around the page to return to; the page gets the plain state back,
      // which the cookie below is checked against as usual.
      url =
        "https://accounts.google.com/o/oauth2/v2/auth?" +
        new URLSearchParams({
          client_id: google.clientId,
          redirect_uri: google.relay?.redirectUri ?? redirectUri,
          state: google.relay
            ? google.relay.sealState(state, redirectUri)
            : state,
          response_type: "code",
          scope: "openid profile email",
          code_challenge: pkce.challenge,
          code_challenge_method: "S256",
        }).toString();
    } else {
      url =
        "https://github.com/login/oauth/authorize?" +
        new URLSearchParams({
          client_id: config.GITHUB_CLIENT_ID || "",
          redirect_uri: redirectUri,
          state,
          scope: "user:email",
        }).toString();
    }

    return {
      url,
      state,
      cookie: {
        state,
        provider,
        ...(codeVerifier ? { code_verifier: codeVerifier } : {}),
      },
    };
  }

  async function resolveCallbackProfile(
    request: OauthCallbackRequest,
    cookieValue: string | undefined,
    onStateValidated?: () => void,
    logger?: AuthLogger,
  ): Promise<OauthProfile> {
    // Before the state or the code is looked at.
    if (request.provider === "google") {
      assertGoogleSignInAvailable(await googleStatus());
    }
    const oauthCode = request.code || request.token;

    if (!oauthCode) {
      throw new AppError(
        400,
        "CODE_REQUIRED",
        "OAuth code or token is required.",
      );
    }

    const isMock = ALLOW_MOCK_OAUTH && oauthCode.startsWith("mock_");
    let codeVerifier: string | undefined;

    if (!isMock) {
      ({ codeVerifier } = verifyOauthState({
        cookieValue,
        provider: request.provider,
        state: request.state,
      }));
      onStateValidated?.();
    }

    // The code is exchanged with the return address it was issued for: the
    // relay's, when Google was sent there.
    const relay =
      request.provider === "google" ? googleSignIn(config).relay : null;
    if (
      !isMock &&
      relay?.ownsState &&
      !(request.state && relay.ownsState(request.state))
    ) {
      throw new AppError(
        400,
        "OAUTH_STATE_MISMATCH",
        "This sign-in did not start here. Please start again.",
      );
    }
    if (!isMock && relay?.codeVerifier && request.state) {
      codeVerifier = relay.codeVerifier(request.state);
    }
    const profile = await fetchOauthProfile({
      provider: request.provider,
      code: oauthCode,
      redirectUri: relay?.redirectUri ?? request.redirectUri,
      codeVerifier,
      credentials: providerCredentials(),
      allowMockCodes: ALLOW_MOCK_OAUTH,
      logger,
    });

    return profile;
  }

  /** One-hour window - users may leave the One Tap prompt on screen a while. */
  const ONE_TAP_NONCE_TTL_MS = 60 * 60 * 1_000;

  async function createGoogleOneTapNonce() {
    assertGoogleSignInAvailable(await googleStatus());
    const nonce = generateRandomToken();
    const tokenHash = hashToken(nonce);
    const expiresAt = new Date(Date.now() + ONE_TAP_NONCE_TTL_MS);
    await insertOauthNonce(database, tokenHash, expiresAt);
    return { nonce, expiresAt };
  }

  async function loginWithGoogleCredential(
    credential: string,
    request: OauthSignInRequest,
    verify: (credential: string) => Promise<OauthProfile> = (value) =>
      verifyGoogleIdToken(value, googleSignIn(config).clientId),
  ) {
    assertGoogleSignInAvailable(await googleStatus());
    const profile = await verify(credential);

    // Reject tokens that were not initialised with a server-issued nonce.
    if (!profile.nonce) {
      throw new AppError(
        401,
        "ONE_TAP_NONCE_INVALID",
        "This sign-in prompt has expired. Please try again.",
      );
    }
    const tokenHash = hashToken(profile.nonce);
    const consumed = await consumeOauthNonce(database, tokenHash, new Date());
    if (!consumed) {
      throw new AppError(
        401,
        "ONE_TAP_NONCE_INVALID",
        "This sign-in prompt has expired. Please try again.",
      );
    }

    return login("google", profile, request, "google_one_tap");
  }

  /** The code flow's sign-in; its session is marked with the provider. */
  async function login(
    provider: OauthProviderName,
    profile: OauthProfile,
    request: OauthSignInRequest,
    authMethod: string = provider,
  ): Promise<OauthLoginResult> {
    const result = await signInWithProvider(provider, profile, request, {
      authMethod,
    });
    if ("challenge" in result) return result;
    return { user: result.user, session: result.session };
  }

  async function register(
    request: OauthRegisterRequest,
    profile: OauthProfile,
    requestMeta: OauthSignInRequest,
  ): Promise<OauthRegisterResult> {
    const result = await signInWithProvider(
      request.provider,
      profile,
      requestMeta,
      {
        authMethod: request.provider,
        newAccount: {
          ...(request.username ? { username: request.username } : {}),
          ...(request.displayName ? { displayName: request.displayName } : {}),
        },
        refuseKnownAccount: true,
      },
    );
    if ("challenge" in result) return result;
    return {
      statusCode: result.created ? 201 : 200,
      user: result.user,
      session: result.session,
    };
  }

  return {
    getPublicConfig,
    createAuthorizationUrl,
    resolveCallbackProfile,
    createGoogleOneTapNonce,
    loginWithGoogleCredential,
    login,
    register,
    confirmOauthLink,
    listConnectedAccounts: (userId: string) =>
      listConnectedAccounts(database, userId),
    removeOwnConnectedAccount: (userId: string, ip?: string | null) =>
      removeConnectedAccount(database, {
        userId,
        actorUserId: userId,
        method: "self",
        ip: ip ?? null,
      }),
    oauthStateCookieName: OAUTH_STATE_COOKIE,
  };
}

export type OauthService = ReturnType<typeof createOauthService>;
