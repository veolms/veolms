#!/usr/bin/env node
/**
 * Deterministic changed-file, file-level test runner.
 *
 * Git supplies the changed files. An explicit JSON configuration maps source
 * file patterns to individual test-file patterns through named runners. No
 * package-wide test fallback, test discovery, dependency graph, or heuristic
 * matching is performed.
 *
 * Config fields (default scripts/verification/changed-tests.config.json):
 * - tempDir: directory for reports/logs, relative to the repository root or
 *   absolute (default ".tmp")
 * - concurrency: maximum number of commands to run at once (default 2, or
 *   "auto" to resolve from available CPU parallelism capped at 8)
 * - runners: object of runner id -> {
 *     packageDir: package directory containing package.json,
 *     command: argument array with a "{test}" placeholder for the test file
 *       path relative to packageDir,
 *     pathEscaping: optional literal-path escaping applied to each "{test}"
 *       value ("none" by default, or "node-glob" so a test file whose name
 *       contains glob metacharacters is not treated as a pattern by
 *       node --test),
 *     setupCommand: optional argument array run once before tests from this
 *       runner,
 *     setupLabel: optional human-readable setup label,
 *     maxConcurrency: optional positive integer limiting simultaneous tasks
 *       for this runner alongside the global concurrency limit,
 *     batch: optional boolean; when true, compatible test files for this
 *       runner are executed together in one command. Batching is only used
 *       when the command has exactly one standalone "{test}" argument and
 *       does not disable test isolation; otherwise files run individually
 *     resources: optional shared-resource locks; commands naming the same
 *       resource never run at the same time
 *   }
 * - batchPolicy: optional "fail" (default) or "warn"; controls whether a
 *   failed batch whose members pass individually makes the run fail
 * - mappings[]: {
 *     id: unique name,
 *     runner: runner id,
 *     source: repository-relative glob for changed source files,
 *     excludeSources: optional globs excluded from this source mapping,
 *     tests: array of repository-relative test path templates/globs.
 *       Templates support {path} (full path), {dir} (repository-relative
 *       directory, "." at the root), {name} (basename without extension),
 *       and {ext} (extension including the leading dot). Expanded paths are
 *       matched against existing repository files; glob patterns may select
 *       more than one test file.
 *   }
 * - excluded[]: optional { pattern, reason } entries for changed files that
 *   are intentionally not executed; they are still reported with the reason.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import {
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DEFAULT_CONFIG = "scripts/verification/changed-tests.config.json";
const DEFAULT_TEMP_DIR = ".tmp";
const DEFAULT_CONCURRENCY = 2;
const AUTO_CONCURRENCY = "auto";
const AUTO_CONCURRENCY_CAP = 8;
const DEFAULT_TIMEOUT_MS = 15 * 60 * 1000;
const DEFAULT_KILL_GRACE_MS = 5000;
const DEFAULT_UNMAPPED_POLICY = "warn";
const UNMAPPED_POLICIES = new Set(["ignore", "warn", "error"]);
const PATH_ESCAPING_MODES = new Set(["none", "node-glob"]);
const DEFAULT_BATCH_POLICY = "fail";
const BATCH_POLICIES = new Set(["fail", "warn"]);
const DEFAULT_LOCK_ACQUISITION_TIMEOUT_MS = 10 * 60 * 1000;
// Node's timers fire after 1ms when the delay exceeds this signed 32-bit
// range, which would silently turn a very long timeout into an immediate one.
const MAX_TIMER_MS = 2_147_483_647;
const MAX_GIT_BUFFER = 64 * 1024 * 1024;
const PNPM_COMMAND = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const CATEGORY_ORDER = { staged: 0, unstaged: 1, untracked: 2 };
const PLACEHOLDERS = new Set(["path", "dir", "name", "ext"]);
// Capture output in bounded memory. Keep the start and end so diagnostics stay
// useful without letting one noisy test consume all memory.
const MAX_CAPTURE_HEAD_BYTES = 64 * 1024;
const MAX_CAPTURE_TAIL_BYTES = 512 * 1024;
const LOCK_POLL_MS = 100;
const LOCK_STALE_MS = 24 * 60 * 60 * 1000;
// Parsing is best effort: the raw per-task log always stays the source of
// truth. These caps keep the structured summary and report token-efficient.
const MAX_PARSE_CHARS = 256 * 1024;
const MAX_REPORT_FAILURES = 100;
const MAX_STACK_FRAMES = 8;
const MAX_DETAIL_LINES = 24;
const MAX_TAIL_BYTES = 4096;

type AnyRecord = Record<string, any>;

class UsageError extends Error {}

function parseArgs(argv) {
  const args = {
    base: null,
    branchBase: null,
    config: null,
    tempDir: null,
    concurrency: null,
    timeoutMs: null,
    lockAcquisitionTimeoutMs: null,
    format: "human",
    json: false,
    formatExplicit: false,
    quiet: false,
    verbose: false,
    plan: false,
    listTests: false,
    explain: false,
    failOnUnmapped: false,
    keepSuccessLogs: false,
    help: false,
  };

  const readValue = (index, flag) => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new UsageError(`${flag} requires a value.`);
    }
    return value;
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (arg === "--base") {
      args.base = readValue(index, arg);
      index += 1;
    } else if (arg.startsWith("--base=")) {
      args.base = arg.slice("--base=".length);
      if (!args.base) throw new UsageError("--base requires a value.");
    } else if (arg === "--branch-base") {
      args.branchBase = readValue(index, arg);
      index += 1;
    } else if (arg.startsWith("--branch-base=")) {
      args.branchBase = arg.slice("--branch-base=".length);
      if (!args.branchBase)
        throw new UsageError("--branch-base requires a value.");
    } else if (arg === "--config") {
      args.config = readValue(index, arg);
      index += 1;
    } else if (arg.startsWith("--config=")) {
      args.config = arg.slice("--config=".length);
      if (!args.config) throw new UsageError("--config requires a value.");
    } else if (arg === "--temp-dir") {
      args.tempDir = readValue(index, arg);
      index += 1;
    } else if (arg.startsWith("--temp-dir=")) {
      args.tempDir = arg.slice("--temp-dir=".length);
      if (!args.tempDir) throw new UsageError("--temp-dir requires a value.");
    } else if (arg === "--concurrency") {
      args.concurrency = readValue(index, arg);
      index += 1;
    } else if (arg.startsWith("--concurrency=")) {
      args.concurrency = arg.slice("--concurrency=".length);
      if (!args.concurrency) {
        throw new UsageError("--concurrency requires a value.");
      }
    } else if (arg === "--timeout") {
      args.timeoutMs = parseTimeoutSeconds(readValue(index, arg), "--timeout");
      index += 1;
    } else if (arg.startsWith("--timeout=")) {
      args.timeoutMs = parseTimeoutSeconds(
        arg.slice("--timeout=".length),
        "--timeout",
      );
    } else if (arg === "--lock-timeout") {
      args.lockAcquisitionTimeoutMs = parseTimeoutSeconds(
        readValue(index, arg),
        "--lock-timeout",
      );
      index += 1;
    } else if (arg.startsWith("--lock-timeout=")) {
      args.lockAcquisitionTimeoutMs = parseTimeoutSeconds(
        arg.slice("--lock-timeout=".length),
        "--lock-timeout",
      );
    } else if (arg === "--format") {
      args.format = readValue(index, arg);
      args.formatExplicit = true;
      index += 1;
    } else if (arg.startsWith("--format=")) {
      args.format = arg.slice("--format=".length);
      args.formatExplicit = true;
    } else if (arg === "--json") {
      args.json = true;
      if (!args.formatExplicit) args.format = "ai";
    } else if (arg === "--quiet") {
      args.quiet = true;
    } else if (arg === "--verbose") {
      args.verbose = true;
    } else if (arg === "--plan") {
      args.plan = true;
    } else if (arg === "--list-tests") {
      args.listTests = true;
    } else if (arg === "--explain") {
      args.explain = true;
    } else if (arg === "--fail-on-unmapped") {
      args.failOnUnmapped = true;
    } else if (arg === "--keep-success-logs") {
      args.keepSuccessLogs = true;
    } else {
      throw new UsageError(`Unknown argument: ${arg}`);
    }
  }

  if (args.concurrency !== null) {
    if (args.concurrency === AUTO_CONCURRENCY) {
      // Resolved locally when the runner executes.
    } else if (/^[1-9]\d*$/u.test(args.concurrency)) {
      const parsed = Number(args.concurrency);
      if (!Number.isSafeInteger(parsed)) {
        throw new UsageError(
          '--concurrency must be "auto" or a positive integer.',
        );
      }
      args.concurrency = parsed;
    } else {
      throw new UsageError(
        '--concurrency must be "auto" or a positive integer.',
      );
    }
  }
  if (args.format !== "human" && args.format !== "ai") {
    throw new UsageError('--format must be "human" or "ai".');
  }
  if (args.json && args.format !== "ai") {
    throw new UsageError("--json cannot be combined with a non-ai --format.");
  }
  if (args.quiet && args.verbose) {
    throw new UsageError("--quiet and --verbose cannot be used together.");
  }
  if (args.plan && args.listTests) {
    throw new UsageError("--plan and --list-tests cannot be used together.");
  }
  if (args.base && args.branchBase) {
    throw new UsageError("--base and --branch-base cannot be used together.");
  }
  if (args.verbose) {
    args.keepSuccessLogs = true;
  }

  return args;
}

function defaultAvailableParallelism() {
  if (typeof os.availableParallelism === "function") {
    return os.availableParallelism();
  }
  return null;
}

function resolveConcurrencySetting(
  value,
  {
    availableParallelism = defaultAvailableParallelism,
    cpuCount = () => os.cpus()?.length ?? 0,
  } = {},
) {
  if (value === AUTO_CONCURRENCY) {
    let parallelism = null;
    try {
      parallelism =
        typeof availableParallelism === "function"
          ? availableParallelism()
          : null;
    } catch {
      parallelism = null;
    }
    if (!Number.isInteger(parallelism) || parallelism < 1) {
      try {
        parallelism = typeof cpuCount === "function" ? cpuCount() : null;
      } catch {
        parallelism = null;
      }
    }
    if (!Number.isInteger(parallelism) || parallelism < 1) parallelism = 1;
    return Math.min(AUTO_CONCURRENCY_CAP, Math.max(1, parallelism));
  }
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error('Concurrency must be "auto" or a positive integer.');
  }
  return value;
}

function parseTimeoutSeconds(value, flag) {
  if (!/^\d+(?:\.\d+)?$/u.test(value)) {
    throw new UsageError(`${flag} must be a positive number of seconds.`);
  }
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new UsageError(`${flag} must be a positive number of seconds.`);
  }
  const milliseconds = Math.max(1, Math.round(seconds * 1000));
  if (!Number.isFinite(milliseconds) || milliseconds > MAX_TIMER_MS) {
    throw new UsageError(
      `${flag} must be at most ${Math.floor(MAX_TIMER_MS / 1000)} seconds.`,
    );
  }
  return milliseconds;
}

function printHelp() {
  console.log(`Usage: node scripts/verification/run-changed-tests.ts [options]

Options:
  --base <ref>          Compare the index and working tree against this Git ref
                        (default: HEAD; staged, unstaged and untracked work
                        is always included)
  --branch-base <ref>   Feature-branch comparison: committed changes on this
                        branch since the merge base with <ref>, plus local
                        staged, unstaged and untracked work (the requested ref
                        must be resolvable, e.g. after git fetch upstream)
  --config <path>       Path to the mapping config JSON
                        (default: scripts/verification/changed-tests.config.json)
  --temp-dir <path>     Report/log directory inside the repository
                        (default: .tmp, or config tempDir)
  --concurrency <n|auto>  Maximum number of test commands to run at once
                        (default: 2, or config concurrency; "auto" uses
                        available parallelism capped at 8)
  --timeout <seconds>   Default execution timeout per command
                        (default: 900, or config timeoutMs)
  --lock-timeout <seconds>  Maximum time to wait for a shared resource lock
                        (default: 600, or config lockAcquisitionTimeoutMs)
  --format human|ai     Output format (default: human)
  --json                Same as --format ai; stdout contains only JSON
  --plan                Show the execution plan without running tests
  --list-tests          List selected test files without running tests
  --explain             Include why each test was selected
  --quiet               Show only the final summary and failures
  --verbose             Keep logs and stream complete child output to stderr
  --fail-on-unmapped    Exit with code 1 when an existing changed file is unmapped
  --keep-success-logs   Retain output logs for tests that passed too
                        (default: logs are kept only for failures,
                        cancellations, timeouts and setup failures)
  -h, --help            Show this help
`);
}

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function isOutsideRelative(relative) {
  return (
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  );
}

function displayPath(repoRoot, absolutePath) {
  const relative = path.relative(repoRoot, absolutePath);
  if (relative === "") return ".";
  if (isOutsideRelative(relative)) {
    return toPosix(absolutePath);
  }
  return toPosix(relative);
}

function compareStrings(left, right) {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function runGit(repoRoot, args, { allowFailure = false } = {}) {
  const result = spawnSync("git", ["-C", repoRoot, ...args], {
    encoding: "utf8",
    maxBuffer: MAX_GIT_BUFFER,
  });

  if (result.error) {
    throw new Error(`git ${args.join(" ")} failed: ${result.error.message}`);
  }
  if (result.status !== 0) {
    if (allowFailure) return result;
    const detail = (result.stderr || result.stdout || "").trim();
    throw new Error(
      `git ${args.join(" ")} failed (exit ${result.status})${detail ? `: ${detail}` : ""}`,
    );
  }
  return result;
}

function findRepoRoot(cwd) {
  const result = spawnSync("git", ["rev-parse", "--show-toplevel"], {
    cwd,
    encoding: "utf8",
  });
  if (result.error || result.status !== 0) {
    throw new Error(
      "Run the changed-file test runner inside a Git repository.",
    );
  }
  return path.resolve(result.stdout.trim());
}

function normalizeConfigPattern(value, label) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${label} must be a non-empty string.`);
  }
  const raw = value.trim().replaceAll("\\", "/");
  if (raw.startsWith("/") || /^[A-Za-z]:/u.test(raw)) {
    throw new Error(`${label} must be relative to the repository root.`);
  }
  const withoutPrefix = raw.replace(/^(?:\.\/)+/u, "");
  const trailingSlash = withoutPrefix.endsWith("/") ? "/" : "";
  const parts = withoutPrefix.split("/").filter((part) => part && part !== ".");
  if (parts.length === 0) {
    throw new Error(`${label} must name a repository path.`);
  }
  if (parts.includes("..")) {
    throw new Error(`${label} must not contain "..".`);
  }
  return `${parts.join("/")}${trailingSlash}`;
}

function normalizeTemplate(value, label) {
  const pattern = normalizeConfigPattern(value, label);
  for (const match of pattern.matchAll(/\{([^}]*)\}/gu)) {
    if (!PLACEHOLDERS.has(match[1])) {
      throw new Error(
        `${label} uses unknown placeholder "{${match[1]}}"; allowed placeholders are {path}, {dir}, {name}, {ext}.`,
      );
    }
  }
  const braces = pattern.replaceAll(/\{[^}]*\}/gu, "");
  if (braces.includes("{") || braces.includes("}")) {
    throw new Error(`${label} has an unmatched brace.`);
  }
  return pattern;
}

function normalizePackageDir(value, label) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${label} must be a non-empty string.`);
  }
  const raw = value.trim().replaceAll("\\", "/");
  if (raw.startsWith("/") || /^[A-Za-z]:/u.test(raw)) {
    throw new Error(`${label} must be relative to the repository root.`);
  }
  const parts = raw.split("/").filter((part) => part && part !== ".");
  if (parts.includes("..")) {
    throw new Error(`${label} must not contain "..".`);
  }
  return parts.length === 0 ? "." : parts.join("/");
}

function normalizeCommand(
  value,
  label,
  { requireTestPlaceholder, allowTestPlaceholder },
) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${label} must be a non-empty string array.`);
  }
  const command = value.map((part, index) => {
    if (typeof part !== "string" || part.trim() === "") {
      throw new Error(`${label}[${index}] must be a non-empty string.`);
    }
    return part;
  });
  const hasTestPlaceholder = command.some((part) => part.includes("{test}"));
  if (command[0].includes("{test}")) {
    throw new Error(`${label}[0] must not contain "{test}".`);
  }
  if (requireTestPlaceholder && !hasTestPlaceholder) {
    throw new Error(`${label} must contain a "{test}" placeholder.`);
  }
  if (!allowTestPlaceholder && hasTestPlaceholder) {
    throw new Error(`${label} must not contain "{test}".`);
  }
  return command;
}

function normalizeResources(value, label) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array.`);
  }
  const resources = [];
  for (const [index, resource] of value.entries()) {
    if (typeof resource !== "string" || resource.trim() === "") {
      throw new Error(`${label}[${index}] must be a non-empty string.`);
    }
    const normalized = resource.trim();
    if (!resources.includes(normalized)) resources.push(normalized);
  }
  return resources;
}

async function loadConfig(configPath, repoRoot) {
  let raw;
  try {
    raw = await readFile(configPath, "utf8");
  } catch (error) {
    throw new Error(
      `Could not read config "${configPath}": ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  let config;
  try {
    config = JSON.parse(raw);
  } catch (error) {
    throw new Error(
      `Config "${configPath}" is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  if (!config || typeof config !== "object" || Array.isArray(config)) {
    throw new Error("Config must be a JSON object.");
  }
  if (config.tempDir !== undefined) {
    if (typeof config.tempDir !== "string" || config.tempDir.trim() === "") {
      throw new Error("Config tempDir must be a non-empty string.");
    }
  }
  if (config.concurrency !== undefined) {
    const validConfigConcurrency =
      config.concurrency === AUTO_CONCURRENCY ||
      (Number.isSafeInteger(config.concurrency) && config.concurrency >= 1);
    if (!validConfigConcurrency) {
      throw new Error(
        'Config concurrency must be "auto" or a positive integer.',
      );
    }
  }
  if (config.timeoutMs !== undefined) {
    if (
      !Number.isInteger(config.timeoutMs) ||
      config.timeoutMs < 1 ||
      config.timeoutMs > MAX_TIMER_MS
    ) {
      throw new Error(
        `Config timeoutMs must be a positive integer no greater than ${MAX_TIMER_MS}.`,
      );
    }
  }
  if (config.killGraceMs !== undefined) {
    if (
      !Number.isInteger(config.killGraceMs) ||
      config.killGraceMs < 0 ||
      config.killGraceMs > MAX_TIMER_MS
    ) {
      throw new Error(
        `Config killGraceMs must be a non-negative integer no greater than ${MAX_TIMER_MS}.`,
      );
    }
  }
  if (
    config.unmappedPolicy !== undefined &&
    !UNMAPPED_POLICIES.has(config.unmappedPolicy)
  ) {
    throw new Error(
      'Config unmappedPolicy must be "ignore", "warn", or "error".',
    );
  }
  if (
    config.batchPolicy !== undefined &&
    !BATCH_POLICIES.has(config.batchPolicy)
  ) {
    throw new Error('Config batchPolicy must be "fail" or "warn".');
  }
  if (config.lockAcquisitionTimeoutMs !== undefined) {
    if (
      !Number.isInteger(config.lockAcquisitionTimeoutMs) ||
      config.lockAcquisitionTimeoutMs < 1 ||
      config.lockAcquisitionTimeoutMs > MAX_TIMER_MS
    ) {
      throw new Error(
        `Config lockAcquisitionTimeoutMs must be a positive integer no greater than ${MAX_TIMER_MS}.`,
      );
    }
  }
  if (
    !config.runners ||
    typeof config.runners !== "object" ||
    Array.isArray(config.runners)
  ) {
    throw new Error("Config runners must be an object.");
  }
  if (!Array.isArray(config.mappings) || config.mappings.length === 0) {
    throw new Error("Config mappings must be a non-empty array.");
  }

  const runners = new Map();
  for (const [runnerId, entry] of Object.entries(config.runners)) {
    const label = `Runner "${runnerId}"`;
    if (!runnerId.trim() || runnerId !== runnerId.trim()) {
      throw new Error(
        "Runner ids must be non-empty without surrounding spaces.",
      );
    }
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`${label} must be an object.`);
    }
    const runnerEntry = entry as AnyRecord;
    const packageDir = normalizePackageDir(
      runnerEntry.packageDir,
      `${label}.packageDir`,
    );
    const packageJsonPath = path.join(repoRoot, packageDir, "package.json");
    let packageJson;
    try {
      packageJson = JSON.parse(await readFile(packageJsonPath, "utf8"));
    } catch (error) {
      throw new Error(
        `${label} cannot read ${toPosix(path.join(packageDir, "package.json"))}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (
      typeof packageJson.name !== "string" ||
      packageJson.name.trim() === ""
    ) {
      throw new Error(`${label} package.json has no name.`);
    }
    if (runnerEntry.timeoutMs !== undefined) {
      if (
        !Number.isInteger(runnerEntry.timeoutMs) ||
        runnerEntry.timeoutMs < 1 ||
        runnerEntry.timeoutMs > MAX_TIMER_MS
      ) {
        throw new Error(
          `${label}.timeoutMs must be a positive integer no greater than ${MAX_TIMER_MS}.`,
        );
      }
    }
    if (runnerEntry.maxConcurrency !== undefined) {
      if (
        !Number.isSafeInteger(runnerEntry.maxConcurrency) ||
        runnerEntry.maxConcurrency < 1
      ) {
        throw new Error(`${label}.maxConcurrency must be a positive integer.`);
      }
    }
    if (
      runnerEntry.pathEscaping !== undefined &&
      !PATH_ESCAPING_MODES.has(runnerEntry.pathEscaping)
    ) {
      throw new Error(`${label}.pathEscaping must be "none" or "node-glob".`);
    }
    if (
      runnerEntry.batch !== undefined &&
      typeof runnerEntry.batch !== "boolean"
    ) {
      throw new Error(`${label}.batch must be a boolean.`);
    }
    const command = normalizeCommand(runnerEntry.command, `${label}.command`, {
      requireTestPlaceholder: true,
      allowTestPlaceholder: true,
    });
    let setupCommand = null;
    if (runnerEntry.setupCommand !== undefined) {
      setupCommand = normalizeCommand(
        runnerEntry.setupCommand,
        `${label}.setupCommand`,
        { requireTestPlaceholder: false, allowTestPlaceholder: false },
      );
    }
    if (
      runnerEntry.setupLabel !== undefined &&
      (typeof runnerEntry.setupLabel !== "string" ||
        runnerEntry.setupLabel.trim() === "")
    ) {
      throw new Error(`${label}.setupLabel must be a non-empty string.`);
    }
    runners.set(runnerId, {
      id: runnerId,
      packageDir,
      packageName: packageJson.name,
      command,
      commandDisplay: command.join(" "),
      setupCommand,
      setupLabel:
        runnerEntry.setupLabel?.trim() ||
        (setupCommand ? `Setup for ${runnerId}` : null),
      setupDisplay: setupCommand ? setupCommand.join(" ") : null,
      resources: normalizeResources(
        runnerEntry.resources,
        `${label}.resources`,
      ),
      timeoutMs: runnerEntry.timeoutMs ?? null,
      maxConcurrency: runnerEntry.maxConcurrency ?? null,
      pathEscaping: runnerEntry.pathEscaping ?? "none",
      batch: runnerEntry.batch === true,
    });
  }

  const seenIds = new Set();
  const mappings = [];
  for (const [index, entry] of config.mappings.entries()) {
    const prefix = `mappings[${index}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`${prefix} must be an object.`);
    }
    if (typeof entry.id !== "string" || entry.id.trim() === "") {
      throw new Error(`${prefix}.id must be a non-empty string.`);
    }
    const id = entry.id.trim();
    if (seenIds.has(id)) {
      throw new Error(`Duplicate mapping id "${id}".`);
    }
    seenIds.add(id);
    if (
      Object.hasOwn(entry, "paths") ||
      Object.hasOwn(entry, "packageDir") ||
      Object.hasOwn(entry, "script")
    ) {
      throw new Error(
        `Mapping "${id}" uses legacy package-script fields; configure "runners" and source-to-test "mappings".`,
      );
    }
    if (typeof entry.runner !== "string" || entry.runner.trim() === "") {
      throw new Error(`Mapping "${id}" runner must be a non-empty string.`);
    }
    const runnerId = entry.runner.trim();
    if (!runners.has(runnerId)) {
      throw new Error(
        `Mapping "${id}" references unknown runner "${runnerId}".`,
      );
    }
    const source = normalizeConfigPattern(
      entry.source,
      `Mapping "${id}" source`,
    );
    const excludeSources = [];
    if (entry.excludeSources !== undefined) {
      if (!Array.isArray(entry.excludeSources)) {
        throw new Error(`Mapping "${id}" excludeSources must be an array.`);
      }
      for (const [sourceIndex, pattern] of entry.excludeSources.entries()) {
        excludeSources.push(
          normalizeConfigPattern(
            pattern,
            `Mapping "${id}" excludeSources[${sourceIndex}]`,
          ),
        );
      }
    }
    if (!Array.isArray(entry.tests) || entry.tests.length === 0) {
      throw new Error(`Mapping "${id}" tests must be a non-empty array.`);
    }
    const tests = entry.tests.map((value, testIndex) =>
      normalizeTemplate(value, `Mapping "${id}" tests[${testIndex}]`),
    );
    mappings.push({
      id,
      runnerId,
      source,
      excludeSources,
      tests,
    });
  }

  const excluded = [];
  if (config.excluded !== undefined) {
    if (!Array.isArray(config.excluded)) {
      throw new Error("Config excluded must be an array.");
    }
    for (const [index, entry] of config.excluded.entries()) {
      const label = `excluded[${index}]`;
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw new Error(`${label} must be an object.`);
      }
      const pattern = normalizeConfigPattern(entry.pattern, `${label}.pattern`);
      if (typeof entry.reason !== "string" || entry.reason.trim() === "") {
        throw new Error(`${label}.reason must be a non-empty string.`);
      }
      excluded.push({ pattern, reason: entry.reason.trim() });
    }
  }

  return {
    tempDir: config.tempDir ?? DEFAULT_TEMP_DIR,
    concurrency: config.concurrency ?? DEFAULT_CONCURRENCY,
    timeoutMs: config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    killGraceMs: config.killGraceMs ?? DEFAULT_KILL_GRACE_MS,
    unmappedPolicy: config.unmappedPolicy ?? DEFAULT_UNMAPPED_POLICY,
    batchPolicy: config.batchPolicy ?? DEFAULT_BATCH_POLICY,
    lockAcquisitionTimeoutMs:
      config.lockAcquisitionTimeoutMs ?? DEFAULT_LOCK_ACQUISITION_TIMEOUT_MS,
    runners,
    mappings,
    excluded,
  };
}

function escapeRegexChar(character) {
  return /[\\^$.*+?()[\]{}|]/u.test(character) ? `\\${character}` : character;
}

function translateGlobSegment(segment) {
  let translated = "";
  for (let index = 0; index < segment.length; index += 1) {
    const character = segment[index];
    if (character === "\\") {
      // A backslash escapes the next glob metacharacter so it matches
      // literally (used for substituted template values that contain glob
      // syntax characters). A trailing backslash matches literally.
      const next = segment[index + 1];
      if (next === undefined) {
        translated += "\\\\";
      } else {
        translated += escapeRegexChar(next);
        index += 1;
      }
    } else if (character === "*") {
      translated += "[^/]*";
    } else if (character === "?") {
      translated += "[^/]";
    } else if (character === "[") {
      let end = index + 1;
      if (
        end < segment.length &&
        (segment[end] === "!" || segment[end] === "^")
      ) {
        end += 1;
      }
      if (end < segment.length && segment[end] === "]") {
        end += 1;
      }
      while (end < segment.length && segment[end] !== "]") {
        end += 1;
      }
      if (end >= segment.length) {
        translated += "\\[";
      } else {
        let content = segment.slice(index + 1, end);
        let negated = false;
        if (content.startsWith("!") || content.startsWith("^")) {
          negated = true;
          content = content.slice(1);
        }
        content = content.replaceAll("\\", "\\\\").replaceAll("]", "\\]");
        translated += negated ? `[^/${content}]` : `[${content}]`;
        index = end;
      }
    } else {
      translated += escapeRegexChar(character);
    }
  }
  return translated;
}

function globToRegExp(rawPattern) {
  const pattern = rawPattern.endsWith("/") ? `${rawPattern}**` : rawPattern;
  const segments = pattern.split("/");
  let expression = "^";
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    const previous = index > 0 ? segments[index - 1] : null;
    const isLast = index === segments.length - 1;
    if (segment === "**") {
      if (isLast) {
        if (index > 0 && previous !== "**") expression += "/";
        expression += ".*";
      } else {
        if (index > 0 && previous !== "**") expression += "/";
        expression += "(?:[^/]+/)*";
      }
    } else {
      if (index > 0 && previous !== "**") expression += "/";
      expression += translateGlobSegment(segment);
    }
  }
  expression += "$";
  return new RegExp(expression, "u");
}

const globRegexCache = new Map();

function matchesGlob(filePath, pattern) {
  let regex = globRegexCache.get(pattern);
  if (!regex) {
    regex = globToRegExp(pattern);
    globRegexCache.set(pattern, regex);
  }
  return regex.test(filePath);
}

// A pattern is glob-compiled when it contains authored wildcards (*, ?, [)
// or an escape marker (backslash) introduced by escaping substituted values:
// such patterns must be routed through the glob matcher so the escapes are
// decoded literally rather than mistaking an escaped metachar for a file name.
function hasGlobMagic(value) {
  return (
    value.includes("\\") ||
    value.includes("*") ||
    value.includes("?") ||
    value.includes("[")
  );
}

// Glob-metacharacters that appear in a *substituted* template value (a real
// file path) must match literally: they are file names, never glob syntax.
// Only wildcards the configuration author wrote in the template text stay
// active. Escaping uses a backslash, which translateGlobSegment honors.
function escapeGlobMeta(value) {
  return value.replace(/[\\*?[\]]/gu, (metachar) => `\\${metachar}`);
}

function expandTemplate(template, sourcePath) {
  const extension = path.posix.extname(sourcePath);
  const name = path.posix.basename(sourcePath, extension);
  const dir = path.posix.dirname(sourcePath);
  const expanded = template.replaceAll(
    /\{(path|dir|name|ext)\}/gu,
    (_match, token) => {
      const value =
        token === "path"
          ? sourcePath
          : token === "dir"
            ? dir
            : token === "name"
              ? name
              : extension;
      return escapeGlobMeta(value);
    },
  );
  return expanded.replace(/^(?:\.\/)+/u, "");
}

function listRepositoryFiles(repoRoot) {
  const result = runGit(repoRoot, [
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
  ]);
  const seen = new Set();
  const files = [];
  for (const filePath of result.stdout.split("\0")) {
    if (!filePath || seen.has(filePath)) continue;
    seen.add(filePath);
    try {
      if (statSync(path.join(repoRoot, filePath)).isFile()) {
        files.push(filePath);
      }
    } catch {
      // A tracked file can be deleted from the working tree; it is not a
      // candidate test file.
    }
  }
  files.sort(compareStrings);
  return files;
}

function parseNameStatus(output, scope) {
  const tokens = output.split("\0");
  const entries = [];
  let index = 0;
  while (index < tokens.length) {
    const status = tokens[index];
    index += 1;
    if (!status) continue;
    if (status.startsWith("R") || status.startsWith("C")) {
      const oldPath = tokens[index];
      const newPath = tokens[index + 1];
      index += 2;
      if (!oldPath || !newPath) {
        throw new Error(`Unexpected git rename output for status ${status}.`);
      }
      entries.push({ scope, status, path: newPath, oldPath });
    } else {
      const filePath = tokens[index];
      index += 1;
      if (!filePath) {
        throw new Error(`Unexpected git diff output for status ${status}.`);
      }
      entries.push({ scope, status, path: filePath, oldPath: null });
    }
  }
  return entries;
}

function resolveComparisonBase(repoRoot, base) {
  if (typeof base !== "string" || base.trim() === "" || base.startsWith("-")) {
    throw new Error("--base requires a Git ref name.");
  }
  const verified = runGit(
    repoRoot,
    ["rev-parse", "--verify", "--quiet", `${base}^{commit}`],
    { allowFailure: true },
  );
  if (verified.status === 0) return base;
  if (base === "HEAD") {
    const head = runGit(
      repoRoot,
      ["rev-parse", "--verify", "--quiet", "HEAD"],
      { allowFailure: true },
    );
    if (head.status !== 0) return null;
  }
  throw new Error(`Unknown Git ref "${base}".`);
}

function collectInventory(repoRoot, base) {
  const resolvedBase = resolveComparisonBase(repoRoot, base);
  const stagedArgs = [
    "diff",
    "--cached",
    "--name-status",
    "-z",
    "-M",
    "--no-ext-diff",
  ];
  if (resolvedBase === null) stagedArgs.push("--");
  else stagedArgs.push(resolvedBase, "--");

  const staged = parseNameStatus(runGit(repoRoot, stagedArgs).stdout, "staged");
  const unstaged = parseNameStatus(
    runGit(repoRoot, [
      "diff",
      "--name-status",
      "-z",
      "-M",
      "--no-ext-diff",
      "--",
    ]).stdout,
    "unstaged",
  );
  const untracked = runGit(repoRoot, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
  ])
    .stdout.split("\0")
    .filter(Boolean)
    .map((filePath) => ({
      scope: "untracked",
      status: "??",
      path: filePath,
      oldPath: null,
    }));

  const entries = [...staged, ...unstaged, ...untracked];
  return {
    base,
    resolvedBase,
    entries,
    groups: buildInventoryGroups(entries),
  };
}

/**
 * Feature-branch inventory: committed changes on the current branch since the
 * merge base with `base`, plus local staged/unstaged/untracked changes, with
 * no double counting and no changes introduced only by the base branch.
 *
 * Unlike `collectInventory` (which diffs the index against `base` directly),
 * this resolves the actual ancestor so the feature branch's own commits are
 * included and the base's exclusive commits are excluded.
 */
