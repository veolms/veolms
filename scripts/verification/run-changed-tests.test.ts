import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import {
  analyzeOutput,
  buildPlan,
  collectFeatureBranchInventory,
  collectInventory,
  expandTemplate,
  loadConfig,
  matchesGlob,
  normalizeFailurePath,
  stripAnsi,
} from "./run-changed-tests.ts";

const RUNNER_PATH = fileURLToPath(
  new URL("./run-changed-tests.ts", import.meta.url),
);
type AnyRecord = Record<string, any>;

const tempDirs = new Set<string>();

async function makeTempDir(label: string): Promise<string> {
  const directory = await mkdtemp(
    path.join(os.tmpdir(), `veolms-changed-tests-${label}-`),
  );
  tempDirs.add(directory);
  return directory;
}

after(async () => {
  await Promise.all(
    [...tempDirs].map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

async function writeRepoFiles(
  root: string,
  files: Record<string, string>,
): Promise<void> {
  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = path.join(root, relativePath);
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, content, "utf8");
  }
}

function runGit(repoRoot: string, args: string[]): string {
  const result = spawnSync("git", ["-C", repoRoot, ...args], {
    encoding: "utf8",
  });
  assert.equal(
    result.status,
    0,
    `git ${args.join(" ")} failed: ${result.stderr || result.stdout}`,
  );
  return result.stdout;
}

async function initGitRepo(
  label: string,
  files: Record<string, string>,
): Promise<string> {
  const repoRoot = await makeTempDir(label);
  runGit(repoRoot, ["init", "-q"]);
  runGit(repoRoot, ["config", "user.email", "runner-tests@example.com"]);
  runGit(repoRoot, ["config", "user.name", "Runner Tests"]);
  await writeRepoFiles(repoRoot, files);
  runGit(repoRoot, ["add", "."]);
  runGit(repoRoot, ["commit", "-qm", "initial"]);
  return repoRoot;
}

function runnerEnvironment() {
  const environment = { ...process.env };
  // Node's own test runner marks test child processes. The runner under test
  // must execute its commands as if started directly from a shell.
  delete environment.NODE_TEST_CONTEXT;
  return environment;
}

function runRunner(repoRoot: string, args: string[] = []) {
  return spawnSync(process.execPath, [RUNNER_PATH, ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    env: runnerEnvironment(),
    timeout: 60_000,
  });
}

async function readOnlyRunDirectory(
  repoRoot: string,
  tempDir = ".tmp",
): Promise<string> {
  const entries = await readdir(path.join(repoRoot, tempDir), {
    withFileTypes: true,
  });
  const directories = entries.filter((entry) => entry.isDirectory());
  assert.equal(directories.length, 1);
  return path.join(repoRoot, tempDir, directories[0].name);
}

async function readReport(
  repoRoot: string,
  tempDir = ".tmp",
): Promise<{ runDirectory: string; report: AnyRecord }> {
  const runDirectory = await readOnlyRunDirectory(repoRoot, tempDir);
  const report: AnyRecord = JSON.parse(
    await readFile(path.join(runDirectory, "report.json"), "utf8"),
  );
  return { runDirectory, report };
}

async function readLatestReport(
  repoRoot: string,
  tempDir = ".tmp",
): Promise<{ runDirectory: string; report: AnyRecord }> {
  const base = path.join(repoRoot, tempDir);
  const names = (await readdir(base, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  assert.ok(names.length > 0, "expected at least one run directory");
  const runDirectory = path.join(base, names[names.length - 1]);
  const report: AnyRecord = JSON.parse(
    await readFile(path.join(runDirectory, "report.json"), "utf8"),
  );
  return { runDirectory, report };
}

async function waitForFile(filePath: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await stat(filePath);
      return;
    } catch {
      await delay(25);
    }
  }
  throw new Error(`Timed out waiting for ${filePath}`);
}

function readPidFile(filePath: string): number {
  const raw = readFileSync(filePath, "utf8").trim();
  const pid = Number(raw);
  assert.ok(
    Number.isInteger(pid) && pid > 0,
    `expected a positive integer pid in ${filePath}, got ${JSON.stringify(raw)}`,
  );
  return pid;
}

async function waitForPidFile(
  filePath: string,
  timeoutMs: number,
): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const raw = readFileSync(filePath, "utf8").trim();
      if (/^[1-9]\d*$/u.test(raw)) return Number(raw);
    } catch {
      // Not published yet.
    }
    await delay(20);
  }
  throw new Error(`Timed out waiting for a valid pid in ${filePath}`);
}

test("globs respect segment boundaries and leading directories", () => {
  assert.equal(
    matchesGlob("apps/api/src/lib/foo.test.ts", "apps/api/src/**/*.test.ts"),
    true,
  );
  assert.equal(
    matchesGlob(
      "apps/api/src/modules/a/b/foo.test.ts",
      "apps/api/src/**/*.test.ts",
    ),
    true,
  );
  assert.equal(
    matchesGlob("apps/api/src/foo.test.tsx", "apps/api/src/**/*.test.ts"),
    false,
  );
  assert.equal(
    matchesGlob("apps/api/src/nested/foo.test.ts", "apps/api/src/*.test.ts"),
    false,
  );
  assert.equal(matchesGlob("README.md", "**/*.md"), true);
  assert.equal(matchesGlob("docs/guide/setup.md", "**/*.md"), true);
  assert.equal(matchesGlob("docs/guide/setup.md", "docs/**"), true);
  assert.equal(matchesGlob("docs-old/guide.md", "docs/**"), false);
});

test("templates expand source placeholders and strip a root dot prefix", () => {
  assert.equal(
    expandTemplate("{dir}/__tests__/{name}.test{ext}", "root.ts"),
    "__tests__/root.test.ts",
  );
  assert.equal(
    expandTemplate(
      "{dir}/__tests__/{name}.*.test{ext}",
      "packages/video-player/src/core/lesson.ts",
    ),
    "packages/video-player/src/core/__tests__/lesson.*.test.ts",
  );
  assert.equal(
    expandTemplate("{path}", "apps/api/src/a.test.ts"),
    "apps/api/src/a.test.ts",
  );
});

test("configuration rejects legacy mappings and unknown placeholders", async () => {
  const repoRoot = await makeTempDir("config");
  await writeRepoFiles(repoRoot, {
    "package.json": JSON.stringify({ name: "fixture", private: true }),
    "valid.json": JSON.stringify({
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "source",
          runner: "unit",
          source: "src/a.ts",
          tests: ["{path}"],
        },
      ],
      excluded: [{ pattern: "**/*.md", reason: "Documentation only." }],
    }),
    "legacy.json": JSON.stringify({
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        { id: "legacy", runner: "unit", source: "src/a.ts", paths: ["*"] },
      ],
    }),
    "unknown-placeholder.json": JSON.stringify({
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        { id: "bad", runner: "unit", source: "src/a.ts", tests: ["{nope}"] },
      ],
    }),
  });

  const config = await loadConfig(path.join(repoRoot, "valid.json"), repoRoot);
  assert.equal(config.tempDir, ".tmp");
  assert.equal(config.concurrency, 2);
  assert.equal(config.runners.get("unit").packageName, "fixture");
  assert.deepEqual(config.mappings[0].tests, ["{path}"]);
  assert.equal(config.excluded[0].pattern, "**/*.md");

  await assert.rejects(
    loadConfig(path.join(repoRoot, "legacy.json"), repoRoot),
    /legacy package-script fields/u,
  );
  await assert.rejects(
    loadConfig(path.join(repoRoot, "unknown-placeholder.json"), repoRoot),
    /unknown placeholder "\{nope\}"/u,
  );
});

test("inventory reports staged, unstaged, untracked, deleted, and renamed changes", async () => {
  const repoRoot = await initGitRepo("inventory", {
    "staged-deleted.txt": "deleted while staged\n",
    "staged-modified.txt": "before\n",
    "staged-rename.txt": "rename this file while staged\n",
    "unstaged-deleted.txt": "deleted while unstaged\n",
    "unstaged-modified.txt": "before\n",
  });

  await writeRepoFiles(repoRoot, {
    "staged-added-later.txt": "added\n",
    "staged-modified.txt": "after\n",
    "untracked.txt": "not staged\n",
    "unstaged-modified.txt": "after\n",
  });
  runGit(repoRoot, ["rm", "-q", "staged-deleted.txt"]);
  await rm(path.join(repoRoot, "unstaged-deleted.txt"));
  runGit(repoRoot, ["mv", "staged-rename.txt", "staged-renamed.txt"]);
  await writeRepoFiles(repoRoot, {
    "staged-renamed.txt": "rename this file while staged, then edited\n",
  });
  runGit(repoRoot, ["add", "staged-added-later.txt", "staged-modified.txt"]);

  const inventory = collectInventory(repoRoot, "HEAD");
  const findEntry = (scope, filePath) =>
    inventory.entries.find(
      (entry) => entry.scope === scope && entry.path === filePath,
    );

  assert.equal(findEntry("staged", "staged-added-later.txt").status, "A");
  assert.equal(findEntry("staged", "staged-modified.txt").status, "M");
  assert.equal(findEntry("staged", "staged-deleted.txt").status, "D");
  assert.equal(findEntry("unstaged", "unstaged-modified.txt").status, "M");
  assert.equal(findEntry("unstaged", "unstaged-deleted.txt").status, "D");
  assert.equal(findEntry("untracked", "untracked.txt").status, "??");

  const stagedRename = findEntry("staged", "staged-renamed.txt");
  assert.match(stagedRename.status, /^R/u);
  assert.equal(stagedRename.oldPath, "staged-rename.txt");
  assert.equal(findEntry("unstaged", "staged-renamed.txt").status, "M");

  const groupLabels = inventory.groups.map((group) => group.label);
  assert.ok(groupLabels.includes("Staged added"));
  assert.ok(groupLabels.includes("Staged modified"));
  assert.ok(groupLabels.includes("Staged deleted"));
  assert.ok(groupLabels.includes("Staged renamed"));
  assert.ok(groupLabels.includes("Unstaged modified"));
  assert.ok(groupLabels.includes("Unstaged deleted"));
  assert.ok(groupLabels.includes("Untracked"));

  const groupedEntries = inventory.groups.flatMap((group) => group.entries);
  assert.equal(groupedEntries.length, inventory.entries.length);
  assert.ok(
    groupedEntries.some(
      (entry) =>
        entry.display.startsWith("R") &&
        entry.display.endsWith(" staged-rename.txt -> staged-renamed.txt"),
    ),
  );
  assert.ok(
    groupedEntries.some((entry) => entry.display === "?? untracked.txt"),
  );

  const baseRepo = await initGitRepo("base", { "src/base.txt": "first\n" });
  await writeRepoFiles(baseRepo, { "src/base.txt": "second\n" });
  runGit(baseRepo, ["add", "src/base.txt"]);
  runGit(baseRepo, ["commit", "-qm", "second"]);
  const relativeToBase = collectInventory(baseRepo, "HEAD~1");
  assert.ok(
    relativeToBase.entries.some(
      (entry) =>
        entry.scope === "staged" &&
        entry.status === "M" &&
        entry.path === "src/base.txt",
    ),
  );
});

