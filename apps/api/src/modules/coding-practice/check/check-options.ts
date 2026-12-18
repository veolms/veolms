import type { FastifyBaseLogger } from "fastify";
import { config } from "../../../config.ts";
import { getCodeCheckRunner } from "./check-runner.ts";
import { sealingKeys } from "./sealing-keys.ts";

/** What both learner-service construction sites pass, so they cannot drift. */
export function learnerCheckOptions(logger: FastifyBaseLogger) {
  return {
    // Read at call time so flow tests can swap the runner under a built app.
    runner: () => getCodeCheckRunner(config, logger),
    sealing: sealingKeys(config, logger),
    logger,
  };
}
