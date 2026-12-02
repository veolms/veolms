import { normalizeIP } from "@fastify/rate-limit";
import type { FastifyRequest } from "fastify";

/**
 * Per-route rate limits (@fastify/rate-limit `config.rateLimit`).
 *
 * Counts are shared by every API process and server (api-core
 * rate-limit-store.ts). Over the limit the API answers 429
 * RATE_LIMIT_EXCEEDED with Retry-After.
 *
 * `perAddress`: counted per client address (Cloudflare's CF-Connecting-IP,
 * passed on by Caddy), for routes open to visitors. IPv6 addresses are
 * counted per /56 network, as the plugin does.
 *
 * `perAccount`: counted per signed-in account, else per address; runs
 * after the route's own preHandlers have read the session. For routes a
 * person uses while signed in, so a family or office behind one address
 * does not share one allowance.
 */
export function perAddress(max: number, timeWindow: string) {
  return { max, timeWindow } as const;
}

export function perAccount(max: number, timeWindow: string) {
  return {
    max,
    timeWindow,
    hook: "preHandler",
    keyGenerator: (request: FastifyRequest) =>
      request.user?.id ?? normalizeIP(request.ip),
  } as const;
}

/**
 * Like `perAccount`, but only requests that search are counted: listing
 * without a search term (the catalogue, page builds) is never held back.
 * Spaces alone count as a search, as they do where one is not trimmed.
 */
export function perAccountWhenSearching(
  max: number,
  timeWindow: string,
  searchParams: string[],
) {
  return {
    ...perAccount(max, timeWindow),
    allowList: (request: FastifyRequest) => {
      const query = (request.query ?? {}) as Record<string, unknown>;
      return !searchParams.some(
        (name) => typeof query[name] === "string" && query[name] !== "",
      );
    },
  } as const;
}