test("plan maps multiple tests per source, deduplicates shared tests, and reports gaps", async () => {
  const repoRoot = await makeTempDir("plan");
  await writeRepoFiles(repoRoot, {
    "apps/example/package.json": JSON.stringify({
      name: "example-package",
      private: true,
    }),
    "config.json": JSON.stringify({
      runners: {
        example: {
          packageDir: "apps/example",
          command: ["node", "--test", "{test}"],
          setupCommand: ["node", "setup.mjs"],
          setupLabel: "Prepare example tests",
          resources: ["example-db"],
        },
      },
      mappings: [
        {
          id: "shared-tests",
          runner: "example",
          source: "apps/example/src/shared.ts",
          tests: [
            "apps/example/src/one.test.ts",
            "apps/example/src/two.test.ts",
          ],
        },
        {
          id: "source-a",
          runner: "example",
          source: "apps/example/src/a.ts",
          tests: ["apps/example/src/shared.test.ts"],
        },
        {
          id: "source-b",
          runner: "example",
          source: "apps/example/src/b.ts",
          tests: ["apps/example/src/shared.test.ts"],
        },
        {
          id: "old-name",
          runner: "example",
          source: "apps/example/src/old.ts",
          tests: ["apps/example/src/one.test.ts"],
        },
        {
          id: "template-tests",
          runner: "example",
          source: "apps/example/src/templates/**/*.ts",
          excludeSources: ["apps/example/src/templates/**/*.test.ts"],
          tests: ["{dir}/{name}.test{ext}", "{dir}/{name}.*.test{ext}"],
        },
        {
          id: "glob-tests",
          runner: "example",
          source: "apps/example/src/glob.ts",
          tests: ["apps/example/src/glob-*.test.ts"],
        },
        {
          id: "self-tests",
          runner: "example",
          source: "apps/example/src/**/*.test.ts",
          tests: ["{path}"],
        },
      ],
      excluded: [{ pattern: "**/*.md", reason: "Documentation only." }],
    }),
  });
  const config = await loadConfig(path.join(repoRoot, "config.json"), repoRoot);
  const repoFiles = [
    "apps/example/src/glob-a.test.ts",
    "apps/example/src/glob-b.test.ts",
    "apps/example/src/one.test.ts",
    "apps/example/src/shared.test.ts",
    "apps/example/src/templates/item.extra.test.ts",
    "apps/example/src/templates/item.test.ts",
    "apps/example/src/two.test.ts",
  ];
  const plan = buildPlan({
    config,
    inventoryGroups: [],
    repoFiles,
    inventoryEntries: [
      {
        scope: "unstaged",
        status: "M",
        path: "apps/example/src/shared.ts",
        oldPath: null,
      },
      {
        scope: "staged",
        status: "M",
        path: "apps/example/src/a.ts",
        oldPath: null,
      },
      {
        scope: "unstaged",
        status: "M",
        path: "apps/example/src/b.ts",
        oldPath: null,
      },
      {
        scope: "staged",
        status: "R100",
        path: "apps/example/src/renamed.ts",
        oldPath: "apps/example/src/old.ts",
      },
      {
        scope: "unstaged",
        status: "M",
        path: "apps/example/src/templates/item.ts",
        oldPath: null,
      },
      {
        scope: "untracked",
        status: "??",
        path: "apps/example/src/glob.ts",
        oldPath: null,
      },
      {
        scope: "unstaged",
        status: "M",
        path: "apps/example/src/unmapped.ts",
        oldPath: null,
      },
      {
        scope: "unstaged",
        status: "D",
        path: "apps/example/src/deleted.test.ts",
        oldPath: null,
      },
      {
        scope: "unstaged",
        status: "M",
        path: "README.md",
        oldPath: null,
      },
    ],
  });

  assert.equal(plan.totalChangedFiles, 9);
  assert.equal(plan.mappedFiles, 6);
  assert.equal(plan.unmappedFiles.length, 2);
  assert.equal(plan.excludedFiles.length, 1);
  assert.equal(plan.setups.length, 1);
  assert.equal(plan.setups[0].label, "Prepare example tests");
  assert.deepEqual(plan.setups[0].resources, ["example-db"]);
  assert.equal(
    plan.setups[0].command,
    "pnpm --dir apps/example exec -- node setup.mjs",
  );

  const selectedByPath = new Map(
    plan.selectedTests.map((selected) => [selected.path, selected]),
  );
  assert.deepEqual(
    [...selectedByPath.keys()],
    [
      "apps/example/src/glob-a.test.ts",
      "apps/example/src/glob-b.test.ts",
      "apps/example/src/one.test.ts",
      "apps/example/src/shared.test.ts",
      "apps/example/src/templates/item.extra.test.ts",
      "apps/example/src/templates/item.test.ts",
      "apps/example/src/two.test.ts",
    ],
  );

  const sharedTest = selectedByPath.get("apps/example/src/shared.test.ts");
  assert.deepEqual(sharedTest.sources, [
    "apps/example/src/a.ts",
    "apps/example/src/b.ts",
  ]);
  assert.deepEqual(sharedTest.mappings, ["source-a", "source-b"]);
  assert.equal(sharedTest.relativePath, "src/shared.test.ts");
  assert.equal(
    sharedTest.command,
    "pnpm --dir apps/example exec -- node --test src/shared.test.ts",
  );

  const oneTest = selectedByPath.get("apps/example/src/one.test.ts");
  assert.deepEqual(oneTest.sources, [
    "apps/example/src/renamed.ts",
    "apps/example/src/shared.ts",
  ]);
  assert.deepEqual(oneTest.mappings, ["old-name", "shared-tests"]);

  const sharedSource = plan.matchedTestsBySource.find(
    (item) => item.path === "apps/example/src/shared.ts",
  );
  assert.deepEqual(
    sharedSource.tests.map((entry) => entry.path),
    ["apps/example/src/one.test.ts", "apps/example/src/two.test.ts"],
  );

  assert.deepEqual(
    plan.unmappedFiles.map((file) => file.path),
    ["apps/example/src/deleted.test.ts", "apps/example/src/unmapped.ts"],
  );
  assert.match(
    plan.unmappedFiles.find(
      (file) => file.path === "apps/example/src/deleted.test.ts",
    ).reason,
    /no configured test pattern resolved to an existing test file/u,
  );
  assert.equal(plan.excludedFiles[0].path, "README.md");
  assert.equal(plan.excludedFiles[0].reason, "Documentation only.");
});

test("analyzeOutput extracts counts, names, messages and locations from Node output", () => {
  const specOutput = [
    "\u2139 tests 4",
    "\u2139 pass 1",
    "\u2139 fail 2",
    "\u2139 skipped 1",
    "\u2139 cancelled 0",
    "",
    "\u2716 failing tests:",
    "",
    "test at src/b.test.mjs:3:1",
    "\u2716 b fails (1.144708ms)",
    "  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:",
    "  1 !== 2",
    "",
    "      at TestContext.<anonymous> (file:///repo/src/b.test.mjs:3:30)",
    "      at Test.runInAsyncScope (node:async_hooks:227:14)",
    "",
  ].join("\n");

  const spec = analyzeOutput(specOutput);
  assert.equal(spec.format, "node-spec");
  assert.deepEqual(spec.counts, {
    tests: 4,
    passed: 1,
    failed: 2,
    skipped: 1,
    cancelled: 0,
  });
  assert.equal(spec.failures.length, 1);
  assert.equal(spec.failures[0].name, "b fails");
  assert.match(
    spec.failures[0].message,
    /Expected values to be strictly equal/u,
  );
  assert.equal(spec.failures[0].file, "src/b.test.mjs");
  assert.equal(spec.failures[0].line, 3);
  assert.equal(spec.failures[0].column, 1);
  assert.match(
    spec.failures[0].stack[0],
    /file:\/\/\/repo\/src\/b\.test\.mjs:3:30/u,
  );

  const tapOutput = [
    "TAP version 13",
    "# Subtest: a passes",
    "ok 1 - a passes",
    "# Subtest: b fails",
    "not ok 2 - b fails",
    "  ---",
    "  duration_ms: 0.5",
    "  location: '/repo/src/b.test.mjs:3:1'",
    "  failureType: 'testCodeFailure'",
    "  error: |-",
    "    Expected values to be strictly equal:",
    "    1 !== 2",
    "  code: 'ERR_ASSERTION'",
    "  stack: |-",
    "    TestContext.<anonymous> (file:///repo/src/b.test.mjs:3:30)",
    "    Test.runInAsyncScope (node:async_hooks:227:14)",
    "  ...",
    "1..2",
    "# tests 2",
    "# pass 1",
    "# fail 1",
    "# cancelled 0",
    "# skipped 0",
  ].join("\n");

  const tap = analyzeOutput(tapOutput);
  assert.equal(tap.format, "node-tap");
  assert.deepEqual(tap.counts, {
    tests: 2,
    passed: 1,
    failed: 1,
    skipped: 0,
    cancelled: 0,
  });
  assert.equal(tap.failures.length, 1);
  assert.equal(tap.failures[0].name, "b fails");
  assert.match(
    tap.failures[0].message,
    /Expected values to be strictly equal/u,
  );
  assert.equal(tap.failures[0].file, "/repo/src/b.test.mjs");
  assert.equal(tap.failures[0].line, 3);

  const plain = analyzeOutput("just some output\nwith no structure at all\n");
  assert.equal(plain.format, "none");
  assert.deepEqual(plain.failures, []);
  assert.ok(plain.note);
});

test("--keep-success-logs retains full output for passing tests; default drops it", async () => {
  const repoRoot = await initGitRepo("keep", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-keep-fixture",
      private: true,
      type: "module",
    }),
    "src/pass.test.mjs":
      'import { test } from "node:test";\nimport assert from "node:assert/strict";\ntest("passes", () => { console.log("PASS_MARKER"); assert.equal(1, 1); });\n',
    "src/pass.ts": "export const pass = 1;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "pass",
          runner: "unit",
          source: "src/pass.ts",
          tests: ["src/pass.test.mjs"],
        },
      ],
    }),
  });

  await writeRepoFiles(repoRoot, { "src/pass.ts": "export const pass = 2;\n" });

  const first = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(
    first.status,
    0,
    `status ${first.status}\nstdout:\n${first.stdout}\nstderr:\n${first.stderr}`,
  );
  const { report: defaultReport } = await readLatestReport(repoRoot);
  const defaultResult = defaultReport.execution.testResults[0];
  assert.equal(defaultResult.status, "passed");
  assert.equal(defaultResult.logFile, null);

  const second = runRunner(repoRoot, [
    "--config",
    "config.json",
    "--keep-success-logs",
  ]);
  assert.equal(
    second.status,
    0,
    `status ${second.status}\nstdout:\n${second.stdout}\nstderr:\n${second.stderr}`,
  );
  const { report: keptReport } = await readLatestReport(repoRoot);
  const keptResult = keptReport.execution.testResults[0];
  assert.equal(keptResult.status, "passed");
  assert.ok(keptResult.logFile);
  const keptLog = await readFile(
    path.join(repoRoot, keptResult.logFile),
    "utf8",
  );
  assert.match(keptLog, /PASS_MARKER/u);
});

