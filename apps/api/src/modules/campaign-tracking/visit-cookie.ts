import type { FastifyReply, FastifyRequest } from "fastify";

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
