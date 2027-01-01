import type { FastifyReply } from "fastify";

import {
  OAUTH_STATE_COOKIE,
  OAUTH_STATE_TTL_SECONDS,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  SETUP_COOKIE,
  SETUP_SESSION_TTL_SECONDS,
} from "./auth.constants.ts";

/**
 * Shared cookie attributes. Cookies are `Secure` whenever the request came
 * over HTTPS (Caddy passes X-Forwarded-Proto; TRUST_PROXY lets Fastify read
 * it), so they are never sent over plain HTTP. Plain-HTTP local development
 * still gets its cookies: a Secure cookie set over HTTP would be dropped.
 *
 * This used to follow NODE_ENV === "production", but production runs with
 * NODE_ENV=development on purpose, so live cookies went out without Secure.
 */
function baseOptions(reply: FastifyReply) {
  return {
    httpOnly: true,
    secure: reply.request.protocol === "https",
    sameSite: "lax",
    path: "/",
  } as const;
}

export function setSessionCookie(reply: FastifyReply, token: string): void {
  reply.setCookie(SESSION_COOKIE, token, {
    ...baseOptions(reply),
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(reply: FastifyReply): void {
  reply.clearCookie(SESSION_COOKIE, { path: "/" });
  // A page inside the editor holds a second cookie of the same name (see
  // setEmbeddedSessionCookie); a clear for the usual one leaves it behind.
  // Written by hand: clearCookie keys by name and path and would replace
  // the clear above.
  reply.header(
    "Set-Cookie",
    `${SESSION_COOKIE}=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/; HttpOnly; Secure; SameSite=None; Partitioned`,
  );
}

export function setOauthStateCookie(
  reply: FastifyReply,
  payload: { state: string; provider: string; code_verifier?: string },
): void {
  reply.setCookie(OAUTH_STATE_COOKIE, JSON.stringify(payload), {
    ...baseOptions(reply),
    maxAge: OAUTH_STATE_TTL_SECONDS,
  });
}

export function clearOauthStateCookie(reply: FastifyReply): void {
  reply.clearCookie(OAUTH_STATE_COOKIE, { path: "/" });
}

/**
 * Issues the setup session as a signed cookie carrying its own expiry.
 *
 * This replaced a per-process in-memory Map of valid session ids, which lost
 * every session on restart, could not work behind more than one API instance,
 * and only pruned expired entries when they happened to be looked up. Signing
 * (via the secret `@fastify/cookie` is registered with) makes the value
 * unforgeable without server state.
 */
export function setSetupCookie(reply: FastifyReply, expiresAt: number): void {
  reply.setCookie(SETUP_COOKIE, JSON.stringify({ exp: expiresAt }), {
    ...baseOptions(reply),
    signed: true,
    maxAge: SETUP_SESSION_TTL_SECONDS,
  });
}

export function clearSetupCookie(reply: FastifyReply): void {
  reply.clearCookie(SETUP_COOKIE, { path: "/" });
}

/**
 * The login of a page shown inside the VS Code editor. The editor's frame
 * is another site, so the cookie must be allowed there (`SameSite=None`,
 * `Secure`) and is kept apart per embedding site (`Partitioned`). Only the
 * embed route sets it; normal sign-in cookies keep `SameSite=Lax`.
 */
export function setEmbeddedSessionCookie(
  reply: FastifyReply,
  token: string,
): void {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    partitioned: true,
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}