test("CLI runs selected files, continues after failures, and writes reports and logs", async () => {
  const repoRoot = await initGitRepo("cli", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-cli-fixture",
      private: true,
      type: "module",
    }),
    "README.md": "# Fixture\n",
    "src/a.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("a passes", () => assert.equal(1, 1));\n',
    "src/b.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("b fails", () => { console.error("FAILURE_MARKER"); assert.equal(1, 2); });\n',
    "src/c.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("c passes", () => assert.equal(3, 3));\n',
    "src/a.ts": "export const a = 1;\n",
    "src/b.ts": "export const b = 2;\n",
    "src/c.ts": "export const c = 3;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      concurrency: 2,
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "a",
          runner: "unit",
          source: "src/a.ts",
          tests: ["src/a.test.mjs"],
        },
        {
          id: "b",
          runner: "unit",
          source: "src/b.ts",
          tests: ["src/b.test.mjs"],
        },
        {
          id: "c",
          runner: "unit",
          source: "src/c.ts",
          tests: ["src/c.test.mjs"],
        },
      ],
      excluded: [{ pattern: "**/*.md", reason: "Documentation only." }],
    }),
  });

  await writeRepoFiles(repoRoot, {
    "src/a.ts": "export const a = 10;\n",
    "src/b.ts": "export const b = 20;\n",
    "src/c.ts": "export const c = 30;\n",
    "src/unmapped.ts": "export const unmapped = true;\n",
    "README.md": "# Fixture changed\n",
  });
  runGit(repoRoot, ["add", "src/a.ts"]);

  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(
    result.status,
    1,
    `status ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  assert.match(result.stdout, /CHANGED FILE INVENTORY/u);
  assert.match(result.stdout, /Staged modified \(1\):/u);
  assert.match(result.stdout, /src\/unmapped\.ts/u);
  assert.match(result.stdout, /src\/b\.test\.mjs — failed/u);
  assert.match(result.stdout, /src\/c\.test\.mjs — passed/u);

  const { runDirectory, report } = await readReport(repoRoot);
  assert.equal(report.run.exitCode, 1);
  assert.equal(report.summary.overallStatus, "failed");
  assert.equal(report.summary.changedFiles, 5);
  assert.equal(report.summary.gitChangeEntries, 5);
  assert.equal(report.summary.mappedFiles, 3);
  assert.equal(report.summary.unmappedFiles, 1);
  assert.equal(report.summary.excludedFiles, 1);
  assert.equal(report.summary.selectedTestFiles, 3);
  assert.equal(report.summary.tests.passed, 2);
  assert.equal(report.summary.tests.failed, 1);
  assert.equal(report.summary.tests.cancelled, 0);

  assert.ok(
    report.inventory.groups.some(
      (group) =>
        group.label === "Staged modified" &&
        group.entries.length === 1 &&
        group.entries[0].path === "src/a.ts",
    ),
  );
  assert.ok(
    report.inventory.groups.some(
      (group) => group.label === "Unstaged modified",
    ),
  );
  assert.ok(
    report.inventory.groups.some(
      (group) =>
        group.label === "Untracked" &&
        group.entries.some((entry) => entry.path === "src/unmapped.ts"),
    ),
  );
  assert.deepEqual(
    report.mapping.selectedTests.map((selected) => selected.path),
    ["src/a.test.mjs", "src/b.test.mjs", "src/c.test.mjs"],
  );
  assert.equal(report.mapping.unmappedFiles[0].path, "src/unmapped.ts");
  assert.equal(report.mapping.excludedFiles[0].path, "README.md");
  assert.equal(report.mapping.excludedFiles[0].reason, "Documentation only.");

  const failedTest = report.execution.testResults.find(
    (entry) => entry.testFile === "src/b.test.mjs",
  );
  assert.equal(failedTest.status, "failed");
  assert.equal(failedTest.exitCode, 1);
  assert.deepEqual(failedTest.mappings, ["b"]);
  assert.deepEqual(failedTest.sources, ["src/b.ts"]);
  assert.ok(failedTest.logFile);
  assert.ok(failedTest.detailsFile);

  const passedTest = report.execution.testResults.find(
    (entry) => entry.testFile === "src/c.test.mjs",
  );
  assert.equal(passedTest.status, "passed");
  // Successful output is not retained by default (token efficiency); only
  // failures, cancellations and setup failures keep full logs.
  assert.equal(passedTest.logFile, null);
  assert.equal(passedTest.detailsFile, null);

  const failedLog = await readFile(
    path.join(repoRoot, failedTest.logFile),
    "utf8",
  );
  assert.match(failedLog, /Status: failed/u);
  assert.match(failedLog, /Mappings: b/u);
  assert.match(failedLog, /Triggered by: src\/b\.ts/u);
  assert.match(failedLog, /FAILURE_MARKER/u);

  assert.equal(report.reportVersion, 2);
  const failure = report.failures.find(
    (entry) => entry.testFile === "src/b.test.mjs",
  );
  assert.equal(failure.status, "failed");
  assert.deepEqual(failure.sources, ["src/b.ts"]);
  assert.deepEqual(failure.mappings, ["b"]);
  assert.deepEqual(failure.counts.failed, 1);
  assert.equal(failure.failedTests.length, 1);
  assert.equal(failure.failedTests[0].name, "b fails");
  assert.match(
    failure.failedTests[0].message,
    /Expected values to be strictly equal/u,
  );
  assert.equal(failure.failedTests[0].file, "src/b.test.mjs");
  assert.equal(failure.failedTests[0].line, 3);
  assert.ok(Array.isArray(failure.failedTests[0].stack));
  assert.ok(failure.logFile);
  assert.ok(failure.detailsFile);
  assert.deepEqual(report.anomalies.logWriteErrors, []);
  assert.deepEqual(report.anomalies.parseNotes, []);
  assert.ok(report.artifacts.plan);
  assert.ok(report.artifacts.planMarkdown);

  const detailsJson = JSON.parse(
    await readFile(path.join(repoRoot, failure.detailsFile), "utf8"),
  );
  assert.equal(detailsJson.status, "failed");
  assert.equal(detailsJson.failures[0].name, "b fails");
  assert.equal(detailsJson.counts.failed, 1);

  const markdown = await readFile(path.join(runDirectory, "report.md"), "utf8");
  assert.match(markdown, /## Summary/u);
  assert.match(markdown, /## Failures/u);
  assert.match(markdown, /src\/b\.test\.mjs.*— failed/u);
  assert.match(markdown, /b fails/u);
  assert.match(markdown, /Location: `src\/b\.test\.mjs:3:1`/u);
  assert.match(markdown, /## Unmapped changed files/u);
  assert.match(markdown, /src\/unmapped\.ts/u);
  assert.match(markdown, /## Intentionally excluded changed files/u);
  assert.match(markdown, /README\.md/u);
  assert.match(markdown, /## Artifacts/u);
  // Token efficiency: the report keeps only the failure; the full inventory,
  // mapping decisions and selected tests live in plan.md instead.
  assert.doesNotMatch(markdown, /## Changed file inventory/u);
  assert.doesNotMatch(markdown, /## Mapping decisions/u);
  assert.doesNotMatch(markdown, /## Selected test files/u);
  assert.doesNotMatch(markdown, /## Execution results/u);

  const planMarkdown = await readFile(
    path.join(runDirectory, "plan.md"),
    "utf8",
  );
  assert.match(planMarkdown, /## Changed file inventory/u);
  assert.match(planMarkdown, /### Staged modified \(1\)/u);
  assert.match(planMarkdown, /## Mapping decisions/u);
  assert.match(planMarkdown, /## Matched tests per changed source file/u);
  assert.match(planMarkdown, /## Selected test files/u);
  assert.match(planMarkdown, /## Unmapped changed files/u);
  assert.match(planMarkdown, /## Setup commands/u);
  assert.ok(existsSync(path.join(runDirectory, "plan.json")));

  const planJson = JSON.parse(
    await readFile(path.join(runDirectory, "plan.json"), "utf8"),
  );
  assert.equal(planJson.mapping.selectedTests.length, 3);
  assert.equal(planJson.inventory.groups.length, 3);
});

test("setup commands run once per runner, honor resource locks, and block dependent tests on failure", async () => {
  const repoRoot = await initGitRepo("setup", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "pkg/package.json": JSON.stringify({
      name: "runner-setup-fixture",
      private: true,
      type: "module",
    }),
    "pkg/setup.mjs":
      'import { appendFileSync } from "node:fs";\nappendFileSync("setup-marker.txt", "ready\\n");\n',
    "pkg/fail-setup.mjs":
      'console.error("SETUP_FAIL_MARKER");\nprocess.exit(2);\n',
    "pkg/src/one.test.mjs":
      'import assert from "node:assert/strict";\nimport { appendFileSync, readFileSync } from "node:fs";\nimport { test } from "node:test";\ntest("one under lock", async () => {\n  assert.deepEqual(readFileSync("setup-marker.txt", "utf8").trim().split("\\n"), ["ready"]);\n  appendFileSync("lock-log.txt", `${Date.now()} one:start\\n`);\n  await new Promise((resolve) => setTimeout(resolve, 250));\n  appendFileSync("lock-log.txt", `${Date.now()} one:end\\n`);\n});\n',
    "pkg/src/two.test.mjs":
      'import assert from "node:assert/strict";\nimport { appendFileSync, readFileSync } from "node:fs";\nimport { test } from "node:test";\ntest("two under lock", async () => {\n  assert.deepEqual(readFileSync("setup-marker.txt", "utf8").trim().split("\\n"), ["ready"]);\n  appendFileSync("lock-log.txt", `${Date.now()} two:start\\n`);\n  await new Promise((resolve) => setTimeout(resolve, 250));\n  appendFileSync("lock-log.txt", `${Date.now()} two:end\\n`);\n});\n',
    "pkg/src/three.test.mjs":
      'import { writeFileSync } from "node:fs";\nimport { test } from "node:test";\ntest("should not run", () => { writeFileSync("three-ran.txt", "ran"); });\n',
    "pkg/src/one.ts": "export const one = 1;\n",
    "pkg/src/two.ts": "export const two = 2;\n",
    "pkg/src/three.ts": "export const three = 3;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      concurrency: 2,
      runners: {
        locked: {
          packageDir: "pkg",
          command: ["node", "--test", "{test}"],
          setupCommand: ["node", "setup.mjs"],
          setupLabel: "Write setup marker",
          resources: ["fixture-lock"],
        },
        broken: {
          packageDir: "pkg",
          command: ["node", "--test", "{test}"],
          setupCommand: ["node", "fail-setup.mjs"],
          setupLabel: "Fail setup",
        },
      },
      mappings: [
        {
          id: "one",
          runner: "locked",
          source: "pkg/src/one.ts",
          tests: ["pkg/src/one.test.mjs"],
        },
        {
          id: "two",
          runner: "locked",
          source: "pkg/src/two.ts",
          tests: ["pkg/src/two.test.mjs"],
        },
        {
          id: "three",
          runner: "broken",
          source: "pkg/src/three.ts",
          tests: ["pkg/src/three.test.mjs"],
        },
      ],
    }),
  });

  await writeRepoFiles(repoRoot, {
    "pkg/src/one.ts": "export const one = 10;\n",
    "pkg/src/two.ts": "export const two = 20;\n",
    "pkg/src/three.ts": "export const three = 30;\n",
  });

  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(
    result.status,
    1,
    `status ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  const { report } = await readReport(repoRoot);

  assert.equal(report.summary.setups.configured, 2);
  assert.equal(report.summary.setups.passed, 1);
  assert.equal(report.summary.setups.failed, 1);
  assert.equal(report.summary.tests.passed, 2);
  assert.equal(report.summary.tests.failed, 1);

  const setupResults = new Map<string, AnyRecord>(
    report.execution.setupResults.map((entry) => [entry.runnerId, entry]),
  );
  assert.equal(setupResults.get("locked").status, "passed");
  assert.equal(setupResults.get("broken").status, "failed");
  assert.match(
    await readFile(
      path.join(repoRoot, setupResults.get("broken").logFile),
      "utf8",
    ),
    /SETUP_FAIL_MARKER/u,
  );

  const threeResult = report.execution.testResults.find(
    (entry) => entry.testFile === "pkg/src/three.test.mjs",
  );
  assert.equal(threeResult.status, "failed");
  assert.match(threeResult.error, /Not run: setup for runner "broken" failed/u);
  assert.equal(existsSync(path.join(repoRoot, "pkg/three-ran.txt")), false);

  const lockLog = await readFile(
    path.join(repoRoot, "pkg/lock-log.txt"),
    "utf8",
  );
  const lockLines = lockLog.trim().split("\n");
  assert.equal(lockLines.length, 4);
  const entries = lockLines.map((line) => {
    const match = line.match(/^(\d+) (one|two):(start|end)$/u);
    assert.ok(match, `unexpected lock line: ${line}`);
    return {
      ts: Number(match[1]),
      task: match[2],
      phase: match[3],
    };
  });
  // Two tasks under the same resource lock must not overlap: the second
  // task's start must come after the first task's end. This is also a
  // wall-clock assertion, so a scheduler that collapses concurrency to 1
  // (where adjacency alone would trivially pass) still satisfies it.
  const firstStart = entries.find((entry) => entry.phase === "start");
  const firstEnd = entries.find((entry) => entry.phase === "end");
  const secondStart = entries.find(
    (entry) => entry.phase === "start" && entry !== firstStart,
  );
  assert.ok(firstStart && firstEnd && secondStart);
  assert.equal(firstStart.task, firstEnd.task);
  assert.ok(firstStart.ts < firstEnd.ts, "start must precede its own end");
  assert.ok(
    secondStart.ts >= firstEnd.ts,
    "locked tasks must not overlap in time",
  );
  assert.notEqual(firstStart.task, secondStart.task);
});

test("CLI exits 0 with a report when there are no changed files", async () => {
  const repoRoot = await initGitRepo("clean", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-clean-fixture",
      private: true,
    }),
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "never",
          runner: "unit",
          source: "src/never.ts",
          tests: ["src/never.test.mjs"],
        },
      ],
    }),
  });

  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No changed files\./u);
  const { report } = await readReport(repoRoot);
  assert.equal(report.run.exitCode, 0);
  assert.equal(report.summary.overallStatus, "passed");
  assert.equal(report.summary.changedFiles, 0);
  assert.equal(report.summary.selectedTestFiles, 0);
  assert.equal(report.execution.testResults.length, 0);
});

test("SIGINT cancels active and pending tests gracefully and exits 130", async () => {
  const repoRoot = await initGitRepo("cancel", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-cancel-fixture",
      private: true,
      type: "module",
    }),
    "slow-a.test.mjs":
      'import { writeFileSync } from "node:fs";\nimport { test } from "node:test";\ntest("slow a", async () => {\n  writeFileSync("a-started.txt", "yes");\n  await new Promise((resolve) => setTimeout(resolve, 30000));\n});\n',
    "slow-b.test.mjs":
      'import { writeFileSync } from "node:fs";\nimport { test } from "node:test";\ntest("slow b", () => { writeFileSync("b-started.txt", "yes"); });\n',
    "src/a.ts": "export const a = 1;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      concurrency: 1,
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "a",
          runner: "unit",
          source: "src/a.ts",
          tests: ["slow-a.test.mjs", "slow-b.test.mjs"],
        },
      ],
    }),
  });

  await writeRepoFiles(repoRoot, { "src/a.ts": "export const a = 2;\n" });

  const child = spawn(
    process.execPath,
    [RUNNER_PATH, "--config", "config.json"],
    {
      cwd: repoRoot,
      env: runnerEnvironment(),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const closed = new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
  }>((resolve) => {
    child.on("close", (code, signal) => resolve({ code, signal }));
  });

  try {
    await waitForFile(path.join(repoRoot, "a-started.txt"), 15_000);
    child.kill("SIGINT");
    let timer: NodeJS.Timeout | undefined;
    const outcome: AnyRecord = await Promise.race([
      closed,
      new Promise<{ timedOut: true }>((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true }), 15_000);
      }),
    ]);
    clearTimeout(timer);
    if (outcome.timedOut) {
      child.kill("SIGKILL");
      await closed;
      assert.fail(
        `Runner did not exit after SIGINT. stdout: ${stdout} stderr: ${stderr}`,
      );
    }
    assert.equal(outcome.code, 130, stderr);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await closed;
    }
  }

  const { report } = await readReport(repoRoot);
  assert.equal(report.run.exitCode, 130);
  assert.equal(report.run.interruptedSignal, "SIGINT");
  assert.equal(report.summary.overallStatus, "cancelled");
  assert.equal(report.summary.tests.cancelled, 2);
  assert.equal(report.summary.tests.passed, 0);
  assert.equal(report.summary.tests.failed, 0);
  assert.equal(existsSync(path.join(repoRoot, "b-started.txt")), false);
});

function lockPathFor(resource) {
  const hash = createHash("sha256").update(resource).digest("hex").slice(0, 16);
  const slug =
    resource
      .replaceAll(/[^A-Za-z0-9._-]+/gu, "_")
      .replace(/^_+|_+$/gu, "")
      .slice(0, 100) || "task";
  return path.join(
    os.tmpdir(),
    "veolms-changed-tests-locks",
    `${hash}-${slug}.lock`,
  );
}

function processAlive(pid) {
  try {
    const statText = readFileSync(`/proc/${pid}/stat`, "utf8");
    const state = statText.slice(statText.lastIndexOf(")") + 2).split(" ")[0];
    // Linux /proc is authoritative; zombies are no longer running.
    if (state === "Z") return false;
    return true;
  } catch {
    // No /proc (non-Linux) or unreadable entry: fall back to the PID probe.
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

test("large output is capped, failure diagnostics stay, and truncation is explicit", async () => {
  const repoRoot = await initGitRepo("large-output", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-large-output-fixture",
      private: true,
      type: "module",
    }),
    "src/noisy.test.mjs":
      'import test from "node:test";\ntest("noisy failure", () => {\n  const chunk = "x".repeat(1024 * 1024);\n  for (let index = 0; index < 4; index += 1) process.stdout.write(chunk + "\\n");\n  throw new Error("FINAL_FAILURE_MARKER");\n});\n',
    "src/noisy.ts": "export const noisy = 1;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "noisy",
          runner: "unit",
          source: "src/noisy.ts",
          tests: ["src/noisy.test.mjs"],
        },
      ],
    }),
  });
  await writeRepoFiles(repoRoot, {
    "src/noisy.ts": "export const noisy = 2;\n",
  });

  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(result.status, 1, result.stderr);
  const { report } = await readLatestReport(repoRoot);
  const failed = report.execution.testResults[0];
  assert.equal(failed.status, "failed");
  assert.equal(failed.outputTruncated, true);
  assert.ok(failed.omittedBytes > 0);
  assert.ok(failed.logFile);
  const log = await readFile(path.join(repoRoot, failed.logFile), "utf8");
  assert.match(log, /FINAL_FAILURE_MARKER/u);
  assert.match(log, /output truncated:/u);
  assert.ok(Buffer.byteLength(log) < 1_000_000);
  assert.ok(report.failures[0].failedTests.length > 0);
});

