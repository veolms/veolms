// Runs the chosen tests with the repo's own commands; logs go to disk.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  IS_WINDOWS,
  forceKillProcessTree,
  listProcesses,
  processStillAlive,
  processTreeSnapshot,
  signalProcess,
  signalProcessGroup,
} from "./process-tree.mjs";
import { toRepoPath } from "./select.mjs";
import { RunnerError, describeFsError, ensureDir } from "./state.mjs";

const REPORTER = pathToFileURL(
  path.join(import.meta.dirname, "reporter.mjs"),
).href;
const ANSI = /\u001b\[[0-9;]*m/g;

const NODE_GROUPS = {
  "api-unit": { key: "apiUnit", dir: "apps/api", pre: [], extra: [] },
  flows: {
    key: "flows",
    dir: "apps/api",
    pre: [],
    extra: ["--test-concurrency=1"],
    setup: ["test/flows/setup/prepare-database.ts"],
  },
};

// One folder per run. mkdtemp adds random letters, so two runs in the same second never share one.
export function makeRunDir(baseDir, now = new Date()) {
  try {
    ensureDir(baseDir, "runner output directory");
    const stamp = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
    return fs.mkdtempSync(path.join(baseDir, `${stamp}-`));
  } catch (error) {
    if (error instanceof RunnerError) throw error;
    throw describeFsError("create run directory in", baseDir, error);
  }
}

const SILENT_MS = 15 * 60_000; // far longer than any single test takes, even on a busy machine
const GRACE_MS = 45_000; // Playwright must close its web servers itself; a stuck worker delays that
const LEFTOVER_MS = 5000;
const running = new Set();
let stopping = false;
let exitTimer = null;

// A command being stopped -> the processes it had started when stopping began.
const families = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const childExited = (child) =>
  !child || child.exitCode !== null || child.signalCode !== null;

function aliveMembers(record, processes = listProcesses()) {
  return record.members.filter((member) =>
    processStillAlive(member, processes),
  );
}

// Falls back to the live child handle when ps is unavailable; do not mistake an
// empty process table for a dead leader.
function leaderAlive(record, child, processes) {
  if (record.leader && processes.length > 0)
    return processStillAlive(record.leader, processes);
  return !childExited(child);
}

// Stops a command and everything it started. On Unix/macOS it first asks, like
// Ctrl+C does, so Playwright can close its browsers and servers, then forces
// what is left after the grace period. Windows has no equivalent graceful
// console signal here, so its tree is terminated with taskkill /T /F.
function stopTree(child) {
  if (!child?.pid || families.has(child) || childExited(child)) return;
  if (IS_WINDOWS) {
    const record = { windows: true, members: [], leader: null };
    families.set(child, record);
    if (!forceKillProcessTree(child.pid)) {
      // taskkill can miss the tree if the parent exited at the same instant.
      // Windows keeps ParentProcessId, so the orphaned children are still found.
      const snapshot = processTreeSnapshot(child.pid);
      record.leader = snapshot.leader;
      record.members = snapshot.members;
      for (const member of snapshot.members) forceKillProcessTree(member.pid);
    }
    return;
  }
  const snapshot = processTreeSnapshot(child.pid);
  const record = {
    leader: snapshot.leader,
    members: snapshot.members,
    forceTimer: null,
  };
  families.set(child, record);
  // The child is still open here, so its process group definitely belongs to us.
  signalProcessGroup(child.pid, "SIGINT");
  for (const member of aliveMembers(record))
    signalProcess(member.pid, "SIGINT");
  record.forceTimer = setTimeout(() => {
    if (!families.has(child)) return;
    const current = listProcesses();
    const alive = leaderAlive(record, child, current);
    // Include descendants started between the first signal and the grace limit.
    const latest = alive ? processTreeSnapshot(child.pid, current).members : [];
    const seen = new Set();
    for (const member of [...record.members, ...latest]) {
      if (seen.has(member.pid)) continue;
      seen.add(member.pid);
      if (processStillAlive(member, current))
        signalProcess(member.pid, "SIGKILL");
    }
    // While the run has not closed, the group still belongs to this command.
    if (alive) signalProcessGroup(child.pid, "SIGKILL");
  }, GRACE_MS);
  record.forceTimer.unref?.();
}

async function clearFamily(child) {
  const record = families.get(child);
  if (!record) return;
  if (record.forceTimer) clearTimeout(record.forceTimer);
  try {
    if (record.windows || IS_WINDOWS) {
      // taskkill /T /F already ran while the child was known to be live. Do not
      // reuse its pid after close: Windows may already have assigned it elsewhere.
      return;
    }
    const left = () => aliveMembers(record);
    for (const member of left()) signalProcess(member.pid, "SIGINT");
    const end = Date.now() + LEFTOVER_MS;
    while (left().length > 0 && Date.now() < end) await sleep(200);
    for (const member of left()) signalProcess(member.pid, "SIGKILL");
    const current = listProcesses();
    for (const member of aliveMembers(record, current))
      signalProcess(member.pid, "SIGKILL");
    // Signal the whole group when the recorded leader's start time matches or it
    // is gone without a replacement. If process inspection is unavailable, still
    // fall back to signaling the group we started; kill(-pid) is harmless once
    // the group no longer exists, and a reused PID with a live replacement is
    // never mistaken for our leader.
    const currentLeader = current.find((entry) => entry.pid === child.pid);
    const sameLeader =
      !currentLeader ||
      Boolean(
        record.leader?.started &&
        currentLeader.started &&
        record.leader.started === currentLeader.started,
      );
    if (current.length === 0 || sameLeader) {
      signalProcessGroup(child.pid, "SIGKILL");
    }
  } finally {
    // Keep the family visible until cleanup finishes so a second signal can
    // still force-kill descendants after the leader has exited.
    families.delete(child);
  }
}

// For Ctrl+C or a kill of this tool: nothing it started may live on.
export function stopEverything() {
  if (stopping) {
    // A second signal means the user does not want to wait for the grace period.
    const current = IS_WINDOWS ? [] : listProcesses();
    for (const child of running) {
      const record = families.get(child);
      if (record?.forceTimer) clearTimeout(record.forceTimer);
      if (!child?.pid) continue;
      if (IS_WINDOWS) {
        if (!childExited(child)) forceKillProcessTree(child.pid);
        continue;
      }
      if (!record) {
        if (!childExited(child)) forceKillProcessTree(child.pid);
        continue;
      }
      for (const member of record.members) {
        if (processStillAlive(member, current))
          signalProcess(member.pid, "SIGKILL");
      }
      if (leaderAlive(record, child, current)) forceKillProcessTree(child.pid);
    }
    process.exit(130);
  }
  stopping = true;
  process.exitCode = 130;
  if (running.size === 0) {
    process.exit(130);
    return;
  }
  for (const child of running) stopTree(child);
  if (!exitTimer) {
    exitTimer = setTimeout(() => process.exit(130), GRACE_MS + 2 * LEFTOVER_MS);
    exitTimer.unref?.();
  }
}

// Stops every active child tree after an unexpected runner error so a failed
// job never leaves its children running behind an exit code 2 error.
export async function stopActiveChildren() {
  if (running.size === 0) return;
  for (const child of [...running]) {
    if (child?.pid && !childExited(child)) stopTree(child);
  }
  const deadline = Date.now() + GRACE_MS + 2 * LEFTOVER_MS;
  while (running.size > 0 && Date.now() < deadline) await sleep(100);
  if (running.size === 0) return;
  const current = IS_WINDOWS ? [] : listProcesses();
  for (const child of [...running]) {
    const record = families.get(child);
    if (record?.forceTimer) clearTimeout(record.forceTimer);
    if (!child?.pid) continue;
    if (IS_WINDOWS) {
      if (!childExited(child)) forceKillProcessTree(child.pid);
      continue;
    }
    if (!record) {
      if (!childExited(child)) forceKillProcessTree(child.pid);
      continue;
    }
    for (const member of record.members) {
      if (processStillAlive(member, current))
        signalProcess(member.pid, "SIGKILL");
    }
    if (leaderAlive(record, child, current)) forceKillProcessTree(child.pid);
  }
}

function compactEnv(env) {
  const out = {};
  for (const [key, value] of Object.entries(env ?? {})) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

export function runNode(args, { cwd, env, log, silentMs = SILENT_MS }) {
  if (stopping) return new Promise(() => {}); // the process is about to exit
  ensureDir(path.dirname(log), "log directory");
  let fd;
  try {
    fd = fs.openSync(log, "a");
  } catch (error) {
    throw describeFsError("open log file", log, error);
  }
  let timer;
  let closed = false;
  const closeFd = () => {
    if (timer) {
      clearInterval(timer);
      timer = undefined;
    }
    if (fd !== undefined && !closed) {
      closed = true;
      try {
        fs.closeSync(fd);
      } catch (error) {
        console.warn(
          `test:changed could not close ${log}: ${error?.message ?? error}`,
        );
      }
    }
  };

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(process.execPath, args, {
        cwd,
        env: compactEnv(env),
        stdio: ["ignore", fd, fd],
        detached: !IS_WINDOWS, // a group of its own, so stopTree reaches its children
        windowsHide: true,
      });
    } catch (error) {
      closeFd();
      reject(
        describeFsError("start Node.js", String(args[0] ?? "process"), error),
      );
      return;
    }
    running.add(child);
    let size = 0;
    let quietMs = 0; // counted in ticks: a laptop that slept must not look like a hung test
    let stopped = false;
    let settled = false;
    const tick = Math.min(silentMs / 5, 30_000);
    timer = setInterval(() => {
      let now;
      try {
        now = fs.fstatSync(fd).size;
      } catch {
        return;
      }
      quietMs = now === size ? quietMs + tick : 0;
      size = now;
      if (!stopped && quietMs >= silentMs) {
        stopped = true;
        stopTree(child);
      }
    }, tick);
    timer.unref?.();
    const done = async (code, message, spawnError) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearInterval(timer);
        timer = undefined;
      }
      try {
        if (families.has(child)) await clearFamily(child);
        running.delete(child);
        if (message) {
          try {
            fs.appendFileSync(log, `\n${message}\n`);
          } catch (error) {
            console.warn(
              `test:changed could not write to log ${log}: ${error?.message ?? error}`,
            );
          }
        }
        if (stopping) {
          if (running.size === 0) process.exit(130);
          return;
        }
        if (spawnError) {
          reject(
            describeFsError(
              "run Node.js",
              String(args[0] ?? "process"),
              spawnError,
            ),
          );
        } else {
          resolve({ code, stopped });
        }
      } finally {
        closeFd();
      }
    };
    child.on("error", (err) => {
      void done(1, err.message, err);
    });
    child.on("close", (code) => {
      void done(
        stopped ? 1 : (code ?? 1),
        stopped
          ? `stopped: no output for ${Math.round(silentMs / 1000)} seconds`
          : undefined,
      );
    });
  });
}

