// Decides which tests a change needs. Pure: no git, no file reads.
import path from "node:path";

export const toRepoPath = (p) => p.replaceAll("\\", "/").replace(/^\.\//, "");

const matches = (file, globs = []) =>
  globs.some((glob) => path.posix.matchesGlob(file, glob));

const GROUPS = {
  apiUnit: ["apps/api/src/**/*.test.ts"],
  packageUnit: [
    "packages/*/src/**/*.test.ts",
    "packages/*/src/**/*.test.tsx",
    "packages/*/src/**/*.test.js",
    "apps/web/src/**/*.test.ts",
    "apps/vscode-extension/src/**/*.test.ts",
  ],
  flows: ["apps/api/test/flows/*.flow.test.ts"],
  journeys: ["apps/web/tests/journeys/*.spec.ts"],
};

export const groupOf = (file) =>
  Object.keys(GROUPS).find((group) => matches(file, GROUPS[group])) ?? null;

// What to save as "failed last time": this run's failures, plus saved failures this run did not
// run. Another run in the same folder may have saved those after this one started.
export const mergeFailed = ({ onDisk, ran, failed, known }) =>
  [
    ...new Set([
      ...onDisk.map(toRepoPath).filter((t) => !ran.has(t) && known.has(t)),
      ...failed,
    ]),
  ].sort();

export function selectTests({
  changed,
  testsFor,
  flowsFor,
  rules,
  lastFailed = [],
  allTests,
  forceAll = false,
  forceAllReason,
  onlyFailed = false,
}) {
  const picked = {
    apiUnit: new Set(),
    packageUnit: new Set(),
    flows: new Set(),
    journeys: new Set(),
  };
  const reasons = new Map();
  const result = {
    runAll: false,
    runAllReasons: [],
    reasons,
    noTestsNeeded: [],
    notCoveredByJourney: [],
    ruleMissing: [],
  };
  const add = (test, why) => {
    const group = groupOf(test);
    if (!group) return;
    picked[group].add(test);
    if (!reasons.has(test)) reasons.set(test, []);
    if (!reasons.get(test).includes(why)) reasons.get(test).push(why);
  };
  const finish = () => {
    for (const group of Object.keys(picked))
      result[group] = [...picked[group]].sort();
    return result;
  };
  const known = new Set(Object.values(allTests).flat());
  const failedAgain = () =>
    lastFailed
      .map(toRepoPath)
      .filter((test) => known.has(test)) // a deleted or renamed test is not run again
      .forEach((test) => add(test, "failed in the last run"));

  if (onlyFailed) {
    failedAgain();
    return finish();
  }

  const files = changed.map((c) => ({ ...c, path: toRepoPath(c.path) }));
  if (forceAll)
    result.runAllReasons.push(forceAllReason ?? "asked to run everything");
  for (const { path: file, status } of files) {
    if (matches(file, rules.runAll)) {
      result.runAllReasons.push(`${file} changed`);
    } else if (
      status === "D" &&
      !groupOf(file) &&
      !matches(file, rules.noTests)
    ) {
      // A deleted file is absent from the current-tree import map. Be
      // conservative rather than risk omitting tests that used to import it.
      result.runAllReasons.push(`${file} was deleted`);
    }
  }
  if (result.runAllReasons.length > 0) {
    result.runAll = true;
    for (const group of Object.keys(picked))
      result[group] = [...allTests[group]];
    return result;
  }

  for (const { path: file, status } of files) {
    if (groupOf(file)) {
      if (status !== "D") add(file, "this test file changed");
      continue;
    }
    if (matches(file, rules.noTests)) {
      result.noTestsNeeded.push(file);
      continue;
    }
    const hits = testsFor(file);
    for (const hit of hits)
      add(hit.test, `uses the changed file through ${hit.chain.join(" -> ")}`);
    // A package file none of its own tests imports (a fixture, a script): run all its unit tests.
    const pkg = file.match(/^(packages\/[^/]+|apps\/vscode-extension)\//)?.[0];
    if (pkg && !hits.some((hit) => hit.test.startsWith(pkg))) {
      for (const test of allTests.packageUnit.filter((t) => t.startsWith(pkg)))
        add(test, `no test imports ${file}, so its package's unit tests run`);
    }

    const areas = rules.areas.filter((area) => matches(file, area.paths));
    for (const area of areas) {
      for (const test of [...area.flows, ...area.journeys])
        add(test, `rule "${area.name}" covers ${file}`);
    }
    let webOnly = file.startsWith("apps/web/src/");
    if (file.startsWith("packages/contracts/")) {
      for (const test of allTests.flows)
        add(test, `contracts changed: ${file}`);
    } else if (file.startsWith("apps/api/") || file.startsWith("packages/")) {
      // null: cannot tell which flows use it. Without a finder, a matching rule is enough.
      const found = flowsFor
        ? flowsFor(file)
        : areas.length > 0
          ? { flows: [], via: "" }
          : null;
      if (found) {
        for (const test of found.flows) add(test, `${file} is ${found.via}`);
        webOnly ||=
          Boolean(flowsFor) &&
          file.startsWith("packages/") &&
          found.flows.length === 0;
      } else {
        result.ruleMissing.push(file);
        for (const test of allTests.flows)
          add(
            test,
            `${file} is used by the whole API, so every flow test runs`,
          );
      }
    }
    if (webOnly && !areas.some((area) => area.journeys.length > 0)) {
      result.notCoveredByJourney.push(file);
    }
  }
  failedAgain();
  return finish();
}