test("log write failure keeps the test result and marks the run failed", async () => {
  const repoRoot = await initGitRepo("log-failure", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-log-failure-fixture",
      private: true,
      type: "module",
    }),
    "src/pass.test.mjs":
      'import { existsSync, readdirSync, rmSync } from "node:fs";\nimport path from "node:path";\nimport test from "node:test";\nimport assert from "node:assert/strict";\ntest("passes", () => {\n  if (existsSync(".tmp")) {\n    for (const name of readdirSync(".tmp")) {\n      const logs = path.join(".tmp", name, "logs");\n      if (existsSync(logs)) rmSync(logs, { recursive: true, force: true });\n    }\n  }\n  assert.equal(1, 1);\n});\n',
    "src/pass.ts": "export const pass = 1;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "pass",
          runner: "unit",
          source: "src/pass.ts",
          tests: ["src/pass.test.mjs"],
        },
      ],
    }),
  });
  await writeRepoFiles(repoRoot, { "src/pass.ts": "export const pass = 2;\n" });

  const result = runRunner(repoRoot, [
    "--config",
    "config.json",
    "--keep-success-logs",
  ]);
  assert.equal(result.status, 1, result.stderr);
  const { report } = await readLatestReport(repoRoot);
  const testResult = report.execution.testResults[0];
  assert.equal(testResult.status, "passed");
  assert.equal(testResult.logFile, null);
  assert.match(testResult.logError, /Failed to write task artifact/u);
  assert.equal(report.summary.tests.passed, 1);
  assert.equal(report.summary.overallStatus, "failed");
  assert.equal(report.anomalies.logWriteErrors.length, 1);
  assert.match(result.stdout, /Infrastructure errors: 1/u);
});

test("report write failure writes an emergency minimal report", async () => {
  const repoRoot = await initGitRepo("report-failure", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-report-failure-fixture",
      private: true,
      type: "module",
    }),
    "src/pass.test.mjs":
      'import { rmSync } from "node:fs";\nimport test from "node:test";\nimport assert from "node:assert/strict";\ntest("passes after removing temp", () => {\n  rmSync(".tmp", { recursive: true, force: true });\n  assert.equal(1, 1);\n});\n',
    "src/pass.ts": "export const pass = 1;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "pass",
          runner: "unit",
          source: "src/pass.ts",
          tests: ["src/pass.test.mjs"],
        },
      ],
    }),
  });
  await writeRepoFiles(repoRoot, { "src/pass.ts": "export const pass = 2;\n" });

  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Emergency report:/u);
  const entries = await readdir(path.join(repoRoot, ".tmp"));
  const emergency = entries.find((entry) =>
    entry.startsWith("emergency-report-"),
  );
  assert.ok(emergency, entries.join(", "));
  const emergencyReport = JSON.parse(
    await readFile(path.join(repoRoot, ".tmp", emergency), "utf8"),
  );
  assert.equal(emergencyReport.emergency, true);
  assert.equal(emergencyReport.status, "failed");
  assert.match(emergencyReport.error, /Failed to write report/u);
});

test("timeout terminates a hung test, records the timeout, and releases resources", async () => {
  const lockResource = "timeout-lock-fixture";
  const repoRoot = await initGitRepo("timeout", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-timeout-fixture",
      private: true,
      type: "module",
    }),
    "src/a-hang.test.mjs":
      'import { writeFileSync } from "node:fs";\nimport test from "node:test";\ntest("hangs", async () => {\n  writeFileSync("hung-started.txt", "yes");\n  await new Promise((resolve) => setTimeout(resolve, 30000));\n});\n',
    "src/b-after.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("runs after timeout", () => assert.equal(1, 1));\n',
    "src/a.ts": "export const a = 1;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      concurrency: 1,
      killGraceMs: 100,
      runners: {
        unit: {
          packageDir: ".",
          command: ["node", "--test", "{test}"],
          timeoutMs: 2500,
          resources: [lockResource],
        },
      },
      mappings: [
        {
          id: "source",
          runner: "unit",
          source: "src/a.ts",
          tests: ["src/a-hang.test.mjs", "src/b-after.test.mjs"],
        },
      ],
    }),
  });
  await writeRepoFiles(repoRoot, { "src/a.ts": "export const a = 2;\n" });

  const startedAt = Date.now();
  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(result.status, 1, result.stderr);
  assert.ok(Date.now() - startedAt < 15_000);
  const { report } = await readLatestReport(repoRoot);
  const hang = report.execution.testResults.find(
    (entry) => entry.testFile === "src/a-hang.test.mjs",
  );
  const after = report.execution.testResults.find(
    (entry) => entry.testFile === "src/b-after.test.mjs",
  );
  assert.equal(hang.status, "timed_out");
  assert.equal(hang.timeoutMs, 2500);
  assert.match(hang.error, /Timed out after 2500ms/u);
  assert.equal(after.status, "passed");
  assert.equal(report.summary.tests.timedOut, 1);
  assert.equal(report.summary.tests.passed, 1);
  assert.equal(existsSync(lockPathFor(lockResource)), false);
});

test("cross-process locks serialize competing runners and stale locks are removed", async () => {
  const resource = "cross-process-lock-fixture";
  const staleResource = "stale-lock-fixture";
  const staleLockPath = lockPathFor(staleResource);
  await mkdir(path.dirname(staleLockPath), { recursive: true });
  await writeFile(
    staleLockPath,
    JSON.stringify({
      resource: staleResource,
      owner: "dead-owner",
      pid: 999_999_999,
      hostname: os.hostname(),
      createdAt: new Date().toISOString(),
    }),
    "utf8",
  );
  try {
    const repoRoot = await initGitRepo("cross-lock", {
      ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\nlock-log.txt\n",
      "package.json": JSON.stringify({
        name: "runner-cross-lock-fixture",
        private: true,
        type: "module",
      }),
      "src/slow.test.mjs":
        'import { appendFileSync } from "node:fs";\nimport test from "node:test";\nimport assert from "node:assert/strict";\ntest("slow under lock", async () => {\n  appendFileSync("lock-log.txt", `${Date.now()} start ${process.pid}\\n`);\n  await new Promise((resolve) => setTimeout(resolve, 300));\n  appendFileSync("lock-log.txt", `${Date.now()} end ${process.pid}\\n`);\n  assert.equal(1, 1);\n});\n',
      "src/slow.ts": "export const slow = 1;\n",
      "config.json": JSON.stringify({
        tempDir: ".tmp",
        concurrency: 1,
        runners: {
          unit: {
            packageDir: ".",
            command: ["node", "--test", "{test}"],
            resources: [resource],
          },
          stale: {
            packageDir: ".",
            command: ["node", "--test", "{test}"],
            resources: [staleResource],
          },
        },
        mappings: [
          {
            id: "slow",
            runner: "unit",
            source: "src/slow.ts",
            tests: ["src/slow.test.mjs"],
          },
          {
            id: "stale",
            runner: "stale",
            source: "src/stale.ts",
            tests: ["src/stale.test.mjs"],
          },
        ],
      }),
    });
    await writeRepoFiles(repoRoot, {
      "src/slow.ts": "export const slow = 2;\n",
      "src/stale.ts": "export const stale = 1;\n",
      "src/stale.test.mjs":
        'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("stale lock cleared", () => assert.equal(1, 1));\n',
    });

    const spawnRunnerProcess = () =>
      new Promise<{
        code: number | null;
        signal: NodeJS.Signals | null;
        stdout: string;
        stderr: string;
      }>((resolve) => {
        const child = spawn(
          process.execPath,
          [RUNNER_PATH, "--config", "config.json"],
          {
            cwd: repoRoot,
            env: runnerEnvironment(),
            stdio: ["ignore", "pipe", "pipe"],
          },
        );
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => {
          stdout += chunk;
        });
        child.stderr.on("data", (chunk) => {
          stderr += chunk;
        });
        // Never let a lock deadlock hang the whole suite.
        const deadline = setTimeout(() => {
          child.kill("SIGKILL");
        }, 30_000);
        child.on("close", (code, signal) => {
          clearTimeout(deadline);
          resolve({ code, signal, stdout, stderr });
        });
      });

    const [first, second] = await Promise.all([
      spawnRunnerProcess(),
      spawnRunnerProcess(),
    ]);
    assert.equal(first.code, 0, first.stderr);
    assert.equal(second.code, 0, second.stderr);
    const lines = (await readFile(path.join(repoRoot, "lock-log.txt"), "utf8"))
      .trim()
      .split("\n");
    assert.equal(lines.length, 4);
    const events = lines.map((line) => {
      const match = line.match(/^(\d+) (start|end) (\d+)$/u);
      assert.ok(match, `unexpected lock line: ${line}`);
      return {
        ts: Number(match[1]),
        phase: match[2],
        pid: match[3],
      };
    });
    const firstStart = events.find((e) => e.phase === "start");
    const firstEnd = events.find((e) => e.phase === "end");
    const secondStart = events.find(
      (e) => e.phase === "start" && e !== firstStart,
    );
    assert.ok(firstStart && firstEnd && secondStart);
    assert.equal(firstStart.pid, firstEnd.pid);
    assert.ok(firstStart.ts < firstEnd.ts, "start must precede its own end");
    assert.ok(
      secondStart.ts >= firstEnd.ts,
      "cross-process lock holders must not overlap in wall time",
    );
    assert.notEqual(firstStart.pid, secondStart.pid);
    assert.equal(existsSync(lockPathFor(resource)), false);
    assert.equal(existsSync(staleLockPath), false);
  } finally {
    await rm(staleLockPath, { force: true });
  }
});

test("batched tests use one command and isolate failing files individually", async () => {
  const repoRoot = await initGitRepo("batch", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-batch-fixture",
      private: true,
      type: "module",
    }),
    "src/a.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("a passes", () => assert.equal(1, 1));\n',
    "src/b.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("b fails", () => assert.equal(1, 2));\n',
    "src/c.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("c passes", () => assert.equal(3, 3));\n',
    "src/source.ts": "export const source = 1;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      concurrency: 2,
      runners: {
        unit: {
          packageDir: ".",
          command: ["node", "--test", "{test}"],
          batch: true,
        },
      },
      mappings: [
        {
          id: "source",
          runner: "unit",
          source: "src/source.ts",
          tests: ["src/a.test.mjs", "src/b.test.mjs", "src/c.test.mjs"],
        },
      ],
    }),
  });
  await writeRepoFiles(repoRoot, {
    "src/source.ts": "export const source = 2;\n",
  });

  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(result.status, 1, result.stderr);
  const { report } = await readLatestReport(repoRoot);
  assert.equal(report.execution.batchResults.length, 1);
  assert.equal(report.execution.batchResults[0].status, "failed");
  const byPath = new Map<string, AnyRecord>(
    report.execution.testResults.map((entry) => [entry.testFile, entry]),
  );
  assert.equal(byPath.get("src/a.test.mjs").status, "passed");
  assert.equal(byPath.get("src/b.test.mjs").status, "failed");
  assert.equal(byPath.get("src/c.test.mjs").status, "passed");
  assert.ok(byPath.get("src/b.test.mjs").logFile);
  assert.match(result.stdout, /\[batch\] unit: 3 test files — failed/u);
});

test("unmapped policy warns by default and fails when requested", async () => {
  const baseConfig = {
    tempDir: ".tmp",
    runners: {
      unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
    },
    mappings: [
      {
        id: "mapped",
        runner: "unit",
        source: "src/mapped.ts",
        tests: ["src/mapped.test.mjs"],
      },
    ],
  };
  const repoRoot = await initGitRepo("unmapped", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-unmapped-fixture",
      private: true,
      type: "module",
    }),
    "src/mapped.ts": "export const mapped = 1;\n",
    "src/mapped.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("mapped", () => assert.equal(1, 1));\n',
    "config.json": JSON.stringify(baseConfig),
    "config-error.json": JSON.stringify({
      ...baseConfig,
      unmappedPolicy: "error",
    }),
  });
  await writeRepoFiles(repoRoot, {
    "src/untracked-new.ts": "export const newFile = 1;\n",
  });

  const warned = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(warned.status, 0, warned.stderr);
  assert.match(warned.stderr, /Warning: Unmapped changed files/u);
  const warnedReport = (await readLatestReport(repoRoot)).report;
  assert.equal(warnedReport.summary.unmappedFiles, 1);
  assert.equal(warnedReport.summary.overallStatus, "passed");

  const failed = runRunner(repoRoot, [
    "--config",
    "config.json",
    "--fail-on-unmapped",
  ]);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Error: Unmapped changed files/u);
  const failedReport = (await readLatestReport(repoRoot)).report;
  assert.equal(failedReport.summary.overallStatus, "failed");

  const configured = runRunner(repoRoot, ["--config", "config-error.json"]);
  assert.equal(configured.status, 1);
});

test("invalid CLI options fail early with exit code 2", async () => {
  const repoRoot = await initGitRepo("cli-invalid", {
    "README.md": "# Fixture\n",
  });
  const cases: Array<[string[], RegExp]> = [
    [["--bogus"], /Unknown argument/u],
    [["--concurrency", "0"], /positive integer/u],
    [["--timeout", "nope"], /positive number of seconds/u],
    [["--timeout", "99999999999"], /must be at most 2147483 seconds/u],
    [["--timeout", "9".repeat(310)], /positive number of seconds/u],
    [["--quiet", "--verbose"], /cannot be used together/u],
    [["--plan", "--list-tests"], /cannot be used together/u],
    [["--format", "xml"], /human.*ai/u],
    [["--json", "--format", "human"], /non-ai/u],
  ];
  for (const [args, expected] of cases) {
    const result = runRunner(repoRoot, args);
    assert.equal(result.status, 2, `${args.join(" ")}: ${result.stderr}`);
    assert.match(result.stderr, expected);
  }
});