const tail = (log, n) => {
  let fd;
  try {
    fd = fs.openSync(log, "r");
  } catch (error) {
    if (error?.code === "ENOENT") return "";
    return `(could not read log: ${describeFsError("read", log, error).message})`;
  }
  try {
    const stat = fs.fstatSync(fd);
    const bytes = Math.min(stat.size, 64 * 1024);
    const buffer = Buffer.alloc(bytes);
    if (bytes > 0) fs.readSync(fd, buffer, 0, bytes, stat.size - bytes);
    return buffer
      .toString("utf8")
      .replace(ANSI, "")
      .split("\n")
      .filter((line) => line.trim())
      .slice(-n)
      .join("\n");
  } catch (error) {
    return `(could not read log: ${describeFsError("read", log, error).message})`;
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // The read result or its diagnostic is already prepared.
    }
  }
};

// A forced stop can cut a results file off in the middle, so what cannot be read counts as absent.
const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export const readJson = (file) => {
  try {
    return parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

export const readJsonLines = (file) => {
  try {
    return fs.readFileSync(file, "utf8").split("\n").map(parse).filter(Boolean);
  } catch {
    return [];
  }
};

export function journeyFailures(report, repoRoot) {
  const failures = [];
  const walk = (suite) => {
    for (const spec of suite.specs ?? []) {
      if (spec.ok !== false) continue;
      const result = (spec.tests ?? []).flatMap((t) => t.results ?? []).at(-1);
      const error = result?.error ?? result?.errors?.[0];
      const file = error?.location?.file
        ? toRepoPath(path.relative(repoRoot, error.location.file))
        : `apps/web/tests/journeys/${spec.file}`;
      failures.push({
        name: spec.title,
        file,
        test: `apps/web/tests/journeys/${spec.file}`, // what to run again; file may be a helper
        line: error?.location?.line ?? spec.line,
        message: String(error?.message ?? result?.status ?? "failed")
          .replace(ANSI, "")
          .split("\n")
          .slice(0, 8)
          .join("\n"),
      });
    }
    (suite.suites ?? []).forEach(walk);
  };
  (report.suites ?? []).forEach(walk);
  return failures;
}

// Each package's unit tests run from that package's folder, like its own "test" script.
export function packageRuns(files, repoRoot) {
  const byDir = new Map();
  for (const file of files) {
    const dir = file.split("/").slice(0, 2).join("/");
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(file);
  }
  return [...byDir.keys()].sort().map((dir) => {
    const manifest = path.join(repoRoot, dir, "package.json");
    let pkg;
    try {
      pkg = JSON.parse(fs.readFileSync(manifest, "utf8"));
    } catch (error) {
      throw new RunnerError(
        `test:changed could not read ${toRepoPath(path.relative(repoRoot, manifest))} to resolve the package test runner: ${error?.message ?? error}`,
        { cause: error },
      );
    }
    return {
      group: `${dir.split("/")[1]}-unit`,
      dir,
      // Same loader as the package's own "test" script: not every package can resolve tsx.
      pre: /--import[ =]tsx\b/.test(pkg.scripts?.test ?? "")
        ? ["--import", "tsx"]
        : [],
      files: byDir.get(dir),
    };
  });
}

async function runGroup(
  group,
  files,
  { repoRoot, runDir, env },
  config = NODE_GROUPS[group],
) {
  const logsDir = path.join(runDir, "logs");
  ensureDir(logsDir, "run logs directory");
  const log = path.join(logsDir, `${group}.log`);
  const started = Date.now();
  let code;
  let stopped = false;
  let failures = [];

  if (group === "journeys") {
    const cwd = path.join(repoRoot, "apps/web");
    let cli;
    try {
      cli = createRequire(path.join(cwd, "package.json")).resolve(
        "@playwright/test/cli",
      );
    } catch (error) {
      throw new RunnerError(
        `test:changed could not find the Playwright CLI for browser journeys (${error?.message ?? error}). Run pnpm install in the repository root first.`,
        { cause: error },
      );
    }
    const json = path.join(logsDir, "journeys.json");
    const rel = files.map((f) =>
      toRepoPath(path.relative(cwd, path.join(repoRoot, f))),
    );
    ({ code, stopped } = await runNode(
      [cli, "test", ...rel, "--reporter=line,json"],
      {
        cwd,
        env: { ...env, PLAYWRIGHT_JSON_OUTPUT_NAME: json },
        log,
      },
    ));
    failures = journeyFailures(readJson(json) ?? {}, repoRoot);
  } else {
    const g = { extra: [], ...config };
    const cwd = path.join(repoRoot, g.dir);
    const failuresFile = path.join(logsDir, `${group}.failures.jsonl`);
    if (g.pre.includes("tsx")) {
      try {
        createRequire(path.join(cwd, "package.json")).resolve("tsx");
      } catch (error) {
        throw new RunnerError(
          `test:changed could not find tsx for ${toRepoPath(path.relative(repoRoot, cwd))} (${error?.message ?? error}). Run pnpm install in the repository root first.`,
          { cause: error },
        );
      }
    }
    ({ code, stopped } = g.setup
      ? await runNode(g.setup, { cwd, env, log })
      : { code: 0, stopped });
    if (code !== 0) {
      failures = [
        { name: `setup failed: ${g.setup.join(" ")}`, message: tail(log, 8) },
      ];
    } else {
      const rel = files.map((f) =>
        toRepoPath(path.relative(cwd, path.join(repoRoot, f))),
      );
      ({ code, stopped } = await runNode(
        [
          ...g.pre,
          "--test",
          ...g.extra,
          "--test-reporter=spec",
          "--test-reporter-destination=stdout",
          `--test-reporter=${REPORTER}`,
          `--test-reporter-destination=${failuresFile}`,
          ...rel,
        ],
        { cwd, env, log },
      ));
      failures = readJsonLines(failuresFile).map((f) => ({
        ...f,
        file: f.file ? toRepoPath(path.relative(repoRoot, f.file)) : undefined,
      }));
    }
  }
  if (stopped || (code !== 0 && failures.length === 0))
    failures.unshift({
      name: stopped ? "hung, not all tests ran" : "command failed",
      message: tail(log, 8),
    });
  return {
    group,
    files,
    ok: code === 0,
    stopped,
    seconds: (Date.now() - started) / 1000,
    failures,
    log: toRepoPath(path.relative(repoRoot, log)),
  };
}

// Runs jobs two at a time (the laptop has little memory free); results keep the jobs' order.
export async function atMostTwo(jobs, shouldStop = () => false) {
  const results = new Array(jobs.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && !shouldStop() && next < jobs.length) {
      const i = next++;
      try {
        results[i] = await jobs[i]();
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  const workers = Array.from({ length: Math.min(2, jobs.length) }, () =>
    worker(),
  );
  await Promise.all(workers);
  return results;
}

export async function runSelection(
  selection,
  { repoRoot, runDir, env = process.env },
) {
  // NODE_TEST_CONTEXT would make child test runs ignore their reporters.
  const ctx = {
    repoRoot,
    runDir,
    env: { ...env, NODE_TEST_CONTEXT: undefined },
  };
  const run = (group, files, config) =>
    files.length > 0 ? runGroup(group, files, ctx, config) : null;
  try {
    const results = await atMostTwo(
      [
        () => run("api-unit", selection.apiUnit),
        ...packageRuns(selection.packageUnit, repoRoot).map(
          (p) => () => run(p.group, p.files, p),
        ),
      ],
      () => stopping,
    );
    results.push(await run("flows", selection.flows));
    results.push(await run("journeys", selection.journeys));
    return results.filter(Boolean);
  } catch (error) {
    await stopActiveChildren();
    throw error;
  }
}
