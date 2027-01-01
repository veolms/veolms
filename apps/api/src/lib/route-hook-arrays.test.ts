import assert from "node:assert/strict";
import { test } from "node:test";

import fastifyRateLimit from "@fastify/rate-limit";
import { copyRouteHookArrays } from "@veolms/api-core";
import Fastify, { type preHandlerHookHandler } from "fastify";

/**
 * Two routes sharing one list of sign-in checks, the second with a tight
 * limit, as the Orders routes and the direct refund are declared.
 */
async function ordersLikeApp(copyHooks: boolean) {
  const app = Fastify();
  if (copyHooks) copyRouteHookArrays(app);
  await app.register(fastifyRateLimit, { global: false });
  const signedIn: preHandlerHookHandler[] = [async () => {}];
  app.get("/orders", { preHandler: signedIn }, async () => ({ ok: true }));
  app.post(
    "/orders/:id/refund",
    {
      preHandler: signedIn,
      config: {
        rateLimit: { max: 2, timeWindow: "1 minute", hook: "preHandler" },
      },
    },
    async () => ({ ok: true }),
  );
  await app.ready();
  return app;
}

async function listStatuses(copyHooks: boolean) {
  const app = await ordersLikeApp(copyHooks);
  const statuses: number[] = [];
  for (let i = 0; i < 6; i += 1) {
    statuses.push(
      (await app.inject({ method: "GET", url: "/orders" })).statusCode,
    );
  }
  const refunds: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    refunds.push(
      (await app.inject({ method: "POST", url: "/orders/1/refund" }))
        .statusCode,
    );
  }
  await app.close();
  return { statuses, refunds };
}

await test("a route's limit stays on that route, not on routes sharing its checks", async () => {
  const { statuses, refunds } = await listStatuses(true);
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 200]);
  // The refund keeps its own limit.
  assert.deepEqual(refunds, [200, 200, 429]);
});

await test("without the copy, the refund's limit leaked onto the list (the bug)", async () => {
  const { statuses } = await listStatuses(false);
  assert.ok(
    statuses.includes(429),
    `expected a 429, got ${statuses.join(",")}`,
  );
});