test("AI, plan, list-tests, explain, and quiet modes keep stdout clean", async () => {
  const repoRoot = await initGitRepo("cli-modes", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\nran.txt\n",
    "package.json": JSON.stringify({
      name: "runner-cli-modes-fixture",
      private: true,
      type: "module",
    }),
    "src/pass.test.mjs":
      'import { writeFileSync } from "node:fs";\nimport test from "node:test";\nimport assert from "node:assert/strict";\ntest("passes", () => { writeFileSync("ran.txt", "yes"); assert.equal(1, 1); });\n',
    "src/pass.ts": "export const pass = 1;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "pass",
          runner: "unit",
          source: "src/pass.ts",
          tests: ["src/pass.test.mjs"],
        },
      ],
    }),
  });
  await writeRepoFiles(repoRoot, { "src/pass.ts": "export const pass = 2;\n" });

  const plan = runRunner(repoRoot, ["--config", "config.json", "--plan"]);
  assert.equal(plan.status, 0, plan.stderr);
  assert.equal(existsSync(path.join(repoRoot, "ran.txt")), false);

  const planJson = runRunner(repoRoot, [
    "--config",
    "config.json",
    "--plan",
    "--json",
  ]);
  assert.equal(planJson.status, 0, planJson.stderr);
  const parsedPlan = JSON.parse(planJson.stdout);
  assert.equal(parsedPlan.status, "planned");
  assert.equal(existsSync(path.join(repoRoot, "ran.txt")), false);

  const listed = runRunner(repoRoot, [
    "--config",
    "config.json",
    "--list-tests",
    "--json",
  ]);
  assert.equal(listed.status, 0, listed.stderr);
  const parsedList = JSON.parse(listed.stdout);
  assert.deepEqual(
    parsedList.selectedTests.map((entry) => entry.path),
    ["src/pass.test.mjs"],
  );
  assert.equal(existsSync(path.join(repoRoot, "ran.txt")), false);

  const ai = runRunner(repoRoot, [
    "--config",
    "config.json",
    "--json",
    "--explain",
  ]);
  assert.equal(ai.status, 0, ai.stderr);
  const parsedAi = JSON.parse(ai.stdout);
  assert.equal(parsedAi.status, "passed");
  assert.equal(parsedAi.summary.selectedTests, 1);
  assert.equal(parsedAi.selection.length, 1);
  assert.equal(existsSync(path.join(repoRoot, "ran.txt")), true);
  const { runDirectory } = await readReport(repoRoot);
  const runEntries = await readdir(runDirectory);
  assert.equal(
    runEntries.some((entry) => entry.endsWith(".tmp")),
    false,
  );

  await rm(path.join(repoRoot, "ran.txt"), { force: true });
  const quiet = runRunner(repoRoot, ["--config", "config.json", "--quiet"]);
  assert.equal(quiet.status, 0, quiet.stderr);
  assert.doesNotMatch(quiet.stdout, /CHANGED FILE INVENTORY/u);
  assert.match(quiet.stdout, /VeoLMS · Changed Tests/u);
  assert.match(quiet.stdout, /✓ Passed: 1/u);
});

test(
  "cancellation terminates the test process tree without orphans",
  { skip: process.platform === "win32" },
  async () => {
    const repoRoot = await initGitRepo("cancel-tree", {
      ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\ngrandchild.pid\n",
      "package.json": JSON.stringify({
        name: "runner-cancel-tree-fixture",
        private: true,
        type: "module",
      }),
      "src/tree.test.mjs":
        'import { spawn } from "node:child_process";\nimport { writeFileSync } from "node:fs";\nimport test from "node:test";\ntest("hangs with a child", async () => {\n  const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });\n  writeFileSync("grandchild.pid", String(child.pid));\n  await new Promise((resolve) => setTimeout(resolve, 60000));\n});\n',
      "src/tree.ts": "export const tree = 1;\n",
      "config.json": JSON.stringify({
        tempDir: ".tmp",
        concurrency: 1,
        killGraceMs: 200,
        runners: {
          unit: {
            packageDir: ".",
            command: ["node", "--test", "{test}"],
            resources: ["cancel-tree-lock"],
          },
        },
        mappings: [
          {
            id: "tree",
            runner: "unit",
            source: "src/tree.ts",
            tests: ["src/tree.test.mjs"],
          },
        ],
      }),
    });
    await writeRepoFiles(repoRoot, {
      "src/tree.ts": "export const tree = 2;\n",
    });

    const child = spawn(
      process.execPath,
      [RUNNER_PATH, "--config", "config.json"],
      {
        cwd: repoRoot,
        env: runnerEnvironment(),
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const closed = new Promise((resolve) => {
      child.on("close", (code) => resolve(code));
    });
    try {
      await waitForFile(path.join(repoRoot, "grandchild.pid"), 15_000);
      const grandchildPid = Number(
        (await readFile(path.join(repoRoot, "grandchild.pid"), "utf8")).trim(),
      );
      assert.ok(Number.isInteger(grandchildPid) && grandchildPid > 0);
      child.kill("SIGINT");
      const outcome = await Promise.race([
        closed,
        new Promise((resolve) => setTimeout(() => resolve("timeout"), 15_000)),
      ]);
      assert.equal(outcome, 130, stderr);
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && processAlive(grandchildPid)) {
        await delay(50);
      }
      assert.equal(
        processAlive(grandchildPid),
        false,
        `pid ${grandchildPid} is still alive`,
      );
      assert.equal(existsSync(lockPathFor("cancel-tree-lock")), false);
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await closed;
      }
    }
  },
);

test("batch failure is never a false green: preserved and fails the run by default", async () => {
  const repoRoot = await initGitRepo("batch-false-green", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-batch-false-green-fixture",
      private: true,
      type: "module",
    }),
    // When given two test files the wrapper pretends the batch failed, while
    // each individual test still passes in isolation. This reproduces the
    // exact false-green scenario: batch fails, individual retries pass.
    "batch-only-fail.mjs":
      'import { spawnSync } from "node:child_process";\nconst files = process.argv.slice(2);\nif (files.length > 1) {\n  console.error("BATCH_ONLY_FAIL");\n  process.exit(1);\n}\nconst result = spawnSync(process.execPath, ["--test", ...files], {\n  stdio: "inherit",\n  env: process.env,\n});\nprocess.exit(result.status ?? 1);\n',
    "src/a.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("a passes", () => assert.equal(1, 1));\n',
    "src/b.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("b passes", () => assert.equal(1, 1));\n',
    "src/source.ts": "export const source = 1;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      concurrency: 2,
      runners: {
        unit: {
          packageDir: ".",
          command: ["node", "batch-only-fail.mjs", "{test}"],
          batch: true,
        },
      },
      mappings: [
        {
          id: "source",
          runner: "unit",
          source: "src/source.ts",
          tests: ["src/a.test.mjs", "src/b.test.mjs"],
        },
      ],
    }),
    "config-warn.json": JSON.stringify({
      tempDir: ".tmp",
      concurrency: 2,
      batchPolicy: "warn",
      runners: {
        unit: {
          packageDir: ".",
          command: ["node", "batch-only-fail.mjs", "{test}"],
          batch: true,
        },
      },
      mappings: [
        {
          id: "source",
          runner: "unit",
          source: "src/source.ts",
          tests: ["src/a.test.mjs", "src/b.test.mjs"],
        },
      ],
    }),
  });
  await writeRepoFiles(repoRoot, {
    "src/source.ts": "export const source = 2;\n",
  });

  // Default batch policy is "fail": a batch-only failure must not be green.
  const failed = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(failed.status, 1, failed.stderr);
  const { report } = await readLatestReport(repoRoot);
  assert.equal(report.summary.batchPolicy, "fail");
  assert.equal(report.summary.batches.failed, 1);
  assert.equal(report.batchOnlyFailures.length, 1);
  assert.equal(report.batchOnlyFailures[0].status, "failed");
  assert.equal(report.batchOnlyFailures[0].batchOnly, true);
  const byPath = new Map<string, AnyRecord>(
    report.execution.testResults.map((entry) => [entry.testFile, entry]),
  );
  assert.equal(byPath.get("src/a.test.mjs").status, "passed");
  assert.equal(byPath.get("src/b.test.mjs").status, "passed");
  assert.equal(report.summary.tests.passed, 2);
  assert.equal(report.summary.tests.failed, 0);
  assert.equal(report.summary.overallStatus, "failed");
  assert.match(failed.stdout, /Batch-only failures/u);

  // Under "warn" the batch-only failure is still reported, but it no longer
  // forces a non-green exit on its own.
  const warned = runRunner(repoRoot, ["--config", "config-warn.json"]);
  assert.equal(warned.status, 0, warned.stderr);
  const { report: warnedReport } = await readLatestReport(repoRoot);
  assert.equal(warnedReport.summary.batchPolicy, "warn");
  assert.equal(warnedReport.summary.batches.failed, 1);
  assert.equal(warnedReport.batchOnlyFailures.length, 1);
  assert.equal(warnedReport.summary.overallStatus, "passed");
});

test(
  "batch timeout kills the process tree and still reruns members in isolation",
  {
    skip: process.platform === "win32",
  },
  async () => {
    const repoRoot = await initGitRepo("batch-timeout", {
      ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
      "package.json": JSON.stringify({
        name: "runner-batch-timeout-fixture",
        private: true,
        type: "module",
      }),
      "batch-hang.mjs":
        'import { spawnSync } from "node:child_process";\nimport { writeFileSync } from "node:fs";\nconst files = process.argv.slice(2);\nif (files.length > 1) {\n  writeFileSync("batch-started.txt", "yes");\n  await new Promise(() => setTimeout(() => {}, 60000));\n}\nconst result = spawnSync(process.execPath, ["--test", ...files], {\n  stdio: "inherit",\n  env: process.env,\n});\nprocess.exit(result.status ?? 1);\n',
      "src/a.test.mjs":
        'import { writeFileSync } from "node:fs";\nimport test from "node:test";\nimport assert from "node:assert/strict";\ntest("a isolated", () => { writeFileSync("a-ran.txt", "a"); assert.equal(1, 1); });\n',
      "src/b.test.mjs":
        'import { writeFileSync } from "node:fs";\nimport test from "node:test";\nimport assert from "node:assert/strict";\ntest("b isolated", () => { writeFileSync("b-ran.txt", "b"); assert.equal(1, 1); });\n',
      "src/source.ts": "export const source = 1;\n",
      "config.json": JSON.stringify({
        tempDir: ".tmp",
        concurrency: 1,
        timeoutMs: 4000,
        killGraceMs: 150,
        batchPolicy: "fail",
        runners: {
          unit: {
            packageDir: ".",
            command: ["node", "batch-hang.mjs", "{test}"],
            batch: true,
            resources: ["batch-hang-lock"],
          },
        },
        mappings: [
          {
            id: "source",
            runner: "unit",
            source: "src/source.ts",
            tests: ["src/a.test.mjs", "src/b.test.mjs"],
          },
        ],
      }),
    });
    await writeRepoFiles(repoRoot, {
      "src/source.ts": "export const source = 2;\n",
    });

    const result = runRunner(repoRoot, ["--config", "config.json"]);
    assert.equal(result.status, 1, result.stderr);
    const { report } = await readLatestReport(repoRoot);
    assert.equal(report.summary.batches.timedOut, 1);
    assert.equal(report.execution.batchResults[0].status, "timed_out");
    const byPath = new Map<string, AnyRecord>(
      report.execution.testResults.map((entry) => [entry.testFile, entry]),
    );
    // The timed-out batch did not silently skip isolation: each member was
    // rerun alone once and passed.
    assert.equal(byPath.get("src/a.test.mjs").status, "passed");
    assert.equal(byPath.get("src/b.test.mjs").status, "passed");
    assert.equal(existsSync(path.join(repoRoot, "a-ran.txt")), true);
    assert.equal(existsSync(path.join(repoRoot, "b-ran.txt")), true);
    assert.equal(existsSync(lockPathFor("batch-hang-lock")), false);
    assert.equal(existsSync(path.join(repoRoot, "batch-started.txt")), true);
  },
);

