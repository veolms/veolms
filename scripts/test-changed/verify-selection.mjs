// Selection verification command: compares what test:changed would select with
// a full or conservatively relevant test set. It never executes any tests and
// never writes last.json/report.json from a test run.
import path from "node:path";
import { parseArgs } from "node:util";
import { getChanges } from "./changes.mjs";
import {
  compareSelections,
  completeTestSet,
  formatSelectionAudit,
  fullRelevantTestSet,
} from "./selection-audit.mjs";
import {
  createSelectionBuilder,
  discoverTests,
  loadRules,
} from "./selection-context.mjs";
import { groupOf, toRepoPath } from "./select.mjs";
import {
  RunnerError,
  readJsonState,
  runnerStateDir,
  writeFileAtomic,
} from "./state.mjs";

const repoRoot = path.resolve(import.meta.dirname, "../..");

function parseFlags() {
  try {
    return parseArgs({
      options: {
        base: { type: "string" },
        all: { type: "boolean", default: false },
        failed: { type: "boolean", default: false },
        against: { type: "string", default: "relevant" },
        json: { type: "boolean", default: false },
        report: { type: "string" },
      },
    }).values;
  } catch (error) {
    throw new RunnerError(
      `test:changed selection verification: ${error?.message ?? error}`,
      { cause: error },
    );
  }
}

function readLastFailed() {
  const lastFile = path.join(runnerStateDir(repoRoot), "last.json");
  const { value, error } = readJsonState(lastFile, { fallback: null });
  if (error) {
    console.warn(`test:changed: warning: ${error.message}`);
  }
  return Array.isArray(value?.failed)
    ? value.failed.filter((test) => typeof test === "string")
    : [];
}

function main() {
  const flags = parseFlags();
  const against = String(flags.against ?? "relevant").toLowerCase();
  if (against !== "relevant" && against !== "all") {
    throw new RunnerError(
      `test:changed selection verification: --against must be "relevant" or "all" (got "${flags.against}").`,
    );
  }
  const rules = loadRules(repoRoot);
  const changes = getChanges({
    cwd: repoRoot,
    base: flags.base,
    includeFiles: true,
  });
  if (changes.errorKind === "git-unavailable") {
    throw new RunnerError(
      `test:changed selection verification could not inspect git: ${changes.error}`,
    );
  }
  const allTests = discoverTests(repoRoot, changes.files ?? []);
  const lastFailed = readLastFailed();
  const selection = createSelectionBuilder({
    repoRoot,
    changed: changes.changed,
    base: changes.base,
    allTests,
  })({
    rules,
    lastFailed,
    error: changes.error,
    flags: { all: flags.all, failed: flags.failed },
  });
  let comparedAgainst = against;
  let full;
  if (flags.failed) {
    comparedAgainst = "last-failed";
    const known = new Set(Object.values(allTests).flat());
    const lastFailedSet = {
      apiUnit: [],
      packageUnit: [],
      flows: [],
      journeys: [],
    };
    for (const raw of lastFailed) {
      const test = toRepoPath(raw);
      if (!known.has(test)) continue;
      const group = groupOf(test);
      if (group) lastFailedSet[group].push(test);
    }
    full = completeTestSet(lastFailedSet);
  } else if (flags.all || changes.error) {
    // Forced/full selection should cover every discovered test.
    comparedAgainst = "all";
    full = completeTestSet(allTests);
  } else {
    full =
      against === "all"
        ? completeTestSet(allTests)
        : fullRelevantTestSet({
            changed: changes.changed,
            allTests,
            rules,
          });
  }
  const audit = compareSelections(selection, full);
  const report = {
    base: changes.base,
    error: changes.error,
    against: comparedAgainst,
    changed: changes.changed,
    selection: {
      apiUnit: selection.apiUnit,
      packageUnit: selection.packageUnit,
      flows: selection.flows,
      journeys: selection.journeys,
      runAll: selection.runAll,
      runAllReasons: selection.runAllReasons,
    },
    full: {
      apiUnit: full.apiUnit,
      packageUnit: full.packageUnit,
      flows: full.flows,
      journeys: full.journeys,
    },
    audit: {
      ok: audit.ok,
      missingCount: audit.missingCount,
      extraCount: audit.extraCount,
      falseNegatives: audit.falseNegatives,
      missingByGroup: audit.missingByGroup,
      extraByGroup: audit.extraByGroup,
    },
  };
  if (flags.report) {
    const reportPath = path.resolve(process.cwd(), flags.report);
    writeFileAtomic(reportPath, `${JSON.stringify(report, null, 2)}\n`);
  }
  if (flags.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    if (changes.error) {
      console.log(
        `base unavailable, selection includes everything as usual: ${changes.error}`,
      );
    }
    console.log(formatSelectionAudit(audit));
    console.log(
      `compared against: ${comparedAgainst} full test set (no tests were run)`,
    );
  }
  process.exitCode = audit.ok ? 0 : 1;
}

try {
  main();
} catch (error) {
  const message =
    error instanceof RunnerError
      ? error.message
      : `test:changed selection verification failed: ${error?.message ?? error}`;
  console.error(`test:changed: error: ${message}`);
  process.exitCode = 2;
}