function collectFeatureBranchInventory(repoRoot, base) {
  const verified = runGit(
    repoRoot,
    ["rev-parse", "--verify", "--quiet", `${base}^{commit}`],
    { allowFailure: true },
  );
  if (verified.status !== 0) {
    throw new Error(
      `Unknown or stale reference "${base}". Run "git fetch" (or "git fetch upstream") first and retry.`,
    );
  }
  const mergeBase = runGit(repoRoot, [
    "merge-base",
    base,
    "HEAD",
  ]).stdout.trim();
  if (!mergeBase) {
    throw new Error(
      `No common ancestor between HEAD and "${base}"; cannot compare feature-branch changes.`,
    );
  }

  const committed = parseNameStatus(
    runGit(repoRoot, [
      "diff",
      "--name-status",
      "-z",
      "-M",
      "--no-ext-diff",
      `${mergeBase}...HEAD`,
      "--",
    ]).stdout,
    "committed",
  );
  const staged = parseNameStatus(
    runGit(repoRoot, [
      "diff",
      "--cached",
      "--name-status",
      "-z",
      "-M",
      "--no-ext-diff",
      "HEAD",
      "--",
    ]).stdout,
    "staged",
  );
  const unstaged = parseNameStatus(
    runGit(repoRoot, [
      "diff",
      "--name-status",
      "-z",
      "-M",
      "--no-ext-diff",
      "--",
    ]).stdout,
    "unstaged",
  );
  const untracked = runGit(repoRoot, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
  ])
    .stdout.split("\0")
    .filter(Boolean)
    .map((filePath) => ({
      scope: "untracked",
      status: "??",
      path: filePath,
      oldPath: null,
    }));

  // A file with local work supersedes the committed entry for that path; keep
  // the working-tree scope so the same change is never double counted. A
  // committed rename's origin must survive, or mapping selection at buildPlan
  // loses the old-path alias.
  const workingPaths = new Set(
    [...staged, ...unstaged, ...untracked].map((entry) => entry.path),
  );
  const renameOriginsByPath = new Map();
  for (const entry of committed) {
    if (entry.oldPath && workingPaths.has(entry.path)) {
      renameOriginsByPath.set(entry.path, entry.oldPath);
    }
  }
  const branchCommitted = committed.filter(
    (entry) => !workingPaths.has(entry.path),
  );
  const withRenameOrigins = [...staged, ...unstaged, ...untracked].map(
    (entry) =>
      renameOriginsByPath.has(entry.path)
        ? { ...entry, oldPath: renameOriginsByPath.get(entry.path) }
        : entry,
  );
  const entries = [...branchCommitted, ...withRenameOrigins];
  return {
    base,
    resolvedBase: mergeBase,
    entries,
    groups: buildInventoryGroups(entries),
  };
}

const SCOPE_ORDER = { committed: 0, staged: 1, unstaged: 2, untracked: 3 };
const STATUS_WORDS = {
  A: "added",
  M: "modified",
  D: "deleted",
  R: "renamed",
  C: "copied",
  T: "type changed",
  U: "unmerged",
  X: "unknown",
  B: "broken",
};
const WORD_ORDER = {
  added: 0,
  modified: 1,
  deleted: 2,
  renamed: 3,
  copied: 4,
  "type changed": 5,
  unmerged: 6,
  unknown: 7,
  broken: 8,
};

function statusWord(scope, status) {
  if (scope === "untracked") return "untracked";
  const code = status[0] ?? "?";
  return STATUS_WORDS[code] ?? "changed";
}

function statusLabel(scope, status) {
  return scope === "untracked"
    ? "untracked"
    : `${scope} ${statusWord(scope, status)}`;
}

function inventoryEntryDisplay(entry) {
  if (entry.scope === "untracked") return `?? ${entry.path}`;
  if (entry.oldPath) {
    return `${entry.status} ${entry.oldPath} -> ${entry.path}`;
  }
  return `${entry.status} ${entry.path}`;
}

function buildInventoryGroups(entries) {
  const groupsByKey = new Map();
  for (const entry of entries) {
    const word = statusWord(entry.scope, entry.status);
    const key = `${entry.scope}:${word}`;
    let group = groupsByKey.get(key);
    if (!group) {
      group = {
        key,
        scope: entry.scope,
        statusWord: word,
        label:
          entry.scope === "untracked"
            ? "Untracked"
            : `${entry.scope[0].toUpperCase()}${entry.scope.slice(1)} ${word}`,
        entries: [],
      };
      groupsByKey.set(key, group);
    }
    group.entries.push({
      scope: entry.scope,
      status: entry.status,
      statusWord: word,
      statusLabel: statusLabel(entry.scope, entry.status),
      path: entry.path,
      oldPath: entry.oldPath,
      display: inventoryEntryDisplay(entry),
    });
  }
  const groups = [...groupsByKey.values()];
  for (const group of groups) {
    group.entries.sort(
      (left, right) =>
        compareStrings(
          left.oldPath ?? left.path,
          right.oldPath ?? right.path,
        ) ||
        compareStrings(left.path, right.path) ||
        compareStrings(left.status, right.status),
    );
  }
  groups.sort(
    (left, right) =>
      (SCOPE_ORDER[left.scope] ?? 99) - (SCOPE_ORDER[right.scope] ?? 99) ||
      (WORD_ORDER[left.statusWord] ?? 99) -
        (WORD_ORDER[right.statusWord] ?? 99) ||
      compareStrings(left.label, right.label),
  );
  return groups;
}

function aggregateChangedFiles(entries) {
  const filesByPath = new Map();
  for (const entry of entries) {
    let file = filesByPath.get(entry.path);
    if (!file) {
      file = { path: entry.path, oldPaths: [], changes: [] };
      filesByPath.set(entry.path, file);
    }
    if (entry.oldPath && !file.oldPaths.includes(entry.oldPath)) {
      file.oldPaths.push(entry.oldPath);
    }
    const exists = file.changes.some(
      (change) =>
        change.scope === entry.scope && change.status === entry.status,
    );
    if (!exists) {
      file.changes.push({ scope: entry.scope, status: entry.status });
    }
  }
  const files = [...filesByPath.values()];
  for (const file of files) {
    file.oldPaths.sort(compareStrings);
    file.changes.sort(
      (left, right) =>
        (SCOPE_ORDER[left.scope] ?? 99) - (SCOPE_ORDER[right.scope] ?? 99) ||
        compareStrings(left.status, right.status),
    );
    file.statusLabels = file.changes.map((change) =>
      statusLabel(change.scope, change.status),
    );
  }
  files.sort((left, right) => compareStrings(left.path, right.path));
  return files;
}

function relativeTestPath(runner, testPath, mappingId) {
  const relative =
    runner.packageDir === "."
      ? testPath
      : path.posix.relative(runner.packageDir, testPath);
  if (
    !relative ||
    relative === "." ||
    relative === ".." ||
    relative.startsWith("../") ||
    path.posix.isAbsolute(relative)
  ) {
    throw new Error(
      `Mapping "${mappingId}" selected test "${testPath}", which is outside runner "${runner.id}" package directory "${runner.packageDir}".`,
    );
  }
  return relative;
}

const NODE_GLOB_ESCAPES: Record<string, string> = {
  "*": "[*]",
  "?": "[?]",
  "[": "[[]",
  "]": "[]]",
  "(": "[(]",
  ")": "[)]",
};

