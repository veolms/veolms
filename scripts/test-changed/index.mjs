// pnpm test:changed [--base <ref>] [--all] [--failed] [--plan]
import path from "node:path";
import { parseArgs } from "node:util";
import { getChanges } from "./changes.mjs";
import { formatPlan, formatScreen } from "./output.mjs";
import {
  makeRunDir,
  runSelection,
  stopActiveChildren,
  stopEverything,
} from "./run.mjs";
import {
  createSelectionBuilder,
  discoverTests,
  loadRules,
} from "./selection-context.mjs";
import { groupOf, mergeFailed, toRepoPath } from "./select.mjs";
import {
  RunnerError,
  isCiEnvironment,
  readJsonState,
  runnerStateDir,
  updateJsonFileLocked,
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
        plan: { type: "boolean", default: false },
      },
    }).values;
  } catch (error) {
    throw new RunnerError(
      `test:changed: ${error?.message ?? error}. Usage: pnpm test:changed [--base <ref>] [--all] [--failed] [--plan]`,
      { cause: error },
    );
  }
}

const byText = (left, right) => (left < right ? -1 : left > right ? 1 : 0);

async function main() {
  const flags = parseFlags();
  const ci = isCiEnvironment();
  const rules = loadRules(repoRoot);
  const stateDir = runnerStateDir(repoRoot);
  const lastFile = path.join(stateDir, "last.json");
  const stableReportFile = path.join(stateDir, "report.json");

  const lastState = readJsonState(lastFile, { fallback: null });
  if (lastState.error) {
    console.warn(
      `test:changed: warning: ${lastState.error.message}; continuing with no saved failures.`,
    );
  }
  const lastFailed = Array.isArray(lastState.value?.failed)
    ? lastState.value.failed.filter((test) => typeof test === "string")
    : [];

  const changes = getChanges({
    cwd: repoRoot,
    base: flags.base,
    includeFiles: true,
  });
  if (changes.errorKind === "git-unavailable") {
    throw new RunnerError(
      `test:changed could not inspect git: ${changes.error}`,
    );
  }
  const allTests = discoverTests(repoRoot, changes.files ?? []);
  const selection = createSelectionBuilder({
    repoRoot,
    changed: changes.changed,
    base: changes.base,
    allTests,
  })({
    rules,
    lastFailed,
    error: changes.error,
    flags,
  });

  const runDir = makeRunDir(stateDir);
  const runDirShown = toRepoPath(path.relative(repoRoot, runDir));
  writeFileAtomic(
    path.join(runDir, "plan.md"),
    formatPlan(selection, changes.changed),
  );

  if (flags.plan) {
    console.log(
      formatScreen(selection, [], runDirShown, changes.changed.length),
    );
    console.log("plan only: nothing was run");
    return;
  }

  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  if (process.platform === "win32") signals.push("SIGBREAK");
  const onSignal = () => stopEverything();
  for (const signal of signals) process.on(signal, onSignal);

  const results = await runSelection(selection, { repoRoot, runDir });
  const failed = new Set();
  for (const r of results) {
    if (r.ok) continue;
    // A stopped group did not reach all its tests, so all of them run again.
    const files = r.stopped
      ? []
      : r.failures
          .map((f) => f.test ?? f.file)
          .filter((f) => f && groupOf(toRepoPath(f)));
    for (const f of files.length > 0 ? files : r.files) failed.add(f);
  }

  const report = {
    base: changes.base,
    changed: changes.changed,
    ci,
    selection: {
      ...selection,
      reasons: Object.fromEntries(
        [...selection.reasons].sort(([left], [right]) => byText(left, right)),
      ),
    },
    results,
  };
  const reportText = `${JSON.stringify(report, null, 2)}\n`;
  const writeErrors = [];

  try {
    await updateJsonFileLocked(
      lastFile,
      (saved) => {
        const onDisk = Array.isArray(saved?.failed)
          ? saved.failed.filter((test) => typeof test === "string")
          : [];
        return {
          failed: mergeFailed({
            onDisk, // read under the lock: another run may have saved since this one started
            ran: new Set(results.flatMap((r) => r.files)),
            failed: [...failed],
            known: new Set(Object.values(allTests).flat()),
          }),
        };
      },
      {
        onCorrupt: (error) =>
          console.warn(
            `test:changed: warning: ${error.message}; rebuilding saved failures.`,
          ),
        onWarning: (message) =>
          console.warn(`test:changed: warning: ${message}`),
      },
    );
  } catch (error) {
    writeErrors.push(error);
  }
  for (const file of [path.join(runDir, "report.json"), stableReportFile]) {
    try {
      writeFileAtomic(file, reportText);
    } catch (error) {
      writeErrors.push(error);
    }
  }

  console.log(
    formatScreen(selection, results, runDirShown, changes.changed.length),
  );
  for (const error of writeErrors) {
    const message =
      error instanceof RunnerError ? error.message : (error?.message ?? error);
    console.error(`test:changed: error: ${message}`);
  }
  if (writeErrors.length > 0) {
    process.exitCode = 2;
  } else {
    process.exitCode = results.some((r) => !r.ok) ? 1 : 0;
  }
}

main().catch(async (error) => {
  try {
    await stopActiveChildren();
  } catch {
    // Report the original runner error; cleanup is best effort and already
    // logged by the process-tree helpers when it fails.
  }
  const message =
    error instanceof RunnerError
      ? error.message
      : (error?.stack ?? String(error));
  console.error(`test:changed: error: ${message}`);
  process.exitCode = 2;
});
