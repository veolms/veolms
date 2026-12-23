// Correctness verification helpers: compare a selective test selection with a
// complete or conservatively relevant full test set. This module never runs
// tests and is kept separate from normal runner execution.
import path from "node:path";

const GROUPS = ["apiUnit", "packageUnit", "flows", "journeys"];

const byText = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const toRepoPath = (value) =>
  String(value).replaceAll("\\", "/").replace(/^\.\//, "");

function uniqueSorted(values) {
  return [...new Set(values)].sort(byText);
}

// Canonical selection shape: one deterministic, duplicate-free sorted list per group.
export function normalizeSelection(selection = {}) {
  const source = selection && typeof selection === "object" ? selection : {};
  const normalized = {};
  for (const group of GROUPS) {
    const values = Array.isArray(source[group]) ? source[group] : [];
    normalized[group] = uniqueSorted(
      values.filter((value) => typeof value === "string").map(toRepoPath),
    );
  }
  return normalized;
}

function testEntries(selection) {
  const normalized = normalizeSelection(selection);
  const tests = GROUPS.flatMap((group) =>
    normalized[group].map((test) => ({ group, test })),
  ).sort(
    (left, right) =>
      byText(left.test, right.test) || byText(left.group, right.group),
  );
  return { ...normalized, tests };
}

// The complete set a full run executes, built from the repository test inventory.
export function completeTestSet(allTests) {
  return testEntries(allTests);
}

function matchesAny(file, globs = []) {
  return (
    Array.isArray(globs) &&
    globs.some(
      (glob) => typeof glob === "string" && path.posix.matchesGlob(file, glob),
    )
  );
}

function groupOfPath(file, groups = {}) {
  const source = groups && typeof groups === "object" ? groups : {};
  for (const group of GROUPS) {
    if (matchesAny(file, source[group] ?? [])) return group;
  }
  return null;
}

const DEFAULT_GROUP_GLOBS = {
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

// Conservative "could be relevant" oracle used to audit selective selection.
// It deliberately over-includes compared with the selective rules so omitted
// tests show up as explicit false negatives. It never executes anything.
export function fullRelevantTestSet({
  changed = [],
  allTests = {},
  rules = {},
  groupGlobs = DEFAULT_GROUP_GLOBS,
} = {}) {
  const full = normalizeSelection(allTests);
  const fullSets = Object.fromEntries(
    GROUPS.map((group) => [group, new Set(full[group])]),
  );
  const picked = Object.fromEntries(GROUPS.map((group) => [group, new Set()]));
  const add = (group, test) => picked[group].add(test);
  const addAll = (group) => {
    for (const test of full[group]) add(group, test);
  };
  const addMatching = (group, predicate) => {
    for (const test of full[group]) if (predicate(test)) add(group, test);
  };
  const addEveryGroup = () => {
    for (const group of GROUPS) addAll(group);
  };

  const files = (Array.isArray(changed) ? changed : [])
    .filter(
      (change) =>
        change && typeof change.path === "string" && change.path !== "",
    )
    .map((change) => ({ ...change, path: toRepoPath(change.path) }));

  const runAll = Array.isArray(rules?.runAll) ? rules.runAll : [];
  const noTests = Array.isArray(rules?.noTests) ? rules.noTests : [];
  if (files.some((change) => matchesAny(change.path, runAll))) {
    addEveryGroup();
  } else {
    const areas = Array.isArray(rules?.areas) ? rules.areas : [];
    const addAreaCoverage = (file) => {
      for (const area of areas) {
        if (!area || !matchesAny(file, area.paths ?? [])) continue;
        const areaTests = [
          ...(Array.isArray(area.flows) ? area.flows : []),
          ...(Array.isArray(area.journeys) ? area.journeys : []),
        ];
        for (const test of areaTests)
          if (typeof test === "string") {
            const normalized = toRepoPath(test);
            const group = groupOfPath(normalized, groupGlobs);
            if (group && fullSets[group].has(normalized))
              add(group, normalized);
          }
      }
    };
    for (const { path: file, status } of files) {
      const ownGroup = groupOfPath(file, groupGlobs);
      if (ownGroup) {
        if (status !== "D" && fullSets[ownGroup].has(file)) add(ownGroup, file);
        continue;
      }
      if (matchesAny(file, noTests)) continue;
      addAreaCoverage(file);

      if (file.startsWith("apps/api/")) {
        // Import resolution can lead from API code to API unit tests, flow
        // tests and tests in packages/web code too.
        addAll("apiUnit");
        addAll("packageUnit");
        addAll("flows");
      } else if (file.startsWith("packages/")) {
        // A package can be imported by API unit tests, other packages' tests,
        // flows and journeys, so none of those groups is safe to leave out.
        addEveryGroup();
      } else if (file.startsWith("apps/web/")) {
        // Web code can be reached by API/package unit tests and flow tests
        // through the import map, and can affect any browser journey.
        addAll("apiUnit");
        addAll("packageUnit");
        addAll("flows");
        addAll("journeys");
      } else if (file.startsWith("apps/vscode-extension/")) {
        addAll("apiUnit");
        addAll("packageUnit");
        addAll("flows");
      } else {
        // Unknown files (root configs, shared scripts) could affect any suite.
        addEveryGroup();
      }
    }
  }

  const result = {};
  for (const group of GROUPS) result[group] = uniqueSorted([...picked[group]]);
  return testEntries(result);
}

// Compares any two selections (normally selective vs full) and reports omitted
// tests explicitly as false negatives.
export function compareSelections(selective, full) {
  const selectiveNormalized = normalizeSelection(selective);
  const fullNormalized = normalizeSelection(full);
  const missingByGroup = {};
  const extraByGroup = {};
  const falseNegatives = [];

  for (const group of GROUPS) {
    const selectiveSet = new Set(selectiveNormalized[group]);
    const fullSet = new Set(fullNormalized[group]);
    missingByGroup[group] = fullNormalized[group].filter(
      (test) => !selectiveSet.has(test),
    );
    extraByGroup[group] = selectiveNormalized[group].filter(
      (test) => !fullSet.has(test),
    );
    for (const test of missingByGroup[group]) {
      falseNegatives.push({ group, test });
    }
  }

  falseNegatives.sort(
    (left, right) =>
      byText(left.group, right.group) || byText(left.test, right.test),
  );
  const missingCount = falseNegatives.length;
  const extraCount = GROUPS.reduce(
    (total, group) => total + extraByGroup[group].length,
    0,
  );
  return {
    ok: missingCount === 0,
    missingCount,
    extraCount,
    missingByGroup,
    extraByGroup,
    falseNegatives,
    selective: selectiveNormalized,
    full: fullNormalized,
  };
}

// Convenience wrapper for comparing a selective selection with every known test.
export function verifyAgainstFullSelection({ selection, allTests }) {
  return compareSelections(selection, completeTestSet(allTests));
}

// Convenience wrapper for comparing against the conservative relevant set.
export function verifyAgainstRelevantSet({
  selection,
  changed,
  allTests,
  rules,
}) {
  return compareSelections(
    selection,
    fullRelevantTestSet({ changed, allTests, rules }),
  );
}

export function formatSelectionAudit(audit) {
  if (audit.ok) {
    return `selection audit: no false negatives (${audit.extraCount} extra test${audit.extraCount === 1 ? "" : "s"})`;
  }
  const lines = [
    `selection audit: ${audit.missingCount} false negative${audit.missingCount === 1 ? "" : "s"} (tests the full run includes but the selective selection omitted)`,
  ];
  for (const { group, test } of audit.falseNegatives) {
    lines.push(`- [${group}] ${test}`);
  }
  return lines.join("\n");
}

export function assertNoFalseNegatives(audit) {
  if (audit.ok) return;
  const error = new Error(formatSelectionAudit(audit));
  error.name = "SelectionAuditError";
  error.audit = audit;
  throw error;
}

export const SELECTION_GROUPS = GROUPS;
