import type {
  GoogleOneTapLoginRequest,
  OauthCallbackRequest,
  OauthLinkConfirmRequest,
  OauthRegisterRequest,
  OauthUrlRequest,
} from "@veolms/contracts";
import type { FastifyReply, FastifyRequest } from "fastify";

import type { AuthContext } from "../shared/auth.context.ts";
import {
  clearOauthStateCookie,
  setOauthStateCookie,
  setSessionCookie,
} from "../shared/auth.cookies.ts";
import { presentLogin } from "../shared/auth.presenters.ts";
import { requestLocation } from "../shared/request-location.ts";
import type { OauthLoginResult } from "./oauth.service.ts";

/** What a provider sign-in sends to the service about the request. */
function signInRequest(request: FastifyRequest) {
  return {
    ip: request.ip,
    userAgent: request.headers["user-agent"] ?? null,
    location: requestLocation(request.headers),
    existingSessionToken: request.cookies["veolms-session"] ?? null,
    logger: request.log,
  };
}

/**
 * A signed-in person gets the session cookie and the login answer. A link
 * held for an email code gets 202 and the challenge, and no cookie.
 */
function answerSignIn(result: OauthLoginResult, reply: FastifyReply) {
  if ("challenge" in result) {
    reply.code(202);
    return result.challenge;
  }
  setSessionCookie(reply, result.session.token);
  return presentLogin(result.user, result.session.mfa);
}

export function createOauthController(context: AuthContext) {
  const { oauthService } = context;

  async function getUrl(
    request: FastifyRequest<{ Body: OauthUrlRequest }>,
    reply: FastifyReply,
  ) {
    const result = await oauthService.createAuthorizationUrl(
      request.body.provider,
      request.body.redirectUri,
      request.log,
    );
    setOauthStateCookie(reply, result.cookie);
    return { url: result.url };
  }

  async function login(
    request: FastifyRequest<{ Body: OauthCallbackRequest }>,
    reply: FastifyReply,
  ) {
    const callback = await oauthService.resolveCallbackProfile(
      request.body,
      request.cookies[oauthService.oauthStateCookieName],
      () => clearOauthStateCookie(reply),
      request.log,
    );

    const result = await oauthService.login(
      request.body.provider,
      callback,
      signInRequest(request),
    );
    return answerSignIn(result, reply);
  }

  async function loginWithGoogleOneTap(
    request: FastifyRequest<{ Body: GoogleOneTapLoginRequest }>,
    reply: FastifyReply,
  ) {
    const result = await oauthService.loginWithGoogleCredential(
      request.body.credential,
      signInRequest(request),
    );
    return answerSignIn(result, reply);
  }

  async function register(
    request: FastifyRequest<{ Body: OauthRegisterRequest }>,
    reply: FastifyReply,
  ) {
    const callback = await oauthService.resolveCallbackProfile(
      request.body,
      request.cookies[oauthService.oauthStateCookieName],
      () => clearOauthStateCookie(reply),
      request.log,
    );

    const result = await oauthService.register(
      request.body,
      callback,
      signInRequest(request),
    );
    if (!("challenge" in result)) reply.code(result.statusCode);
    return answerSignIn(result, reply);
  }

  /** Confirms a held Google link with its emailed code, and signs in. */
  async function confirmLink(
    request: FastifyRequest<{ Body: OauthLinkConfirmRequest }>,
    reply: FastifyReply,
  ) {
    // The answer carries a session; no cache may keep it.
    reply.header("Cache-Control", "no-store");
    const result = await oauthService.confirmOauthLink(
      request.body,
      signInRequest(request),
    );
    // A confirmed link always signs in: there is no second challenge.
    setSessionCookie(reply, result.session.token);
    return presentLogin(result.user, result.session.mfa);
  }

  async function getGoogleOneTapNonce(
    _request: FastifyRequest,
    _reply: FastifyReply,
  ) {
    const result = await oauthService.createGoogleOneTapNonce();
    return { nonce: result.nonce, expiresAt: result.expiresAt.toISOString() };
  }

  /** The signed-in person's linked sign-in methods. */
  async function listConnectedAccounts(
    request: FastifyRequest,
    reply: FastifyReply,
  ) {
    reply.header("Cache-Control", "no-store");
    const accounts = await oauthService.listConnectedAccounts(request.user!.id);
    return {
      accounts: accounts.map((account) => ({
        provider: account.provider,
        email: account.email,
        linkedAt: account.linkedAt.toISOString(),
      })),
    };
  }

  /** The signed-in person removes their own Google link. */
  async function removeGoogleAccount(
    request: FastifyRequest,
    reply: FastifyReply,
  ) {
    await oauthService.removeOwnConnectedAccount(request.user!.id, request.ip);
    return reply.code(204).send();
  }

  return {
    listConnectedAccounts,
    removeGoogleAccount,
    getUrl,
    login,
    loginWithGoogleOneTap,
    register,
    confirmLink,
    getGoogleOneTapNonce,
  };
}

export type OauthController = ReturnType<typeof createOauthController>;
