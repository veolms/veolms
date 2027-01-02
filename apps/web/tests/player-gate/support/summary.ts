/**
 * After the last case: one table of the run on the console, and the same as
 * `summary.json` beside the case results.
 */
import fs from "node:fs";
import path from "node:path";

import { readGateEnv } from "./env.ts";
import type { CaseResult } from "./gate.ts";
import { ALL_CASES, EVERY_CASE } from "./limits.ts";

/** Profile folders of this run that a case could not remove in time. */
function removeLeftProfiles(directory: string, runId: string): void {
  let names: string[] = [];
  try {
    names = fs.readdirSync(directory);
  } catch {
    return;
  }
  const prefix = `${runId}-`.replace(/[^\w-]+/gu, "-");
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    try {
      fs.rmSync(path.join(directory, name), { recursive: true, force: true });
    } catch {
      console.log(
        `[player gate] could not remove ${path.join(directory, name)}`,
      );
    }
  }
}

export default function summary(): void {
  const env = readGateEnv();
  removeLeftProfiles(env.profilesDirectory, env.runId);
  const directory = path.join(env.resultsDirectory, env.runId);
  // Also of a run that left no result at all: that is what it has to say.
  fs.mkdirSync(directory, { recursive: true });
  const results: CaseResult[] = [];
  for (const id of EVERY_CASE) {
    const file = path.join(directory, `${id}.json`);
    if (!fs.existsSync(file)) continue;
    results.push(JSON.parse(fs.readFileSync(file, "utf8")) as CaseResult);
  }
  // The reload cases can only run with the gate's own lesson.
  const expected = env.damageUrl ? EVERY_CASE : ALL_CASES;
  const notRun = expected.filter(
    (id) => !results.some((result) => result.case === id),
  );

  const lines = [`\nPlayer gate, run ${env.runId}`, `results: ${directory}`];
  const unexpected: string[] = [];
  for (const result of results) {
    const notPlain = result.checks.filter((check) => check.outcome !== "pass");
    lines.push(
      `  ${result.status.toUpperCase().padEnd(16)} ${result.title}${result.reason ? ` (${result.reason})` : ""}`,
    );
    for (const check of notPlain) {
      lines.push(
        `      ${check.outcome}${check.finding ? ` [finding ${check.finding}]` : ""}: ${check.metric} = ${check.value ?? "not measured"} (${check.limit})`,
      );
      if (check.outcome === "unexpected-pass") {
        unexpected.push(
          `finding ${check.finding} did not show in "${result.title}": ${check.metric} = ${check.value}`,
        );
      }
    }
  }
  for (const id of notRun) {
    lines.push(
      `  ${"NOT RUN".padEnd(16)} ${id} (no result: skipped, left out, or ended before it could write one)`,
    );
  }
  if (unexpected.length) {
    lines.push(
      "",
      "  ************************ UNEXPECTED PASS ************************",
      ...unexpected.map((line) => `  ${line}`),
      "  A known fault did not show. If its fix has landed, remove its entry",
      "  from tests/player-gate/support/limits.ts so the limit becomes hard.",
      "  *****************************************************************",
    );
  }
  console.log(lines.join("\n"));
  fs.writeFileSync(
    path.join(directory, "summary.json"),
    `${JSON.stringify(
      {
        runId: env.runId,
        overlay: env.buildDirectory !== null,
        cases: results.map((result) => ({
          case: result.case,
          status: result.status,
          reason: result.reason,
          metrics: result.metrics,
          notPlain: result.checks.filter((check) => check.outcome !== "pass"),
        })),
        notRun,
        unexpectedPasses: unexpected,
      },
      null,
      2,
    )}\n`,
  );
}