test(
  "a held lock times out and is reported separately from a test timeout",
  {
    skip: process.platform === "win32",
  },
  async () => {
    const repoRoot = await initGitRepo("lock-timeout", {
      ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
      "package.json": JSON.stringify({
        name: "runner-lock-timeout-fixture",
        private: true,
        type: "module",
      }),
      "src/quick.test.mjs":
        'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("quick", () => assert.equal(1, 1));\n',
      "src/quick.ts": "export const quick = 1;\n",
      "config.json": JSON.stringify({
        tempDir: ".tmp",
        lockAcquisitionTimeoutMs: 400,
        concurrency: 2,
        runners: {
          unit: {
            packageDir: ".",
            command: ["node", "--test", "{test}"],
            resources: ["lock-timeout-resource"],
          },
        },
        mappings: [
          {
            id: "quick",
            runner: "unit",
            source: "src/quick.ts",
            tests: ["src/quick.test.mjs"],
          },
        ],
      }),
    });
    // Hold the lock with a live process so it is not stale.
    const holder = spawn(
      process.execPath,
      ["-e", "setTimeout(() => {}, 30000)"],
      {
        stdio: "ignore",
      },
    );
    const lockPath = lockPathFor("lock-timeout-resource");
    await mkdir(path.dirname(lockPath), { recursive: true });
    await writeFile(
      lockPath,
      JSON.stringify({
        resource: "lock-timeout-resource",
        owner: "someone-else",
        pid: holder.pid,
        hostname: os.hostname(),
        createdAt: new Date().toISOString(),
      }),
      "utf8",
    );
    await writeRepoFiles(repoRoot, {
      "src/quick.ts": "export const quick = 2;\n",
    });

    try {
      const result = runRunner(repoRoot, ["--config", "config.json"]);
      assert.equal(result.status, 1, result.stderr);
      const { report } = await readLatestReport(repoRoot);
      const testResult = report.execution.testResults[0];
      assert.equal(testResult.status, "failed");
      assert.match(
        testResult.error,
        /Timed out after 400ms waiting to acquire resource lock/u,
      );
      assert.equal(testResult.timedOut, false);
      assert.ok(
        report.anomalies.infrastructureErrors.some((entry) =>
          /waiting to acquire resource lock/u.test(entry.error),
        ),
      );
      // The lock is owned by another process and must not be deleted.
      assert.equal(existsSync(lockPath), true);
    } finally {
      holder.kill();
      await rm(lockPath, { force: true });
    }
  },
);

test("deleted unmapped source and deleted test files are handled without blocking strict runs", async () => {
  const repoRoot = await initGitRepo("deleted-unmapped", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-deleted-unmapped-fixture",
      private: true,
      type: "module",
    }),
    "src/kept.ts": "export const kept = 1;\n",
    "src/kept.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("kept", () => assert.equal(1, 1));\n',
    "src/deleted-source.ts": "export const deletedSource = 1;\n",
    "src/deleted.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("deleted test", () => assert.equal(1, 1));\n',
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      unmappedPolicy: "error",
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "kept",
          runner: "unit",
          source: "src/kept.ts",
          tests: ["src/kept.test.mjs"],
        },
        {
          id: "deleted-source",
          runner: "unit",
          source: "src/deleted-source.ts",
          tests: ["src/deleted-source.test.mjs"],
        },
        {
          id: "deleted-test",
          runner: "unit",
          source: "src/deleted.test.mjs",
          tests: ["{path}"],
        },
      ],
    }),
  });
  await writeRepoFiles(repoRoot, {
    "src/kept.ts": "export const kept = 2;\n",
  });
  // Delete the source and the test files. Deleted files produce short-lived,
  // well-reasoned unmapped entries but never block a strict run: there is
  // nothing left to run or cover.
  await rm(path.join(repoRoot, "src/deleted-source.ts"));
  await rm(path.join(repoRoot, "src/deleted.test.mjs"));
  await rm(path.join(repoRoot, "src/deleted-source.test.mjs"), { force: true });

  const result = runRunner(repoRoot, [
    "--config",
    "config.json",
    "--fail-on-unmapped",
  ]);
  assert.equal(result.status, 0, result.stderr);
  const { report } = await readLatestReport(repoRoot);
  const unmappedPaths = report.mapping.unmappedFiles.map((entry) => entry.path);
  assert.ok(unmappedPaths.includes("src/deleted-source.ts"));
  assert.ok(unmappedPaths.includes("src/deleted.test.mjs"));
  assert.equal(report.execution.testResults[0].status, "passed");
});

test("failure locations are normalized to repository-relative paths", () => {
  const repoRoot = "/repo";
  assert.equal(
    normalizeFailurePath("/repo/apps/api/src/a.test.ts:3:5", repoRoot),
    "apps/api/src/a.test.ts:3:5",
  );
  assert.equal(
    normalizeFailurePath("file:///repo/packages/db/src/x.ts:8:2", repoRoot),
    "packages/db/src/x.ts:8:2",
  );
  assert.equal(
    normalizeFailurePath("C:\\repo\\src\\win.test.ts:12:4", "C:/repo"),
    "src/win.test.ts:12:4",
  );
  assert.equal(
    normalizeFailurePath("file:///C:/repo/src/win.ts:1:1", "C:/repo"),
    "src/win.ts:1:1",
  );
  // Outside the repository: keep the absolute path, never fabricate a
  // repository-relative path for it.
  assert.equal(
    normalizeFailurePath("/elsewhere/other.ts:2:2", repoRoot),
    "/elsewhere/other.ts:2:2",
  );
  // Already relative stays relative.
  assert.equal(
    normalizeFailurePath("src/rel.test.ts:1:1", repoRoot),
    "src/rel.test.ts:1:1",
  );
});

test("feature-branch comparison includes commits and local work, excluding base-only changes", async () => {
  const repoRoot = await makeTempDir("feature-branch");
  runGit(repoRoot, ["init", "-q"]);
  runGit(repoRoot, ["config", "user.email", "runner-tests@example.com"]);
  runGit(repoRoot, ["config", "user.name", "Runner Tests"]);
  await writeRepoFiles(repoRoot, {
    "src/shared.ts": "export const shared = 1;\n",
  });
  runGit(repoRoot, ["add", "."]);
  runGit(repoRoot, ["commit", "-qm", "base"]);
  runGit(repoRoot, ["branch", "base-branch"]);

  // The base branch moves ahead with a change that must not appear in a
  // feature-branch comparison of the current branch.
  runGit(repoRoot, ["checkout", "-q", "base-branch"]);
  await writeRepoFiles(repoRoot, {
    "src/base-only.ts": "export const baseOnly = 1;\n",
  });
  runGit(repoRoot, ["add", "."]);
  runGit(repoRoot, ["commit", "-qm", "base ahead change"]);
  runGit(repoRoot, ["checkout", "-q", "-"]);

  // The feature branch changes a shared file, commits a feature-only file and
  // a new file, and has an untracked file in the working tree.
  await writeRepoFiles(repoRoot, {
    "src/shared.ts": "export const shared = 2;\n",
    "src/only-on-feature.ts": "export const onlyFeature = 1;\n",
    "src/staged.ts": "export const staged = 1;\n",
    "src/untracked.ts": "export const untracked = 1;\n",
  });
  runGit(repoRoot, [
    "add",
    "src/shared.ts",
    "src/only-on-feature.ts",
    "src/staged.ts",
  ]);
  runGit(repoRoot, ["commit", "-qm", "feature work"]);

  const inventory = collectFeatureBranchInventory(repoRoot, "base-branch");
  const paths = inventory.entries.map((entry) => entry.path);
  assert.ok(paths.includes("src/shared.ts"));
  assert.ok(paths.includes("src/only-on-feature.ts"));
  assert.ok(paths.includes("src/staged.ts"));
  assert.ok(paths.includes("src/untracked.ts"));
  // Base-only changes never leak into the feature-branch review scope.
  assert.ok(!paths.includes("src/base-only.ts"));
});

test("strict unmapped policy and final exit codes stay correct across scenarios", async () => {
  const repoRoot = await initGitRepo("exit-codes", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-exit-codes-fixture",
      private: true,
      type: "module",
    }),
    "src/fail.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("fails", () => assert.equal(1, 2));\n',
    "src/fail.ts": "export const fail = 1;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "fail",
          runner: "unit",
          source: "src/fail.ts",
          tests: ["src/fail.test.mjs"],
        },
      ],
    }),
  });
  await writeRepoFiles(repoRoot, { "src/fail.ts": "export const fail = 2;\n" });

  const failed = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(failed.status, 1, failed.stderr);
  const { report } = await readLatestReport(repoRoot);
  assert.equal(report.summary.overallStatus, "failed");
  assert.equal(report.execution.testResults[0].status, "failed");
});

test("analyzeGeneric parses counts and error blocks for non-Node runners", () => {
  const output = [
    "Running 3 tests using 1 worker",
    "",
    "  1 passed, 2 failed",
    "",
    "  1) spec.test.ts > request handler",
    "     Error: expected status 200, received 500",
    "        at request-handler.spec.ts:42:10",
    "",
    "  2) spec.test.ts > rejects empty body",
    "     Error: body cannot be empty",
    "        at spec.test.ts:91:5",
    "",
    "  2 failed, 1 passed (1.2s)",
  ].join("\n");
  const result = analyzeOutput(output);
  assert.equal(result.format, "generic");
  assert.deepEqual(result.counts, {
    tests: 3,
    passed: 1,
    failed: 2,
    skipped: null,
    cancelled: null,
  });
  assert.equal(result.failures.length, 2);
  assert.match(
    result.failures[0].message,
    /expected status 200, received 500/u,
  );
  assert.equal(result.failures[0].file, "request-handler.spec.ts");
  assert.equal(result.failures[0].line, 42);
  assert.match(result.failures[1].message, /body cannot be empty/u);
});

test("missing executable is reported as an infrastructure-style task failure", async () => {
  const repoRoot = await initGitRepo("missing-exec", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-missing-exec-fixture",
      private: true,
      type: "module",
    }),
    "src/a.ts": "export const a = 1;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      runners: {
        unit: {
          packageDir: ".",
          command: ["no-such-binary-xyzzy-123", "{test}"],
        },
      },
      mappings: [
        {
          id: "a",
          runner: "unit",
          source: "src/a.ts",
          tests: ["src/a.test.mjs"],
        },
      ],
    }),
  });
  await writeRepoFiles(repoRoot, {
    "src/a.ts": "export const a = 2;\n",
    "src/a.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("a", () => assert.equal(1, 1));\n',
  });

  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(
    result.status,
    1,
    `expected nonzero status; stdout: ${result.stdout}`,
  );
  const { report } = await readLatestReport(repoRoot);
  const testResult = report.execution.testResults[0];
  assert.equal(testResult.status, "failed");
  // The task must not be reported as a success or hang.
  assert.ok(
    testResult.error || testResult.infrastructureError,
    "expected an error",
  );
  assert.equal(report.summary.overallStatus, "failed");
});

test("SIGTERM terminates the runner with exit 143 and a cancelled report", async () => {
  const repoRoot = await initGitRepo("sigterm", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-sigterm-fixture",
      private: true,
      type: "module",
    }),
    "src/slow.test.mjs":
      'import { writeFileSync } from "node:fs";\nimport test from "node:test";\ntest("slow", async () => { writeFileSync("slow-started.txt", "yes"); await new Promise((resolve) => setTimeout(resolve, 30000)); });\n',
    "src/slow.ts": "export const slow = 1;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      concurrency: 1,
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "slow",
          runner: "unit",
          source: "src/slow.ts",
          tests: ["src/slow.test.mjs"],
        },
      ],
    }),
  });
  await writeRepoFiles(repoRoot, { "src/slow.ts": "export const slow = 2;\n" });

  const child = spawn(
    process.execPath,
    [RUNNER_PATH, "--config", "config.json"],
    {
      cwd: repoRoot,
      env: runnerEnvironment(),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk;
  });
  const done = new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
  }>((resolve) => {
    child.on("close", (code, signal) => resolve({ code, signal }));
  });

  try {
    await waitForFile(path.join(repoRoot, "slow-started.txt"), 15_000);
    child.kill("SIGTERM");
    let timer: NodeJS.Timeout | undefined;
    const outcome = await Promise.race([
      done,
      new Promise<{ timedOut: true }>((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true }), 15_000);
      }),
    ]);
    clearTimeout(timer);
    if ("timedOut" in outcome) {
      child.kill("SIGKILL");
      await done;
      assert.fail(
        `Runner did not exit after SIGTERM. stdout: ${stdout} stderr: ${stderr}`,
      );
    }
    assert.equal(outcome.code, 143, stderr);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await done;
    }
  }

  const { report } = await readLatestReport(repoRoot);
  assert.equal(report.run.exitCode, 143);
  assert.equal(report.run.interruptedSignal, "SIGTERM");
  assert.equal(report.summary.overallStatus, "cancelled");
});

test("--branch-base rejects a stale or unknown reference with a clear error", async () => {
  const repoRoot = await makeTempDir("branch-base-unknown");
  runGit(repoRoot, ["init", "-q"]);
  runGit(repoRoot, ["config", "user.email", "runner-tests@example.com"]);
  runGit(repoRoot, ["config", "user.name", "Runner Tests"]);
  await writeRepoFiles(repoRoot, {
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "m",
          runner: "unit",
          source: "src/a.ts",
          tests: ["src/a.test.mjs"],
        },
      ],
    }),
    "package.json": JSON.stringify({
      name: "b",
      private: true,
      type: "module",
    }),
  });
  runGit(repoRoot, ["add", "."]);
  runGit(repoRoot, ["commit", "-qm", "init"]);

  const result = runRunner(repoRoot, [
    "--config",
    "config.json",
    "--branch-base",
    "refs/remotes/upstream/does-not-exist",
    "--plan",
  ]);
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stdout + result.stderr,
    /Unknown or stale reference|fetch/u,
  );
});

test("--branch-base with no common ancestor reports a clear error", async () => {
  const repoRoot = await makeTempDir("branch-base-nomerge");
  await writeRepoFiles(repoRoot, {
    "package.json": JSON.stringify({
      name: "b",
      private: true,
      type: "module",
    }),
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "m",
          runner: "unit",
          source: "src/a.ts",
          tests: ["src/a.test.mjs"],
        },
      ],
    }),
    "src/a.ts": "export const a = 1;\n",
    "src/a.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("a", () => assert.equal(1, 1));\n',
  });
  runGit(repoRoot, ["init", "-q"]);
  runGit(repoRoot, ["config", "user.email", "runner-tests@example.com"]);
  runGit(repoRoot, ["config", "user.name", "Runner Tests"]);
  runGit(repoRoot, ["add", "."]);
  runGit(repoRoot, ["commit", "-qm", "one"]);
  const branchName = runGit(repoRoot, ["branch", "--show-current"]).trim();
  // Create a second, unrelated history on an orphan branch so the merge base
  // between it and the feature branch is empty.
  runGit(repoRoot, ["checkout", "--orphan", "unrelated"]);
  await writeRepoFiles(repoRoot, {
    "unrelated.txt": "unrelated history\n",
  });
  runGit(repoRoot, ["add", "-A"]);
  runGit(repoRoot, ["commit", "-qm", "unrelated"]);
  runGit(repoRoot, ["checkout", "-q", branchName]);

  const result = runRunner(repoRoot, [
    "--config",
    "config.json",
    "--branch-base",
    "unrelated",
    "--plan",
  ]);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout + result.stderr, /No common ancestor|merge-base/u);
});

