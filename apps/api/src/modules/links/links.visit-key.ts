import type { FastifyRequest } from "fastify";

import { secureCompare } from "../../lib/secure-compare.ts";

/** The header the website Worker sends its key in (short-links.js). */
export const VISIT_KEY_HEADER = "x-veolms-links-key";

/**
 * Whether a visit report came from the website Worker.
 *
 * `POST /links/visits` is public (the Worker has no session) and a link's id
 * is public too (`/links/resolve`), so without a proof anyone can raise a
 * link's visit count from a script, never opening the link. The proof is a
 * key only the Worker and the API hold.
 *
 * With no key configured every report is trusted, as before the key
 * existed, so a release does not stop counting before the key is set on
 * both sides.
 */
export function isVisitReportTrusted(
  presented: string | string[] | undefined,
  expected: string | undefined,
): boolean {
  if (!expected) return true;
  if (typeof presented !== "string" || presented.length === 0) return false;
  return secureCompare(presented, expected);
}

/** Whether the website Worker sent this: never so while no key is set. */
export const isFromWebsiteWorker = (
  request: Pick<FastifyRequest, "headers">,
  expected: string | undefined,
): boolean =>
  Boolean(expected) &&
  isVisitReportTrusted(request.headers[VISIT_KEY_HEADER], expected);
