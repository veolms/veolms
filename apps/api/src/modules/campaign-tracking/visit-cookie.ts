import crypto from "node:crypto";

import type { FastifyReply, FastifyRequest } from "fastify";

import { config } from "../../config.ts";

/** The visitor's random id. */
const VISIT_COOKIE = "veo_visit";
/** The coupon code a link's offer gave out. */
const OFFER_COOKIE = "veo_offer";

const DAY_SECONDS = 24 * 60 * 60;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/**
 * Set by the API in its own response so Safari does not cut it to seven days
 * as it does cookies set by script. Host-only (no Domain), and signed with
 * the server secret: an edited cookie fails the check and is ignored.
 */
function setSignedCookie(
  reply: FastifyReply,
  name: string,
  value: string,
  days: number,
): void {
  reply.setCookie(name, value, {
    httpOnly: true,
    // Not by NODE_ENV: production runs with "development" (auth.cookies.ts).
    secure: reply.request.protocol === "https",
    sameSite: "lax",
    path: "/",
    signed: true,
    maxAge: days * DAY_SECONDS,
  });
}

function readSignedCookie(
  request: FastifyRequest,
  name: string,
): string | null {
  const raw = request.cookies?.[name];
  if (!raw) return null;
  const unsigned = request.unsignCookie(raw);
  return unsigned.valid ? unsigned.value || null : null;
}

/**
 * The visitor id of a browser that has no cookie yet. A retry whose first
 * answer was lost gets the same one. Keyed with the server secret, because
 * the page knows the visit's id and must not learn the visitor's.
 */
export function visitorIdFor(
  visitId: string,
  secret: string = config.SESSION_SECRET,
): string {
  const hex = crypto
    .createHmac("sha256", `visit-visitor:${secret}`)
    .update(visitId.toLowerCase())
    .digest("hex");
  // Shaped as a version 4 UUID.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function setVisitorId(reply: FastifyReply, visitorId: string): void {
  setSignedCookie(reply, VISIT_COOKIE, visitorId, 30);
}

export function readVisitorId(request: FastifyRequest): string | null {
  const value = readSignedCookie(request, VISIT_COOKIE);
  return value && UUID_PATTERN.test(value) ? value : null;
}

/** At sign-out, so the next person on this browser does not inherit the visits. */
export function clearVisitorId(reply: FastifyReply): void {
  reply.clearCookie(VISIT_COOKIE, { path: "/" });
}

export function setOfferCode(reply: FastifyReply, code: string): void {
  setSignedCookie(reply, OFFER_COOKIE, code, 7);
}

export function readOfferCode(request: FastifyRequest): string | null {
  return readSignedCookie(request, OFFER_COOKIE);
}