test("config validation rejects malformed runner and mapping schemas", async () => {
  const base = {
    tempDir: ".tmp",
    runners: {
      unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
    },
    mappings: [
      {
        id: "m",
        runner: "unit",
        source: "src/a.ts",
        tests: ["src/a.test.mjs"],
      },
    ],
  };
  const cases: Array<[Record<string, unknown>, RegExp]> = [
    [
      { ...base, runners: { unit: { packageDir: ".", command: [] } } },
      /command must be a non-empty string array/u,
    ],
    [
      {
        ...base,
        runners: {
          unit: {
            packageDir: ".",
            command: ["node", "--test", "{test}"],
            batch: "yes",
          },
        },
      },
      /batch must be a boolean/u,
    ],
    [
      {
        ...base,
        runners: {
          unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
          " bad ": { packageDir: ".", command: ["node", "--test", "{test}"] },
        },
      },
      /Runner ids must be non-empty without surrounding spaces/u,
    ],
    [
      {
        ...base,
        mappings: [
          { id: "", runner: "unit", source: "src/a.ts", tests: ["x"] },
        ],
      },
      /id must be a non-empty string/u,
    ],
    [
      {
        ...base,
        mappings: [
          {
            id: "m",
            runner: "unit",
            source: "src/a.ts",
            tests: ["src/a.test.mjs"],
          },
          {
            id: "m",
            runner: "unit",
            source: "src/b.ts",
            tests: ["src/b.test.mjs"],
          },
        ],
      },
      /Duplicate mapping id/u,
    ],
    [
      // Legacy package-script mapping field is rejected.
      {
        ...base,
        mappings: [
          { id: "legacy", runner: "unit", source: "src/a.ts", paths: ["x"] },
        ],
      },
      /legacy package-script fields/u,
    ],
    [
      { ...base, excluded: [{ pattern: "**/*.md" }] },
      /excluded\[0\]\.reason must be a non-empty string/u,
    ],
    [
      { ...base, timeoutMs: 2_147_483_648 },
      /timeoutMs must be a positive integer no greater than 2147483647/u,
    ],
    [
      { ...base, killGraceMs: 2_147_483_648 },
      /killGraceMs must be a non-negative integer no greater than 2147483647/u,
    ],
    [
      {
        ...base,
        runners: {
          unit: {
            packageDir: ".",
            command: ["node", "--test", "{test}"],
            timeoutMs: 2_147_483_648,
          },
        },
      },
      /timeoutMs must be a positive integer no greater than 2147483647/u,
    ],
    [
      {
        ...base,
        runners: {
          unit: {
            packageDir: ".",
            command: ["node", "--test", "{test}"],
            pathEscaping: "regex",
          },
        },
      },
      /pathEscaping must be "none" or "node-glob"/u,
    ],
  ];

  const repoRoot = await makeTempDir("config-schema");
  runGit(repoRoot, ["init", "-q"]);
  runGit(repoRoot, ["config", "user.email", "runner-tests@example.com"]);
  runGit(repoRoot, ["config", "user.name", "Runner Tests"]);
  await writeRepoFiles(repoRoot, {
    "package.json": JSON.stringify({
      name: "schema",
      private: true,
      type: "module",
    }),
  });

  for (const [config, expected] of cases) {
    const configPath = path.join(repoRoot, "bad-config.json");
    await writeFile(configPath, JSON.stringify(config), "utf8");
    const result = runRunner(repoRoot, ["--config", "bad-config.json"]);
    assert.equal(
      result.status,
      1,
      `${JSON.stringify(config)}: ${result.stderr}`,
    );
    assert.match(result.stderr, expected);
  }
});

test(
  "concurrency barrier: two independent tasks really run at the same time",
  {
    skip: process.platform === "win32",
  },
  async () => {
    // Two tasks that share no resource must both be in flight simultaneously.
    // Each task appends its name to a barrier file, then waits until both
    // names appear before finishing. If the scheduler serialized tasks, the
    // first task would sit at the barrier and then time out.
    // Uses a strictly sequential git setup with a plain node script that
    // locks the CPU for a measurable slice, and the barrier is implemented
    // with files plus a bounded poll, so it is deterministic (no arbitrary
    // sleeps as proof).
    const repoRoot = await initGitRepo("concurrency-barrier", {
      ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
      "package.json": JSON.stringify({
        name: "runner-concurrency-fixture",
        private: true,
        type: "module",
      }),
      "src/one.ts": "export const one = 1;\n",
      "src/two.ts": "export const two = 2;\n",
      "src/one.test.mjs":
        'import { appendFileSync, readFileSync } from "node:fs";\nimport { test } from "node:test";\nimport assert from "node:assert/strict";\ntest("one concurrent", async () => {\n  appendFileSync("barrier.txt", "one\\n");\n  const t0 = Date.now();\n  for (;;) {\n    const names = readFileSync("barrier.txt", "utf8").split("\\n").filter(Boolean);\n    if (names.includes("one") && names.includes("two")) break;\n    if (Date.now() - t0 > 15000) throw new Error("barrier timeout: two never started concurrently");\n    await new Promise((resolve) => setTimeout(resolve, 25));\n  }\n  assert.equal(1, 1);\n});\n',
      "src/two.test.mjs":
        'import { appendFileSync, readFileSync } from "node:fs";\nimport { test } from "node:test";\nimport assert from "node:assert/strict";\ntest("two concurrent", async () => {\n  appendFileSync("barrier.txt", "two\\n");\n  const t0 = Date.now();\n  for (;;) {\n    const names = readFileSync("barrier.txt", "utf8").split("\\n").filter(Boolean);\n    if (names.includes("one") && names.includes("two")) break;\n    if (Date.now() - t0 > 15000) throw new Error("barrier timeout: one never started concurrently");\n    await new Promise((resolve) => setTimeout(resolve, 25));\n  }\n  assert.equal(1, 1);\n});\n',
      "config.json": JSON.stringify({
        tempDir: ".tmp",
        concurrency: 2,
        timeoutMs: 30000,
        runners: {
          unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
        },
        mappings: [
          {
            id: "one",
            runner: "unit",
            source: "src/one.ts",
            tests: ["src/one.test.mjs"],
          },
          {
            id: "two",
            runner: "unit",
            source: "src/two.ts",
            tests: ["src/two.test.mjs"],
          },
        ],
      }),
    });

    await writeRepoFiles(repoRoot, {
      "src/one.ts": "export const one = 10;\n",
      "src/two.ts": "export const two = 20;\n",
    });

    const result = runRunner(repoRoot, ["--config", "config.json"]);
    assert.equal(result.status, 0, result.stderr);
    const { report } = await readLatestReport(repoRoot);
    assert.equal(report.summary.tests.passed, 2);
    assert.equal(report.summary.tests.failed, 0);
    const barrier = await readFile(path.join(repoRoot, "barrier.txt"), "utf8");
    const names = barrier.trim().split("\n").sort();
    assert.deepEqual(names, ["one", "two"]);
  },
);

test(
  "ANSI stripping stays linear on repeated unterminated escape introducers",
  { timeout: 10_000 },
  () => {
    assert.equal(stripAnsi("\u001B[31mred\u001B[0m"), "red");
    assert.equal(stripAnsi("\u001B]0;title\u0007done"), "done");
    assert.equal(stripAnsi("a\u001B]still-open"), "a\u001B]still-open");
    // An unterminated OSC must not hide later CSI sequences.
    assert.equal(
      stripAnsi("\u001B]open\n\u001B[31mℹ tests 1\u001B[0m"),
      "\u001B]open\nℹ tests 1",
    );
    // Many unterminated OSC introducers: a backtracking regex scans the whole
    // remainder for each introducer (quadratic) instead of once.
    const payload = "\u001B]".repeat(50_000);
    assert.equal(stripAnsi(payload), payload);
    assert.equal(stripAnsi(`${payload}\u001B[31mok\u001B[0m`), `${payload}ok`);
  },
);

test("substituted template values stay literal while template wildcards stay active", () => {
  // A changed file whose name contains glob metacharacters must be matched
  // literally: [ and ] in a real file name are not glob syntax.
  assert.equal(
    expandTemplate("{path}", "src/a[1].test.ts"),
    "src/a\\[1\\].test.ts",
  );
  assert.equal(
    matchesGlob(
      "src/a[1].test.ts",
      expandTemplate("{path}", "src/a[1].test.ts"),
    ),
    true,
  );
  assert.equal(
    matchesGlob("src/a1.test.ts", expandTemplate("{path}", "src/a[1].test.ts")),
    false,
  );
  assert.equal(
    expandTemplate("{dir}/__tests__/{name}{ext}", "src/a[1].test.ts"),
    "src/__tests__/a\\[1\\].test.ts",
  );
  assert.equal(
    matchesGlob(
      "src/__tests__/a[1].test.ts",
      expandTemplate("{dir}/__tests__/{name}{ext}", "src/a[1].test.ts"),
    ),
    true,
  );
  // Wildcards written by the configuration author in the template stay active.
  assert.equal(
    expandTemplate("{dir}/{name}*{ext}", "packages/x/y.ts"),
    "packages/x/y*.ts",
  );
  assert.equal(
    matchesGlob(
      "packages/x/y-extra.ts",
      expandTemplate("{dir}/{name}*{ext}", "packages/x/y.ts"),
    ),
    true,
  );
});

test("escaped placeholder values are routed through the glob matcher", () => {
  // A substituted closing bracket (no opening bracket, no wildcard) must not
  // skip the glob matcher: the escaped expansion has to be decoded literally
  // so a real file named src/a].test.mjs is still found.
  assert.equal(
    matchesGlob("src/a].test.mjs", expandTemplate("{path}", "src/a].test.mjs")),
    true,
  );
  assert.equal(
    matchesGlob("src/a.test.mjs", expandTemplate("{path}", "src/a].test.mjs")),
    false,
  );
});

test("a changed test file whose name contains glob metacharacters is selected and run", async () => {
  const repoRoot = await initGitRepo("meta-filename", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-meta-filename-fixture",
      private: true,
      type: "module",
    }),
    "src/a[1].test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("a bracket name", () => assert.equal(1, 1));\n',
    "src/source.ts": "export const source = 1;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      runners: {
        unit: { packageDir: ".", command: ["node", "{test}"] },
      },
      mappings: [
        {
          id: "self-tests",
          runner: "unit",
          source: "src/**/*.test.mjs",
          tests: ["{path}"],
        },
      ],
    }),
  });
  // Only the bracket-named test changes. Under the old behavior the {path}
  // expansion was compiled as glob syntax, so "[1]" matched nothing and the
  // changed test was silently skipped (warn policy, exit 0, no tests run).
  await writeRepoFiles(repoRoot, {
    "src/a[1].test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("a bracket name", () => assert.equal(1, 1));\n// modified\n',
  });

  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(result.status, 0, result.stderr);
  const { report } = await readLatestReport(repoRoot);
  const selected = report.execution.testResults.map((entry) => entry.testFile);
  assert.deepEqual(selected, ["src/a[1].test.mjs"]);
  assert.equal(report.execution.testResults[0].status, "passed");
  assert.equal(report.summary.tests.passed, 1);
});

test("node --test runs a bracket-named test file when literal path escaping is configured", async () => {
  const initialTest =
    'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("literal bracket file", () => assert.equal(1, 1));\n';
  const repoRoot = await initGitRepo("node-test-meta-filename", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-node-test-meta-fixture",
      private: true,
      type: "module",
    }),
    "src/a[1].test.mjs": initialTest,
    "src/source.ts": "export const source = 1;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      runners: {
        unit: {
          packageDir: ".",
          command: ["node", "--test", "{test}"],
          pathEscaping: "node-glob",
        },
      },
      mappings: [
        {
          id: "self-tests",
          runner: "unit",
          source: "src/**/*.test.mjs",
          tests: ["{path}"],
        },
      ],
    }),
  });
  await writeRepoFiles(repoRoot, {
    "src/a[1].test.mjs": `${initialTest}// modified\n`,
  });

  // node --test expands path arguments as glob patterns, so the unescaped
  // bracket name would match no file. Literal escaping must run this file.
  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(result.status, 0, result.stderr);
  const { report } = await readLatestReport(repoRoot);
  assert.deepEqual(
    report.execution.testResults.map((entry) => entry.testFile),
    ["src/a[1].test.mjs"],
  );
  assert.equal(report.execution.testResults[0].status, "passed");
  assert.equal(report.summary.tests.passed, 1);
});