function escapeTestPath(runner, relativePath) {
  if (runner.pathEscaping !== "node-glob") return relativePath;
  // node --test expands path arguments as glob patterns. Rewriting each
  // metacharacter as a single-character class keeps the argument a glob that
  // matches only the literal test file (e.g. "a[1].test.mjs" becomes
  // "a[[]1[]].test.mjs"), which shell quoting cannot do on its own.
  return relativePath.replaceAll(
    /[*?[\]()]/gu,
    (character) => NODE_GLOB_ESCAPES[character],
  );
}

function testCommandArgsForMany(runner, relativePaths) {
  const escapedPaths = relativePaths.map((relativePath) =>
    escapeTestPath(runner, relativePath),
  );
  const args = [];
  for (const part of runner.command) {
    if (part === "{test}") {
      args.push(...escapedPaths);
    } else if (part.includes("{test}")) {
      for (const relativePath of escapedPaths) {
        args.push(part.replaceAll("{test}", relativePath));
      }
    } else {
      args.push(part);
    }
  }
  return args;
}

function runnerSupportsSelectiveBatching(runner) {
  if (runner.batch !== true) return false;
  const placeholderParts = runner.command.filter((part) =>
    part.includes("{test}"),
  );
  // Multiple files are only safe to append when the command has one explicit,
  // standalone test-path slot. Embedded or repeated placeholders fall back to
  // individual execution instead of guessing how to expand them.
  if (placeholderParts.length !== 1 || placeholderParts[0] !== "{test}") {
    return false;
  }
  for (let index = 0; index < runner.command.length; index += 1) {
    const part = runner.command[index].toLowerCase();
    if (
      /^(?:--(?:experimental-)?test-isolation)=none$/u.test(part) ||
      (/^(?:--(?:experimental-)?test-isolation)$/u.test(part) &&
        runner.command[index + 1]?.toLowerCase() === "none")
    ) {
      // Node's no-isolation mode shares one process between files. Keep those
      // tests separate so their process-level state cannot leak into a batch.
      return false;
    }
  }
  return true;
}

function batchCompatibilityKey(task, runner) {
  return JSON.stringify({
    runnerId: task.runnerId,
    packageDir: task.packageDir,
    command: runner.command,
    setupCommand: runner.setupCommand,
    prerequisiteKey: task.prerequisiteKey,
    resources: [...task.resources].sort(compareStrings),
    timeoutMs: task.timeoutMs,
    maxConcurrency: runner.maxConcurrency,
    pathEscaping: runner.pathEscaping,
  });
}

function buildExecutionTasks({ config, plan, timeoutOverrideMs = null }) {
  const tasks = [];
  const logNameTasks = [];
  const allTestTasks = [];
  const setupKeys = new Map();
  const taskTimeoutMs = (runner) =>
    timeoutOverrideMs ?? runner.timeoutMs ?? config.timeoutMs;

  for (const setup of plan.setups) {
    const runner = config.runners.get(setup.runnerId);
    const key = `setup:${setup.runnerId}`;
    setupKeys.set(setup.runnerId, key);
    const task = {
      key,
      kind: "setup",
      runnerId: setup.runnerId,
      packageDir: runner.packageDir,
      args: runner.setupCommand,
      commandDisplay: setup.command,
      resources: runner.resources,
      label: setup.label,
      testPath: null,
      testIndex: null,
      prerequisiteKey: null,
      mappings: [],
      sources: [],
      timeoutMs: taskTimeoutMs(runner),
      state: "pending",
      logFileAbs: null,
      logFile: null,
      detailsFileAbs: null,
      detailsFile: null,
    };
    tasks.push(task);
    logNameTasks.push(task);
  }

  const testTasks = plan.selectedTests.map((test, index) => {
    const runner = config.runners.get(test.runnerId);
    const relativePath = relativeTestPath(
      runner,
      test.path,
      test.mappings.join(", "),
    );
    const args = testCommandArgs(runner, relativePath);
    return {
      key: `test:${test.path}`,
      kind: "test",
      runnerId: test.runnerId,
      packageDir: runner.packageDir,
      relativePath,
      args,
      commandDisplay: test.command,
      resources: runner.resources,
      label: test.path,
      testPath: test.path,
      testIndex: index + 1,
      prerequisiteKey: setupKeys.get(test.runnerId) ?? null,
      mappings: test.mappings,
      sources: test.sources,
      timeoutMs: taskTimeoutMs(runner),
      state: "pending",
      logFileAbs: null,
      logFile: null,
      detailsFileAbs: null,
      detailsFile: null,
    };
  });

  const groupsByCompatibility = new Map();
  for (const task of testTasks) {
    const runner = config.runners.get(task.runnerId);
    if (!runnerSupportsSelectiveBatching(runner)) continue;
    const compatibilityKey = batchCompatibilityKey(task, runner);
    let group = groupsByCompatibility.get(compatibilityKey);
    if (!group) {
      group = { runner, testTasks: [] };
      groupsByCompatibility.set(compatibilityKey, group);
    }
    group.testTasks.push(task);
  }

  let batchNumber = 0;
  for (const task of testTasks) {
    allTestTasks.push(task);
    logNameTasks.push(task);
    const runner = config.runners.get(task.runnerId);
    const group = runnerSupportsSelectiveBatching(runner)
      ? groupsByCompatibility.get(batchCompatibilityKey(task, runner))
      : null;
    if (!group || group.testTasks.length < 2) {
      tasks.push(task);
      continue;
    }
    if (!group.batch) {
      batchNumber += 1;
      const orderedMembers = [...group.testTasks].sort((left, right) =>
        compareStrings(left.testPath, right.testPath),
      );
      const batch = {
        key: `batch:${task.runnerId}:${batchNumber}`,
        kind: "batch",
        runnerId: task.runnerId,
        packageDir: runner.packageDir,
        relativePaths: orderedMembers.map((member) => member.relativePath),
        args: [],
        commandDisplay: "",
        resources: runner.resources,
        label: `${task.runnerId} batch ${batchNumber}`,
        testPath: null,
        testIndex: null,
        prerequisiteKey: setupKeys.get(task.runnerId) ?? null,
        mappings: [],
        sources: [],
        testTasks: orderedMembers,
        timeoutMs: taskTimeoutMs(runner),
        state: "pending",
        logFileAbs: null,
        logFile: null,
        detailsFileAbs: null,
        detailsFile: null,
      };
      batch.args = testCommandArgsForMany(runner, batch.relativePaths);
      batch.commandDisplay = displayPnpmExec(batch.packageDir, batch.args);
      batch.label = `${batch.runnerId} batch (${batch.testTasks.length} test files)`;
      group.batch = batch;
      tasks.push(batch);
      logNameTasks.push(batch);
    }
  }

  return { tasks, logNameTasks, allTestTasks };
}

function testCommandArgs(runner, relativePath) {
  return testCommandArgsForMany(runner, [relativePath]);
}

function formatCommandPart(part) {
  if (/^[A-Za-z0-9_./:=@+-]+$/u.test(part)) return part;
  return JSON.stringify(part);
}

function displayPnpmExec(packageDir, args) {
  return ["pnpm", "--dir", packageDir, "exec", "--", ...args]
    .map(formatCommandPart)
    .join(" ");
}

function summarizeTestsForDecision(decision) {
  const testsByPath = new Map();
  for (const mapping of decision.mappings) {
    for (const testPath of mapping.tests) {
      let test = testsByPath.get(testPath);
      if (!test) {
        test = {
          path: testPath,
          runnerId: mapping.runnerId,
          mappingIds: new Set(),
        };
        testsByPath.set(testPath, test);
      }
      test.mappingIds.add(mapping.mappingId);
    }
  }
  return [...testsByPath.values()]
    .map((test) => ({
      path: test.path,
      runnerId: test.runnerId,
      mappingIds: [...test.mappingIds].sort(compareStrings),
    }))
    .sort((left, right) => compareStrings(left.path, right.path));
}

function buildPlan({ config, inventoryEntries, inventoryGroups, repoFiles }) {
  const repoFileSet = new Set(repoFiles);
  const patternMatchCache = new Map();
  const matchRepositoryFiles = (pattern) => {
    let matches = patternMatchCache.get(pattern);
    if (!matches) {
      matches = repoFiles.filter((filePath) => matchesGlob(filePath, pattern));
      patternMatchCache.set(pattern, matches);
    }
    return matches;
  };
  const changedFiles = aggregateChangedFiles(inventoryEntries);
  const decisions = [];
  const matchedTestsBySource = [];
  const unmappedFiles = [];
  const blockingUnmappedFiles = [];
  const excludedFiles = [];
  const selectedTestsByPath = new Map();

  for (const changedFile of changedFiles) {
    const baseDecision = {
      path: changedFile.path,
      oldPaths: changedFile.oldPaths,
      changes: changedFile.changes,
      statusLabels: changedFile.statusLabels,
    };

    const sourceCandidates = [changedFile.path, ...changedFile.oldPaths];
    const retainedSourceCandidates = sourceCandidates.filter(
      (sourcePath) =>
        !config.excluded.some((rule) => matchesGlob(sourcePath, rule.pattern)),
    );
    if (retainedSourceCandidates.length === 0) {
      const excludedBy = config.excluded.filter((rule) =>
        sourceCandidates.some((sourcePath) =>
          matchesGlob(sourcePath, rule.pattern),
        ),
      );
      const reasons = [...new Set(excludedBy.map((rule) => rule.reason))];
      const patterns = [...new Set(excludedBy.map((rule) => rule.pattern))];
      const reason = reasons.join("; ");
      decisions.push({
        ...baseDecision,
        disposition: "excluded",
        reason,
        excludedBy,
        mappings: [],
        tests: [],
      });
      excludedFiles.push({
        path: changedFile.path,
        oldPaths: changedFile.oldPaths,
        statusLabels: changedFile.statusLabels,
        reason,
        patterns,
      });
      continue;
    }

    const mappings = [];
    for (const mapping of config.mappings) {
      const runner = config.runners.get(mapping.runnerId);
      const matchedSources = retainedSourceCandidates.filter(
        (sourcePath) =>
          matchesGlob(sourcePath, mapping.source) &&
          !mapping.excludeSources.some((excludedPattern) =>
            matchesGlob(sourcePath, excludedPattern),
          ),
      );
      if (matchedSources.length === 0) continue;

      const tests = new Set();
      for (const sourcePath of matchedSources) {
        for (const template of mapping.tests) {
          const expanded = expandTemplate(template, sourcePath);
          const matches = hasGlobMagic(expanded)
            ? matchRepositoryFiles(expanded)
            : repoFileSet.has(expanded)
              ? [expanded]
              : [];
          for (const testPath of matches) {
            relativeTestPath(runner, testPath, mapping.id);
            tests.add(testPath);
          }
        }
      }
      const sortedTests = [...tests].sort(compareStrings);
      mappings.push({
        mappingId: mapping.id,
        runnerId: mapping.runnerId,
        sourcePattern: mapping.source,
        matchedSources,
        tests: sortedTests,
      });

      for (const testPath of sortedTests) {
        let selected = selectedTestsByPath.get(testPath);
        if (!selected) {
          selected = {
            path: testPath,
            runnerId: mapping.runnerId,
            packageDir: runner.packageDir,
            runner,
            mappings: new Set(),
            sources: new Set(),
          };
          selectedTestsByPath.set(testPath, selected);
        } else if (selected.runnerId !== mapping.runnerId) {
          throw new Error(
            `Test file "${testPath}" is selected through runner "${mapping.runnerId}" by mapping "${mapping.id}" and through runner "${selected.runnerId}" by another mapping; one test file can only use one runner.`,
          );
        }
        selected.mappings.add(mapping.id);
        selected.sources.add(changedFile.path);
      }
    }

    const tests = [
      ...new Set(mappings.flatMap((mapping) => mapping.tests)),
    ].sort(compareStrings);
    if (tests.length > 0) {
      const decision = {
        ...baseDecision,
        disposition: "mapped",
        reason: null,
        mappings,
        tests,
      };
      decisions.push(decision);
      matchedTestsBySource.push({
        path: changedFile.path,
        oldPaths: changedFile.oldPaths,
        tests: summarizeTestsForDecision(decision),
      });
    } else {
      let reason;
      if (mappings.length > 0) {
        const ids = mappings
          .map((mapping) => `"${mapping.mappingId}"`)
          .join(", ");
        reason = `Matched mapping${mappings.length === 1 ? "" : "s"} ${ids}, but no configured test pattern resolved to an existing test file.`;
      } else {
        reason = "No configured source mapping matched this path.";
      }
      decisions.push({
        ...baseDecision,
        disposition: "unmapped",
        reason,
        mappings,
        tests: [],
      });
      const unmapped = {
        path: changedFile.path,
        oldPaths: changedFile.oldPaths,
        statusLabels: changedFile.statusLabels,
        reason,
      };
      unmappedFiles.push(unmapped);
      if (repoFileSet.has(changedFile.path)) {
        blockingUnmappedFiles.push(unmapped);
      }
    }
  }

  const selectedTests = [...selectedTestsByPath.values()]
    .sort((left, right) => compareStrings(left.path, right.path))
    .map((selected) => {
      const runner = selected.runner;
      const relativePath = relativeTestPath(
        runner,
        selected.path,
        [...selected.mappings].join(", "),
      );
      const args = testCommandArgs(runner, relativePath);
      return {
        path: selected.path,
        runnerId: selected.runnerId,
        packageDir: selected.packageDir,
        relativePath,
        mappings: [...selected.mappings].sort(compareStrings),
        sources: [...selected.sources].sort(compareStrings),
        command: displayPnpmExec(selected.packageDir, args),
      };
    });

  const usedRunners = new Map();
  for (const selected of selectedTestsByPath.values()) {
    usedRunners.set(selected.runnerId, selected.runner);
  }
  const setups = [...usedRunners.values()]
    .filter((runner) => (runner.setupCommand?.length ?? 0) > 0)
    .sort((left, right) => compareStrings(left.id, right.id))
    .map((runner) => ({
      runnerId: runner.id,
      packageDir: runner.packageDir,
      label: runner.setupLabel,
      command: displayPnpmExec(runner.packageDir, runner.setupCommand),
      resources: runner.resources,
    }));

  return {
    inventoryGroups,
    totalChangedFiles: changedFiles.length,
    totalInventoryEntries: inventoryEntries.length,
    mappedFiles: decisions.filter(
      (decision) => decision.disposition === "mapped",
    ).length,
    decisions,
    matchedTestsBySource,
    selectedTests,
    unmappedFiles,
    blockingUnmappedFiles,
    excludedFiles,
    setups,
    unmappedPolicy: config.unmappedPolicy,
  };
}

function concurrencyDisplay(concurrency, concurrencyMode = null) {
  return concurrencyMode === AUTO_CONCURRENCY
    ? `${concurrency} (${AUTO_CONCURRENCY})`
    : String(concurrency);
}

function configuredRunnerConcurrencyLimits(config) {
  return Object.fromEntries(
    [...config.runners.values()]
      .filter((runner) => runner.maxConcurrency !== null)
      .sort((left, right) => compareStrings(left.id, right.id))
      .map((runner) => [runner.id, runner.maxConcurrency]),
  );
}

function formatRunnerConcurrencyLimits(limits) {
  const entries = Object.entries(limits ?? {}).sort(([left], [right]) =>
    compareStrings(left, right),
  );
  if (entries.length === 0) return null;
  return entries.map(([runnerId, limit]) => `${runnerId}=${limit}`).join(", ");
}

function printPlan({
  repoRoot,
  base,
  configPath,
  concurrency,
  concurrencyMode = null,
  runnerConcurrencyLimits = {},
  tempDirAbs,
  runDirAbs,
  plan,
}) {
  console.log("VeoLMS Changed-File Test Runner");
  console.log(`Repository: ${repoRoot}`);
  console.log(`Base: ${base}`);
  console.log(`Config: ${displayPath(repoRoot, configPath)}`);
  console.log(`Temp directory: ${displayPath(repoRoot, tempDirAbs)}`);
  console.log(`Run directory: ${displayPath(repoRoot, runDirAbs)}`);
  console.log(
    `Concurrency: ${concurrencyDisplay(concurrency, concurrencyMode)}`,
  );
  const runnerLimitsText = formatRunnerConcurrencyLimits(
    runnerConcurrencyLimits,
  );
  if (runnerLimitsText) {
    console.log(`Runner concurrency limits: ${runnerLimitsText}`);
  }
  console.log("");
  console.log("========== CHANGED FILE INVENTORY ==========");
  console.log(
    `Total changed files: ${plan.totalChangedFiles} (Git change entries: ${plan.totalInventoryEntries})`,
  );
  if (plan.inventoryGroups.length === 0) {
    console.log("No changed files.");
  } else {
    for (const group of plan.inventoryGroups) {
      console.log(`${group.label} (${group.entries.length}):`);
      for (const entry of group.entries) {
        console.log(`  ${entry.display}`);
      }
    }
  }
  console.log("");
  console.log("========== EXECUTION PLAN ==========");
  console.log(
    `Matched tests per changed source file (${plan.matchedTestsBySource.length}):`,
  );
  if (plan.matchedTestsBySource.length === 0) {
    console.log("  (none)");
  } else {
    for (const item of plan.matchedTestsBySource) {
      console.log(`  ${item.path}:`);
      for (const test of item.tests) {
        console.log(
          `    -> ${test.path} [${test.mappingIds.join(", ")}; runner ${test.runnerId}]`,
        );
      }
    }
  }
  console.log("");
  console.log(`Unique selected test files (${plan.selectedTests.length}):`);
  if (plan.selectedTests.length === 0) {
    console.log("  (none)");
  } else {
    plan.selectedTests.forEach((test, index) => {
      console.log(`  ${index + 1}. ${test.path} [runner ${test.runnerId}]`);
      console.log(`     command: ${test.command}`);
      console.log(`     triggered by: ${test.sources.join(", ")}`);
    });
  }
  console.log("");
  if (plan.setups.length > 0) {
    console.log(
      `Setup commands (run once before runner tests) (${plan.setups.length}):`,
    );
    for (const setup of plan.setups) {
      console.log(`  ${setup.runnerId}: ${setup.label}`);
      console.log(`    command: ${setup.command}`);
      if (setup.resources.length > 0) {
        console.log(`    resources: ${setup.resources.join(", ")}`);
      }
    }
    console.log("");
  }
  console.log(`Unmapped changed files (${plan.unmappedFiles.length}):`);
  if (plan.unmappedFiles.length === 0) {
    console.log("  (none)");
  } else {
    for (const unmapped of plan.unmappedFiles) {
      console.log(`  ${unmapped.path} — ${unmapped.reason}`);
    }
  }
  console.log("");
  console.log(
    `Intentionally excluded changed files (${plan.excludedFiles.length}):`,
  );
  if (plan.excludedFiles.length === 0) {
    console.log("  (none)");
  } else {
    for (const excluded of plan.excludedFiles) {
      console.log(
        `  ${excluded.path} — ${excluded.reason} (rule: ${excluded.patterns.join(", ")})`,
      );
    }
  }
  console.log("");
  console.log(
    `Concurrency: ${concurrencyDisplay(concurrency, concurrencyMode)}`,
  );
  if (runnerLimitsText) {
    console.log(`Runner concurrency limits: ${runnerLimitsText}`);
  }
  console.log("");
}

function sanitizeLogSlug(value) {
  const cleaned = String(value)
    .replaceAll(/[^A-Za-z0-9._-]+/gu, "_")
    .replace(/^_+|_+$/gu, "")
    .slice(0, 100);
  return cleaned || "task";
}

function stripAnsi(text) {
  // Remove ANSI escape sequences (colours, cursor movement) for summaries.
  // Scan linearly instead of with a backtracking regex: an input full of
  // unterminated ESC ] sequences would otherwise take quadratic time before
  // the length cap is applied.
  if (!text.includes("\u001B")) return text;
  let output = "";
  let index = 0;
  let oscTerminatorExhausted = false;
  while (index < text.length) {
    const escapeIndex = text.indexOf("\u001B", index);
    if (escapeIndex === -1) {
      output += text.slice(index);
      break;
    }
    output += text.slice(index, escapeIndex);
    const introducer = text[escapeIndex + 1];
    if (introducer === "[") {
      let cursor = escapeIndex + 2;
      while (cursor < text.length) {
        const code = text.charCodeAt(cursor);
        if (!(
          (code >= 0x30 && code <= 0x39) ||
          code === 0x3b ||
          code === 0x3f
        )) {
          break;
        }
        cursor += 1;
      }
      while (cursor < text.length) {
        const code = text.charCodeAt(cursor);
        if (code < 0x20 || code > 0x2f) break;
        cursor += 1;
      }
      const finalCode = text.charCodeAt(cursor);
      if (finalCode >= 0x40 && finalCode <= 0x7e) {
        index = cursor + 1;
        continue;
      }
      output += "\u001B";
      index = escapeIndex + 1;
      continue;
    }
    if (introducer === "]") {
      if (oscTerminatorExhausted) {
        // An earlier unterminated OSC proved no BEL or ST remains anywhere
        // later, so this introducer cannot start a complete OSC either.
        output += "\u001B";
        index = escapeIndex + 1;
        continue;
      }
      let cursor = escapeIndex + 2;
      let terminated = false;
      while (cursor < text.length) {
        if (text[cursor] === "\u0007") {
          cursor += 1;
          terminated = true;
          break;
        }
        if (text[cursor] === "\u001B" && text[cursor + 1] === "\\") {
          cursor += 2;
          terminated = true;
          break;
        }
        cursor += 1;
      }
      if (terminated) {
        index = cursor;
        continue;
      }
      // No BEL or ST exists anywhere later, so no later OSC can be
      // terminated either. Preserve this ESC ] and keep scanning so valid
      // CSI sequences later in the text are still removed.
      oscTerminatorExhausted = true;
      output += "\u001B";
      index = escapeIndex + 1;
      continue;
    }
    output += "\u001B";
    index = escapeIndex + 1;
  }
  return output;
}

