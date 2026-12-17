import { readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runChecks } from "./run-checks.ts";
import type { CheckInput, CheckReport } from "./types.ts";

/** A folder this old is a leftover of a run that died; a younger one may be a run still going. */
const LEFTOVER_AGE_MS = 120_000;

/** Best effort: a warm Lambda container keeps /tmp between runs. Never throws. */
async function clearLeftovers() {
  try {
    const base = tmpdir();
    for (const name of await readdir(base)) {
      if (!name.startsWith("veo-check-")) continue;
      try {
        const folder = path.join(base, name);
        if (Date.now() - (await stat(folder)).mtimeMs > LEFTOVER_AGE_MS)
          await rm(folder, { recursive: true, force: true });
      } catch {
        // skip this one
      }
    }
  } catch {
    // no temp folder to list
  }
}

/** The event is what the website's lambda runner sends; the report is what it reads. */
export async function handler(
  event: CheckInput,
): Promise<CheckReport & { nodeVersion: string }> {
  await clearLeftovers();
  // No `env`: runChecks then gives the learner's code only its allowlist
  // (PATH, SystemRoot, TEMP, TMP), never the Lambda's own environment.
  const report = await runChecks(event, {
    node: process.execPath,
    harness: fileURLToPath(new URL("./check-harness.js", import.meta.url)),
  });
  return { ...report, nodeVersion: process.version };
}
