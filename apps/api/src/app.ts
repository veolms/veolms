import { fileURLToPath } from "node:url";

import type { Database } from "@veolms/database";
import type { FastifyInstance, FastifyServerOptions } from "fastify";
import type { Kysely } from "kysely";

import { createVeoLMSApi } from "@veolms/api-core";
import type { ApiPlugin } from "@veolms/api-core";

import { config } from "./config.ts";
import { registerAppHooks } from "./app-hooks.ts";
import { loadSavedStorage } from "./modules/auth/setup/setup-storage.ts";
import { registerBackgroundJobs } from "./background-jobs.ts";
import { systemClock, type Clock } from "./lib/clock.ts";
import { createServices, type AppServices } from "./services/index.ts";
import type { RoutePluginOptions } from "./lib/route-plugin.ts";

// Re-export so the rest of the codebase continues to import from this module.
export { AppError, httpError, registerErrorHandler } from "@veolms/api-core";
export type { CoreAppServices } from "@veolms/api-core";

export { API_ROUTE_PREFIX } from "@veolms/api-core";

interface CreateAppOptions {
  database: Kysely<Database>;
  logger?: FastifyServerOptions["logger"];
  /** Overridable so tests can supply stubs instead of real gateways. */
  services?: AppServices;
  /**
   * The clock the API reads. Every caller uses the system clock; the tests
   * inject a mutable one so a learning day can be moved without touching
   * the machine's clock.
   */
  clock?: Clock;
  /** Cloud-only plugins (passed from cloud's thin app). */
  plugins?: ApiPlugin<Database>[];
}

/**
 * Assembles the VeoLMS Fastify application.
 *
 * Delegates all wiring to `@veolms/api-core`'s `createVeoLMSApi`, passing
 * the app-local `modules/` directory, background job registration, and
 * route plugin options. Any cloud `plugins` are forwarded to the factory and
 * registered after core setup.
 */
export async function createApp({
  database,
  logger = true,
  services,
  clock = systemClock,
  plugins,
}: CreateAppOptions): Promise<FastifyInstance> {
  if (config.NODE_ENV === "production" && clock !== systemClock) {
    throw new Error("A non-system clock may only be used in tests.");
  }
  // Before anything is built from the storage settings. There is no logger
  // yet, so a failure is kept for the app's.
  const storageErrors: [object, string][] = [];
  await loadSavedStorage(database, {
    error: (details, message) => storageErrors.push([details, message]),
  });
  const app = await createVeoLMSApi({
    database,
    logger,
    registerHooks: registerAppHooks,
    services: (fastifyApp) =>
      services ?? createServices({ config, logger: fastifyApp.log }),
    config,
    modulesDir: fileURLToPath(new URL("./modules", import.meta.url)),
    registerJobs: (fastifyApp, opts) =>
      registerBackgroundJobs(fastifyApp, {
        database: opts.database,
        services: opts.services,
        clock,
      }),
    routePluginOptions: (paymentEventQueue, appServices) =>
      ({
        prefix: "/v1",
        database,
        services: appServices,
        clock,
        paymentEventQueue,
      }) satisfies RoutePluginOptions,
    plugins,
  });
  for (const [details, message] of storageErrors) {
    app.log.error(details, message);
  }
  return app;
}