function firstLine(value) {
  return String(value ?? "")
    .replace(/[\r\n]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

function tailText(buffer, maxBytes = MAX_TAIL_BYTES) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return "";
  const start = Math.max(0, buffer.length - maxBytes);
  return buffer.subarray(start).toString("utf8");
}

function sanitizeParseText(bufferOrString) {
  const text = stripAnsi(
    Buffer.isBuffer(bufferOrString)
      ? bufferOrString.toString("utf8")
      : String(bufferOrString ?? ""),
  );
  return text.slice(-MAX_PARSE_CHARS);
}

function parseLocation(locationText) {
  // Accepts "path:line:column" or "file:///abs/path:line:column". The scheme
  // is preserved so normalizeFailurePath can strip it correctly (keeping the
  // absolute-path root); callers that need a plain repo-relative path run the
  // result through normalizeFailurePath.
  const trimmed = String(locationText ?? "").trim();
  const match = trimmed.match(/^(.*):(\d+):(\d+)$/u);
  if (!match) return null;
  return {
    file: match[1],
    line: Number(match[2]),
    column: Number(match[3]),
  };
}

function normalizeFailurePath(value, repoRoot) {
  if (typeof value !== "string" || value.trim() === "") return value;
  let file = value.trim().replaceAll("\\", "/");
  // file:///abs and file://localhost/abs both start the real path after the
  // scheme. Strip the scheme but keep the leading slash, which is part of an
  // absolute path (a Windows file URL keeps its drive letter).
  file = file.replace(/^file:\/\/(?:localhost)?/u, "");
  // file:///C:/... arrives as /C:/...; normalise to C:/...
  const windowsForward = file.match(/^\/([A-Za-z]:)(\/.*)$/u);
  if (windowsForward) file = `${windowsForward[1]}${windowsForward[2]}`;
  const isWindowsDrive = /^[A-Za-z]:/u.test(file);
  if (!isWindowsDrive && !file.startsWith("/")) {
    // Already repository-relative (or just a file name).
    return file;
  }
  const root = String(repoRoot ?? "").replaceAll("\\", "/");
  const driveOf = (value_) => {
    const match = value_.match(/^([A-Za-z]):/u);
    return match ? match[1].toUpperCase() : null;
  };
  const fileDrive = driveOf(file);
  const rootDrive = driveOf(root);
  // When both sides are Windows paths they must be on the same drive before
  // the file can be repository-relative; different drives are outside the
  // repository and keep their absolute form.
  if (fileDrive || rootDrive) {
    if (fileDrive !== rootDrive) return file;
  }
  const stripDrive = (value_) =>
    value_.replace(/^[A-Za-z]:/u, "").replace(/^\/+/, "");
  const rootBase = stripDrive(root);
  const fileBase = stripDrive(file);
  const relative = path.posix.relative(rootBase || "/", fileBase || "/");
  if (
    relative &&
    !relative.startsWith("..") &&
    !path.posix.isAbsolute(relative)
  ) {
    return relative;
  }
  // Outside the repository: keep the normalized absolute path, never invent a
  // repository-relative path for it.
  return file;
}

function normalizeFailuresToRepo(failures, repoRoot) {
  if (!repoRoot) return failures;
  return failures.map((failure) => ({
    ...failure,
    file: normalizeFailurePath(failure.file, repoRoot),
  }));
}

function parseStackFrame(frame) {
  const trimmed = String(frame ?? "").trim();
  // "at Foo (file:///path/file.ts:12:3)" — capture the path inside parens.
  // The scheme is kept; normalizeFailurePath strips it later so the absolute
  // root (leading slash / Windows drive) is not lost.
  const parenMatch = trimmed.match(/^at .*\((.+?):(\d+):(\d+)\)$/u);
  if (parenMatch) {
    return {
      file: parenMatch[1],
      line: Number(parenMatch[2]),
      column: Number(parenMatch[3]),
    };
  }
  // Plain "at path/file.ts:12:3" frame.
  const bareMatch = trimmed.match(/^at (.+?):(\d+):(\d+)$/u);
  if (bareMatch) {
    return {
      file: bareMatch[1],
      line: Number(bareMatch[2]),
      column: Number(bareMatch[3]),
    };
  }
  return null;
}

function collapseFile(target, location) {
  if (location) {
    return {
      file: location.file || target,
      line: location.line ?? null,
      column: location.column ?? null,
    };
  }
  return { file: target, line: null, column: null };
}

function countWord(word) {
  if (word === "pass") return "passed";
  if (word === "fail") return "failed";
  return word;
}

function analyzeNodeSpec(lines) {
  const counts = {
    tests: null,
    passed: null,
    failed: null,
    skipped: null,
    cancelled: null,
  };
  for (const line of lines) {
    const match = line.match(
      /^\u2139 (tests|pass|fail|skipped|cancelled|todo)\s+(\d+)\s*$/u,
    );
    if (!match) continue;
    counts[countWord(match[1])] = Number(match[2]);
  }
  const headerIndex = lines.findIndex((line) =>
    /^\u2716 failing tests:\s*$/u.test(line),
  );
  const failures = [];
  if (headerIndex !== -1) {
    let index = headerIndex + 1;
    while (index < lines.length) {
      const locationLine = lines[index];
      const locationMatch = locationLine
        .trim()
        .match(/^test at (.+?):(\d+):(\d+)$/u);
      if (!locationMatch) {
        index += 1;
        continue;
      }
      const target = locationMatch[1];
      const location = {
        file: target,
        line: Number(locationMatch[2]),
        column: Number(locationMatch[3]),
      };
      index += 1;
      // The failing test title normally follows, prefixed with ✖.
      const titleLine = lines[index] ?? "";
      const titleMatch = titleLine
        .trim()
        .match(/^\u2716 (.+?)(?:\s+\(\d+(?:\.\d+)?ms\))?$/u);
      const name = titleMatch ? titleMatch[1].trim() : null;
      if (titleMatch) index += 1;
      const messageLines = [];
      const stack = [];
      const context = [];
      while (index < lines.length && !/^test at /u.test(lines[index].trim())) {
        const line = lines[index];
        const trimmed = line.trim();
        index += 1;
        if (!trimmed) continue;
        if (/^at /u.test(trimmed)) {
          stack.push(trimmed);
        } else if (messageLines.length === 0) {
          messageLines.push(trimmed);
        } else if (context.length < MAX_DETAIL_LINES) {
          context.push(trimmed);
        }
      }
      const message = messageLines.join(" ") || null;
      const stackFrame = parseStackFrame(stack[0] ?? "");
      failures.push({
        name: name ?? stackFrame?.file ?? "unknown test",
        message,
        ...collapseFile(target, location),
        stack: stack.slice(0, MAX_STACK_FRAMES),
        context: context,
      });
      if (failures.length >= MAX_REPORT_FAILURES) {
        break;
      }
    }
  }
  return {
    format: "node-spec",
    counts,
    failures,
    note: null,
  };
}

function analyzeTap(text, lines) {
  const counts = {
    tests: null,
    passed: null,
    failed: null,
    skipped: null,
    cancelled: null,
  };
  for (const line of lines) {
    const match = line.match(
      /^# (tests|pass|fail|skipped|cancelled|todo)\s+(\d+)\s*$/u,
    );
    if (!match) continue;
    counts[countWord(match[1])] = Number(match[2]);
  }
  const failures = [];
  let current = null;
  const blockLines = [];
  const flushBlock = () => {
    if (!current || current.kind !== "not-ok") return;
    const block = blockLines.join("\n");
    const nameMatch = block.match(/^(?:not ok \d+ - (.+)|not ok \d+ (.+))$/mu);
    const name = nameMatch
      ? (nameMatch[1] ?? nameMatch[2]).trim()
      : "unknown test";
    const locationMatch = block.match(/^\s*location:\s*['"](.+?)['"]\s*$/mu);
    const location = locationMatch ? parseLocation(locationMatch[1]) : null;
    const errorMatch = block.match(
      /^\s*error:\s*\|-\r?\n([\s\S]*?)(?=\n\s*[a-zA-Z][a-zA-Z]*:\s|\n\s*\.\.\.\s*$)/mu,
    );
    const message = errorMatch
      ? errorMatch[1]
          .split(/\r?\n/u)
          .map((entry) => entry.trim())
          .filter(Boolean)
          .join(" ")
      : null;
    const stackMatch = block.match(
      /^\s*stack:\s*\|-\r?\n([\s\S]*?)(?=\n\s*[a-zA-Z][a-zA-Z]*:\s|\n\s*\.\.\.\s*$)/mu,
    );
    const stack = stackMatch
      ? stackMatch[1]
          .split(/\r?\n/u)
          .map((entry) => entry.trim())
          .filter(Boolean)
          .slice(0, MAX_STACK_FRAMES)
      : [];
    const stackFrame = stack.length > 0 ? parseStackFrame(stack[0]) : null;
    const captured = collapseFile(name, location ?? stackFrame);
    failures.push({
      name,
      message,
      ...captured,
      stack,
      context: [],
    });
  };
  for (const line of lines) {
    if (/^not ok\s+\d+/u.test(line)) {
      flushBlock();
      blockLines.length = 0;
      current = { kind: "not-ok" };
    } else if (/^(ok\s+\d+|# .+|1\.\.\d+)/u.test(line)) {
      flushBlock();
      blockLines.length = 0;
      current = null;
      if (/^ok\s+\d+/u.test(line)) continue;
    }
    blockLines.push(line);
  }
  flushBlock();
  return {
    format: "node-tap",
    counts,
    failures: failures.slice(0, MAX_REPORT_FAILURES),
    note: null,
  };
}

function analyzeGeneric(text, lines) {
  const failures = [];
  const counts = {
    tests: null,
    passed: null,
    failed: null,
    skipped: null,
    cancelled: null,
  };
  // Some generic runners still print "N passed" / "M failed" summaries.
  for (const line of lines) {
    const passedMatch = line.match(/(\d+)\s+passed/u);
    const failedMatch = line.match(/(\d+)\s+failed/u);
    const skippedMatch = line.match(/(\d+)\s+skipped/u);
    if (passedMatch && counts.passed === null) {
      counts.passed = Number(passedMatch[1]);
      counts.tests = Number(passedMatch[1]);
    }
    if (failedMatch && counts.failed === null)
      counts.failed = Number(failedMatch[1]);
    if (skippedMatch && counts.skipped === null)
      counts.skipped = Number(skippedMatch[1]);
  }
  if (counts.passed !== null && counts.failed !== null) {
    counts.tests =
      (counts.passed ?? 0) + (counts.failed ?? 0) + (counts.skipped ?? 0);
  }
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!/(?:^|\s)(?:Error|AssertionError)\b[\s\S]*:/u.test(line)) {
      index += 1;
      continue;
    }
    const message = line.trim();
    const stack = [];
    const context = [];
    index += 1;
    while (
      index < lines.length &&
      lines[index].trim() !== "" &&
      stack.length < MAX_STACK_FRAMES
    ) {
      const entry = lines[index].trim();
      if (/^at /u.test(entry)) stack.push(entry);
      else if (context.length < MAX_DETAIL_LINES) context.push(entry);
      index += 1;
    }
    const stackFrame = stack.length > 0 ? parseStackFrame(stack[0]) : null;
    failures.push({
      name: message,
      message,
      ...collapseFile("unknown", stackFrame),
      stack,
      context,
    });
    if (failures.length >= MAX_REPORT_FAILURES) {
      break;
    }
  }
  return {
    format: failures.length > 0 ? "generic" : "none",
    counts,
    failures,
    note:
      failures.length === 0
        ? "No structured failure details could be parsed from the captured output."
        : null,
  };
}

function analyzeOutput(
  output,
  { runnerId, repoRoot }: { runnerId?: string; repoRoot?: string } = {},
) {
  const text = sanitizeParseText(output);
  const lines = text.split(/\r\n?|\n/u);
  const looksLikeTap =
    lines.some((line) =>
      /^# (tests|pass|fail|skipped|cancelled)\s+\d+\s*$/u.test(line),
    ) ||
    lines.some((line) => /^not ok\s+\d+/u.test(line)) ||
    /^TAP version 13\s*$/mu.test(text);
  const looksLikeSpec = lines.some((line) =>
    /^\u2139 (tests|pass|fail|skipped|cancelled)\s+\d+\s*$/u.test(line),
  );
  if (looksLikeTap) {
    const result = analyzeTap(text, lines);
    return {
      ...result,
      failures: normalizeFailuresToRepo(result.failures, repoRoot),
    };
  }
  if (looksLikeSpec) {
    const result = analyzeNodeSpec(lines);
    return {
      ...result,
      failures: normalizeFailuresToRepo(result.failures, repoRoot),
    };
  }
  const result = analyzeGeneric(text, lines);
  return {
    ...result,
    failures: normalizeFailuresToRepo(result.failures, repoRoot),
  };
}

function createStreamCapture(maxHead, maxTail) {
  const headParts = [];
  let headBytes = 0;
  const tailParts = [];
  let tailBytes = 0;
  let totalBytes = 0;

  const append = (chunk) => {
    if (!chunk || chunk.length === 0) return;
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (headBytes < maxHead) {
      const take = Math.min(maxHead - headBytes, buffer.length);
      headParts.push(buffer.subarray(0, take));
      headBytes += take;
    }
    tailParts.push(buffer);
    tailBytes += buffer.length;
    while (tailBytes > maxTail && tailParts.length > 0) {
      const first = tailParts[0];
      const excess = tailBytes - maxTail;
      if (first.length <= excess) {
        tailParts.shift();
        tailBytes -= first.length;
      } else {
        tailParts[0] = first.subarray(excess);
        tailBytes -= excess;
      }
    }
  };

  const materialize = () => {
    const head = Buffer.concat(headParts);
    const tail = Buffer.concat(tailParts);
    if (totalBytes <= maxTail) {
      return { buffer: tail, truncated: false, omittedBytes: 0, totalBytes };
    }
    if (totalBytes <= maxHead + maxTail) {
      const prefixLength = totalBytes - maxTail;
      return {
        buffer: Buffer.concat([head.subarray(0, prefixLength), tail]),
        truncated: false,
        omittedBytes: 0,
        totalBytes,
      };
    }
    const omittedBytes = totalBytes - headBytes - tailBytes;
    const marker = Buffer.from(
      `\n... [output truncated: ${omittedBytes} bytes omitted; showing first ${headBytes} and last ${tailBytes} bytes] ...\n`,
      "utf8",
    );
    return {
      buffer: Buffer.concat([head, marker, tail]),
      truncated: true,
      omittedBytes,
      totalBytes,
    };
  };

  return { append, materialize };
}

function createOutputCapture({
  maxHead = MAX_CAPTURE_HEAD_BYTES,
  maxTail = MAX_CAPTURE_TAIL_BYTES,
} = {}) {
  const stdout = createStreamCapture(maxHead, maxTail);
  const stderr = createStreamCapture(maxHead, maxTail);

  const append = (chunk, stream = "stdout") => {
    (stream === "stderr" ? stderr : stdout).append(chunk);
  };

  const materialize = () => {
    const out = stdout.materialize();
    const err = stderr.materialize();
    if (err.totalBytes === 0) {
      return {
        buffer: out.buffer,
        truncated: out.truncated,
        omittedBytes: out.omittedBytes,
        totalBytes: out.totalBytes,
      };
    }
    const parts = [out.buffer];
    if (out.totalBytes > 0) {
      parts.push(Buffer.from("\n--- STDERR ---\n", "utf8"));
    }
    parts.push(err.buffer);
    return {
      buffer: Buffer.concat(parts),
      truncated: out.truncated || err.truncated,
      omittedBytes: out.omittedBytes + err.omittedBytes,
      totalBytes: out.totalBytes + err.totalBytes,
    };
  };

  return { append, materialize };
}

async function writeFilesAtomic(entries) {
  const staged = [];
  const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    for (const [filePath, content] of entries) {
      const tempPath = `${filePath}.${suffix}.tmp`;
      await writeFile(tempPath, content, "utf8");
      staged.push({ filePath, tempPath });
    }
    for (const item of staged) {
      await rename(item.tempPath, item.filePath);
    }
  } catch (error) {
    for (const item of staged) {
      try {
        await unlink(item.tempPath);
      } catch {
        // Best effort cleanup.
      }
    }
    throw error;
  }
}

function lockFileName(resource) {
  const hash = createHash("sha256").update(resource).digest("hex").slice(0, 16);
  return `${hash}-${sanitizeLogSlug(resource)}.lock`;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function processIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function getProcessInstanceId(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (process.platform === "linux") {
    try {
      const statText = readFileSync(`/proc/${pid}/stat`, "utf8");
      const fields = statText.slice(statText.lastIndexOf(")") + 2).split(" ");
      const startTime = fields[19];
      if (!startTime) return null;
      let bootId = "";
      try {
        bootId = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
      } catch {
        // Fall back to the kernel start time alone.
      }
      return `${bootId}:${startTime}`;
    } catch {
      return null;
    }
  }
  if (process.platform === "darwin") {
    const result = spawnSync("ps", ["-p", String(pid), "-o", "lstart="], {
      encoding: "utf8",
      timeout: 2000,
      windowsHide: true,
    });
    const identity = result.status === 0 ? result.stdout.trim() : "";
    return identity ? `ps:${identity}` : null;
  }
  if (process.platform === "win32") {
    const result = spawnSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pid}"; if ($p) { $p.CreationDate.ToUniversalTime().ToString("o") }`,
      ],
      { encoding: "utf8", timeout: 5000, windowsHide: true },
    );
    const identity = result.status === 0 ? result.stdout.trim() : "";
    return identity ? `windows:${identity}` : null;
  }
  return null;
}

function isSameProcessInstance(info) {
  if (
    !info ||
    typeof info !== "object" ||
    typeof info.processInstanceId !== "string" ||
    info.processInstanceId === ""
  ) {
    // Legacy or unsupported-platform locks only carry PID/hostname metadata.
    return true;
  }
  const current = getProcessInstanceId(info.pid);
  if (current === null) return true;
  return current === info.processInstanceId;
}

async function readLockRaw(lockPath) {
  try {
    return await readFile(lockPath, "utf8");
  } catch {
    return null;
  }
}

async function lockIsStale(lockPath, raw) {
  let info = null;
  try {
    info = JSON.parse(raw);
  } catch {
    // Malformed lock files are stale after a short grace period.
  }
  if (info && typeof info === "object") {
    if (
      info.hostname === os.hostname() &&
      Number.isInteger(info.pid) &&
      !processIsAlive(info.pid)
    ) {
      return true;
    }
  }
  try {
    const metadata = await stat(lockPath);
    const age = Date.now() - metadata.mtimeMs;
    if (info && age > LOCK_STALE_MS) {
      const sameHostLive =
        info.hostname === os.hostname() &&
        processIsAlive(info.pid) &&
        isSameProcessInstance(info);
      if (!sameHostLive) return true;
    }
    if (!info && age > 60_000) return true;
  } catch {
    return false;
  }
  return false;
}