test("a batch whose member also fails is kept but never misreported as batch-only", async () => {
  const repoRoot = await initGitRepo("batch-not-only", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-batch-not-only-fixture",
      private: true,
      type: "module",
    }),
    // Fails when given more than one file (the batch attempt), then reruns
    // each member through node --test so "b" fails in isolation too.
    "batch-mixed-fail.mjs":
      'import { spawnSync } from "node:child_process";\nconst files = process.argv.slice(2);\nif (files.length > 1) {\n  console.error("BATCH_FAIL");\n  process.exit(1);\n}\nconst result = spawnSync(process.execPath, ["--test", ...files], {\n  stdio: "inherit",\n  env: process.env,\n});\nprocess.exit(result.status ?? 1);\n',
    "src/a.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("a passes", () => assert.equal(1, 1));\n',
    "src/b.test.mjs":
      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("b fails", () => assert.equal(1, 2));\n',
    "src/source.ts": "export const source = 1;\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      concurrency: 2,
      runners: {
        unit: {
          packageDir: ".",
          command: ["node", "batch-mixed-fail.mjs", "{test}"],
          batch: true,
        },
      },
      mappings: [
        {
          id: "source",
          runner: "unit",
          source: "src/source.ts",
          tests: ["src/a.test.mjs", "src/b.test.mjs"],
        },
      ],
    }),
  });
  await writeRepoFiles(repoRoot, {
    "src/source.ts": "export const source = 2;\n",
  });

  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(result.status, 1, result.stderr);
  const { report } = await readLatestReport(repoRoot);
  // The failed batch attempt is preserved for exit-policy bookkeeping...
  assert.equal(report.execution.batchResults.length, 1);
  assert.equal(report.execution.batchResults[0].status, "failed");
  assert.equal(report.summary.batches.failed, 1);
  // ...but it is NOT a batch-only failure (a member also failed alone), so
  // it must not be listed with the "each passed alone" claim.
  assert.equal(report.batchOnlyFailures.length, 0);
  const byPath = new Map<string, AnyRecord>(
    report.execution.testResults.map((entry) => [entry.testFile, entry]),
  );
  assert.equal(byPath.get("src/a.test.mjs").status, "passed");
  assert.equal(byPath.get("src/b.test.mjs").status, "failed");
  assert.equal(report.summary.overallStatus, "failed");
  assert.doesNotMatch(result.stdout, /each passed alone/u);
});

test(
  "stale-lock reclamation leaves no reclaim orphans after a cross-process race",
  {
    skip: process.platform === "win32",
  },
  async () => {
    // Unique per invocation so two concurrent suite copies never share the
    // same global lock path.
    const resource = `reclaim-orphan-fixture-${process.pid}-${Date.now()}`;
    const lockPath = lockPathFor(resource);
    await mkdir(path.dirname(lockPath), { recursive: true });
    await writeFile(
      lockPath,
      JSON.stringify({
        resource,
        owner: "dead-owner",
        pid: 999_999_999,
        hostname: os.hostname(),
        createdAt: new Date().toISOString(),
      }),
      "utf8",
    );
    const lockDir = path.join(os.tmpdir(), "veolms-changed-tests-locks");
    try {
      const repoRoot = await initGitRepo("reclaim-orphan", {
        ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
        "package.json": JSON.stringify({
          name: "runner-reclaim-orphan-fixture",
          private: true,
          type: "module",
        }),
        "src/slow.test.mjs":
          'import { appendFileSync } from "node:fs";\nimport test from "node:test";\nimport assert from "node:assert/strict";\ntest("slow under lock", async () => {\n  appendFileSync("lock-log.txt", `${Date.now()} start ${process.pid}\\n`);\n  await new Promise((resolve) => setTimeout(resolve, 200));\n  appendFileSync("lock-log.txt", `${Date.now()} end ${process.pid}\\n`);\n  assert.equal(1, 1);\n});\n',
        "src/slow.ts": "export const slow = 1;\n",
        "config.json": JSON.stringify({
          tempDir: ".tmp",
          concurrency: 1,
          timeoutMs: 20000,
          runners: {
            unit: {
              packageDir: ".",
              command: ["node", "--test", "{test}"],
              resources: [resource],
            },
          },
          mappings: [
            {
              id: "slow",
              runner: "unit",
              source: "src/slow.ts",
              tests: ["src/slow.test.mjs"],
            },
          ],
        }),
      });
      await writeRepoFiles(repoRoot, {
        "src/slow.ts": "export const slow = 2;\n",
      });

      const spawnRunnerProcess = () =>
        new Promise<{
          code: number | null;
          signal: NodeJS.Signals | null;
          stdout: string;
          stderr: string;
        }>((resolve) => {
          const child = spawn(
            process.execPath,
            [RUNNER_PATH, "--config", "config.json"],
            {
              cwd: repoRoot,
              env: runnerEnvironment(),
              stdio: ["ignore", "pipe", "pipe"],
            },
          );
          let stdout = "";
          let stderr = "";
          child.stdout.on("data", (chunk) => {
            stdout += chunk;
          });
          child.stderr.on("data", (chunk) => {
            stderr += chunk;
          });
          const deadline = setTimeout(() => {
            child.kill("SIGKILL");
          }, 30_000);
          child.on("close", (code, signal) => {
            clearTimeout(deadline);
            resolve({ code, signal, stdout, stderr });
          });
        });

      const leftoverPrefix = `-${resource.replaceAll(/[^A-Za-z0-9._-]+/gu, "_")}`;
      const [first, second] = await Promise.all([
        spawnRunnerProcess(),
        spawnRunnerProcess(),
      ]);
      assert.equal(first.code, 0, first.stderr);
      assert.equal(second.code, 0, second.stderr);
      // The two claimants serialize on the resource and never overlap: parse
      // the timestamps so a start/start/end/end interleaving (which also has
      // four lines) cannot slip through.
      const log = readFileSync(path.join(repoRoot, "lock-log.txt"), "utf8")
        .trim()
        .split("\n");
      assert.equal(log.length, 4);
      const events = log.map((line) => {
        const match = line.match(/^(\d+) (start|end) (\d+)$/u);
        assert.ok(match, `unexpected lock line: ${line}`);
        return { ts: Number(match[1]), phase: match[2], pid: match[3] };
      });
      const starts = events.filter((event) => event.phase === "start");
      const ends = events.filter((event) => event.phase === "end");
      assert.equal(starts.length, 2);
      assert.equal(ends.length, 2);
      const byPid = new Map<string, { start?: number; end?: number }>();
      for (const event of events) {
        const entry = byPid.get(event.pid) ?? {};
        entry[event.phase] = event.ts;
        byPid.set(event.pid, entry);
      }
      const intervals = [...byPid.values()];
      assert.equal(intervals.length, 2);
      const completeIntervals: Array<{ start: number; end: number }> = [];
      for (const interval of intervals) {
        assert.ok(
          interval.start !== undefined && interval.end !== undefined,
          "every start must have a matching end",
        );
        completeIntervals.push({
          start: interval.start,
          end: interval.end,
        });
      }
      const sorted = completeIntervals.sort((a, b) => a.start - b.start);
      assert.ok(
        sorted[1].start >= sorted[0].end,
        "locked tasks must not overlap in wall-clock time",
      );
      assert.equal(existsSync(lockPath), false);
      // Reclamation must not leave any *.reclaim.* files behind.
      const leftovers = readdirSync(lockDir).filter(
        (entry) =>
          entry.includes(leftoverPrefix) && entry.includes(".reclaim."),
      );
      assert.deepEqual(leftovers, []);
    } finally {
      // Only clean up files belonging to this test's resource so the shared
      // lock directory is never wiped for files other tests own.
      await rm(lockPath, { force: true }).catch(() => {});
      for (const entry of readdirSync(lockDir)) {
        if (
          entry.includes(`-${resource.replaceAll(/[^A-Za-z0-9._-]+/gu, "_")}`)
        ) {
          await rm(path.join(lockDir, entry), { force: true }).catch(() => {});
        }
      }
    }
  },
);

test(
  "a run terminates the pipe-holding task even after its leader exits",
  {
    // The fixture reads the process-group id from /proc/self/stat, which is
    // Linux-only.
    skip: process.platform !== "linux",
  },
  async () => {
    const repoRoot = await initGitRepo("leader-exit-pipe", {
      ".gitignore":
        ".tmp/\nnode_modules/\npnpm-lock.yaml\ngrandchild.pid\ngrandchild-started.txt\nleader.pid\n",
      "package.json": JSON.stringify({
        name: "runner-leader-exit-pipe-fixture",
        private: true,
        type: "module",
      }),
      // The grandchild writes a marker and holds the inherited stdout/stderr
      // descriptors open, so the runner's child (the pnpm leader) cannot
      // "close" until the grandchild dies. spawner.mjs exits immediately. The
      // leader pid written is the spawner's process-group id (the pnpm
      // leader's pid, read from /proc), which is exactly the process whose
      // exit status the runner's termination guard keys off.
      "spawner.mjs":
        'import { spawn } from "node:child_process";\nimport { readFileSync, renameSync, writeFileSync } from "node:fs";\nconst writePid = (name, value) => {\n  writeFileSync(`${name}.tmp`, String(value));\n  renameSync(`${name}.tmp`, name);\n};\nconst statText = readFileSync("/proc/self/stat", "utf8");\nconst fields = statText.slice(statText.lastIndexOf(")") + 2).split(" ");\nconst pgrp = fields[2] ?? "0";\nconst child = spawn(process.execPath, ["-e", "require(\\\'node:fs\\\').writeFileSync(\\\'grandchild-started.txt\\\', \\\'yes\\\'); setInterval(() => {}, 1000)"], {\n  stdio: "inherit",\n});\nchild.unref();\nwritePid("grandchild.pid", child.pid);\nwritePid("leader.pid", pgrp);\nprocess.exit(0);\n',
      "src/source.ts": "export const source = 1;\n",
      "config.json": JSON.stringify({
        tempDir: ".tmp",
        concurrency: 1,
        timeoutMs: 20000,
        killGraceMs: 200,
        runners: {
          unit: {
            packageDir: ".",
            command: ["node", "spawner.mjs", "{test}"],
          },
        },
        mappings: [
          {
            id: "source",
            runner: "unit",
            source: "src/source.ts",
            tests: ["src/source.ts"],
          },
        ],
      }),
    });
    await writeRepoFiles(repoRoot, {
      "src/source.ts": "export const source = 2;\n",
    });

    let runnerChildHandle:
      | {
          kill: (signal: NodeJS.Signals) => void;
          exitCode: number | null;
          signalCode: NodeJS.Signals | null;
        }
      | undefined;
    let grandchildPid: number | undefined;
    let outcomePromise: Promise<{
      code: number | null;
      signal: NodeJS.Signals | null;
      stdout: string;
      stderr: string;
    }> | null = null;
    try {
      outcomePromise = new Promise<{
        code: number | null;
        signal: NodeJS.Signals | null;
        stdout: string;
        stderr: string;
      }>((resolve) => {
        const child = spawn(
          process.execPath,
          [RUNNER_PATH, "--config", "config.json"],
          {
            cwd: repoRoot,
            env: runnerEnvironment(),
            stdio: ["ignore", "pipe", "pipe"],
          },
        );
        runnerChildHandle = child;
        let stdout = "";
        let stderr = "";
        child.stdout.on("data", (chunk) => {
          stdout += chunk;
        });
        child.stderr.on("data", (chunk) => {
          stderr += chunk;
        });
        const deadline = setTimeout(() => {
          child.kill("SIGKILL");
        }, 30_000);
        child.on("close", (code, signal) => {
          clearTimeout(deadline);
          resolve({ code, signal, stdout, stderr });
        });
      });

      // The grandchild marker proves the spawner ran and the grandchild holds
      // the pipe. Capture and validate its pid as soon as the spawner writes
      // it so cleanup can still kill it if a later wait or assertion fails.
      // leader.pid is the pid of the runner's direct child (the pnpm
      // leader); wait until it is actually gone so SIGTERM arrives only
      // after the leader has exited while its descendant keeps the pipe open.
      await waitForFile(path.join(repoRoot, "grandchild-started.txt"), 20_000);
      grandchildPid = await waitForPidFile(
        path.join(repoRoot, "grandchild.pid"),
        20_000,
      );
      const leaderPid = await waitForPidFile(
        path.join(repoRoot, "leader.pid"),
        20_000,
      );
      const waitForLeaderExit = async (timeoutMs: number) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if (!processAlive(leaderPid)) return;
          await delay(20);
        }
        assert.fail(`leader pid ${leaderPid} did not exit in time`);
      };
      await waitForLeaderExit(15_000);

      assert.ok(runnerChildHandle, "runner child handle must exist");
      runnerChildHandle.kill("SIGTERM");
      const outcome = await outcomePromise;
      assert.equal(
        outcome.code,
        143,
        `expected 143 after SIGTERM; stdout: ${outcome.stdout} stderr: ${outcome.stderr}`,
      );

      assert.equal(
        processAlive(grandchildPid),
        false,
        "the pipe-holding grandchild must be terminated",
      );
      const { report } = await readLatestReport(repoRoot);
      assert.equal(report.run.interruptedSignal, "SIGTERM");
      assert.equal(report.execution.testResults[0].status, "cancelled");
    } finally {
      // Leave no runner or grandchild behind, even on assertion failures or
      // marker timeouts.
      if (runnerChildHandle && runnerChildHandle.exitCode === null) {
        try {
          runnerChildHandle.kill("SIGKILL");
        } catch {
          // Already gone.
        }
        try {
          await outcomePromise;
        } catch {
          // Ignore the cleanup rejection; the original error propagates.
        }
      }
      let cleanupPid = grandchildPid;
      if (cleanupPid === undefined) {
        // A failure before grandchildPid was assigned must still clean up the
        // descendant if the spawner already wrote its pid file.
        try {
          cleanupPid = readPidFile(path.join(repoRoot, "grandchild.pid"));
        } catch {
          cleanupPid = undefined;
        }
      }
      if (cleanupPid !== undefined && processAlive(cleanupPid)) {
        try {
          process.kill(cleanupPid, "SIGKILL");
        } catch {
          // Already gone.
        }
        // Let the signal land before the test exits.
        await delay(50);
      }
    }
  },
);
