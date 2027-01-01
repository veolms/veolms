import { createDatabase } from "@veolms/database";
import { startApiServer } from "@veolms/api-core";
import { PLAYER_SWITCHES } from "@veolms/contracts";

import { createApp } from "./app.ts";
import { config } from "./config.ts";
import { logger } from "./lib/logger.ts";

const database = createDatabase(config.DATABASE_URL, {
  applicationName: "veolms-api",
});
const app = await createApp({ database, logger });

const unknownSwitches = config.PLAYER_SWITCHES_OFF.filter(
  (name) => !PLAYER_SWITCHES.some((known) => known === name),
);
if (unknownSwitches.length > 0) {
  // A misspelt name turns nothing off.
  app.log.warn(
    { unknownSwitches, known: PLAYER_SWITCHES },
    "PLAYER_SWITCHES_OFF has names this version does not know.",
  );
}

// Listening, graceful shutdown (requests in progress are let finish) and
// the pm2 "ready" signal for zero-downtime reloads.
await startApiServer({
  app,
  database,
  host: config.API_HOST,
  port: config.API_PORT,
});
