import type { FastifyInstance } from "fastify";

/** The request hooks a route may list, which plugins add to. */
const ROUTE_HOOKS = [
  "onRequest",
  "preParsing",
  "preValidation",
  "preHandler",
  "preSerialization",
  "onSend",
  "onResponse",
] as const;

/**
 * Gives every route its own copy of the hook lists it was declared with.
 *
 * Modules share one list between many routes (`preHandler: ctx.signedIn`),
 * and @fastify/rate-limit adds a route's limit by pushing onto that list.
 * Fastify reads the lists only once the routes are ready, so a limit pushed
 * for one route reached every route that shared the list: the direct refund
 * (5 a minute) was also counted on the Orders list, its totals and filters,
 * and an admin was refused after a few reloads. Copied here first, a limit
 * stays on the route that asked for it.
 *
 * Add before any plugin that adds hooks to routes (the rate limit first).
 */
export function copyRouteHookArrays(app: FastifyInstance): void {
  app.addHook("onRoute", (route) => {
    const hooks = route as unknown as Record<string, unknown>;
    for (const name of ROUTE_HOOKS) {
      const value = hooks[name];
      if (Array.isArray(value)) hooks[name] = [...value];
    }
  });
}