async function acquireReclaimGuard(lockPath) {
  // Exclude concurrent reclaimers with a guard directory whose owner record
  // has a unique file name. The guard directory is assembled first and then
  // published atomically with rename, so a live contender never observes an
  // empty guard and a live guard is non-empty (rename onto it fails and
  // rmdir cannot remove it). Takeover only unlinks the uniquely named owner
  // record it observed as stale, then removes the resulting empty directory;
  // neither step can delete a replacement guard or another contender's
  // claim. Dead owners are recovered this way without a fixed-path token
  // race.
  const guardDir = `${lockPath}.reclaim.guard`;
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const tmpDir = `${lockPath}.reclaim.tmp.${token}`;
  const ownerName = `owner-${token}`;
  try {
    await mkdir(tmpDir);
    await writeFile(
      path.join(tmpDir, ownerName),
      JSON.stringify({
        pid: process.pid,
        hostname: os.hostname(),
        processInstanceId: getProcessInstanceId(process.pid),
        createdAt: new Date().toISOString(),
      }),
      "utf8",
    );
    await rename(tmpDir, guardDir);
    return { guardDir, ownerPath: path.join(guardDir, ownerName) };
  } catch {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
  // The guard already exists. Take it over only when its sole owner record
  // belongs to a dead process (or vanished while we inspected it).
  try {
    const entries = await readdir(guardDir);
    if (entries.length === 0) {
      await rmdir(guardDir).catch(() => {});
    } else if (entries.length === 1) {
      const entryPath = path.join(guardDir, entries[0]);
      const raw = await readLockRaw(entryPath);
      if (raw === null || (await lockIsStale(entryPath, raw))) {
        await unlink(entryPath).catch(() => {});
        await rmdir(guardDir).catch(() => {});
      }
    }
  } catch {
    // Guard disappeared or could not be read; retry on the next poll.
  }
  return null;
}

async function releaseReclaimGuard(guard) {
  if (!guard) return;
  await unlink(guard.ownerPath).catch((error) => {
    if (error?.code !== "ENOENT") throw error;
  });
  await rmdir(guard.guardDir).catch((error) => {
    if (error?.code !== "ENOENT" && error?.code !== "ENOTEMPTY") throw error;
  });
}

async function releaseResourceLocks(lockDirAbs, resources, owner) {
  let firstError = null;
  for (const resource of resources) {
    const lockPath = path.join(lockDirAbs, lockFileName(resource));
    try {
      const raw = await readLockRaw(lockPath);
      if (raw === null) continue;
      let info = null;
      try {
        info = JSON.parse(raw);
      } catch {
        // Ignore malformed lock data; it is not ours.
      }
      if (info?.owner === owner) {
        try {
          await unlink(lockPath);
        } catch (error) {
          if (error?.code !== "ENOENT") throw error;
        }
      }
    } catch (error) {
      firstError ??= error;
    }
  }
  if (firstError) throw firstError;
}

async function acquireResourceLocks(
  lockDirAbs,
  resources,
  owner,
  isCancelled,
  acquisitionTimeoutMs = null,
) {
  const acquired = [];
  const deadline =
    Number.isInteger(acquisitionTimeoutMs) && acquisitionTimeoutMs > 0
      ? Date.now() + acquisitionTimeoutMs
      : null;
  for (const resource of [...resources].sort(compareStrings)) {
    const lockPath = path.join(lockDirAbs, lockFileName(resource));
    let locked = false;
    while (!locked) {
      if (isCancelled()) {
        await releaseResourceLocks(lockDirAbs, acquired, owner).catch(() => {});
        return null;
      }
      if (deadline !== null && Date.now() >= deadline) {
        await releaseResourceLocks(lockDirAbs, acquired, owner).catch(() => {});
        throw new Error(
          `Timed out after ${acquisitionTimeoutMs}ms waiting to acquire resource lock "${resource}". Another runner may still hold it; retry later or wait for it to be released.`,
        );
      }
      try {
        const handle = await open(lockPath, "wx");
        try {
          await handle.writeFile(
            JSON.stringify({
              resource,
              owner,
              pid: process.pid,
              hostname: os.hostname(),
              processInstanceId: getProcessInstanceId(process.pid),
              createdAt: new Date().toISOString(),
            }),
            "utf8",
          );
        } finally {
          await handle.close();
        }
        acquired.push(resource);
        locked = true;
      } catch (error) {
        if (error?.code !== "EEXIST") {
          await releaseResourceLocks(lockDirAbs, acquired, owner).catch(
            () => {},
          );
          throw error;
        }
        const raw = await readLockRaw(lockPath);
        if (raw === null) continue;
        if (await lockIsStale(lockPath, raw)) {
          // Reclaim a stale lock under an exclusive reclaim guard. While the
          // guard is held, the canonical lock can only disappear through this
          // process's own unlink (owners create it with open "wx" and cannot
          // replace an existing file, and other reclaimers are excluded), so
          // re-reading the canonical bytes and unlinking them cannot remove a
          // replacement live lock.
          const guard = await acquireReclaimGuard(lockPath);
          if (guard === null) {
            await delay(LOCK_POLL_MS);
            continue;
          }
          try {
            const currentRaw = await readLockRaw(lockPath);
            if (currentRaw === null || currentRaw !== raw) continue;
            if (!(await lockIsStale(lockPath, currentRaw))) continue;
            await unlink(lockPath).catch((error) => {
              if (error?.code !== "ENOENT") throw error;
            });
          } finally {
            await releaseReclaimGuard(guard);
          }
          continue;
        }
        await delay(LOCK_POLL_MS);
      }
    }
  }
  return acquired;
}

function terminateChild(child, signal, { force = false } = {}) {
  if (!child?.pid) return false;
  if (process.platform === "win32") {
    // Respect the configured grace period when asked to: send a graceful
    // taskkill first (no /F) and let the caller force-kill after the grace
    // window. A forced kill uses taskkill /T /F and verifies it actually ran.
    if (force || signal === "SIGKILL") {
      let taskkillStatus = null;
      try {
        const killed = spawnSync(
          "taskkill",
          ["/pid", String(child.pid), "/T", "/F"],
          {
            stdio: "ignore",
            windowsHide: true,
          },
        );
        taskkillStatus = killed.status;
      } catch {
        // taskkill itself could not start; fall back below.
      }
      if (taskkillStatus === 0) return true;
      // taskkill failed (or could not start): fall back to signalling the
      // direct child. Returning false lets the caller know the tree may not
      // be fully gone.
      try {
        child.kill();
      } catch {
        // The child may have just exited.
      }
      return false;
    }
    try {
      child.kill(signal ?? "SIGTERM");
    } catch {
      // The child may have just exited.
    }
    return false;
  }
  let groupSignalled = false;
  try {
    process.kill(-child.pid, signal);
    groupSignalled = true;
  } catch {
    // Fall back to signalling the direct child below.
  }
  if (groupSignalled) return true;
  try {
    child.kill(signal);
  } catch {
    // The child may have just exited.
  }
  return false;
}

function requestTaskTermination(entry, signal, killGraceMs) {
  const child = entry.child;
  // Do not treat a set leader exit status as "terminated": the task is only
  // settled once its stdio streams close, and a descendant can keep the
  // output pipe open after the leader (pnpm) has exited. Keep signalling the
  // process group by pgid and escalate until the close event lands and the
  // task settles below.
  if (!child) return;
  if (!entry.terminationPromise) {
    entry.terminationPromise = new Promise((resolve) => {
      entry.resolveTermination = resolve;
    });
  }
  const settleTermination = () => {
    if (entry.resolveTermination) {
      entry.resolveTermination();
      entry.resolveTermination = null;
    }
  };
  if (process.platform === "win32") {
    terminateChild(child, signal, { force: true });
    if (killGraceMs > 0) {
      entry.forceTimer = setTimeout(
        () => {
          entry.forceTimer = null;
          if (entry.child) {
            terminateChild(entry.child, "SIGKILL", { force: true });
          }
          settleTermination();
        },
        Math.max(0, killGraceMs),
      );
    } else {
      settleTermination();
    }
    return;
  }
  terminateChild(child, signal, { force: false });
  if (!entry.forceTimer) {
    entry.forceTimer = setTimeout(
      () => {
        entry.forceTimer = null;
        if (entry.child) {
          // Escalate regardless of the leader's exit status: descendants may
          // still hold the streams open.
          terminateChild(entry.child, "SIGKILL", { force: true });
        }
        settleTermination();
      },
      Math.max(0, killGraceMs),
    );
  }
}

const WINDOWS_DIRECT_EXTENSIONS = new Set([".exe", ".com"]);
const WINDOWS_SHIM_EXTENSIONS = new Set([".cmd", ".bat"]);
const WINDOWS_CMD_UNSAFE_CHARS = /["%!^&|<>()\r\n\0]/u;

function directBinDirs(packageDirAbs, repoRootAbs) {
  const packageBin = path.resolve(packageDirAbs, "node_modules", ".bin");
  const rootBin = path.resolve(repoRootAbs, "node_modules", ".bin");
  return packageBin === rootBin ? [packageBin] : [packageBin, rootBin];
}

function isExecutableFile(filePath, platform) {
  try {
    const stats = statSync(filePath);
    if (!stats.isFile()) return false;
    if (platform === "win32") return true;
    return (stats.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

function isSupportedWindowsExecutable(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  return (
    extension === "" ||
    WINDOWS_DIRECT_EXTENSIONS.has(extension) ||
    WINDOWS_SHIM_EXTENSIONS.has(extension)
  );
}

function isWindowsShellScriptShim(filePath) {
  let descriptor;
  try {
    descriptor = openSync(filePath, "r");
    const header = Buffer.alloc(2);
    const bytesRead = readSync(descriptor, header, 0, header.length, 0);
    return (
      bytesRead === header.length && header[0] === 0x23 && header[1] === 0x21
    );
  } catch {
    return false;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function isRunnableWindowsExecutable(filePath) {
  if (!isSupportedWindowsExecutable(filePath)) return false;
  if (path.extname(filePath) !== "") return true;
  // pnpm and npm create extensionless POSIX shell shims beside .cmd/.bat
  // wrappers on Windows. Node cannot execute those shell scripts directly, so
  // skip them and let resolution prefer a runnable shim or fall back to pnpm.
  return !isWindowsShellScriptShim(filePath);
}

function windowsExecutableCandidates(executable, env) {
  if (path.extname(executable) !== "") return [executable];
  const candidates = [executable];
  const rawPathExt = env.PATHEXT ?? env.PathExt ?? ".COM;.EXE;.BAT;.CMD";
  for (const entry of String(rawPathExt).split(";")) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const extension = trimmed.startsWith(".") ? trimmed : `.${trimmed}`;
    const normalized = extension.toLowerCase();
    if (
      !WINDOWS_DIRECT_EXTENSIONS.has(normalized) &&
      !WINDOWS_SHIM_EXTENSIONS.has(normalized)
    ) {
      continue;
    }
    const candidate = `${executable}${extension}`;
    if (!candidates.includes(candidate)) candidates.push(candidate);
  }
  return candidates;
}

function resolveDirectExecutable(
  packageDirAbs,
  repoRootAbs,
  executable,
  { platform = process.platform, env = process.env } = {},
) {
  const packageDir = path.resolve(packageDirAbs);
  const repositoryRoot = path.resolve(repoRootAbs);
  const hasPathSeparator =
    executable.includes("/") ||
    executable.includes("\\") ||
    path.isAbsolute(executable);
  if (hasPathSeparator) {
    const candidate = path.resolve(packageDir, executable);
    if (!isExecutableFile(candidate, platform)) return null;
    if (platform === "win32" && !isRunnableWindowsExecutable(candidate)) {
      return null;
    }
    return candidate;
  }
  const candidates =
    platform === "win32"
      ? windowsExecutableCandidates(executable, env)
      : [executable];
  for (const binDir of directBinDirs(packageDir, repositoryRoot)) {
    for (const name of candidates) {
      const candidate = path.join(binDir, name);
      if (!isExecutableFile(candidate, platform)) continue;
      if (platform === "win32" && !isRunnableWindowsExecutable(candidate)) {
        continue;
      }
      return candidate;
    }
  }
  return null;
}

function buildDirectEnvironment(
  baseEnv,
  packageDirAbs,
  repoRootAbs,
  platform = process.platform,
) {
  const environment = { ...baseEnv };
  const pathKey =
    platform === "win32"
      ? (Object.keys(environment).find((key) => key.toLowerCase() === "path") ??
        "Path")
      : "PATH";
  const delimiter = platform === "win32" ? ";" : ":";
  const existing = environment[pathKey];
  const binDirs = directBinDirs(
    path.resolve(packageDirAbs),
    path.resolve(repoRootAbs),
  );
  environment[pathKey] =
    typeof existing === "string" && existing !== ""
      ? [...binDirs, existing].join(delimiter)
      : binDirs.join(delimiter);
  return environment;
}

function buildWindowsShimInvocation(shimPath, childArgs, env = process.env) {
  const parts = [shimPath, ...childArgs];
  if (parts.some((value) => WINDOWS_CMD_UNSAFE_CHARS.test(value))) {
    return null;
  }
  const commandLine = parts.map((value) => `"${value}"`).join(" ");
  return {
    command: env.ComSpec || env.COMSPEC || "cmd.exe",
    args: ["/d", "/s", "/c", `"${commandLine}"`],
  };
}

function spawnPnpm(packageDir, childArgs, options) {
  const pnpmArgs = ["--dir", packageDir, "exec", "--", ...childArgs];
  if (process.platform === "win32") {
    return spawn(
      process.env.ComSpec || "cmd.exe",
      ["/d", "/s", "/c", "pnpm", ...pnpmArgs],
      { ...options, detached: false, windowsHide: true },
    );
  }
  return spawn(PNPM_COMMAND, pnpmArgs, { ...options, detached: true });
}

function spawnTaskProcess(repoRoot, packageDir, childArgs, options) {
  const packageDirAbs = path.resolve(repoRoot, packageDir);
  const repositoryRootAbs = path.resolve(repoRoot);
  const baseEnv = options.env ?? process.env;
  const directExecutable = resolveDirectExecutable(
    packageDirAbs,
    repositoryRootAbs,
    childArgs[0],
    { env: baseEnv },
  );
  if (directExecutable !== null) {
    const executableArgs = childArgs.slice(1);
    const directOptions = {
      ...options,
      cwd: packageDirAbs,
      env: buildDirectEnvironment(baseEnv, packageDirAbs, repositoryRootAbs),
      shell: false,
    };
    if (process.platform === "win32") {
      const extension = path.extname(directExecutable).toLowerCase();
      if (WINDOWS_SHIM_EXTENSIONS.has(extension)) {
        const invocation = buildWindowsShimInvocation(
          directExecutable,
          executableArgs,
          baseEnv,
        );
        if (invocation !== null) {
          return spawn(invocation.command, invocation.args, {
            ...directOptions,
            detached: false,
            windowsHide: true,
            windowsVerbatimArguments: true,
          });
        }
      } else {
        return spawn(directExecutable, executableArgs, {
          ...directOptions,
          detached: false,
          windowsHide: true,
        });
      }
    } else {
      return spawn(directExecutable, executableArgs, {
        ...directOptions,
        detached: true,
      });
    }
  }
  // Commands that are not available in a package or repository node_modules
  // binary directory keep using pnpm so its resolution and error reporting
  // remain unchanged.
  return spawnPnpm(packageDir, childArgs, options);
}

async function executePlan({
  repoRoot,
  config,
  plan,
  concurrency,
  logsDirAbs,
  lockDirAbs,
  timeoutOverrideMs = null,
  killGraceMs = DEFAULT_KILL_GRACE_MS,
  lockAcquisitionTimeoutMs = DEFAULT_LOCK_ACQUISITION_TIMEOUT_MS,
  keepSuccessLogs = false,
  quiet = false,
  verbose = false,
  jsonMode = false,
}) {
  const { tasks, logNameTasks, allTestTasks } = buildExecutionTasks({
    config,
    plan,
    timeoutOverrideMs,
  });

  logNameTasks.forEach((task, index) => {
    const slug =
      task.kind === "setup"
        ? `setup-${task.runnerId}`
        : task.kind === "batch"
          ? `batch-${task.runnerId}`
          : task.testPath;
    const baseName = `${String(index + 1).padStart(3, "0")}-${sanitizeLogSlug(slug)}`;
    task.logFileAbs = path.join(logsDirAbs, `${baseName}.log`);
    task.logFile = displayPath(repoRoot, task.logFileAbs);
    task.detailsFileAbs = path.join(logsDirAbs, `${baseName}.json`);
    task.detailsFile = displayPath(repoRoot, task.detailsFileAbs);
  });

  if (tasks.length === 0) {
    return {
      setupResults: [],
      testResults: [],
      batchResults: [],
      interruptedSignal: null,
      testCount: plan.selectedTests.length,
      infrastructureErrors: [],
    };
  }

  const resultsByKey = new Map();
  const batchAttemptResults = [];
  const infrastructureErrors = [];
  const activeResources = new Map();
  const activeByRunner = new Map();
  const activeTasks = new Map();
  const ownerPrefix = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  let activeCount = 0;
  let interruptedSignal = null;
  let finished = false;
  let schedule = () => {};
  let maybeFinish = () => {};
  let resolveRun;
  const runPromise = new Promise((resolve) => {
    resolveRun = resolve;
  });
  const testCount = plan.selectedTests.length;

  const writeTaskLog = async (task, result, output) => {
    const raw = Buffer.isBuffer(output)
      ? output
      : Buffer.from(String(output ?? ""), "utf8");
    const header = [
      `Task: ${task.kind} ${task.label}`,
      `Runner: ${task.runnerId}`,
      task.testPath ? `Test file: ${task.testPath}` : null,
      task.kind === "batch"
        ? `Test files: ${task.testTasks.map((member) => member.testPath).join(", ")}`
        : null,
      task.testPath
        ? `Mappings: ${task.mappings.join(", ") || "(none)"}`
        : null,
      task.testPath
        ? `Triggered by: ${task.sources.join(", ") || "(none)"}`
        : null,
      `Command: ${task.commandDisplay}`,
      `Resources: ${task.resources.join(", ") || "(none)"}`,
      task.timeoutMs ? `Timeout: ${task.timeoutMs}ms` : null,
      `Status: ${result.status}`,
      `Exit code: ${result.exitCode ?? "none"}`,
      `Signal: ${result.signal ?? "none"}`,
      `Started: ${result.startedAt ?? "not started"}`,
      `Finished: ${result.finishedAt}`,
      `Duration: ${(result.durationMs / 1000).toFixed(2)}s`,
      result.outputTruncated
        ? `Output truncated: ${result.omittedBytes} bytes omitted`
        : null,
      result.error ? `Error: ${result.error}` : null,
      "",
      "========== OUTPUT ==========",
      "",
    ]
      .filter((line) => line !== null)
      .join("\n");
    await writeFile(
      task.logFileAbs,
      Buffer.concat([Buffer.from(header, "utf8"), raw]),
    );
  };

  const printTaskResult = (task, result) => {
    if (quiet || jsonMode) return;
    const icon =
      result.status === "passed"
        ? "✓"
        : result.status === "cancelled"
          ? "!"
          : "✗";
    const duration = `${(result.durationMs / 1000).toFixed(2)}s`;
    if (task.kind === "setup") {
      console.log(
        `${icon} [setup] ${task.label} (${task.runnerId}) — ${result.status} (${duration})`,
      );
    } else if (task.kind === "batch") {
      console.log(
        `${icon} [batch] ${task.runnerId}: ${task.testTasks.length} test files — ${result.status} (${duration})`,
      );
    } else {
      console.log(`${icon} ${task.testPath} — ${result.status} (${duration})`);
    }
    if (result.status !== "passed") {
      const failure = result.analysis?.failures?.[0] ?? null;
      if (failure?.message) {
        console.log(`  Error: ${firstLine(failure.message)}`);
        if (failure.file) {
          const where = failure.line
            ? `${failure.file}:${failure.line}${failure.column ? `:${failure.column}` : ""}`
            : failure.file;
          console.log(`  Location: ${where}`);
        }
        const more = Math.max(0, result.analysis.failures.length - 1);
        if (more > 0) console.log(`  ... and ${more} more failure(s)`);
      } else if (result.error) {
        console.log(`  Error: ${firstLine(result.error)}`);
      }
      if (result.detailsFile) console.log(`  Details: ${result.detailsFile}`);
      if (result.logFile) console.log(`  Log: ${result.logFile}`);
      if (result.logError) console.log(`  Warning: ${result.logError}`);
    }
  };

  const makeResult = (task, data) => {
    const finishedAtMs = data.finishedAtMs ?? Date.now();
    const startedAtMs = data.startedAtMs ?? null;
    const rawOutput = Buffer.isBuffer(data.output)
      ? data.output
      : Buffer.from(String(data.output ?? ""), "utf8");
    let analysis = null;
    let infrastructureError = data.infrastructureError ?? null;
    if (task.kind === "test" || task.kind === "batch") {
      try {
        analysis = analyzeOutput(rawOutput, {
          runnerId: task.runnerId,
          repoRoot,
        });
      } catch (error) {
        infrastructureError ??= `Failed to analyze output: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    return {
      key: task.key,
      kind: task.kind,
      runnerId: task.runnerId,
      label: task.label,
      testFile: task.testPath ?? null,
      testFiles:
        task.kind === "batch"
          ? task.testTasks.map((member) => member.testPath)
          : undefined,
      mappings: task.mappings,
      sources: task.sources,
      command: task.commandDisplay,
      resources: task.resources,
      status: data.status,
      exitCode: data.exitCode ?? null,
      signal: data.signal ?? null,
      timedOut: data.status === "timed_out",
      timeoutMs: task.timeoutMs ?? null,
      durationMs:
        startedAtMs === null ? 0 : Math.max(0, finishedAtMs - startedAtMs),
      startedAt:
        startedAtMs === null ? null : new Date(startedAtMs).toISOString(),
      finishedAt: new Date(finishedAtMs).toISOString(),
      error: data.error ?? null,
      logFile: null,
      detailsFile: null,
      logError: null,
      outputTail: null,
      outputTruncated: Boolean(data.outputTruncated),
      omittedBytes: data.omittedBytes ?? 0,
      totalOutputBytes: data.totalOutputBytes ?? rawOutput.length,
      analysis,
      infrastructureError,
    };
  };

  const persistTaskArtifacts = async (task, result, rawOutput) => {
    const retainOutput = keepSuccessLogs || result.status !== "passed";
    if (!retainOutput) return;
    try {
      await writeTaskLog(task, result, rawOutput);
      result.logFile = task.logFile;
      if (
        result.analysis &&
        (result.analysis.failures.length > 0 || result.analysis.counts)
      ) {
        await writeFile(
          task.detailsFileAbs,
          `${JSON.stringify(
            {
              task: {
                kind: task.kind,
                testFile: task.testPath,
                testFiles:
                  task.kind === "batch"
                    ? task.testTasks.map((member) => member.testPath)
                    : undefined,
                runnerId: task.runnerId,
                mappings: task.mappings,
                sources: task.sources,
                command: task.commandDisplay,
                resources: task.resources,
              },
              status: result.status,
              error: result.error,
              logFile: result.logFile,
              counts: result.analysis.counts,
              failures: result.analysis.failures,
              note: result.analysis.note,
            },
            null,
            2,
          )}\n`,
          "utf8",
        );
        result.detailsFile = task.detailsFile;
      }
    } catch (logError) {
      result.logError = `Failed to write task artifact "${task.logFile}": ${logError instanceof Error ? logError.message : String(logError)}`;
      result.outputTail = tailText(rawOutput);
    }
  };

  const makeMemberResult = (
    member: AnyRecord,
    batchResult: AnyRecord,
    overrides: AnyRecord = {},
  ) => {
    const status = overrides.status ?? batchResult.status;
    return {
      key: member.key,
      kind: "test",
      runnerId: member.runnerId,
      label: member.label,
      testFile: member.testPath,
      testFiles: undefined,
      mappings: member.mappings,
      sources: member.sources,
      command: member.commandDisplay,
      resources: member.resources,
      status,
      exitCode: overrides.exitCode ?? batchResult.exitCode,
      signal: batchResult.signal,
      timedOut: status === "timed_out",
      timeoutMs: member.timeoutMs ?? null,
      durationMs: overrides.durationMs ?? batchResult.durationMs,
      startedAt: batchResult.startedAt,
      finishedAt: batchResult.finishedAt,
      error:
        overrides.error ??
        (status === "timed_out"
          ? `Timed out in batch after ${member.timeoutMs}ms.`
          : batchResult.error),
      logFile: overrides.logFile ?? batchResult.logFile,
      detailsFile: null,
      logError: overrides.logError ?? batchResult.logError,
      outputTail: batchResult.outputTail,
      outputTruncated: batchResult.outputTruncated,
      omittedBytes: batchResult.omittedBytes,
      totalOutputBytes: batchResult.totalOutputBytes,
      analysis: overrides.analysis ?? null,
      infrastructureError:
        overrides.infrastructureError ?? batchResult.infrastructureError,
    };
  };

  const recordInfrastructureError = (task, message) => {
    infrastructureErrors.push({
      taskKey: task.key,
      runnerId: task.runnerId,
      error: message,
    });
  };

  const distributeBatchFailure = (task, result, message) => {
    for (const member of task.testTasks) {
      if (!resultsByKey.has(member.key)) {
        resultsByKey.set(
          member.key,
          makeMemberResult(member, result, {
            status: result.status,
            error: message ?? result.error,
          }),
        );
      }
      member.state = "done";
    }
  };

  const finalizeBatch = async (task, result, rawOutput) => {
    await persistTaskArtifacts(task, result, rawOutput);
    batchAttemptResults.push(result);
    if (result.status === "passed") {
      for (const member of task.testTasks) {
        resultsByKey.set(
          member.key,
          makeMemberResult(member, result, { status: "passed" }),
        );
        member.state = "done";
      }
      return;
    }
    // A batch failure or timeout is never silently discarded: the attempt is
    // preserved in batchAttemptResults and, per the configured batch policy,
    // drives the final exit code even when every member later passes alone.
    const isolatedRerun =
      task.testTasks.length > 1 &&
      ((result.status === "failed" && result.exitCode !== null) ||
        result.status === "timed_out");
    if (isolatedRerun) {
      if (result.status === "timed_out") {
        // Never start individual retries while the original batch process
        // tree may still be alive; the timeout path armed a force-kill tree,
        // so wait for it to complete and settle before re-scheduling members.
        const termination = task.entry?.terminationPromise;
        if (termination) {
          await Promise.race([
            termination,
            delay(result.timeoutMs ?? task.timeoutMs ?? 5000),
          ]);
        }
        await delay(50);
      }
      task.deferredRerun = true;
      for (const member of task.testTasks) {
        member.state = "pending";
      }
      tasks.push(...task.testTasks);
      return;
    }
    distributeBatchFailure(task, result, null);
  };

  const finalizeTask = async (task, data) => {
    task.state = "finalizing";
    let result = null;
    let batchRecorded = false;
    try {
      result = makeResult(task, data);
      const rawOutput = Buffer.isBuffer(data.output)
        ? data.output
        : Buffer.from(String(data.output ?? ""), "utf8");
      if (task.kind === "batch") {
        await finalizeBatch(task, result, rawOutput);
        batchRecorded = true;
      } else {
        await persistTaskArtifacts(task, result, rawOutput);
      }
    } catch (error) {
      const message = `Finalization failed: ${error instanceof Error ? error.message : String(error)}`;
      recordInfrastructureError(task, message);
      if (!result) {
        try {
          result = makeResult(task, {
            ...data,
            status: data.status ?? "failed",
            error: data.error ?? message,
            infrastructureError: message,
          });
        } catch {
          result = {
            key: task.key,
            kind: task.kind,
            runnerId: task.runnerId,
            label: task.label,
            testFile: task.testPath ?? null,
            testFiles:
              task.kind === "batch"
                ? task.testTasks.map((member) => member.testPath)
                : undefined,
            mappings: task.mappings,
            sources: task.sources,
            command: task.commandDisplay,
            resources: task.resources,
            status: data.status ?? "failed",
            exitCode: data.exitCode ?? null,
            signal: data.signal ?? null,
            timedOut: false,
            timeoutMs: task.timeoutMs ?? null,
            durationMs: 0,
            startedAt: null,
            finishedAt: new Date().toISOString(),
            error: data.error ?? message,
            logFile: null,
            detailsFile: null,
            logError: null,
            outputTail: null,
            outputTruncated: false,
            omittedBytes: 0,
            totalOutputBytes: 0,
            analysis: null,
            infrastructureError: message,
          };
        }
      }
      result.infrastructureError ??= message;
      if (task.kind === "batch") {
        if (!batchRecorded || !batchAttemptResults.includes(result)) {
          batchAttemptResults.push(result);
          batchRecorded = true;
        }
        if (!task.deferredRerun) {
          distributeBatchFailure(task, result, result.error ?? message);
        }
      }
    } finally {
      if (task.kind === "batch") {
        if (result && !batchRecorded) {
          batchAttemptResults.push(result);
        }
        if (
          !task.deferredRerun &&
          task.testTasks.some((member) => !resultsByKey.has(member.key))
        ) {
          distributeBatchFailure(
            task,
            result ?? {
              status: "failed",
              exitCode: null,
              signal: null,
              error: "Batch finalization failed.",
              durationMs: 0,
              startedAt: null,
              finishedAt: new Date().toISOString(),
              logFile: null,
              logError: null,
              outputTail: null,
              outputTruncated: false,
              omittedBytes: 0,
              totalOutputBytes: 0,
              infrastructureError: "Batch finalization failed.",
            },
            "Batch finalization failed.",
          );
        }
      } else {
        resultsByKey.set(task.key, result);
      }
      task.state = "done";
      if (result) printTaskResult(task, result);
      schedule();
      maybeFinish();
    }
  };

  const startTask = (task) => {
    const startedAtMs = Date.now();
    task.state = "running";
    activeCount += 1;
    activeByRunner.set(
      task.runnerId,
      (activeByRunner.get(task.runnerId) ?? 0) + 1,
    );
    for (const resource of task.resources) {
      activeResources.set(resource, task.key);
    }
    const owner = `${ownerPrefix}-${task.key}-${Math.random().toString(36).slice(2, 8)}`;
    const entry = {
      task,
      child: null,
      timeoutTimer: null,
      forceTimer: null,
      lockedResources: [],
      terminationPromise: null,
      resolveTermination: null,
    };
    task.entry = entry;
    activeTasks.set(task.key, entry);

    let settled = false;
    const finish = (data) => {
      if (settled) return;
      settled = true;
      if (entry.timeoutTimer) clearTimeout(entry.timeoutTimer);
      if (entry.forceTimer) clearTimeout(entry.forceTimer);
      // The child closed: force-kill anything left in the tree so retries
      // never overlap a still-active batch process, then settle waiters.
      if (entry.child) {
        terminateChild(entry.child, "SIGKILL", { force: true });
      }
      if (entry.resolveTermination) {
        entry.resolveTermination();
        entry.resolveTermination = null;
      }
      activeTasks.delete(task.key);
      for (const resource of task.resources) {
        if (activeResources.get(resource) === task.key) {
          activeResources.delete(resource);
        }
      }
      activeCount -= 1;
      const remainingForRunner = (activeByRunner.get(task.runnerId) ?? 1) - 1;
      if (remainingForRunner > 0) {
        activeByRunner.set(task.runnerId, remainingForRunner);
      } else {
        activeByRunner.delete(task.runnerId);
      }
      task.state = "finalizing";
      const capture = data.capture;
      const materialized = capture
        ? capture.materialize()
        : {
            buffer: Buffer.isBuffer(data.output)
              ? data.output
              : Buffer.from(String(data.output ?? ""), "utf8"),
            truncated: false,
            omittedBytes: 0,
            totalBytes: 0,
          };
      const payload = {
        ...data,
        startedAtMs,
        output: materialized.buffer,
        outputTruncated: materialized.truncated,
        omittedBytes: materialized.omittedBytes,
        totalOutputBytes: materialized.totalBytes,
      };
      void (async () => {
        try {
          try {
            await releaseResourceLocks(
              lockDirAbs,
              entry.lockedResources,
              owner,
            );
          } catch (error) {
            const message = `Failed to release resource lock: ${error instanceof Error ? error.message : String(error)}`;
            recordInfrastructureError(task, message);
            payload.infrastructureError ??= message;
          }
          await finalizeTask(task, payload);
        } catch (error) {
          const message = `Task finalization failed: ${error instanceof Error ? error.message : String(error)}`;
          recordInfrastructureError(task, message);
          if (!resultsByKey.has(task.key)) {
            const fallback = {
              key: task.key,
              kind: task.kind,
              runnerId: task.runnerId,
              label: task.label,
              testFile: task.testPath ?? null,
              testFiles:
                task.kind === "batch"
                  ? task.testTasks.map((member) => member.testPath)
                  : undefined,
              mappings: task.mappings,
              sources: task.sources,
              command: task.commandDisplay,
              resources: task.resources,
              status: payload.status ?? "failed",
              exitCode: payload.exitCode ?? null,
              signal: payload.signal ?? null,
              timedOut: payload.status === "timed_out",
              timeoutMs: task.timeoutMs ?? null,
              durationMs: 0,
              startedAt: null,
              finishedAt: new Date().toISOString(),
              error: payload.error ?? message,
              logFile: null,
              detailsFile: null,
              logError: null,
              outputTail: null,
              outputTruncated: false,
              omittedBytes: 0,
              totalOutputBytes: 0,
              analysis: null,
              infrastructureError: message,
            };
            resultsByKey.set(task.key, fallback);
            if (task.kind === "batch") {
              distributeBatchFailure(task, fallback, message);
            }
          }
          task.state = "done";
          schedule();
          maybeFinish();
        }
      })();
    };

    const launch = async () => {
      let locks = null;
      try {
        locks = await acquireResourceLocks(
          lockDirAbs,
          task.resources,
          owner,
          () => Boolean(task.cancelRequested) || interruptedSignal !== null,
          lockAcquisitionTimeoutMs,
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        const isLockTimeout =
          /Timed out after \d+ms waiting to acquire resource lock/u.test(
            message,
          );
        if (isLockTimeout) {
          recordInfrastructureError(task, message);
        }
        finish({
          status: "failed",
          exitCode: null,
          signal: null,
          error: message,
          infrastructureError: isLockTimeout ? message : null,
          output: "",
        });
        return;
      }
      if (locks === null) {
        finish({
          status: "cancelled",
          exitCode: null,
          signal: null,
          error: `Cancelled by ${interruptedSignal ?? "signal"}.`,
        });
        return;
      }
      entry.lockedResources = locks;
      if (interruptedSignal !== null || task.cancelRequested) {
        finish({
          status: "cancelled",
          exitCode: null,
          signal: null,
          error: `Cancelled by ${interruptedSignal ?? "signal"}.`,
        });
        return;
      }
      const capture = createOutputCapture();
      const child = spawnTaskProcess(repoRoot, task.packageDir, task.args, {
        cwd: repoRoot,
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
        shell: false,
      });
      entry.child = child;
      child.stdout.on("data", (chunk) => {
        capture.append(chunk, "stdout");
        if (verbose) process.stderr.write(chunk);
      });
      child.stderr.on("data", (chunk) => {
        capture.append(chunk, "stderr");
        if (verbose) process.stderr.write(chunk);
      });
      child.on("error", (error) => {
        const status = task.timedOut
          ? "timed_out"
          : task.cancelRequested || interruptedSignal !== null
            ? "cancelled"
            : "failed";
        finish({
          status,
          exitCode: null,
          signal: null,
          error: error.message,
          capture,
        });
      });
      child.on("close", (code, signal) => {
        const cancelled =
          Boolean(task.cancelRequested) || interruptedSignal !== null;
        let status;
        let error = null;
        if (task.timedOut) {
          status = "timed_out";
          error = `Timed out after ${task.timeoutMs}ms.`;
        } else if (cancelled) {
          status = "cancelled";
          error = `Cancelled by ${interruptedSignal ?? signal ?? "signal"}.`;
        } else if (code === 0) {
          status = "passed";
        } else {
          status = "failed";
          if (code !== null) {
            error = `Command exited with code ${code}${signal ? ` after signal ${signal}` : ""}.`;
          } else if (signal) {
            error = `Command terminated by signal ${signal}.`;
          } else {
            error = "Command failed.";
          }
        }
        finish({ status, exitCode: code, signal, error, capture });
      });
      if (Number.isFinite(task.timeoutMs) && task.timeoutMs > 0) {
        entry.timeoutTimer = setTimeout(() => {
          if (settled) return;
          task.timedOut = true;
          requestTaskTermination(entry, "SIGTERM", killGraceMs);
        }, task.timeoutMs);
      }
    };
    void launch();
  };

  schedule = () => {
    if (finished) return;
    if (interruptedSignal !== null) {
      for (const task of tasks) {
        if (task.state === "pending") {
          task.state = "finalizing";
          void finalizeTask(task, {
            status: "cancelled",
            exitCode: null,
            signal: null,
            error: `Cancelled by ${interruptedSignal}.`,
            startedAtMs: null,
            output: "",
          });
        }
      }
    } else {
      let resolvedBlocked = true;
      while (resolvedBlocked) {
        resolvedBlocked = false;
        for (const task of tasks) {
          if (task.state !== "pending" || !task.prerequisiteKey) continue;
          const setupResult = resultsByKey.get(task.prerequisiteKey);
          if (!setupResult || setupResult.status === "passed") continue;
          task.state = "finalizing";
          const cancelled = setupResult.status === "cancelled";
          void finalizeTask(task, {
            status: cancelled ? "cancelled" : "failed",
            exitCode: null,
            signal: null,
            error: cancelled
              ? `Cancelled: setup for runner "${task.runnerId}" was cancelled.`
              : `Not run: setup for runner "${task.runnerId}" failed.`,
            startedAtMs: null,
            output: "",
          });
          resolvedBlocked = true;
        }
      }
      const runnerHasCapacity = (task) => {
        const runner = config.runners.get(task.runnerId);
        if (!runner) return false;
        return (
          runner.maxConcurrency === null ||
          (activeByRunner.get(task.runnerId) ?? 0) < runner.maxConcurrency
        );
      };
      while (activeCount < concurrency) {
        const next = tasks.find(
          (task) =>
            task.state === "pending" &&
            (!task.prerequisiteKey ||
              resultsByKey.get(task.prerequisiteKey)?.status === "passed") &&
            runnerHasCapacity(task) &&
            task.resources.every((resource) => !activeResources.has(resource)),
        );
        if (!next) break;
        startTask(next);
      }
    }
    maybeFinish();
  };

  maybeFinish = () => {
    if (finished) return;
    if (
      tasks.every((task) => task.state === "done") &&
      allTestTasks.every((task) => resultsByKey.has(task.key))
    ) {
      finished = true;
      resolveRun();
    }
  };

  const handleSignal = (signal) => {
    if (interruptedSignal === null) {
      interruptedSignal = signal;
      for (const entry of activeTasks.values()) {
        entry.task.cancelRequested = true;
        requestTaskTermination(entry, "SIGTERM", killGraceMs);
      }
    } else {
      for (const entry of activeTasks.values()) {
        if (entry.forceTimer) {
          clearTimeout(entry.forceTimer);
          entry.forceTimer = null;
        }
        if (entry.child) {
          terminateChild(entry.child, "SIGKILL", { force: true });
        }
      }
    }
    schedule();
  };
  const onSigint = () => handleSignal("SIGINT");
  const onSigterm = () => handleSignal("SIGTERM");
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);

  try {
    schedule();
    await runPromise;
  } finally {
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
  }

  return {
    setupResults: tasks
      .filter((task) => task.kind === "setup")
      .map((task) => resultsByKey.get(task.key)),
    testResults: allTestTasks.map((task) => resultsByKey.get(task.key)),
    batchResults: batchAttemptResults,
    interruptedSignal,
    testCount,
    infrastructureErrors,
  };
}

function inlineCode(value) {
  const text = String(value);
  if (!text.includes("`")) return `\`${text}\``;
  return `\`\` ${text} \`\``;
}

function buildRunPlanDocument({
  repoRoot,
  base,
  configPath,
  concurrency,
  concurrencyMode = null,
  runnerConcurrencyLimits = {},
  tempDirAbs,
  runDirAbs,
  logsDirAbs,
  planJsonAbs,
  planMdAbs,
  startedAtMs,
  plan,
}) {
  return {
    run: {
      startedAt: new Date(startedAtMs).toISOString(),
      repository: repoRoot,
      base,
      configPath: displayPath(repoRoot, configPath),
      concurrency,
      concurrencyMode,
      runnerConcurrencyLimits,
      tempDir: displayPath(repoRoot, tempDirAbs),
      runDirectory: displayPath(repoRoot, runDirAbs),
      logsDirectory: displayPath(repoRoot, logsDirAbs),
      planJson: displayPath(repoRoot, planJsonAbs),
      planMarkdown: displayPath(repoRoot, planMdAbs),
    },
    inventory: {
      totalChangedFiles: plan.totalChangedFiles,
      totalEntries: plan.totalInventoryEntries,
      groups: plan.inventoryGroups,
    },
    mapping: {
      decisions: plan.decisions,
      matchedTestsBySource: plan.matchedTestsBySource,
      selectedTests: plan.selectedTests,
      unmappedFiles: plan.unmappedFiles,
      excludedFiles: plan.excludedFiles,
      setups: plan.setups,
    },
  };
}

function renderPlanSections(document) {
  const { run, inventory, mapping } = document;
  const lines = [];
  lines.push("## Changed file inventory");
  lines.push("");
  if (inventory.groups.length === 0) {
    lines.push("No changed files.");
  } else {
    for (const group of inventory.groups) {
      lines.push(`### ${group.label} (${group.entries.length})`);
      lines.push("");
      for (const entry of group.entries) {
        lines.push(`- ${inlineCode(entry.display)}`);
      }
      lines.push("");
    }
  }
  lines.push("## Mapping decisions");
  lines.push("");
  for (const decision of mapping.decisions) {
    const statusText =
      decision.statusLabels.length > 0
        ? ` (${decision.statusLabels.join(", ")})`
        : "";
    lines.push(
      `- ${inlineCode(decision.path)} — **${decision.disposition}**${statusText}`,
    );
    if (decision.oldPaths.length > 0) {
      lines.push(
        `  - Renamed from: ${decision.oldPaths.map(inlineCode).join(", ")}`,
      );
    }
    if (decision.reason) {
      lines.push(`  - Reason: ${decision.reason}`);
    }
    if (decision.mappings.length > 0) {
      lines.push("  - Mappings:");
      for (const mappingItem of decision.mappings) {
        const testText =
          mappingItem.tests.length > 0
            ? mappingItem.tests.map(inlineCode).join(", ")
            : "(no existing test file matched)";
        lines.push(
          `    - ${inlineCode(mappingItem.mappingId)} (runner ${inlineCode(mappingItem.runnerId)}, source ${inlineCode(mappingItem.sourcePattern)}, matched ${mappingItem.matchedSources.map(inlineCode).join(", ")}): ${testText}`,
        );
      }
    }
    if (decision.tests.length > 0) {
      lines.push(`  - Tests: ${decision.tests.map(inlineCode).join(", ")}`);
    }
    lines.push("");
  }
  if (mapping.decisions.length === 0) {
    lines.push("No changed files.");
    lines.push("");
  }
  lines.push("## Matched tests per changed source file");
  lines.push("");
  if (mapping.matchedTestsBySource.length === 0) {
    lines.push("(none)");
  } else {
    for (const item of mapping.matchedTestsBySource) {
      lines.push(`- ${inlineCode(item.path)}`);
      for (const test of item.tests) {
        lines.push(
          `  - ${inlineCode(test.path)} [${test.mappingIds.map(inlineCode).join(", ")}; runner ${inlineCode(test.runnerId)}]`,
        );
      }
    }
  }
  lines.push("");
  lines.push("## Selected test files");
  lines.push("");
  if (mapping.selectedTests.length === 0) {
    lines.push("No test files were selected.");
  } else {
    for (const test of mapping.selectedTests) {
      lines.push(
        `- ${inlineCode(test.path)} [runner ${inlineCode(test.runnerId)}]`,
      );
      lines.push(`  - Command: ${inlineCode(test.command)}`);
      lines.push(`  - Mappings: ${test.mappings.map(inlineCode).join(", ")}`);
      lines.push(
        `  - Triggered by: ${test.sources.map(inlineCode).join(", ")}`,
      );
    }
  }
  lines.push("");
  lines.push("## Unmapped changed files");
  lines.push("");
  if (mapping.unmappedFiles.length === 0) {
    lines.push("No unmapped changed files.");
  } else {
    for (const unmapped of mapping.unmappedFiles) {
      lines.push(`- ${inlineCode(unmapped.path)} — ${unmapped.reason}`);
    }
  }
  lines.push("");
  lines.push("## Intentionally excluded changed files");
  lines.push("");
  if (mapping.excludedFiles.length === 0) {
    lines.push("No intentionally excluded changed files.");
  } else {
    for (const excluded of mapping.excludedFiles) {
      lines.push(
        `- ${inlineCode(excluded.path)} — ${excluded.reason} (rule: ${excluded.patterns.map(inlineCode).join(", ")})`,
      );
    }
  }
  lines.push("");
  lines.push("## Setup commands");
  lines.push("");
  if (mapping.setups.length === 0) {
    lines.push("No setup commands were needed.");
  } else {
    for (const setup of mapping.setups) {
      lines.push(
        `- ${inlineCode(setup.runnerId)}: ${setup.label} — ${inlineCode(setup.command)}`,
      );
    }
  }
  lines.push("");
  return lines.join("\n");
}

function renderMarkdownPlan(document) {
  const { run } = document;
  const lines = [];
  lines.push("# Changed-file test plan");
  lines.push("");
  lines.push(`- Repository: ${inlineCode(run.repository)}`);
  lines.push(`- Base: ${inlineCode(run.base)}`);
  lines.push(`- Config: ${inlineCode(run.configPath)}`);
  lines.push(
    `- Concurrency: ${concurrencyDisplay(run.concurrency, run.concurrencyMode)}`,
  );
  const runnerLimitsText = formatRunnerConcurrencyLimits(
    run.runnerConcurrencyLimits,
  );
  if (runnerLimitsText) {
    lines.push(`- Runner concurrency limits: ${runnerLimitsText}`);
  }
  lines.push(`- Temp directory: ${inlineCode(run.tempDir)}`);
  lines.push(`- Run directory: ${inlineCode(run.runDirectory)}`);
  lines.push(`- Planned: ${run.startedAt}`);
  lines.push("");
  lines.push(renderPlanSections(document));
  return lines.join("\n");
}

function renderMarkdownReport(report) {
  const { run, summary, failures, mapping, artifacts, anomalies } = report;
  const lines = [];
  lines.push("# Changed-file test run");
  lines.push("");
  lines.push(`- Repository: ${inlineCode(run.repository)}`);
  lines.push(`- Base: ${inlineCode(run.base)}`);
  lines.push(`- Config: ${inlineCode(run.configPath)}`);
  lines.push(
    `- Concurrency: ${concurrencyDisplay(run.concurrency, run.concurrencyMode)}`,
  );
  const runnerLimitsText = formatRunnerConcurrencyLimits(
    run.runnerConcurrencyLimits,
  );
  if (runnerLimitsText) {
    lines.push(`- Runner concurrency limits: ${runnerLimitsText}`);
  }
  lines.push(`- Run directory: ${inlineCode(run.runDirectory)}`);
  lines.push(`- Started: ${run.startedAt}`);
  lines.push(`- Finished: ${run.finishedAt}`);
  lines.push(`- Duration: ${(run.durationMs / 1000).toFixed(2)}s`);
  lines.push(`- Exit code: ${run.exitCode}`);
  if (run.interruptedSignal) {
    lines.push(`- Interrupted by: ${run.interruptedSignal}`);
  }
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(`- Status: **${summary.overallStatus}**`);
  lines.push(
    `- Changed files: ${summary.changedFiles} (git entries ${summary.gitChangeEntries}); mapped ${summary.mappedFiles}, unmapped ${summary.unmappedFiles}, excluded ${summary.excludedFiles}`,
  );
  lines.push(
    `- Test files: ${summary.selectedTestFiles} selected → ${summary.tests.passed} passed, ${summary.tests.failed} failed, ${summary.tests.timedOut ?? 0} timed out, ${summary.tests.cancelled} cancelled`,
  );
  if (summary.setups.configured > 0) {
    lines.push(
      `- Setup commands: ${summary.setups.passed} passed, ${summary.setups.failed} failed, ${summary.setups.timedOut ?? 0} timed out, ${summary.setups.cancelled} cancelled`,
    );
  }
  if (summary.unmappedPolicy) {
    lines.push(
      `- Unmapped file policy: ${summary.unmappedPolicy}${summary.unmappedBlocking ? ` (${summary.unmappedBlocking} existing changed files block)` : ""}`,
    );
  }
  lines.push(
    `- Full inventory, mapping decisions and selected tests: ${inlineCode(artifacts.planMarkdown)}`,
  );
  lines.push("");
  const batchOnlyFailures = report.batchOnlyFailures ?? [];
  if (batchOnlyFailures.length > 0) {
    lines.push("## Batch-only failures");
    lines.push("");
    lines.push(
      "Tests failed when run together in a batch but passed when run individually. The batch attempt is preserved here and, under the default `fail` batch policy, the run itself fails so the batch behaviour is never silently hidden.",
    );
    lines.push("");
    for (const failure of batchOnlyFailures) {
      lines.push(
        `- **${inlineCode(failure.runnerId)} batch (${(failure.testFiles ?? []).length} files) — ${failure.status}**`,
      );
      if (failure.error) lines.push(`  - Error: ${failure.error}`);
      lines.push(
        `  - Member statuses when run individually: ${failure.memberStatuses.join(", ")}`,
      );
      if (failure.logFile)
        lines.push(`  - Log: ${inlineCode(failure.logFile)}`);
    }
    lines.push("");
  }
  lines.push("## Failures");
  lines.push("");
  if (failures.length === 0) {
    lines.push("No failures.");
  } else {
    for (const failure of failures) {
      const icon =
        failure.status === "cancelled"
          ? "!"
          : failure.status === "passed"
            ? "✓"
            : "✗";
      const title =
        failure.kind === "setup"
          ? `setup ${inlineCode(failure.runnerId)}`
          : inlineCode(failure.testFile);
      lines.push(
        `### ${icon} ${title} (runner ${inlineCode(failure.runnerId)}) — ${failure.status} in ${(failure.durationMs / 1000).toFixed(2)}s`,
      );
      lines.push("");
      if (failure.kind === "test" && failure.sources.length > 0) {
        lines.push(
          `- Triggered by: ${failure.sources.map(inlineCode).join(", ")}\n- Mappings: ${failure.mappings.map(inlineCode).join(", ")}`,
        );
      }
      if (failure.counts) {
        lines.push(
          `- Counts: ${failure.counts.failed ?? 0} failed, ${failure.counts.passed ?? 0} passed, ${failure.counts.skipped ?? 0} skipped (of ${failure.counts.tests ?? "?"} test cases)`,
        );
      }
      if (failure.timedOut) {
        lines.push(`- Timeout: ${failure.timeoutMs}ms`);
      }
      if (failure.outputTruncated) {
        lines.push(
          `- Output note: ${failure.omittedBytes} bytes omitted in the retained log`,
        );
      }
      if (failure.error) lines.push(`- Error: ${failure.error}`);
      for (const failedTest of failure.failedTests) {
        lines.push("");
        lines.push(`  - **${failedTest.name ?? "unknown test"}**`);
        if (failedTest.message)
          lines.push(`    - ${firstLine(failedTest.message)}`);
        for (const contextLine of (failedTest.context ?? []).slice(0, 3)) {
          lines.push(`    - ${inlineCode(firstLine(contextLine))}`);
        }
        if (failedTest.file) {
          const where = failedTest.line
            ? `${failedTest.file}:${failedTest.line}${failedTest.column ? `:${failedTest.column}` : ""}`
            : failedTest.file;
          lines.push(`    - Location: ${inlineCode(where)}`);
        }
        for (const frame of (failedTest.stack ?? []).slice(0, 3)) {
          lines.push(`    - ${inlineCode(firstLine(frame))}`);
        }
      }
      if (failure.failedTests.length === 0 && !failure.error) {
        lines.push(
          "  - No structured failure details were parsed; see the raw log.",
        );
      }
      if (failure.logFile)
        lines.push(`\n- Log: ${inlineCode(failure.logFile)}`);
      if (failure.detailsFile) {
        lines.push(`- Details: ${inlineCode(failure.detailsFile)}`);
      }
      if (failure.logError)
        lines.push(`- Log write warning: ${failure.logError}`);
      lines.push("");
    }
  }
  lines.push("## Unmapped changed files");
  lines.push("");
  if (mapping.unmappedFiles.length === 0) {
    lines.push("No unmapped changed files.");
  } else {
    for (const unmapped of mapping.unmappedFiles) {
      lines.push(`- ${inlineCode(unmapped.path)} — ${unmapped.reason}`);
    }
  }
  lines.push("");
  lines.push("## Intentionally excluded changed files");
  lines.push("");
  if (mapping.excludedFiles.length === 0) {
    lines.push("No intentionally excluded changed files.");
  } else {
    for (const excluded of mapping.excludedFiles) {
      lines.push(
        `- ${inlineCode(excluded.path)} — ${excluded.reason} (rule: ${excluded.patterns.map(inlineCode).join(", ")})`,
      );
    }
  }
  lines.push("");
  lines.push("## Infrastructure errors");
  lines.push("");
  if (
    anomalies.infrastructureErrors.length === 0 &&
    anomalies.logWriteErrors.length === 0
  ) {
    lines.push("No infrastructure errors.");
  } else {
    for (const error of anomalies.infrastructureErrors) {
      lines.push(`- ${inlineCode(error.runnerId)}: ${error.error}`);
    }
    for (const error of anomalies.logWriteErrors) {
      lines.push(
        `- ${inlineCode(error.runnerId)}: ${error.testFile ? `${error.testFile}: ` : ""}${error.error}`,
      );
    }
  }
  lines.push("");
  lines.push("## Artifacts");
  lines.push("");
  lines.push(`- Plan (JSON): ${inlineCode(artifacts.plan)}`);
  lines.push(`- Plan (Markdown): ${inlineCode(artifacts.planMarkdown)}`);
  lines.push(`- Report (JSON): ${inlineCode(artifacts.reportJson)}`);
  lines.push(`- Logs directory: ${inlineCode(artifacts.logsDirectory)}`);
  lines.push("");
  return lines.join("\n");
}

function resultFailure(result) {
  return {
    kind:
      result.kind === "batch"
        ? "batch"
        : result.kind === "setup"
          ? "setup"
          : "test",
    status: result.status,
    testFile: result.testFile ?? null,
    testFiles: result.testFiles ?? null,
    runnerId: result.runnerId,
    sources: result.sources,
    mappings: result.mappings,
    command: result.command,
    resources: result.resources,
    exitCode: result.exitCode,
    signal: result.signal,
    timedOut: Boolean(result.timedOut),
    timeoutMs: result.timeoutMs ?? null,
    durationMs: result.durationMs,
    error: result.error,
    logFile: result.logFile,
    detailsFile: result.detailsFile,
    logError: result.logError,
    outputTail: result.outputTail,
    outputTruncated: Boolean(result.outputTruncated),
    omittedBytes: result.omittedBytes ?? 0,
    totalOutputBytes: result.totalOutputBytes ?? null,
    infrastructureError: result.infrastructureError ?? null,
    counts: result.analysis?.counts ?? null,
    failedTests: (result.analysis?.failures ?? []).map((failure) => ({
      name: failure.name,
      message: failure.message,
      file: failure.file,
      line: failure.line,
      column: failure.column,
      stack: failure.stack,
      context: failure.context ?? [],
    })),
    note: result.analysis?.note ?? null,
  };
}

function buildReport({
  repoRoot,
  base,
  configPath,
  concurrency,
  concurrencyMode = null,
  runnerConcurrencyLimits = {},
  tempDirAbs,
  runDirAbs,
  logsDirAbs,
  planJsonAbs,
  planMdAbs,
  reportJsonAbs,
  reportMdAbs,
  startedAtMs,
  finishedAtMs,
  exitCode,
  interruptedSignal,
  plan,
  execution,
  batchPolicy = "fail",
}) {
  const setupResults = execution.setupResults;
  const testResults = execution.testResults;
  const batchResults = execution.batchResults ?? [];
  const testCounts = {
    selected: testResults.length,
    passed: testResults.filter((result) => result.status === "passed").length,
    failed: testResults.filter((result) => result.status === "failed").length,
    timedOut: testResults.filter((result) => result.status === "timed_out")
      .length,
    cancelled: testResults.filter((result) => result.status === "cancelled")
      .length,
  };
  const setupCounts = {
    configured: setupResults.length,
    passed: setupResults.filter((result) => result.status === "passed").length,
    failed: setupResults.filter((result) => result.status === "failed").length,
    timedOut: setupResults.filter((result) => result.status === "timed_out")
      .length,
    cancelled: setupResults.filter((result) => result.status === "cancelled")
      .length,
  };
  const batchCounts = {
    attempts: batchResults.length,
    passed: batchResults.filter((result) => result.status === "passed").length,
    failed: batchResults.filter((result) => result.status === "failed").length,
    timedOut: batchResults.filter((result) => result.status === "timed_out")
      .length,
    cancelled: batchResults.filter((result) => result.status === "cancelled")
      .length,
  };
  const allResults = [...setupResults, ...testResults];
  const failures = allResults
    .filter((result) => result.status !== "passed")
    .map(resultFailure);
  // Batch-only failures: the batch attempt failed but every member passed
  // when re-run in isolation. Only these belong in this list: a batch that
  // also failed in isolation has its member failures reported elsewhere, so
  // claiming "every member passed alone" for it would be wrong. All attempts
  // stay in execution.batchResults, and the exit policy below keeps using
  // every failed batch attempt.
  const batchOnlyFailures = batchResults
    .filter((result) => result.status !== "passed")
    .map((result) => {
      const memberByPath = new Map<string, AnyRecord>(
        testResults.map((entry) => [entry.testFile, entry]),
      );
      const members = (result.testFiles ?? []).map(
        (testFile) => memberByPath.get(testFile)?.status ?? "not-run",
      );
      const allPassed =
        members.length > 0 && members.every((status) => status === "passed");
      return {
        ...resultFailure(result),
        batchOnly: allPassed,
        memberStatuses: members,
      };
    })
    .filter((failure) => failure.batchOnly === true);
  const aggregateResults = [...allResults, ...(execution.batchResults ?? [])];
  const logWriteErrors = aggregateResults
    .filter((result) => result.logError)
    .map((result) => ({
      testFile: result.testFile ?? null,
      runnerId: result.runnerId,
      error: result.logError,
      outputTail: result.outputTail ?? null,
    }));
  const infrastructureErrorMap = new Map();
  for (const error of execution.infrastructureErrors ?? []) {
    infrastructureErrorMap.set(`${error.taskKey}:${error.error}`, error);
  }
  for (const result of aggregateResults) {
    if (!result.infrastructureError) continue;
    const key = `${result.key}:${result.infrastructureError}`;
    if (!infrastructureErrorMap.has(key)) {
      infrastructureErrorMap.set(key, {
        taskKey: result.key,
        runnerId: result.runnerId,
        error: result.infrastructureError,
      });
    }
  }
  const infrastructureErrors = [...infrastructureErrorMap.values()];
  const parseNotes = allResults
    .filter((result) => result.analysis?.note)
    .map((result) => ({
      testFile: result.testFile,
      runnerId: result.runnerId,
      note: result.analysis.note,
    }));
  const artifacts = {
    plan: displayPath(repoRoot, planJsonAbs),
    planMarkdown: displayPath(repoRoot, planMdAbs),
    reportJson: displayPath(repoRoot, reportJsonAbs),
    reportMarkdown: displayPath(repoRoot, reportMdAbs),
    logsDirectory: displayPath(repoRoot, logsDirAbs),
  };
  return {
    reportVersion: 2,
    run: {
      startedAt: new Date(startedAtMs).toISOString(),
      finishedAt: new Date(finishedAtMs).toISOString(),
      durationMs: Math.max(0, finishedAtMs - startedAtMs),
      exitCode,
      interruptedSignal,
      repository: repoRoot,
      base,
      configPath: displayPath(repoRoot, configPath),
      concurrency,
      concurrencyMode,
      runnerConcurrencyLimits,
      tempDir: displayPath(repoRoot, tempDirAbs),
      runDirectory: displayPath(repoRoot, runDirAbs),
      logsDirectory: displayPath(repoRoot, logsDirAbs),
      planJson: displayPath(repoRoot, planJsonAbs),
      planMarkdown: displayPath(repoRoot, planMdAbs),
      reportJson: displayPath(repoRoot, reportJsonAbs),
      reportMarkdown: displayPath(repoRoot, reportMdAbs),
    },
    summary: {
      overallStatus:
        exitCode === 0 ? "passed" : interruptedSignal ? "cancelled" : "failed",
      changedFiles: plan.totalChangedFiles,
      gitChangeEntries: plan.totalInventoryEntries,
      mappedFiles: plan.mappedFiles,
      unmappedFiles: plan.unmappedFiles.length,
      unmappedPolicy: plan.unmappedPolicy ?? null,
      unmappedBlocking: (plan.blockingUnmappedFiles ?? []).length,
      excludedFiles: plan.excludedFiles.length,
      selectedTestFiles: plan.selectedTests.length,
      tests: testCounts,
      setups: setupCounts,
      batches: batchCounts,
      batchPolicy,
    },
    batchOnlyFailures,
    failures,
    anomalies: {
      logWriteErrors,
      infrastructureErrors,
      parseNotes,
      interrupted: interruptedSignal ?? null,
      emergencyReport: null as string | null,
    },
    artifacts,
    inventory: {
      totalChangedFiles: plan.totalChangedFiles,
      totalEntries: plan.totalInventoryEntries,
      groups: plan.inventoryGroups,
    },
    mapping: {
      decisions: plan.decisions,
      matchedTestsBySource: plan.matchedTestsBySource,
      selectedTests: plan.selectedTests,
      unmappedFiles: plan.unmappedFiles,
      blockingUnmappedFiles: plan.blockingUnmappedFiles ?? [],
      excludedFiles: plan.excludedFiles,
      setups: plan.setups,
    },
    execution: {
      setupResults,
      testResults,
      batchResults: execution.batchResults ?? [],
    },
  };
}

function failureTitle(failure) {
  if (failure.kind === "setup") return `setup ${failure.runnerId}`;
  if (failure.kind === "batch") {
    return `${failure.runnerId} batch${failure.testFiles?.length ? ` (${failure.testFiles.length} files)` : ""}`;
  }
  return failure.testFile ?? failure.runnerId;
}

function printSummary(report) {
  const { run, summary, failures, artifacts } = report;
  console.log("");
  console.log("VeoLMS · Changed Tests");
  console.log("");
  console.log(`Status: ${summary.overallStatus} (exit code ${run.exitCode})`);
  console.log(`Changed files: ${summary.changedFiles}`);
  console.log(`Selected tests: ${summary.selectedTestFiles}`);
  console.log(`✓ Passed: ${summary.tests.passed}`);
  const timedOut = summary.tests.timedOut ?? 0;
  console.log(
    `✗ Failed: ${summary.tests.failed + timedOut}${timedOut > 0 ? ` (${timedOut} timed out)` : ""}`,
  );
  if (summary.tests.cancelled > 0) {
    console.log(`! Cancelled: ${summary.tests.cancelled}`);
  }
  console.log(`⚠ Unmapped: ${summary.unmappedFiles}`);
  if (summary.setups.configured > 0) {
    console.log(
      `Setup commands: ${summary.setups.passed} passed, ${summary.setups.failed} failed, ${summary.setups.timedOut ?? 0} timed out, ${summary.setups.cancelled} cancelled`,
    );
  }
  const batches = summary.batches;
  if (batches && batches.attempts > 0) {
    console.log(
      `Batch attempts: ${batches.passed} passed, ${batches.failed} failed, ${batches.timedOut ?? 0} timed out (${batches.cancelled ?? 0} cancelled)`,
    );
  }
  const batchOnlyFailures = report.batchOnlyFailures ?? [];
  if (batchOnlyFailures.length > 0) {
    console.log("");
    console.log(
      "Batch-only failures (failed when run together, each passed alone):",
    );
    for (const failure of batchOnlyFailures) {
      console.log(
        `  ✗ ${failure.runnerId} batch (${(failure.testFiles ?? []).length} files) — ${failure.status}`,
      );
    }
    console.log(
      `  Note: the tests passed when run individually; re-running them is why the original batch failure remains visible. Batch policy: ${summary.batchPolicy ?? "fail"}`,
    );
  }
  const infrastructureCount =
    report.anomalies.infrastructureErrors.length +
    report.anomalies.logWriteErrors.length;
  if (infrastructureCount > 0) {
    console.log(`Infrastructure errors: ${infrastructureCount}`);
  }
  if (run.interruptedSignal) {
    console.log(`Interrupted by: ${run.interruptedSignal}`);
  }
  if (failures.length > 0) {
    console.log("");
    console.log("Failures:");
    const failing = failures.filter((failure) => failure.kind !== "setup");
    for (const failure of failing) {
      console.log(`  ✗ ${failureTitle(failure)} (${failure.status})`);
      const firstTest = failure.failedTests[0];
      const message = firstTest?.message ?? failure.error ?? failure.note;
      if (message) console.log(`    ${firstLine(message)}`);
      if (firstTest?.context?.[0]) {
        console.log(`    ${firstLine(firstTest.context[0])}`);
      }
      if (firstTest?.file) {
        const where = firstTest.line
          ? `${firstTest.file}:${firstTest.line}${firstTest.column ? `:${firstTest.column}` : ""}`
          : firstTest.file;
        console.log(`    Location: ${where}`);
      } else if (failure.timedOut) {
        console.log(`    Timeout: ${failure.timeoutMs}ms`);
      }
      if (failure.logFile) console.log(`    Log: ${failure.logFile}`);
    }
    for (const failure of failures.filter((entry) => entry.kind === "setup")) {
      console.log(`  ✗ ${failureTitle(failure)} (${failure.status})`);
      const message = failure.failedTests[0]?.message ?? failure.error;
      if (message) console.log(`    ${firstLine(message)}`);
      if (failure.logFile) console.log(`    Log: ${failure.logFile}`);
    }
  }
  if (infrastructureCount > 0) {
    console.log("");
    console.log("Infrastructure errors:");
    for (const error of report.anomalies.infrastructureErrors) {
      console.log(`  - ${error.error}`);
    }
    for (const error of report.anomalies.logWriteErrors) {
      console.log(`  - ${error.error}`);
    }
  }
  console.log("");
  console.log(`Duration: ${(run.durationMs / 1000).toFixed(2)}s`);
  console.log(`Report: ${artifacts.reportMarkdown}`);
  console.log(`JSON report: ${artifacts.reportJson}`);
  console.log(`Logs: ${artifacts.logsDirectory}`);
}

function buildAiOutput(report, { explain = false } = {}) {
  const { run, summary, failures, batchOnlyFailures } = report;
  const output: AnyRecord = {
    status: summary.overallStatus,
    exitCode: run.exitCode,
    durationMs: run.durationMs,
    concurrency: run.concurrency,
    concurrencyMode: run.concurrencyMode ?? null,
    runnerConcurrencyLimits: run.runnerConcurrencyLimits ?? {},
    summary: {
      changedFiles: summary.changedFiles,
      selectedTests: summary.selectedTestFiles,
      passed: summary.tests.passed,
      failed: summary.tests.failed,
      timedOut: summary.tests.timedOut ?? 0,
      cancelled: summary.tests.cancelled,
      unmapped: summary.unmappedFiles,
      excluded: summary.excludedFiles,
      batches: summary.batches ?? null,
      batchPolicy: summary.batchPolicy ?? null,
    },
    batchOnlyFailures: (batchOnlyFailures ?? []).map((failure) => ({
      runnerId: failure.runnerId,
      status: failure.status,
      testFiles: failure.testFiles ?? [],
      memberStatuses: failure.memberStatuses ?? [],
      batchOnly: Boolean(failure.batchOnly),
      error: failure.error ?? null,
      logFile: failure.logFile ?? null,
    })),
    failures: failures.map((failure) => {
      const firstTest = failure.failedTests[0] ?? null;
      const location = firstTest?.file
        ? firstTest.line
          ? `${firstTest.file}:${firstTest.line}${firstTest.column ? `:${firstTest.column}` : ""}`
          : firstTest.file
        : null;
      return {
        testFile:
          failure.testFile ??
          (failure.kind === "setup"
            ? `setup:${failure.runnerId}`
            : failure.kind === "batch"
              ? `batch:${failure.runnerId}`
              : failure.runnerId),
        kind: failure.kind,
        status: failure.status,
        runnerId: failure.runnerId,
        message: firstTest?.message
          ? firstLine(firstTest.message)
          : (failure.error ?? failure.note ?? null),
        location,
        timeoutMs: failure.timeoutMs ?? null,
        logFile: failure.logFile ?? null,
        detailsFile: failure.detailsFile ?? null,
        error: failure.error ?? null,
        outputTruncated: Boolean(failure.outputTruncated),
        omittedBytes: failure.omittedBytes ?? 0,
        infrastructureError: failure.infrastructureError ?? null,
        counts: failure.counts ?? null,
        failedTests: failure.failedTests.map((test) => ({
          name: test.name,
          message: test.message ? firstLine(test.message) : null,
          file: test.file ?? null,
          line: test.line ?? null,
          column: test.column ?? null,
          context: (test.context ?? []).slice(0, 6),
          stack: (test.stack ?? []).slice(0, 3),
        })),
      };
    }),
    unmappedFiles: report.mapping.unmappedFiles.map((file) => ({
      path: file.path,
      reason: file.reason,
    })),
    anomalies: {
      infrastructureErrors: report.anomalies.infrastructureErrors,
      logWriteErrors: report.anomalies.logWriteErrors,
      parseNotes: report.anomalies.parseNotes,
      interrupted: report.anomalies.interrupted,
      emergencyReport: report.anomalies.emergencyReport ?? null,
    },
    artifacts: {
      reportJson: report.artifacts.reportJson,
      reportMarkdown: report.artifacts.reportMarkdown,
      planJson: report.artifacts.plan,
      planMarkdown: report.artifacts.planMarkdown,
      logsDirectory: report.artifacts.logsDirectory,
    },
  };
  if (explain) {
    output.selection = report.mapping.selectedTests.map((test) => ({
      path: test.path,
      runnerId: test.runnerId,
      mappings: test.mappings,
      sources: test.sources,
    }));
  }
  return output;
}

function printAiReport(report, { explain = false } = {}) {
  console.log(JSON.stringify(buildAiOutput(report, { explain }), null, 2));
}

async function writeEmergencyReport(context, error, report = null) {
  const tempDirAbs =
    context.tempDirAbs ??
    path.join(context.repoRoot ?? process.cwd(), DEFAULT_TEMP_DIR);
  await mkdir(tempDirAbs, { recursive: true });
  const stamp = new Date()
    .toISOString()
    .replaceAll(":", "-")
    .replaceAll(".", "-");
  const emergencyPath = path.join(
    tempDirAbs,
    `emergency-report-${stamp}-${process.pid}.json`,
  );
  const message = error instanceof Error ? error.message : String(error);
  const payload = {
    emergency: true,
    createdAt: new Date().toISOString(),
    error: message,
    status: "failed",
    exitCode: 1,
    summary: report?.summary ?? null,
    failures: report
      ? report.failures.map((failure) => ({
          testFile: failure.testFile,
          kind: failure.kind,
          status: failure.status,
          runnerId: failure.runnerId,
          message:
            failure.failedTests[0]?.message ??
            failure.error ??
            failure.note ??
            null,
          logFile: failure.logFile,
        }))
      : null,
    artifacts: report?.artifacts ?? null,
  };
  await writeFile(
    emergencyPath,
    `${JSON.stringify(payload, null, 2)}\n`,
    "utf8",
  );
  return emergencyPath;
}

function printSelectedExplanations(plan) {
  console.log("");
  console.log(`Selected test explanations (${plan.selectedTests.length}):`);
  if (plan.selectedTests.length === 0) {
    console.log("  (none)");
    return;
  }
  for (const test of plan.selectedTests) {
    console.log(`  - ${test.path} [runner ${test.runnerId}]`);
    console.log(`    Mappings: ${test.mappings.join(", ")}`);
    console.log(`    Triggered by: ${test.sources.join(", ")}`);
  }
}

async function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`Error: ${error.message}`);
      console.error("Run with --help for usage.");
      process.exitCode = 2;
      return;
    }
    throw error;
  }
  if (args.help) {
    printHelp();
    return;
  }

  const context: AnyRecord = {};
  try {
    const repoRoot = findRepoRoot(process.cwd());
    context.repoRoot = repoRoot;
    const configPath = args.config
      ? path.isAbsolute(args.config)
        ? args.config
        : path.resolve(process.cwd(), args.config)
      : path.join(repoRoot, DEFAULT_CONFIG);
    const config = await loadConfig(configPath, repoRoot);
    const concurrencySetting = args.concurrency ?? config.concurrency;
    const concurrency = resolveConcurrencySetting(concurrencySetting);
    const concurrencyMode =
      concurrencySetting === AUTO_CONCURRENCY ? AUTO_CONCURRENCY : null;
    const runnerConcurrencyLimits = configuredRunnerConcurrencyLimits(config);
    const tempDirSetting = args.tempDir ?? config.tempDir;
    if (typeof tempDirSetting !== "string" || tempDirSetting.trim() === "") {
      throw new Error("Temp directory must be a non-empty string.");
    }
    const tempDirAbs = path.resolve(repoRoot, tempDirSetting);
    if (tempDirAbs === repoRoot) {
      throw new Error("Temp directory must not be the repository root itself.");
    }
    if (tempDirAbs === path.parse(tempDirAbs).root) {
      throw new Error("Temp directory must not be the filesystem root.");
    }
    context.tempDirAbs = tempDirAbs;

    const startedAtMs = Date.now();
    let inventory;
    let base;
    if (args.branchBase) {
      base = args.branchBase;
      inventory = collectFeatureBranchInventory(repoRoot, base);
    } else {
      base = args.base ?? "HEAD";
      inventory = collectInventory(repoRoot, base);
    }
    const repoFiles = listRepositoryFiles(repoRoot);
    const plan = buildPlan({
      config,
      inventoryEntries: inventory.entries,
      inventoryGroups: inventory.groups,
      repoFiles,
    });
    const effectiveUnmappedPolicy = args.failOnUnmapped
      ? "error"
      : config.unmappedPolicy;
    plan.unmappedPolicy = effectiveUnmappedPolicy;
    const policyFailed =
      effectiveUnmappedPolicy === "error" &&
      (plan.blockingUnmappedFiles?.length ?? 0) > 0;
    const emitPolicyDiagnostic = () => {
      const blocking = plan.blockingUnmappedFiles ?? [];
      if (effectiveUnmappedPolicy === "ignore" || blocking.length === 0) return;
      const sample = blocking
        .slice(0, 5)
        .map((file) => file.path)
        .join(", ");
      const more =
        blocking.length > 5 ? `, and ${blocking.length - 5} more` : "";
      const message = `Unmapped changed files (${blocking.length}): ${sample}${more}`;
      if (effectiveUnmappedPolicy === "error") {
        console.error(`Error: ${message}`);
      } else {
        console.error(`Warning: ${message}`);
      }
    };
    emitPolicyDiagnostic();

    const jsonMode = args.format === "ai";
    const timestamp = new Date(startedAtMs)
      .toISOString()
      .replaceAll(":", "-")
      .replaceAll(".", "-");
    const runDirAbs = path.join(tempDirAbs, `${timestamp}-${process.pid}`);
    const logsDirAbs = path.join(runDirAbs, "logs");
    context.runDirAbs = runDirAbs;
    context.startedAtMs = startedAtMs;
    const planJsonAbs = path.join(runDirAbs, "plan.json");
    const planMdAbs = path.join(runDirAbs, "plan.md");
    const planDocument = buildRunPlanDocument({
      repoRoot,
      base,
      configPath,
      concurrency,
      concurrencyMode,
      runnerConcurrencyLimits,
      tempDirAbs,
      runDirAbs,
      logsDirAbs,
      planJsonAbs,
      planMdAbs,
      startedAtMs,
      plan,
    });

    if (args.plan) {
      if (jsonMode) {
        console.log(
          JSON.stringify(
            { status: policyFailed ? "failed" : "planned", ...planDocument },
            null,
            2,
          ),
        );
      } else {
        printPlan({
          repoRoot,
          base,
          configPath,
          concurrency,
          concurrencyMode,
          runnerConcurrencyLimits,
          tempDirAbs,
          runDirAbs,
          plan,
        });
        console.log("Plan only; no tests were executed.");
      }
      process.exitCode = policyFailed ? 1 : 0;
      return;
    }

    if (args.listTests) {
      if (jsonMode) {
        console.log(
          JSON.stringify(
            {
              status: policyFailed ? "failed" : "listed",
              selectedTests: plan.selectedTests.map((test) => ({
                path: test.path,
                runnerId: test.runnerId,
                mappings: test.mappings,
                sources: test.sources,
              })),
              unmappedFiles: plan.unmappedFiles.map((file) => ({
                path: file.path,
                reason: file.reason,
              })),
            },
            null,
            2,
          ),
        );
      } else if (plan.selectedTests.length === 0) {
        console.log("No test files were selected.");
      } else if (args.explain) {
        for (const test of plan.selectedTests) {
          console.log(
            `${test.path} [runner ${test.runnerId}] ← ${test.sources.join(", ")}`,
          );
        }
      } else {
        for (const test of plan.selectedTests) console.log(test.path);
      }
      process.exitCode = policyFailed ? 1 : 0;
      return;
    }

    const lockDirAbs = path.join(os.tmpdir(), "veolms-changed-tests-locks");
    await mkdir(logsDirAbs, { recursive: true });
    await mkdir(lockDirAbs, { recursive: true });

    if (!jsonMode && !args.quiet) {
      printPlan({
        repoRoot,
        base,
        configPath,
        concurrency,
        concurrencyMode,
        runnerConcurrencyLimits,
        tempDirAbs,
        runDirAbs,
        plan,
      });
    }

    await writeFilesAtomic([
      [planJsonAbs, `${JSON.stringify(planDocument, null, 2)}\n`],
      [planMdAbs, renderMarkdownPlan(planDocument)],
    ]);

    const execution = await executePlan({
      repoRoot,
      config,
      plan,
      concurrency,
      logsDirAbs,
      lockDirAbs,
      timeoutOverrideMs: args.timeoutMs,
      killGraceMs: config.killGraceMs,
      lockAcquisitionTimeoutMs:
        args.lockAcquisitionTimeoutMs ?? config.lockAcquisitionTimeoutMs,
      keepSuccessLogs: args.keepSuccessLogs,
      quiet: args.quiet,
      verbose: args.verbose,
      jsonMode,
    });
    const finishedAtMs = Date.now();
    const allResults = [...execution.setupResults, ...execution.testResults];
    const anyFailed = allResults.some((result) => result.status !== "passed");
    const batchResults = execution.batchResults ?? [];
    const failedBatchResults = batchResults.filter(
      (result) => result.status !== "passed",
    );
    // A batch-only failure must not silently produce a green run. Under the
    // default "fail" policy any failed batch attempt fails the run even when
    // every member then passed in isolation; "warn" reports it but does not
    // by itself fail the run.
    const batchPolicyFailed =
      config.batchPolicy === "fail" && failedBatchResults.length > 0;
    const infrastructureFailed =
      (execution.infrastructureErrors?.length ?? 0) > 0 ||
      allResults.some((result) =>
        Boolean(result.logError || result.infrastructureError),
      ) ||
      batchResults.some((result) =>
        Boolean(result.logError || result.infrastructureError),
      );
    let exitCode = 0;
    if (execution.interruptedSignal === "SIGINT") exitCode = 130;
    else if (execution.interruptedSignal === "SIGTERM") exitCode = 143;
    else if (
      anyFailed ||
      infrastructureFailed ||
      policyFailed ||
      batchPolicyFailed
    )
      exitCode = 1;

    const reportJsonAbs = path.join(runDirAbs, "report.json");
    const reportMdAbs = path.join(runDirAbs, "report.md");
    const report = buildReport({
      repoRoot,
      base,
      configPath,
      concurrency,
      concurrencyMode,
      runnerConcurrencyLimits,
      tempDirAbs,
      runDirAbs,
      logsDirAbs,
      planJsonAbs,
      planMdAbs,
      reportJsonAbs,
      reportMdAbs,
      startedAtMs,
      finishedAtMs,
      exitCode,
      interruptedSignal: execution.interruptedSignal,
      plan,
      execution,
      batchPolicy: config.batchPolicy,
    });

    let reportWriteError = null;
    try {
      await writeFilesAtomic([
        [reportJsonAbs, `${JSON.stringify(report, null, 2)}\n`],
        [reportMdAbs, renderMarkdownReport(report)],
      ]);
    } catch (error) {
      reportWriteError = error;
      const message = `Failed to write report: ${error instanceof Error ? error.message : String(error)}`;
      console.error(`Changed-file test runner error: ${message}`);
      report.anomalies.infrastructureErrors.push({
        taskKey: "report",
        runnerId: "report",
        error: message,
      });
      report.summary.overallStatus = "failed";
      report.run.exitCode = 1;
      try {
        const emergencyPath = await writeEmergencyReport(
          context,
          new Error(message),
          report,
        );
        report.anomalies.emergencyReport = displayPath(repoRoot, emergencyPath);
        console.error(`Emergency report: ${report.anomalies.emergencyReport}`);
      } catch (emergencyError) {
        console.error(
          `Could not write emergency report: ${emergencyError instanceof Error ? emergencyError.message : String(emergencyError)}`,
        );
      }
    }

    if (jsonMode) {
      printAiReport(report, { explain: args.explain });
    } else {
      if (args.explain) printSelectedExplanations(plan);
      printSummary(report);
    }
    process.exitCode = reportWriteError ? 1 : exitCode;
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`Error: ${error.message}`);
      console.error("Run with --help for usage.");
      process.exitCode = 2;
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Changed-file test runner error: ${message}`);
    if (context.tempDirAbs || context.runDirAbs) {
      try {
        const emergencyPath = await writeEmergencyReport(context, error, null);
        const display = context.repoRoot
          ? displayPath(context.repoRoot, emergencyPath)
          : emergencyPath;
        console.error(`Emergency report: ${display}`);
      } catch {
        // Best effort only; the process still exits nonzero.
      }
    }
    process.exitCode = 1;
  }
}

const invokedFilePath = process.argv[1] ? path.resolve(process.argv[1]) : null;
if (invokedFilePath === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(
      `Changed-file test runner error: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
  });
}

export {
  analyzeOutput,
  buildDirectEnvironment,
  buildExecutionTasks,
  buildPlan,
  buildWindowsShimInvocation,
  collectFeatureBranchInventory,
  collectInventory,
  expandTemplate,
  globToRegExp,
  loadConfig,
  matchesGlob,
  normalizeFailurePath,
  resolveConcurrencySetting,
  resolveDirectExecutable,
  runnerSupportsSelectiveBatching,
  stripAnsi,
};
