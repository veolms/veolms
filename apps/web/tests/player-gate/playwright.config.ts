/**
 * The player gate: a real browser playing real lessons on the site named by
 * PLAYER_GATE_URL. What it checks and how to run it: README.md here.
 *
 * Separate from the journeys (../../playwright.config.ts): it starts no
 * server of its own and tests whatever site it is pointed at.
 */
import { defineConfig } from "@playwright/test";

import { missingInput, readGateEnv } from "./support/env.ts";

// Sets the run's id before the workers start, so every case of one run
// writes into one results folder.
const missing = missingInput(readGateEnv());
if (missing) throw new Error(missing);

export default defineConfig({
  testDir: "./cases",
  testMatch: "*.spec.ts",
  outputDir: "../../test-results/player-gate-playwright",
  globalTeardown: "./support/summary.ts",
  // One browser at a time: two would measure each other.
  workers: 1,
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  // No retries: a case that passes on its second try has still failed once.
  retries: 0,
  // A case waits up to three minutes for memory and then plays for a minute
  // or two; the older-laptop case alone can take two minutes to start.
  timeout: 420_000,
  reporter: [["list"]],
});
