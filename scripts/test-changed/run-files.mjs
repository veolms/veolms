// Runs the test files named in the TEST_FILES setting (a JSON list): one
// machine's part of a plan made with `--plan --machines`.
import path from "node:path";
import { formatScreen } from "./output.mjs";
import { makeRunDir, runSelection, stopEverything } from "./run.mjs";
import { groupOf, toRepoPath } from "./select.mjs";

const repoRoot = path.resolve(import.meta.dirname, "../..");
const selection = {
  apiUnit: [],
  packageUnit: [],
  flows: [],
  journeys: [],
  runAll: false,
  ruleMissing: [],
  notCoveredByJourney: [],
  noTestsNeeded: [],
};
for (const file of JSON.parse(process.env.TEST_FILES)) {
  const group = groupOf(file);
  if (!group) throw new Error(`Not a test file: ${file}`);
  selection[group].push(file);
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
  process.on(signal, stopEverything);
const runDir = makeRunDir(path.join(repoRoot, ".tmp/test-changed"));
const results = await runSelection(selection, { repoRoot, runDir });
const shown = toRepoPath(path.relative(repoRoot, runDir));
// Without the first line: it tells about a plan, which is not made here.
console.log(
  formatScreen(selection, results, shown, 0).split("\n").slice(1).join("\n"),
);
// A list that ran nothing must not look like a pass.
process.exitCode = results.length > 0 && results.every((r) => r.ok) ? 0 : 1;
