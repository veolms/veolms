// Reusable test discovery and selective-selection wiring shared by the normal
// runner and the non-executing selection verification command.
import fs from "node:fs";
import path from "node:path";
import { readAtBase } from "./changes.mjs";
import { baseRoutesOf, buildFlowMap, modulesReached } from "./flow-map.mjs";
import { buildImportMap, testsFor } from "./import-map.mjs";
import { groupOf, selectTests, toRepoPath } from "./select.mjs";
import { RunnerError, describeFsError } from "./state.mjs";

const byText = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

const GROUPS = ["apiUnit", "packageUnit", "flows", "journeys"];

function assertStringArray(value, name) {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new RunnerError(
      `test:changed rules.json is invalid: "${name}" must be an array of strings.`,
    );
  }
}

export function loadRules(repoRoot) {
  const file = path.join(repoRoot, "scripts/test-changed/rules.json");
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (error) {
    throw new RunnerError(
      `test:changed could not read its rules at ${toRepoPath(path.relative(repoRoot, file))}: ${error?.message ?? error}`,
      { cause: error },
    );
  }
  let rules;
  try {
    rules = JSON.parse(text);
  } catch (error) {
    throw new RunnerError(
      `test:changed rules at ${toRepoPath(path.relative(repoRoot, file))} are not valid JSON: ${error?.message ?? error}`,
      { cause: error },
    );
  }
  if (!rules || typeof rules !== "object") {
    throw new RunnerError("test:changed rules.json must contain an object.");
  }
  assertStringArray(rules.runAll, "runAll");
  assertStringArray(rules.noTests, "noTests");
  if (!Array.isArray(rules.areas)) {
    throw new RunnerError(
      'test:changed rules.json is invalid: "areas" must be an array.',
    );
  }
  for (const [index, area] of rules.areas.entries()) {
    if (!area || typeof area !== "object" || typeof area.name !== "string") {
      throw new RunnerError(
        `test:changed rules.json is invalid: areas[${index}] needs a string "name".`,
      );
    }
    assertStringArray(area.paths, `areas[${index}].paths`);
    assertStringArray(area.flows, `areas[${index}].flows`);
    assertStringArray(area.journeys, `areas[${index}].journeys`);
  }
  return rules;
}

export function discoverTests(repoRoot, repoFiles) {
  const allTests = Object.fromEntries(GROUPS.map((group) => [group, []]));
  const seen = new Set();
  for (const raw of repoFiles ?? []) {
    const file = toRepoPath(raw);
    if (!file || seen.has(file)) continue;
    seen.add(file);
    const group = groupOf(file);
    if (!group) continue;
    let stat;
    try {
      stat = fs.statSync(path.join(repoRoot, file));
    } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "ENOTDIR") continue;
      throw describeFsError("inspect test file", file, error);
    }
    if (stat.isFile()) allTests[group].push(file);
  }
  for (const group of GROUPS)
    allTests[group] = [...new Set(allTests[group])].sort(byText);
  return allTests;
}

// Creates the lazy import/flow-map selection wiring once per run. Both map
// builds stay lazy and their results are reused across changed files.
export function createSelectionBuilder({
  repoRoot,
  changed,
  base,
  allTests,
  readBase = readAtBase,
}) {
  let importers;
  let flowMap;
  let baseRoutes;
  const testsCache = new Map();
  const flowsCache = new Map();

  const getImporters = () => {
    importers ??= buildImportMap(repoRoot);
    return importers;
  };

  const lazyTestsFor = (file) => {
    if (testsCache.has(file)) return testsCache.get(file);
    const hits = testsFor(getImporters(), (p) => groupOf(p) !== null)(file);
    testsCache.set(file, hits);
    return hits;
  };

  const flowsFor = (file) => {
    if (!file.startsWith("apps/api/src/") && !file.startsWith("packages/"))
      return null;
    if (flowsCache.has(file)) return flowsCache.get(file);
    const map = getImporters();
    if (flowMap === undefined) {
      baseRoutes ??= baseRoutesOf(changed, (changedFile) =>
        readBase({ cwd: repoRoot, base, path: changedFile }),
      );
      flowMap = buildFlowMap(repoRoot, baseRoutes);
    }
    const flowsOf = (modules) =>
      [...new Set([...modules].flatMap((m) => flowMap.get(m) ?? []))].sort(
        byText,
      );
    const reached = modulesReached(map, file);
    let result;
    if (reached.appLevel) result = null;
    else if (!reached.apiReached)
      result = { flows: [], via: "not used by the API" };
    else
      result = {
        flows: flowsOf(reached.modules),
        via: `used by API modules ${[...reached.modules].sort(byText).join(", ")}`,
      };
    flowsCache.set(file, result);
    return result;
  };

  return ({ rules, lastFailed = [], error = null, flags = {} }) =>
    selectTests({
      changed,
      testsFor: lazyTestsFor,
      flowsFor,
      rules,
      lastFailed,
      allTests,
      forceAll: Boolean(flags.all) || error !== null,
      forceAllReason: flags.all
        ? "asked with --all"
        : error !== null
          ? `could not find the base: ${error}`
          : undefined,
      onlyFailed: Boolean(flags.failed),
    });
}
