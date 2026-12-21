// pnpm test:changed [--base <ref>] [--all] [--failed] [--plan]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { getChanges } from "./changes.mjs";
import { buildFlowMap, modulesReached } from "./flow-map.mjs";
import { buildImportMap, testsFor } from "./import-map.mjs";
import { formatPlan, formatScreen } from "./output.mjs";
import { runSelection } from "./run.mjs";
import { groupOf, selectTests, toRepoPath } from "./select.mjs";

const repoRoot = path.resolve(import.meta.dirname, "../..");
const { values: flags } = parseArgs({
  options: {
    base: { type: "string" },
    all: { type: "boolean", default: false },
    failed: { type: "boolean", default: false },
    plan: { type: "boolean", default: false },
  },
});

const rules = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "rules.json"), "utf8"),
);
const lastFile = path.join(repoRoot, ".tmp/test-changed/last.json");
const lastFailed = fs.existsSync(lastFile)
  ? JSON.parse(fs.readFileSync(lastFile, "utf8")).failed
  : [];

const { base, changed, error } = getChanges({
  cwd: repoRoot,
  base: flags.base,
});

const allTests = { apiUnit: [], packageUnit: [], flows: [], journeys: [] };
const listed = execFileSync(
  "git",
  ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
  {
    cwd: repoRoot,
    encoding: "utf8",
  },
);
for (const file of new Set(
  listed.split("\0").filter(Boolean).map(toRepoPath),
)) {
  const group = groupOf(file);
  if (group && fs.existsSync(path.join(repoRoot, file)))
    allTests[group].push(file);
}
for (const group of Object.keys(allTests)) allTests[group].sort();

// The import map and flow map take a few seconds, so they are built only when needed.
let importers;
let flowMap;
const lazyTestsFor = (file) => {
  importers ??= buildImportMap(repoRoot);
  return testsFor(importers, (p) => groupOf(p) !== null)(file);
};
const flowsFor = (file) => {
  if (!file.startsWith("apps/api/src/") && !file.startsWith("packages/"))
    return null;
  importers ??= buildImportMap(repoRoot);
  flowMap ??= buildFlowMap(repoRoot);
  const flowsOf = (modules) =>
    [...new Set([...modules].flatMap((m) => flowMap.get(m) ?? []))].sort();
  const own = file.match(/^apps\/api\/src\/modules\/([^/]+)\//)?.[1];
  if (own) return { flows: flowsOf([own]), via: `part of API module ${own}` };
  const reached = modulesReached(importers, file);
  if (reached.appLevel) return null;
  if (!reached.apiReached) return { flows: [], via: "not used by the API" };
  return {
    flows: flowsOf(reached.modules),
    via: `used by API modules ${[...reached.modules].sort().join(", ")}`,
  };
};

const selection = selectTests({
  changed,
  testsFor: lazyTestsFor,
  flowsFor,
  rules,
  lastFailed,
  allTests,
  forceAll: flags.all || error !== null,
  forceAllReason: flags.all
    ? "asked with --all"
    : `could not find the base: ${error}`,
  onlyFailed: flags.failed,
});

const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const runDir = path.join(repoRoot, ".tmp/test-changed", stamp);
const runDirShown = toRepoPath(path.relative(repoRoot, runDir));
fs.mkdirSync(runDir, { recursive: true });
fs.writeFileSync(path.join(runDir, "plan.md"), formatPlan(selection, changed));

if (flags.plan) {
  console.log(formatScreen(selection, [], runDirShown, changed.length));
  console.log("plan only: nothing was run");
} else {
  const results = await runSelection(selection, { repoRoot, runDir });
  const failed = new Set();
  for (const r of results) {
    if (r.ok) continue;
    const files = r.failures.map((f) => f.file).filter((f) => f && groupOf(f));
    for (const f of files.length > 0 ? files : r.files) failed.add(f);
  }
  fs.writeFileSync(
    lastFile,
    JSON.stringify({ failed: [...failed].sort() }, null, 2),
  );
  fs.writeFileSync(
    path.join(runDir, "report.json"),
    JSON.stringify(
      {
        base,
        changed,
        selection: {
          ...selection,
          reasons: Object.fromEntries(selection.reasons),
        },
        results,
      },
      null,
      2,
    ),
  );
  console.log(formatScreen(selection, results, runDirShown, changed.length));
  process.exitCode = results.some((r) => !r.ok) ? 1 : 0;
}
