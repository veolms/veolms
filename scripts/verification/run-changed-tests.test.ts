import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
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
  buildDirectEnvironment,
  buildPlan,
  buildWindowsShimInvocation,
  collectFeatureBranchInventory,
  collectInventory,
  expandTemplate,
  loadConfig,
  matchesGlob,
  normalizeFailurePath,
  resolveConcurrencySetting,
  resolveDirectExecutable,
  runnerSupportsSelectiveBatching,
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

async function writeExecutableFile(
  root: string,
  relativePath: string,
  content: string,
): Promise<void> {
  await writeRepoFiles(root, { [relativePath]: content });
  await chmod(path.join(root, relativePath), 0o755);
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

function runnerEnvironment(overrides: Record<string, string | undefined> = {}) {
  const environment: Record<string, string | undefined> = {
    ...process.env,
  };
  // Node's own test runner marks test child processes. The runner under test
  // must execute its commands as if started directly from a shell.
  delete environment.NODE_TEST_CONTEXT;
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete environment[key];
    else environment[key] = value;
  }
  return environment;
}

function runRunner(
  repoRoot: string,
  args: string[] = [],
  envOverrides: Record<string, string | undefined> = {},
) {
  return spawnSync(process.execPath, [RUNNER_PATH, ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    env: runnerEnvironment(envOverrides),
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

test(
  "direct executable resolution prefers package-local bins, then repository-root bins",
  { skip: process.platform === "win32" },
  async () => {
    const root = await makeTempDir("direct-resolve");
    const packageDir = path.join(root, "apps", "example");
    const packageBin = path.join(packageDir, "node_modules", ".bin");
    const rootBin = path.join(root, "node_modules", ".bin");
    await writeExecutableFile(
      root,
      "apps/example/node_modules/.bin/package-only",
      "#!/bin/sh\nexit 0\n",
    );
    await writeExecutableFile(
      root,
      "apps/example/node_modules/.bin/shared",
      "#!/bin/sh\nexit 0\n",
    );
    await writeExecutableFile(
      root,
      "node_modules/.bin/root-only",
      "#!/bin/sh\nexit 0\n",
    );
    await writeExecutableFile(
      root,
      "node_modules/.bin/shared",
      "#!/bin/sh\nexit 0\n",
    );
    await writeRepoFiles(root, {
      "apps/example/node_modules/.bin/non-executable": "#!/bin/sh\nexit 0\n",
    });
    await writeExecutableFile(
      root,
      "node_modules/.bin/non-executable",
      "#!/bin/sh\nexit 0\n",
    );

    assert.equal(
      resolveDirectExecutable(packageDir, root, "package-only"),
      path.join(packageBin, "package-only"),
    );
    assert.equal(
      resolveDirectExecutable(packageDir, root, "root-only"),
      path.join(rootBin, "root-only"),
    );
    assert.equal(
      resolveDirectExecutable(packageDir, root, "shared"),
      path.join(packageBin, "shared"),
    );
    assert.equal(
      resolveDirectExecutable(packageDir, root, "non-executable"),
      path.join(rootBin, "non-executable"),
    );
    assert.equal(
      resolveDirectExecutable(packageDir, root, "missing-tool"),
      null,
    );
  },
);

test("direct environments prepend package and root bins and preserve the base environment", async () => {
  const root = await makeTempDir("direct-env");
  const packageDir = path.join(root, "apps", "example");
  const packageBin = path.join(packageDir, "node_modules", ".bin");
  const rootBin = path.join(root, "node_modules", ".bin");
  const base = { PATH: "/usr/bin:/bin", CUSTOM: "keep-me" };
  const environment = buildDirectEnvironment(base, packageDir, root);
  assert.equal(
    environment.PATH,
    [packageBin, rootBin, "/usr/bin:/bin"].join(path.delimiter),
  );
  assert.equal(environment.CUSTOM, "keep-me");
  assert.equal(base.PATH, "/usr/bin:/bin");
  assert.equal(
    buildDirectEnvironment(base, root, root).PATH,
    [rootBin, "/usr/bin:/bin"].join(path.delimiter),
  );

  const windowsEnvironment = buildDirectEnvironment(
    { Path: "C:\\Windows", CUSTOM: "keep-me" },
    packageDir,
    root,
    "win32",
  );
  assert.equal(windowsEnvironment.Path, `${packageBin};${rootBin};C:\\Windows`);
  assert.equal(windowsEnvironment.PATH, undefined);
});

test("Windows direct resolution recognizes .cmd shims and refuses unsafe shell arguments", async () => {
  const root = await makeTempDir("windows-shim");
  const packageDir = path.join(root, "apps", "example");
  const binDir = path.join(packageDir, "node_modules", ".bin");
  await writeRepoFiles(root, {
    "apps/example/node_modules/.bin/tool.CMD": "@echo off\r\n",
  });
  const resolved = resolveDirectExecutable(packageDir, root, "tool", {
    platform: "win32",
    env: { PATHEXT: ".CMD;.EXE" },
  });
  assert.equal(resolved, path.join(binDir, "tool.CMD"));
  const invocation = buildWindowsShimInvocation(resolved, ["arg with space"], {
    ComSpec: "C:\\Windows\\System32\\cmd.exe",
  });
  assert.ok(invocation);
  assert.equal(invocation.command, "C:\\Windows\\System32\\cmd.exe");
  assert.deepEqual(invocation.args.slice(0, 3), ["/d", "/s", "/c"]);
  assert.ok(invocation.args[3].includes('"arg with space"'));
  assert.equal(
    buildWindowsShimInvocation(resolved, ["a&b"], { ComSpec: "cmd.exe" }),
    null,
  );
});

test(
  "direct spawning preserves cwd, arguments, environment, PATH, and skips pnpm",
  { skip: process.platform === "win32" },
  async () => {
    const repoRoot = await initGitRepo("direct-exec", {
      ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
      "package.json": JSON.stringify({
        name: "runner-direct-exec-fixture",
        private: true,
        type: "module",
      }),
      "apps/example/package.json": JSON.stringify({
        name: "example-package",
        private: true,
        type: "module",
      }),
      "apps/example/src/source.ts": "export const value = 1;\n",
      "apps/example/src/a.test.mjs": "// selected test fixture\n",
      "config.json": JSON.stringify({
        tempDir: ".tmp",
        concurrency: 1,
        runners: {
          local: {
            packageDir: "apps/example",
            command: ["direct-tool", "literal arg", "semi;colon", "{test}"],
          },
        },
        mappings: [
          {
            id: "local",
            runner: "local",
            source: "apps/example/src/source.ts",
            tests: ["apps/example/src/a.test.mjs"],
          },
        ],
      }),
    });
    await writeExecutableFile(
      repoRoot,
      "apps/example/node_modules/.bin/direct-tool",
      `#!/usr/bin/env node
import fs from "node:fs";
fs.writeFileSync(
  process.env.DIRECT_MARKER,
  JSON.stringify({
    cwd: process.cwd(),
    args: process.argv.slice(2),
    path: process.env.PATH,
    custom: process.env.DIRECT_CUSTOM,
  }),
);
`,
    );
    const fakeBin = await makeTempDir("fake-pnpm-direct");
    const pnpmProbe = path.join(fakeBin, "pnpm-probe.txt");
    const marker = path.join(fakeBin, "direct-marker.json");
    await writeExecutableFile(
      fakeBin,
      "pnpm",
      "#!/bin/sh\nprintf 'pnpm-invoked\\n' > \"$PNPM_PROBE_FILE\"\nexit 97\n",
    );
    await writeRepoFiles(repoRoot, {
      "apps/example/src/source.ts": "export const value = 2;\n",
    });
    const originalPath = process.env.PATH ?? "";
    const runnerPath = `${fakeBin}${path.delimiter}${originalPath}`;
    const result = runRunner(repoRoot, ["--config", "config.json"], {
      PATH: runnerPath,
      DIRECT_MARKER: marker,
      DIRECT_CUSTOM: "kept-value",
      PNPM_PROBE_FILE: pnpmProbe,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(
      existsSync(pnpmProbe),
      false,
      "a directly resolved command must not invoke pnpm",
    );
    const info = JSON.parse(readFileSync(marker, "utf8"));
    assert.equal(
      info.cwd,
      await realpath(path.join(repoRoot, "apps", "example")),
    );
    assert.deepEqual(info.args, [
      "literal arg",
      "semi;colon",
      "src/a.test.mjs",
    ]);
    assert.equal(info.custom, "kept-value");
    assert.equal(
      info.path,
      [
        path.join(repoRoot, "apps/example/node_modules/.bin"),
        path.join(repoRoot, "node_modules/.bin"),
        runnerPath,
      ].join(path.delimiter),
    );
    const { report } = await readLatestReport(repoRoot);
    assert.equal(report.execution.testResults[0].status, "passed");
  },
);

test(
  "commands unavailable in node_modules bins fall back to pnpm",
  { skip: process.platform === "win32" },
  async () => {
    const repoRoot = await initGitRepo("direct-fallback", {
      ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
      "package.json": JSON.stringify({
        name: "runner-direct-fallback-fixture",
        private: true,
        type: "module",
      }),
      "apps/example/package.json": JSON.stringify({
        name: "example-package",
        private: true,
        type: "module",
      }),
      "apps/example/src/source.ts": "export const value = 1;\n",
      "apps/example/src/a.test.mjs": "// selected test fixture\n",
      "config.json": JSON.stringify({
        tempDir: ".tmp",
        concurrency: 1,
        runners: {
          fallback: {
            packageDir: "apps/example",
            command: ["fallback-tool", "{test}"],
          },
        },
        mappings: [
          {
            id: "fallback",
            runner: "fallback",
            source: "apps/example/src/source.ts",
            tests: ["apps/example/src/a.test.mjs"],
          },
        ],
      }),
    });
    await writeRepoFiles(repoRoot, {
      "apps/example/src/source.ts": "export const value = 2;\n",
    });
    const fakeBin = await makeTempDir("fake-pnpm-fallback");
    const probe = path.join(fakeBin, "pnpm-fallback.txt");
    await writeExecutableFile(
      fakeBin,
      "pnpm",
      `#!/bin/sh
{
  pwd
  printf '%s\\n' "$@"
} > "$PNPM_PROBE_FILE"
exit 0
`,
    );
    const result = runRunner(repoRoot, ["--config", "config.json"], {
      PATH: `${fakeBin}${path.delimiter}${process.env.PATH ?? ""}`,
      PNPM_PROBE_FILE: probe,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const lines = readFileSync(probe, "utf8").trimEnd().split("\n");
    assert.equal(lines[0], await realpath(repoRoot));
    assert.deepEqual(lines.slice(1), [
      "--dir",
      "apps/example",
      "exec",
      "--",
      "fallback-tool",
      "src/a.test.mjs",
    ]);
    const { report } = await readLatestReport(repoRoot);
    assert.equal(report.execution.testResults[0].status, "passed");
  },
);

test(
  "direct spawning propagates exit codes and signal termination",
  { skip: process.platform === "win32" },
  async () => {
    const repoRoot = await initGitRepo("direct-exit", {
      ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
      "package.json": JSON.stringify({
        name: "runner-direct-exit-fixture",
        private: true,
        type: "module",
      }),
      "src/exit.ts": "export const exitSource = 1;\n",
      "src/signal.ts": "export const signalSource = 1;\n",
      "src/exit.test.mjs": "// exit fixture\n",
      "src/signal.test.mjs": "// signal fixture\n",
      "config.json": JSON.stringify({
        tempDir: ".tmp",
        concurrency: 2,
        runners: {
          exitRunner: {
            packageDir: ".",
            command: ["exit-tool", "{test}"],
          },
          signalRunner: {
            packageDir: ".",
            command: ["signal-tool", "{test}"],
          },
        },
        mappings: [
          {
            id: "exit",
            runner: "exitRunner",
            source: "src/exit.ts",
            tests: ["src/exit.test.mjs"],
          },
          {
            id: "signal",
            runner: "signalRunner",
            source: "src/signal.ts",
            tests: ["src/signal.test.mjs"],
          },
        ],
      }),
    });
    await writeExecutableFile(
      repoRoot,
      "node_modules/.bin/exit-tool",
      "#!/usr/bin/env node\nprocess.exit(7);\n",
    );
    await writeExecutableFile(
      repoRoot,
      "node_modules/.bin/signal-tool",
      '#!/usr/bin/env node\nprocess.kill(process.pid, "SIGTERM");\nsetInterval(() => {}, 1000);\n',
    );
    await writeRepoFiles(repoRoot, {
      "src/exit.ts": "export const exitSource = 2;\n",
      "src/signal.ts": "export const signalSource = 2;\n",
    });
    const result = runRunner(repoRoot, ["--config", "config.json"]);
    assert.equal(result.status, 1, result.stderr || result.stdout);
    const { report } = await readLatestReport(repoRoot);
    const exitResult = report.execution.testResults.find(
      (entry) => entry.testFile === "src/exit.test.mjs",
    );
    const signalResult = report.execution.testResults.find(
      (entry) => entry.testFile === "src/signal.test.mjs",
    );
    assert.equal(exitResult.status, "failed");
    assert.match(exitResult.error, /Command exited with code 7/u);
    assert.equal(signalResult.status, "failed");
    assert.match(signalResult.error, /signal SIGTERM/u);
  },
);

test(
  "direct spawning timeout kills the process tree and releases resources",
  { skip: process.platform === "win32" },
  async () => {
    const lockResource = "direct-timeout-lock-fixture";
    const repoRoot = await initGitRepo("direct-timeout", {
      ".gitignore":
        ".tmp/\nnode_modules/\npnpm-lock.yaml\ndirect-timeout-*.pid\ndirect-timeout-*.pid.tmp\n",
      "package.json": JSON.stringify({
        name: "runner-direct-timeout-fixture",
        private: true,
        type: "module",
      }),
      "src/source.ts": "export const value = 1;\n",
      "src/source.test.mjs": "// timeout fixture\n",
      "config.json": JSON.stringify({
        tempDir: ".tmp",
        concurrency: 1,
        killGraceMs: 150,
        runners: {
          timeoutRunner: {
            packageDir: ".",
            command: ["hang-tool", "{test}"],
            timeoutMs: 2500,
            resources: [lockResource],
          },
        },
        mappings: [
          {
            id: "source",
            runner: "timeoutRunner",
            source: "src/source.ts",
            tests: ["src/source.test.mjs"],
          },
        ],
      }),
    });
    await writeExecutableFile(
      repoRoot,
      "node_modules/.bin/hang-tool",
      `#!/usr/bin/env node
import { spawn } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
const publish = (name, value) => {
  writeFileSync(\`\${name}.tmp\`, String(value));
  renameSync(\`\${name}.tmp\`, name);
};
const child = spawn(
  process.execPath,
  ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"],
  { stdio: "ignore" },
);
publish("direct-timeout-grandchild.pid", child.pid);
publish("direct-timeout-leader.pid", process.pid);
process.on("SIGTERM", () => {});
setInterval(() => {}, 1000);
`,
    );
    await writeRepoFiles(repoRoot, {
      "src/source.ts": "export const value = 2;\n",
    });
    const startedAt = Date.now();
    const result = runRunner(repoRoot, ["--config", "config.json"]);
    assert.equal(result.status, 1, result.stderr || result.stdout);
    assert.ok(Date.now() - startedAt < 15_000);
    const { report } = await readLatestReport(repoRoot);
    const testResult = report.execution.testResults[0];
    assert.equal(testResult.status, "timed_out");
    assert.match(testResult.error, /Timed out after 2500ms/u);
    assert.equal(existsSync(lockPathFor(lockResource)), false);

    const leaderPid = await waitForPidFile(
      path.join(repoRoot, "direct-timeout-leader.pid"),
      2000,
    );
    const grandchildPid = await waitForPidFile(
      path.join(repoRoot, "direct-timeout-grandchild.pid"),
      2000,
    );
    for (const pid of [leaderPid, grandchildPid]) {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && processAlive(pid)) {
        await delay(25);
      }
      assert.equal(processAlive(pid), false, `pid ${pid} must be terminated`);
    }
  },
);

test(
  "direct spawning preserves SIGINT cancellation and cleanup",
  { skip: process.platform === "win32" },
  async () => {
    const repoRoot = await initGitRepo("direct-cancel", {
      ".gitignore":
        ".tmp/\nnode_modules/\npnpm-lock.yaml\ndirect-cancel-started.txt\ndirect-cancel.pid\n",
      "package.json": JSON.stringify({
        name: "runner-direct-cancel-fixture",
        private: true,
        type: "module",
      }),
      "src/source.ts": "export const value = 1;\n",
      "src/source.test.mjs": "// cancellation fixture\n",
      "config.json": JSON.stringify({
        tempDir: ".tmp",
        concurrency: 1,
        timeoutMs: 30_000,
        runners: {
          cancelRunner: {
            packageDir: ".",
            command: ["cancel-tool", "{test}"],
          },
        },
        mappings: [
          {
            id: "source",
            runner: "cancelRunner",
            source: "src/source.ts",
            tests: ["src/source.test.mjs"],
          },
        ],
      }),
    });
    await writeExecutableFile(
      repoRoot,
      "node_modules/.bin/cancel-tool",
      `#!/usr/bin/env node
import fs from "node:fs";
fs.writeFileSync("direct-cancel-started.txt", "yes");
fs.writeFileSync("direct-cancel.pid", String(process.pid));
setInterval(() => {}, 1000);
`,
    );
    await writeRepoFiles(repoRoot, {
      "src/source.ts": "export const value = 2;\n",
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
    let activePid: number | undefined;
    try {
      await waitForFile(
        path.join(repoRoot, "direct-cancel-started.txt"),
        15_000,
      );
      activePid = await waitForPidFile(
        path.join(repoRoot, "direct-cancel.pid"),
        5000,
      );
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
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline && processAlive(activePid)) {
        await delay(25);
      }
      assert.equal(
        processAlive(activePid),
        false,
        `pid ${activePid} must be terminated after cancellation`,
      );
      const { report } = await readLatestReport(repoRoot);
      assert.equal(report.run.interruptedSignal, "SIGINT");
      assert.equal(report.execution.testResults[0].status, "cancelled");
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await closed;
      }
      if (activePid !== undefined && processAlive(activePid)) {
        process.kill(activePid, "SIGKILL");
      }
    }
  },
);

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

const CONCURRENCY_FIXTURE_TASK = `
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
const behaviorFile = process.argv[2];
const behaviors = JSON.parse(readFileSync("behaviors.json", "utf8"));
const name = path.basename(behaviorFile, ".test.mjs");
const behavior = behaviors[name] ?? {};
const runner = behavior.runner ?? "unknown";
mkdirSync("started", { recursive: true });
mkdirSync("finished", { recursive: true });
function log(event) {
  appendFileSync(
    "events.log",
    JSON.stringify({ ts: Date.now(), event, name, runner }) + "\\n",
  );
}
async function waitForFile(filePath, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(filePath)) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for " + filePath);
}
writeFileSync(path.join("started", name + ".marker"), String(process.pid));
log("start");
for (const target of behavior.waitForStarted ?? []) {
  await waitForFile(path.join("started", target + ".marker"));
}
for (const target of behavior.waitForFinished ?? []) {
  await waitForFile(path.join("finished", target + ".marker"));
}
if (behavior.hang) {
  await new Promise((resolve) => setTimeout(resolve, 60000));
}
if (behavior.holdMs) {
  await new Promise((resolve) => setTimeout(resolve, behavior.holdMs));
}
log("end");
writeFileSync(path.join("finished", name + ".marker"), String(process.pid));
process.exit(behavior.exitCode ?? 0);
`;

function concurrencyFixtureFiles({
  config,
  tests,
  behaviors,
}: {
  config: AnyRecord;
  tests: string[];
  behaviors: AnyRecord;
}) {
  const files: Record<string, string> = {
    ".gitignore":
      ".tmp/\nnode_modules/\npnpm-lock.yaml\nstarted/\nfinished/\nevents.log\n",
    "package.json": JSON.stringify({
      name: "runner-concurrency-task-fixture",
      private: true,
      type: "module",
    }),
    "task.mjs": CONCURRENCY_FIXTURE_TASK,
    "behaviors.json": JSON.stringify(behaviors),
    "config.json": JSON.stringify(config),
    "src/changed.ts": "export const changed = 1;\n",
  };
  for (const testPath of tests) {
    files[testPath] =
      "// Concurrency fixture task; executed through task.mjs.\n";
  }
  return files;
}

function readTaskEvents(repoRoot: string): Array<AnyRecord> {
  const filePath = path.join(repoRoot, "events.log");
  if (!existsSync(filePath)) return [];
  return readFileSync(filePath, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

function peakTaskConcurrency(
  events: Array<AnyRecord>,
  predicate: (event: AnyRecord) => boolean = () => true,
): number {
  const ordered: Array<AnyRecord> = events
    .map((event, index) => ({ ...event, index }))
    .filter(predicate);
  ordered.sort((left, right) => {
    if (left.ts !== right.ts) return left.ts - right.ts;
    if (left.event === right.event) return left.index - right.index;
    return left.event === "end" ? -1 : 1;
  });
  let active = 0;
  let peak = 0;
  for (const event of ordered) {
    if (event.event === "start") {
      active += 1;
      peak = Math.max(peak, active);
    } else if (event.event === "end") {
      active -= 1;
    }
  }
  return peak;
}

const SELECTIVE_BATCH_FIXTURE_TASK = `
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
const rawArgs = process.argv.slice(2);
let label = "default";
if (rawArgs[0]?.startsWith("--label=")) {
  label = rawArgs.shift().slice("--label=".length);
}
const files = rawArgs.map((arg) =>
  arg.startsWith("--file=") ? arg.slice("--file=".length) : arg,
);
const behaviors = JSON.parse(readFileSync("behaviors.json", "utf8"));
const names = files.map((filePath) => path.basename(filePath, ".test.mjs"));
const invocation = { pid: process.pid, label, files: names };
function log(event) {
  appendFileSync(
    "batch-invocations.log",
    JSON.stringify({ ts: Date.now(), ...event }) + "\\n",
  );
}
log({ event: "start", ...invocation });
mkdirSync("started", { recursive: true });
mkdirSync("finished", { recursive: true });
for (const name of names) {
  writeFileSync(path.join("started", name + ".marker"), String(process.pid));
}
const fileBehaviors = names.map((name) => behaviors[name] ?? {});
for (const [index, behavior] of fileBehaviors.entries()) {
  if (typeof behavior.stdout === "string") {
    process.stdout.write(behavior.stdout.replaceAll("{{name}}", names[index]));
  }
  if (typeof behavior.stderr === "string") {
    process.stderr.write(behavior.stderr.replaceAll("{{name}}", names[index]));
  }
}
if (
  fileBehaviors.some((behavior) => behavior.requireSetup) &&
  !existsSync("setup.marker")
) {
  process.stderr.write("setup marker missing\\n");
  process.exit(2);
}
async function waitForFile(filePath, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(filePath)) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting for " + filePath);
}
const waitForStarted = new Set(
  fileBehaviors.flatMap((behavior) => behavior.waitForStarted ?? []),
);
for (const target of waitForStarted) {
  await waitForFile(path.join("started", target + ".marker"));
}
const waitForFinished = new Set(
  fileBehaviors.flatMap((behavior) => behavior.waitForFinished ?? []),
);
for (const target of waitForFinished) {
  await waitForFile(path.join("finished", target + ".marker"));
}
const holdMs = Math.max(
  0,
  ...fileBehaviors.map((behavior) => Number(behavior.holdMs) || 0),
);
if (holdMs > 0) {
  await new Promise((resolve) => setTimeout(resolve, holdMs));
}
if (fileBehaviors.some((behavior) => behavior.hang)) {
  await new Promise((resolve) => setTimeout(resolve, 60000));
}
for (const name of names) {
  writeFileSync(path.join("finished", name + ".marker"), String(process.pid));
}
const exitCode =
  fileBehaviors.find(
    (behavior) => Number.isInteger(behavior.exitCode) && behavior.exitCode !== 0,
  )?.exitCode ?? 0;
log({ event: "end", ...invocation, exitCode });
process.exit(exitCode);
`;

function selectiveBatchFixtureFiles({
  config,
  tests,
  behaviors,
  extraFiles = {},
}: {
  config: AnyRecord;
  tests: string[];
  behaviors: AnyRecord;
  extraFiles?: Record<string, string>;
}) {
  const files: Record<string, string> = {
    ".gitignore":
      ".tmp*/\nnode_modules/\npnpm-lock.yaml\nstarted/\nfinished/\nbatch-invocations.log\nsetup.log\nsetup.marker\n",
    "package.json": JSON.stringify({
      name: "runner-selective-batch-fixture",
      private: true,
      type: "module",
    }),
    "batch-task.mjs": SELECTIVE_BATCH_FIXTURE_TASK,
    "behaviors.json": JSON.stringify(behaviors),
    "config.json": JSON.stringify(config),
    "src/changed.ts": "export const changed = 1;\n",
    ...extraFiles,
  };
  for (const testPath of tests) {
    files[testPath] = "// Selective batching fixture task.\\n";
  }
  return files;
}

function readBatchInvocations(repoRoot: string): Array<AnyRecord> {
  const filePath = path.join(repoRoot, "batch-invocations.log");
  if (!existsSync(filePath)) return [];
  return readFileSync(filePath, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

test("selective batching requires explicit opt-in and a safe standalone test placeholder", () => {
  const runner = (overrides: AnyRecord = {}) => ({
    batch: true,
    command: ["node", "--test", "{test}"],
    ...overrides,
  });
  assert.equal(runnerSupportsSelectiveBatching(runner()), true);
  assert.equal(
    runnerSupportsSelectiveBatching(
      runner({ command: ["playwright", "test", "{test}"] }),
    ),
    true,
  );
  assert.equal(
    runnerSupportsSelectiveBatching(runner({ batch: false })),
    false,
  );
  assert.equal(
    runnerSupportsSelectiveBatching(
      runner({ command: ["node", "wrapper.mjs", "--file={test}"] }),
    ),
    false,
  );
  assert.equal(
    runnerSupportsSelectiveBatching(
      runner({ command: ["node", "--test", "{test}", "{test}"] }),
    ),
    false,
  );
  assert.equal(
    runnerSupportsSelectiveBatching(
      runner({
        command: ["node", "--test", "--test-isolation=none", "{test}"],
      }),
    ),
    false,
  );
  assert.equal(
    runnerSupportsSelectiveBatching(
      runner({
        command: ["node", "--test", "--test-isolation", "none", "{test}"],
      }),
    ),
    false,
  );
  assert.equal(
    runnerSupportsSelectiveBatching(
      runner({
        command: [
          "node",
          "--test",
          "--experimental-test-isolation=none",
          "{test}",
        ],
      }),
    ),
    false,
  );
});

test("compatible files run once in deterministic sorted order and capture stdout and stderr", async () => {
  const tests = ["tests/c.test.mjs", "tests/a.test.mjs", "tests/b.test.mjs"];
  const repoRoot = await initGitRepo(
    "selective-batch-compatible",
    selectiveBatchFixtureFiles({
      config: {
        tempDir: ".tmp",
        concurrency: 2,
        timeoutMs: 30000,
        runners: {
          unit: {
            packageDir: ".",
            command: [
              process.execPath,
              "batch-task.mjs",
              "--label=unit",
              "{test}",
            ],
            batch: true,
          },
        },
        mappings: [
          {
            id: "all",
            runner: "unit",
            source: "src/changed.ts",
            tests,
          },
        ],
      },
      tests,
      behaviors: {
        a: { stdout: "stdout-{{name}}\\n", stderr: "stderr-{{name}}\\n" },
        b: { stdout: "stdout-{{name}}\\n", stderr: "stderr-{{name}}\\n" },
        c: { stdout: "stdout-{{name}}\\n", stderr: "stderr-{{name}}\\n" },
      },
    }),
  );
  await writeRepoFiles(repoRoot, {
    "src/changed.ts": "export const changed = 2;\n",
  });

  const reports = [];
  for (const tempDir of [".tmp-first", ".tmp-second"]) {
    const result = runRunner(repoRoot, [
      "--config",
      "config.json",
      "--temp-dir",
      tempDir,
      "--keep-success-logs",
    ]);
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const { report } = await readReport(repoRoot, tempDir);
    reports.push(report);
  }

  for (const report of reports) {
    assert.equal(report.execution.batchResults.length, 1);
    const batchResult = report.execution.batchResults[0];
    assert.equal(batchResult.status, "passed");
    assert.deepEqual(batchResult.testFiles, [
      "tests/a.test.mjs",
      "tests/b.test.mjs",
      "tests/c.test.mjs",
    ]);
    assert.equal(report.execution.testResults.length, 3);
    assert.deepEqual(
      report.execution.testResults.map((entry) => entry.testFile),
      ["tests/a.test.mjs", "tests/b.test.mjs", "tests/c.test.mjs"],
    );
    assert.ok(
      report.execution.testResults.every((entry) => entry.status === "passed"),
    );
    const batchLog = await readFile(
      path.join(repoRoot, batchResult.logFile),
      "utf8",
    );
    for (const name of ["a", "b", "c"]) {
      assert.match(batchLog, new RegExp(`stdout-${name}`, "u"));
      assert.match(batchLog, new RegExp(`stderr-${name}`, "u"));
    }
  }

  const invocations = readBatchInvocations(repoRoot);
  const starts = invocations.filter((event) => event.event === "start");
  const ends = invocations.filter((event) => event.event === "end");
  assert.equal(starts.length, 2);
  assert.equal(ends.length, 2);
  for (const start of starts) {
    assert.equal(start.label, "unit");
    assert.deepEqual(start.files, ["a", "b", "c"]);
  }
});

test("different batch runners stay separate and respect global and per-runner concurrency", async () => {
  const runnerTests = {
    alpha: ["tests/alpha-1.test.mjs", "tests/alpha-2.test.mjs"],
    beta: ["tests/beta-1.test.mjs", "tests/beta-2.test.mjs"],
    gamma: ["tests/gamma-1.test.mjs", "tests/gamma-2.test.mjs"],
  };
  const tests = Object.values(runnerTests).flat();
  const repoRoot = await initGitRepo(
    "selective-batch-runner-limits",
    selectiveBatchFixtureFiles({
      config: {
        tempDir: ".tmp",
        concurrency: 2,
        timeoutMs: 30000,
        runners: Object.fromEntries(
          Object.keys(runnerTests).map((runnerId) => [
            runnerId,
            {
              packageDir: ".",
              command: [
                process.execPath,
                "batch-task.mjs",
                `--label=${runnerId}`,
                "{test}",
              ],
              batch: true,
              maxConcurrency: 1,
            },
          ]),
        ),
        mappings: Object.keys(runnerTests).map((runnerId) => ({
          id: runnerId,
          runner: runnerId,
          source: "src/changed.ts",
          tests: runnerTests[runnerId],
        })),
      },
      tests,
      behaviors: {
        "alpha-1": { waitForStarted: ["beta-1"], holdMs: 100 },
        "alpha-2": { waitForStarted: ["beta-2"] },
        "beta-1": { waitForStarted: ["alpha-1"], holdMs: 100 },
        "beta-2": { waitForStarted: ["alpha-2"] },
        "gamma-1": { holdMs: 30 },
        "gamma-2": {},
      },
    }),
  );
  await writeRepoFiles(repoRoot, {
    "src/changed.ts": "export const changed = 2;\n",
  });

  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const { report } = await readReport(repoRoot);
  assert.equal(report.summary.tests.passed, 6);
  assert.equal(report.execution.batchResults.length, 3);
  for (const batchResult of report.execution.batchResults) {
    assert.equal(batchResult.status, "passed");
    assert.equal(batchResult.testFiles.length, 2);
    assert.ok(
      batchResult.testFiles.every((testFile: string) =>
        testFile.includes(`/${batchResult.runnerId}-`),
      ),
    );
  }

  const invocations = readBatchInvocations(repoRoot);
  const starts = invocations.filter((event) => event.event === "start");
  const ends = invocations.filter((event) => event.event === "end");
  assert.equal(starts.length, 3);
  assert.equal(ends.length, 3);
  assert.equal(peakTaskConcurrency(invocations), 2);
  for (const runnerId of Object.keys(runnerTests)) {
    assert.equal(
      peakTaskConcurrency(invocations, (event) => event.label === runnerId),
      1,
    );
    const start = starts.find((event) => event.label === runnerId);
    assert.ok(start);
    assert.deepEqual(start.files, [`${runnerId}-1`, `${runnerId}-2`]);
  }
  const gammaStart = starts.find((event) => event.label === "gamma");
  const alphaEnd = ends.find((event) => event.label === "alpha");
  const betaEnd = ends.find((event) => event.label === "beta");
  assert.ok(gammaStart && alphaEnd && betaEnd);
  assert.ok(
    gammaStart.ts >= Math.min(alphaEnd.ts, betaEnd.ts),
    "queued batch must wait for a global concurrency slot",
  );
});

test("batched runners serialize on shared resource locks and release them", async () => {
  const resource = `selective-batch-lock-${process.pid}-${Date.now()}`;
  const tests = [
    "tests/alpha-1.test.mjs",
    "tests/alpha-2.test.mjs",
    "tests/beta-1.test.mjs",
    "tests/beta-2.test.mjs",
  ];
  const repoRoot = await initGitRepo(
    "selective-batch-resource-lock",
    selectiveBatchFixtureFiles({
      config: {
        tempDir: ".tmp",
        concurrency: 4,
        timeoutMs: 30000,
        runners: {
          alpha: {
            packageDir: ".",
            command: [
              process.execPath,
              "batch-task.mjs",
              "--label=alpha",
              "{test}",
            ],
            batch: true,
            resources: [resource],
          },
          beta: {
            packageDir: ".",
            command: [
              process.execPath,
              "batch-task.mjs",
              "--label=beta",
              "{test}",
            ],
            batch: true,
            resources: [resource],
          },
        },
        mappings: [
          {
            id: "alpha",
            runner: "alpha",
            source: "src/changed.ts",
            tests: ["tests/alpha-1.test.mjs", "tests/alpha-2.test.mjs"],
          },
          {
            id: "beta",
            runner: "beta",
            source: "src/changed.ts",
            tests: ["tests/beta-1.test.mjs", "tests/beta-2.test.mjs"],
          },
        ],
      },
      tests,
      behaviors: {
        "alpha-1": { holdMs: 100 },
        "alpha-2": {},
        "beta-1": { holdMs: 100 },
        "beta-2": {},
      },
    }),
  );
  await writeRepoFiles(repoRoot, {
    "src/changed.ts": "export const changed = 2;\n",
  });

  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const { report } = await readReport(repoRoot);
  assert.equal(report.summary.tests.passed, 4);
  assert.equal(report.execution.batchResults.length, 2);
  const invocations = readBatchInvocations(repoRoot);
  assert.equal(peakTaskConcurrency(invocations), 1);
  const alphaStart = invocations.find(
    (event) => event.event === "start" && event.label === "alpha",
  );
  const alphaEnd = invocations.find(
    (event) => event.event === "end" && event.label === "alpha",
  );
  const betaStart = invocations.find(
    (event) => event.event === "start" && event.label === "beta",
  );
  const betaEnd = invocations.find(
    (event) => event.event === "end" && event.label === "beta",
  );
  assert.ok(alphaStart && alphaEnd && betaStart && betaEnd);
  assert.ok(
    alphaEnd.ts <= betaStart.ts || betaEnd.ts <= alphaStart.ts,
    "resource-locked batches must not overlap",
  );
  assert.equal(existsSync(lockPathFor(resource)), false);
});

test("batched runner waits for setup once and does not run when setup fails", async () => {
  const tests = ["tests/setup-1.test.mjs", "tests/setup-2.test.mjs"];
  const baseConfig = {
    tempDir: ".tmp",
    concurrency: 2,
    timeoutMs: 30000,
    runners: {
      unit: {
        packageDir: ".",
        command: [process.execPath, "batch-task.mjs", "--label=unit", "{test}"],
        batch: true,
        setupCommand: [process.execPath, "setup.mjs"],
        setupLabel: "Prepare batch fixture",
      },
    },
    mappings: [
      {
        id: "all",
        runner: "unit",
        source: "src/changed.ts",
        tests,
      },
    ],
  };
  const failingConfig = {
    ...baseConfig,
    runners: {
      unit: {
        ...baseConfig.runners.unit,
        setupCommand: [process.execPath, "setup-fail.mjs"],
      },
    },
  };
  const repoRoot = await initGitRepo(
    "selective-batch-setup",
    selectiveBatchFixtureFiles({
      config: baseConfig,
      tests,
      behaviors: {
        "setup-1": { requireSetup: true },
        "setup-2": { requireSetup: true },
      },
      extraFiles: {
        "config-fail.json": JSON.stringify(failingConfig),
        "setup.mjs":
          'import { appendFileSync, writeFileSync } from "node:fs";\nappendFileSync("setup.log", "ran\\n");\nwriteFileSync("setup.marker", "ready");\n',
        "setup-fail.mjs":
          'import { appendFileSync } from "node:fs";\nappendFileSync("setup.log", "failed\\n");\nprocess.exit(1);\n',
      },
    }),
  );
  await writeRepoFiles(repoRoot, {
    "src/changed.ts": "export const changed = 2;\n",
  });

  const success = runRunner(repoRoot, [
    "--config",
    "config.json",
    "--temp-dir",
    ".tmp-setup-ok",
  ]);
  assert.equal(success.status, 0, success.stderr || success.stdout);
  const { report } = await readReport(repoRoot, ".tmp-setup-ok");
  assert.equal(report.execution.setupResults.length, 1);
  assert.equal(report.execution.setupResults[0].status, "passed");
  assert.equal(report.execution.batchResults.length, 1);
  assert.equal(report.execution.batchResults[0].status, "passed");
  assert.equal(report.summary.tests.passed, 2);
  assert.equal(
    (await readFile(path.join(repoRoot, "setup.log"), "utf8"))
      .trim()
      .split("\n").length,
    1,
  );
  assert.equal(
    readBatchInvocations(repoRoot).filter((event) => event.event === "start")
      .length,
    1,
  );

  const failed = runRunner(repoRoot, [
    "--config",
    "config-fail.json",
    "--temp-dir",
    ".tmp-setup-fail",
  ]);
  assert.equal(failed.status, 1, failed.stderr || failed.stdout);
  const { report: failedReport } = await readReport(
    repoRoot,
    ".tmp-setup-fail",
  );
  assert.equal(failedReport.execution.setupResults[0].status, "failed");
  assert.equal(failedReport.execution.batchResults.length, 1);
  assert.equal(failedReport.execution.batchResults[0].status, "failed");
  assert.match(
    failedReport.execution.batchResults[0].error,
    /Not run: setup for runner "unit" failed/u,
  );
  assert.equal(failedReport.execution.testResults.length, 2);
  for (const testResult of failedReport.execution.testResults) {
    assert.equal(testResult.status, "failed");
    assert.match(testResult.error, /Not run: setup for runner "unit" failed/u);
  }
  assert.equal(
    readBatchInvocations(repoRoot).filter((event) => event.event === "start")
      .length,
    1,
    "failed setup must not launch the batch",
  );
});

test("runners without safe batching fall back to individual execution", async () => {
  const tests = [
    "tests/unsafe-1.test.mjs",
    "tests/unsafe-2.test.mjs",
    "tests/plain-1.test.mjs",
    "tests/plain-2.test.mjs",
    "tests/single-1.test.mjs",
  ];
  const repoRoot = await initGitRepo(
    "selective-batch-fallback",
    selectiveBatchFixtureFiles({
      config: {
        tempDir: ".tmp",
        concurrency: 3,
        timeoutMs: 30000,
        runners: {
          unsafe: {
            packageDir: ".",
            command: [
              process.execPath,
              "batch-task.mjs",
              "--label=unsafe",
              "--file={test}",
            ],
            batch: true,
          },
          plain: {
            packageDir: ".",
            command: [
              process.execPath,
              "batch-task.mjs",
              "--label=plain",
              "{test}",
            ],
          },
          single: {
            packageDir: ".",
            command: [
              process.execPath,
              "batch-task.mjs",
              "--label=single",
              "{test}",
            ],
            batch: true,
          },
        },
        mappings: [
          {
            id: "unsafe",
            runner: "unsafe",
            source: "src/changed.ts",
            tests: ["tests/unsafe-1.test.mjs", "tests/unsafe-2.test.mjs"],
          },
          {
            id: "plain",
            runner: "plain",
            source: "src/changed.ts",
            tests: ["tests/plain-1.test.mjs", "tests/plain-2.test.mjs"],
          },
          {
            id: "single",
            runner: "single",
            source: "src/changed.ts",
            tests: ["tests/single-1.test.mjs"],
          },
        ],
      },
      tests,
      behaviors: {},
    }),
  );
  await writeRepoFiles(repoRoot, {
    "src/changed.ts": "export const changed = 2;\n",
  });

  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const { report } = await readReport(repoRoot);
  assert.equal(report.execution.batchResults.length, 0);
  assert.equal(report.summary.tests.passed, 5);
  const starts = readBatchInvocations(repoRoot).filter(
    (event) => event.event === "start",
  );
  assert.equal(starts.length, 5);
  assert.ok(starts.every((event) => event.files.length === 1));
  const executed = starts.map((event) => event.files[0]).sort();
  assert.deepEqual(executed, [
    "plain-1",
    "plain-2",
    "single-1",
    "unsafe-1",
    "unsafe-2",
  ]);
});

test("failing batches preserve attribution, exit behavior, and captured output", async () => {
  const tests = ["tests/good.test.mjs", "tests/bad.test.mjs"];
  const repoRoot = await initGitRepo(
    "selective-batch-failure",
    selectiveBatchFixtureFiles({
      config: {
        tempDir: ".tmp",
        concurrency: 2,
        timeoutMs: 30000,
        runners: {
          unit: {
            packageDir: ".",
            command: [
              process.execPath,
              "batch-task.mjs",
              "--label=unit",
              "{test}",
            ],
            batch: true,
          },
        },
        mappings: [
          {
            id: "all",
            runner: "unit",
            source: "src/changed.ts",
            tests,
          },
        ],
      },
      tests,
      behaviors: {
        bad: {
          stdout: "bad-stdout\\n",
          stderr: "bad-stderr\\n",
          exitCode: 1,
        },
        good: { stdout: "good-stdout\\n", stderr: "good-stderr\\n" },
      },
    }),
  );
  await writeRepoFiles(repoRoot, {
    "src/changed.ts": "export const changed = 2;\n",
  });

  const result = runRunner(repoRoot, [
    "--config",
    "config.json",
    "--keep-success-logs",
  ]);
  assert.equal(result.status, 1, result.stderr || result.stdout);
  const { report } = await readReport(repoRoot);
  assert.equal(report.execution.batchResults.length, 1);
  const batchResult = report.execution.batchResults[0];
  assert.equal(batchResult.status, "failed");
  assert.deepEqual(batchResult.testFiles, [
    "tests/bad.test.mjs",
    "tests/good.test.mjs",
  ]);
  const byPath = new Map<string, AnyRecord>(
    report.execution.testResults.map((entry) => [entry.testFile, entry]),
  );
  assert.equal(byPath.get("tests/good.test.mjs").status, "passed");
  assert.equal(byPath.get("tests/bad.test.mjs").status, "failed");
  assert.equal(report.batchOnlyFailures.length, 0);
  const batchLog = await readFile(
    path.join(repoRoot, batchResult.logFile),
    "utf8",
  );
  assert.match(batchLog, /bad-stdout/u);
  assert.match(batchLog, /bad-stderr/u);
  assert.match(batchLog, /good-stdout/u);
  const badLog = await readFile(
    path.join(repoRoot, byPath.get("tests/bad.test.mjs").logFile),
    "utf8",
  );
  assert.match(badLog, /bad-stderr/u);
  const starts = readBatchInvocations(repoRoot).filter(
    (event) => event.event === "start",
  );
  assert.equal(starts.length, 3);
  assert.deepEqual(starts[0].files, ["bad", "good"]);
  assert.deepEqual(
    starts
      .slice(1)
      .map((event) => event.files[0])
      .sort(),
    ["bad", "good"],
  );
});

test("cancelling a batch releases its lock and does not rerun members", async () => {
  const resource = `selective-batch-cancel-${process.pid}-${Date.now()}`;
  const tests = ["tests/cancel-1.test.mjs", "tests/cancel-2.test.mjs"];
  const repoRoot = await initGitRepo(
    "selective-batch-cancel",
    selectiveBatchFixtureFiles({
      config: {
        tempDir: ".tmp",
        concurrency: 2,
        timeoutMs: 30000,
        runners: {
          unit: {
            packageDir: ".",
            command: [
              process.execPath,
              "batch-task.mjs",
              "--label=unit",
              "{test}",
            ],
            batch: true,
            resources: [resource],
          },
        },
        mappings: [
          {
            id: "all",
            runner: "unit",
            source: "src/changed.ts",
            tests,
          },
        ],
      },
      tests,
      behaviors: {
        "cancel-1": { hang: true },
        "cancel-2": {},
      },
    }),
  );
  await writeRepoFiles(repoRoot, {
    "src/changed.ts": "export const changed = 2;\n",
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
  const closed = new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
  }>((resolve) => {
    child.on("close", (code, signal) => resolve({ code, signal }));
  });
  try {
    const pid = await waitForPidFile(
      path.join(repoRoot, "started", "cancel-1.marker"),
      15_000,
    );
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
      assert.fail(`Runner did not exit after SIGINT. stderr: ${stderr}`);
    }
    assert.equal(outcome.code, 130, stderr);
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && processAlive(pid)) {
      await delay(25);
    }
    assert.equal(processAlive(pid), false, `pid ${pid} is still alive`);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await closed;
    }
  }
  const { report } = await readReport(repoRoot);
  assert.equal(report.run.interruptedSignal, "SIGINT");
  assert.equal(report.summary.overallStatus, "cancelled");
  assert.equal(report.summary.tests.cancelled, 2);
  assert.equal(report.summary.tests.passed, 0);
  assert.equal(report.execution.batchResults.length, 1);
  assert.equal(report.execution.batchResults[0].status, "cancelled");
  assert.ok(
    report.execution.testResults.every((entry) => entry.status === "cancelled"),
  );
  const starts = readBatchInvocations(repoRoot).filter(
    (event) => event.event === "start",
  );
  assert.equal(starts.length, 1);
  assert.deepEqual(starts[0].files, ["cancel-1", "cancel-2"]);
  assert.equal(existsSync(lockPathFor(resource)), false);
});

test("automatic concurrency resolves available parallelism with fallback, validation, and a cap", () => {
  let calls = 0;
  assert.equal(
    resolveConcurrencySetting("auto", {
      availableParallelism: () => {
        calls += 1;
        return 5;
      },
      cpuCount: () => 99,
    }),
    5,
  );
  assert.equal(calls, 1);
  assert.equal(
    resolveConcurrencySetting("auto", { availableParallelism: () => 3 }),
    3,
  );
  assert.equal(
    resolveConcurrencySetting("auto", {
      availableParallelism: () => 128,
      cpuCount: () => 128,
    }),
    8,
  );
  assert.equal(
    resolveConcurrencySetting("auto", {
      availableParallelism: null,
      cpuCount: () => 12,
    }),
    8,
  );
  assert.equal(
    resolveConcurrencySetting("auto", {
      availableParallelism: () => {
        throw new Error("unavailable");
      },
      cpuCount: () => 3,
    }),
    3,
  );
  assert.equal(
    resolveConcurrencySetting("auto", {
      availableParallelism: () => 0,
      cpuCount: () => 2,
    }),
    2,
  );
  assert.equal(
    resolveConcurrencySetting("auto", {
      availableParallelism: () => 1.5,
      cpuCount: () => 4,
    }),
    4,
  );
  assert.equal(
    resolveConcurrencySetting("auto", {
      availableParallelism: () => null,
      cpuCount: () => 0,
    }),
    1,
  );
  assert.equal(
    resolveConcurrencySetting("auto", {
      availableParallelism: () => {
        throw new Error("unavailable");
      },
      cpuCount: () => {
        throw new Error("unavailable");
      },
    }),
    1,
  );
  assert.equal(resolveConcurrencySetting(2), 2);
  assert.equal(resolveConcurrencySetting(4), 4);
  for (const invalid of [
    0,
    -1,
    1.5,
    "4",
    Number.NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER + 1,
  ]) {
    assert.throws(
      () => resolveConcurrencySetting(invalid),
      /must be "auto" or a positive integer/u,
    );
  }
});

test("configuration accepts auto and maxConcurrency and rejects invalid values", async () => {
  const repoRoot = await makeTempDir("concurrency-config");
  const baseRunner = {
    packageDir: ".",
    command: ["node", "--test", "{test}"],
  };
  const makeConfig = (concurrency?: unknown, maxConcurrency?: unknown) => ({
    ...(concurrency === undefined ? {} : { concurrency }),
    runners: {
      api: {
        ...baseRunner,
        ...(maxConcurrency === undefined ? {} : { maxConcurrency }),
      },
      web: { ...baseRunner, maxConcurrency: 1 },
      plain: baseRunner,
    },
    mappings: [
      { id: "all", runner: "api", source: "src/a.ts", tests: ["{path}"] },
    ],
  });
  await writeRepoFiles(repoRoot, {
    "package.json": JSON.stringify({ name: "fixture", private: true }),
    "src/a.ts": "export const a = 1;\n",
    "valid.json": JSON.stringify(makeConfig(4, 2)),
    "auto.json": JSON.stringify(makeConfig("auto", 3)),
    "valid-without-limit.json": JSON.stringify({
      runners: { unit: baseRunner },
      mappings: [
        { id: "all", runner: "unit", source: "src/a.ts", tests: ["{path}"] },
      ],
    }),
  });

  const valid = await loadConfig(path.join(repoRoot, "valid.json"), repoRoot);
  assert.equal(valid.concurrency, 4);
  assert.equal(valid.runners.get("api").maxConcurrency, 2);
  assert.equal(valid.runners.get("web").maxConcurrency, 1);
  assert.equal(valid.runners.get("plain").maxConcurrency, null);
  const autoConfig = await loadConfig(
    path.join(repoRoot, "auto.json"),
    repoRoot,
  );
  assert.equal(autoConfig.concurrency, "auto");
  const compatible = await loadConfig(
    path.join(repoRoot, "valid-without-limit.json"),
    repoRoot,
  );
  assert.equal(compatible.concurrency, 2);
  assert.equal(compatible.runners.get("unit").maxConcurrency, null);

  for (const [index, invalid] of [0, -1, 1.5, "2", null].entries()) {
    const filePath = path.join(repoRoot, `bad-concurrency-${index}.json`);
    await writeFile(filePath, JSON.stringify(makeConfig(invalid, 2)), "utf8");
    await assert.rejects(
      loadConfig(filePath, repoRoot),
      /Config concurrency must be "auto" or a positive integer/u,
    );
    await writeFile(filePath, JSON.stringify(makeConfig(2, invalid)), "utf8");
    await assert.rejects(
      loadConfig(filePath, repoRoot),
      /maxConcurrency must be a positive integer/u,
    );
  }
});

test("CLI concurrency accepts auto and explicit overrides, rejects invalid input, and shows resolved limits in plans", async () => {
  const repoRoot = await initGitRepo("concurrency-cli", {
    ".gitignore": ".tmp/\nnode_modules/\npnpm-lock.yaml\n",
    "package.json": JSON.stringify({
      name: "runner-concurrency-cli-fixture",
      private: true,
      type: "module",
    }),
    "src/a.ts": "export const a = 1;\n",
    "src/a.test.mjs": "// fixture test\n",
    "config.json": JSON.stringify({
      tempDir: ".tmp",
      concurrency: 2,
      runners: {
        api: {
          packageDir: ".",
          command: ["node", "--test", "{test}"],
          maxConcurrency: 2,
        },
        web: {
          packageDir: ".",
          command: ["node", "--test", "{test}"],
          maxConcurrency: 1,
        },
        plain: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "all",
          runner: "api",
          source: "src/a.ts",
          tests: ["src/a.test.mjs"],
        },
      ],
    }),
    "auto-config.json": JSON.stringify({
      tempDir: ".tmp",
      concurrency: "auto",
      runners: {
        unit: { packageDir: ".", command: ["node", "--test", "{test}"] },
      },
      mappings: [
        {
          id: "all",
          runner: "unit",
          source: "src/a.ts",
          tests: ["src/a.test.mjs"],
        },
      ],
    }),
  });
  await writeRepoFiles(repoRoot, { "src/a.ts": "export const a = 2;\n" });

  const expectedAuto = resolveConcurrencySetting("auto");
  assert.ok(expectedAuto >= 1 && expectedAuto <= 8);
  const autoPlan = runRunner(repoRoot, [
    "--config",
    "config.json",
    "--plan",
    "--json",
    "--concurrency",
    "auto",
  ]);
  assert.equal(autoPlan.status, 0, autoPlan.stderr);
  const parsedAuto = JSON.parse(autoPlan.stdout);
  assert.equal(parsedAuto.run.concurrency, expectedAuto);
  assert.equal(parsedAuto.run.concurrencyMode, "auto");
  assert.deepEqual(parsedAuto.run.runnerConcurrencyLimits, {
    api: 2,
    web: 1,
  });

  const configAutoPlan = runRunner(repoRoot, [
    "--config",
    "auto-config.json",
    "--plan",
    "--json",
  ]);
  assert.equal(configAutoPlan.status, 0, configAutoPlan.stderr);
  const parsedConfigAuto = JSON.parse(configAutoPlan.stdout);
  assert.equal(parsedConfigAuto.run.concurrency, expectedAuto);
  assert.equal(parsedConfigAuto.run.concurrencyMode, "auto");

  const humanAutoPlan = runRunner(repoRoot, [
    "--config",
    "config.json",
    "--plan",
    "--concurrency=auto",
  ]);
  assert.equal(humanAutoPlan.status, 0, humanAutoPlan.stderr);
  assert.match(
    humanAutoPlan.stdout,
    new RegExp(`Concurrency: ${expectedAuto} \\(auto\\)`, "u"),
  );
  assert.match(
    humanAutoPlan.stdout,
    /Runner concurrency limits: api=2, web=1/u,
  );

  const defaultPlan = runRunner(repoRoot, [
    "--config",
    "config.json",
    "--plan",
    "--json",
  ]);
  assert.equal(defaultPlan.status, 0, defaultPlan.stderr);
  const parsedDefault = JSON.parse(defaultPlan.stdout);
  assert.equal(parsedDefault.run.concurrency, 2);
  assert.equal(parsedDefault.run.concurrencyMode, null);

  const explicitPlan = runRunner(repoRoot, [
    "--config",
    "config.json",
    "--plan",
    "--json",
    "--concurrency",
    "4",
  ]);
  assert.equal(explicitPlan.status, 0, explicitPlan.stderr);
  const parsedExplicit = JSON.parse(explicitPlan.stdout);
  assert.equal(parsedExplicit.run.concurrency, 4);
  assert.equal(parsedExplicit.run.concurrencyMode, null);

  for (const invalid of ["0", "-1", "1.5", "nope", "9007199254740993"]) {
    const invalidRun = runRunner(repoRoot, [
      "--config",
      "config.json",
      "--concurrency",
      invalid,
    ]);
    assert.equal(invalidRun.status, 2, `${invalid}: ${invalidRun.stderr}`);
    assert.match(
      invalidRun.stderr,
      /--concurrency must be "auto" or a positive integer/u,
    );
  }
});

test("global concurrency caps peak execution and queued tasks make progress", async () => {
  const tests = [
    "tests/a.test.mjs",
    "tests/b.test.mjs",
    "tests/c.test.mjs",
    "tests/d.test.mjs",
  ];
  const repoRoot = await initGitRepo(
    "global-concurrency-cap",
    concurrencyFixtureFiles({
      config: {
        tempDir: ".tmp",
        concurrency: 2,
        timeoutMs: 30000,
        runners: {
          unit: {
            packageDir: ".",
            command: [process.execPath, "task.mjs", "{test}"],
            maxConcurrency: 4,
          },
        },
        mappings: [
          {
            id: "all",
            runner: "unit",
            source: "src/changed.ts",
            tests,
          },
        ],
      },
      tests,
      behaviors: {
        a: { runner: "unit", waitForStarted: ["b"], holdMs: 150 },
        b: { runner: "unit", waitForStarted: ["a"], holdMs: 150 },
        c: { runner: "unit", waitForStarted: ["d"], holdMs: 150 },
        d: { runner: "unit", waitForStarted: ["c"], holdMs: 150 },
      },
    }),
  );
  await writeRepoFiles(repoRoot, {
    "src/changed.ts": "export const changed = 2;\n",
  });

  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(
    result.status,
    0,
    `status ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  const { report } = await readReport(repoRoot);
  assert.equal(report.summary.tests.passed, 4);
  const events = readTaskEvents(repoRoot);
  assert.equal(events.filter((event) => event.event === "start").length, 4);
  assert.equal(events.filter((event) => event.event === "end").length, 4);
  assert.equal(peakTaskConcurrency(events), 2);
  assert.equal(
    peakTaskConcurrency(events, (event) => event.runner === "unit"),
    2,
  );
});

test("per-runner concurrency interacts with global limits and allows different runners concurrently", async () => {
  const tests = [
    "tests/alpha-1.test.mjs",
    "tests/alpha-2.test.mjs",
    "tests/beta-1.test.mjs",
    "tests/beta-2.test.mjs",
    "tests/beta-3.test.mjs",
  ];
  const repoRoot = await initGitRepo(
    "runner-concurrency-limit",
    concurrencyFixtureFiles({
      config: {
        tempDir: ".tmp",
        concurrency: 4,
        timeoutMs: 30000,
        runners: {
          alpha: {
            packageDir: ".",
            command: [process.execPath, "task.mjs", "{test}"],
            maxConcurrency: 1,
          },
          beta: {
            packageDir: ".",
            command: [process.execPath, "task.mjs", "{test}"],
            maxConcurrency: 2,
          },
        },
        mappings: [
          {
            id: "alpha",
            runner: "alpha",
            source: "src/alpha.ts",
            tests: ["tests/alpha-1.test.mjs", "tests/alpha-2.test.mjs"],
          },
          {
            id: "beta",
            runner: "beta",
            source: "src/beta.ts",
            tests: [
              "tests/beta-1.test.mjs",
              "tests/beta-2.test.mjs",
              "tests/beta-3.test.mjs",
            ],
          },
        ],
      },
      tests,
      behaviors: {
        "alpha-1": {
          runner: "alpha",
          waitForStarted: ["beta-1", "beta-2"],
          holdMs: 120,
        },
        "alpha-2": {
          runner: "alpha",
          waitForFinished: ["alpha-1"],
          holdMs: 50,
        },
        "beta-1": {
          runner: "beta",
          waitForStarted: ["beta-2", "alpha-1"],
          holdMs: 120,
        },
        "beta-2": {
          runner: "beta",
          waitForStarted: ["beta-1"],
          holdMs: 120,
        },
        "beta-3": {
          runner: "beta",
          waitForFinished: ["beta-1", "beta-2"],
          holdMs: 50,
        },
      },
    }),
  );
  await writeRepoFiles(repoRoot, {
    "src/alpha.ts": "export const alpha = 2;\n",
    "src/beta.ts": "export const beta = 2;\n",
  });

  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(
    result.status,
    0,
    `status ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  const { report } = await readReport(repoRoot);
  assert.equal(report.summary.tests.passed, 5);
  const events = readTaskEvents(repoRoot);
  assert.equal(events.filter((event) => event.event === "start").length, 5);
  assert.equal(
    peakTaskConcurrency(events, (event) => event.runner === "alpha"),
    1,
  );
  assert.equal(
    peakTaskConcurrency(events, (event) => event.runner === "beta"),
    2,
  );
  assert.ok(peakTaskConcurrency(events) >= 3);
  assert.ok(peakTaskConcurrency(events) <= 4);
  for (const name of ["alpha-1", "alpha-2", "beta-1", "beta-2", "beta-3"]) {
    assert.equal(
      events.filter((event) => event.event === "start" && event.name === name)
        .length,
      1,
      `task ${name} should start exactly once`,
    );
  }
});

test("resource locks and runner limits skip blocked tasks without starving later work", async () => {
  const resource = `concurrency-lock-fixture-${process.pid}-${Date.now()}`;
  const tests = [
    "tests/a-holder.test.mjs",
    "tests/b-waiter.test.mjs",
    "tests/c-free.test.mjs",
  ];
  const repoRoot = await initGitRepo(
    "concurrency-resource-lock",
    concurrencyFixtureFiles({
      config: {
        tempDir: ".tmp",
        concurrency: 2,
        timeoutMs: 30000,
        runners: {
          locked: {
            packageDir: ".",
            command: [process.execPath, "task.mjs", "{test}"],
            maxConcurrency: 1,
            resources: [resource],
          },
          other: {
            packageDir: ".",
            command: [process.execPath, "task.mjs", "{test}"],
            maxConcurrency: 1,
          },
        },
        mappings: [
          {
            id: "locked",
            runner: "locked",
            source: "src/locked.ts",
            tests: ["tests/a-holder.test.mjs", "tests/b-waiter.test.mjs"],
          },
          {
            id: "other",
            runner: "other",
            source: "src/other.ts",
            tests: ["tests/c-free.test.mjs"],
          },
        ],
      },
      tests,
      behaviors: {
        "a-holder": {
          runner: "locked",
          waitForStarted: ["c-free"],
          holdMs: 120,
        },
        "b-waiter": {
          runner: "locked",
          waitForFinished: ["a-holder"],
          holdMs: 50,
        },
        "c-free": { runner: "other", holdMs: 50 },
      },
    }),
  );
  await writeRepoFiles(repoRoot, {
    "src/locked.ts": "export const locked = 2;\n",
    "src/other.ts": "export const other = 2;\n",
  });

  const result = runRunner(repoRoot, ["--config", "config.json"]);
  assert.equal(
    result.status,
    0,
    `status ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  const { report } = await readReport(repoRoot);
  assert.equal(report.summary.tests.passed, 3);
  const events = readTaskEvents(repoRoot);
  const holderStart = events.find(
    (event) => event.name === "a-holder" && event.event === "start",
  );
  const holderEnd = events.find(
    (event) => event.name === "a-holder" && event.event === "end",
  );
  const waiterStart = events.find(
    (event) => event.name === "b-waiter" && event.event === "start",
  );
  const freeStart = events.find(
    (event) => event.name === "c-free" && event.event === "start",
  );
  assert.ok(holderStart && holderEnd && waiterStart && freeStart);
  assert.ok(
    freeStart.ts <= holderEnd.ts,
    "later free task must run while holder is active",
  );
  assert.ok(
    waiterStart.ts >= holderEnd.ts,
    "resource-locked waiter must start only after the holder ends",
  );
  assert.equal(existsSync(lockPathFor(resource)), false);
});

test("concurrency slots are released after failure and timeout", async () => {
  const tests = [
    "tests/a-fail.test.mjs",
    "tests/b-after-failure.test.mjs",
    "tests/c-hang.test.mjs",
    "tests/d-after-timeout.test.mjs",
  ];
  const repoRoot = await initGitRepo(
    "concurrency-slot-release",
    concurrencyFixtureFiles({
      config: {
        tempDir: ".tmp",
        concurrency: 1,
        timeoutMs: 1200,
        killGraceMs: 100,
        runners: {
          unit: {
            packageDir: ".",
            command: [process.execPath, "task.mjs", "{test}"],
            maxConcurrency: 1,
          },
        },
        mappings: [
          {
            id: "all",
            runner: "unit",
            source: "src/changed.ts",
            tests,
          },
        ],
      },
      tests,
      behaviors: {
        "a-fail": { runner: "unit", exitCode: 1 },
        "b-after-failure": {
          runner: "unit",
          waitForFinished: ["a-fail"],
        },
        "c-hang": { runner: "unit", hang: true },
        "d-after-timeout": { runner: "unit" },
      },
    }),
  );
  await writeRepoFiles(repoRoot, {
    "src/changed.ts": "export const changed = 2;\n",
  });

  const result = spawnSync(
    process.execPath,
    [RUNNER_PATH, "--config", "config.json"],
    {
      cwd: repoRoot,
      encoding: "utf8",
      env: runnerEnvironment(),
      timeout: 20_000,
    },
  );
  assert.equal(
    result.status,
    1,
    `status ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  const { report } = await readReport(repoRoot);
  const byPath = new Map<string, AnyRecord>(
    report.execution.testResults.map((entry) => [entry.testFile, entry]),
  );
  assert.equal(byPath.get("tests/a-fail.test.mjs").status, "failed");
  assert.equal(byPath.get("tests/b-after-failure.test.mjs").status, "passed");
  assert.equal(byPath.get("tests/c-hang.test.mjs").status, "timed_out");
  assert.equal(byPath.get("tests/d-after-timeout.test.mjs").status, "passed");
  const events = readTaskEvents(repoRoot);
  assert.equal(events.filter((event) => event.event === "start").length, 4);
  const afterFailureStart = events.find(
    (event) => event.name === "b-after-failure" && event.event === "start",
  );
  const afterTimeoutStart = events.find(
    (event) => event.name === "d-after-timeout" && event.event === "start",
  );
  assert.ok(afterFailureStart && afterTimeoutStart);
});

test("per-runner limits release on SIGINT cancellation and queued tasks stay cancelled", async () => {
  const resource = `concurrency-cancel-lock-${process.pid}-${Date.now()}`;
  const tests = ["tests/a-hang.test.mjs", "tests/b-pending.test.mjs"];
  const repoRoot = await initGitRepo(
    "concurrency-cancel",
    concurrencyFixtureFiles({
      config: {
        tempDir: ".tmp",
        concurrency: 2,
        timeoutMs: 30000,
        runners: {
          unit: {
            packageDir: ".",
            command: [process.execPath, "task.mjs", "{test}"],
            maxConcurrency: 1,
            resources: [resource],
          },
        },
        mappings: [
          {
            id: "all",
            runner: "unit",
            source: "src/changed.ts",
            tests,
          },
        ],
      },
      tests,
      behaviors: {
        "a-hang": { runner: "unit", hang: true },
        "b-pending": { runner: "unit" },
      },
    }),
  );
  await writeRepoFiles(repoRoot, {
    "src/changed.ts": "export const changed = 2;\n",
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
  const closed = new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
  }>((resolve) => {
    child.on("close", (code, signal) => resolve({ code, signal }));
  });
  try {
    const pid = await waitForPidFile(
      path.join(repoRoot, "started", "a-hang.marker"),
      15_000,
    );
    assert.equal(
      existsSync(path.join(repoRoot, "started", "b-pending.marker")),
      false,
    );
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
      assert.fail(`Runner did not exit after SIGINT. stderr: ${stderr}`);
    }
    assert.equal(outcome.code, 130, stderr);
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && processAlive(pid)) {
      await delay(25);
    }
    assert.equal(processAlive(pid), false, `pid ${pid} is still alive`);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await closed;
    }
  }
  const { report } = await readReport(repoRoot);
  assert.equal(report.run.interruptedSignal, "SIGINT");
  assert.equal(report.summary.overallStatus, "cancelled");
  assert.equal(report.summary.tests.cancelled, 2);
  assert.equal(report.summary.tests.passed, 0);
  const events = readTaskEvents(repoRoot);
  assert.equal(events.filter((event) => event.event === "start").length, 1);
  assert.equal(
    events.some((event) => event.name === "b-pending"),
    false,
  );
  assert.equal(existsSync(lockPathFor(resource)), false);
});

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
