// Runs the chosen tests with the repo's own commands; logs go to disk.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { toRepoPath } from "./select.mjs";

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
  fs.mkdirSync(baseDir, { recursive: true });
  const stamp = now.toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return fs.mkdtempSync(path.join(baseDir, `${stamp}-`));
}

const WINDOWS = process.platform === "win32";
const SILENT_MS = 15 * 60_000; // far longer than any single test takes, even on a busy machine
const GRACE_MS = 45_000; // Playwright must close its web servers itself; a stuck worker delays that
const LEFTOVER_MS = 5000;
const running = new Set();
let stopping = false;

const families = new Map(); // a command being stopped -> every process it had started by then

// Stops a command and everything it started. Off Windows it first asks, like Ctrl+C does, so
// Playwright can close its browsers and servers. Windows has no such way to ask.
function stopTree(child) {
  if (WINDOWS) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
    return;
  }
  if (families.has(child)) return;
  // shortcut: a detached program started in the instant between this list and the signal is missed;
  // track programs at their start if one is ever left behind.
  families.set(child, descendants(child.pid));
  signal(-child.pid, "SIGINT");
  setTimeout(() => {
    if (families.has(child)) signal(-child.pid, "SIGKILL"); // it has not ended yet
  }, GRACE_MS).unref();
}

function signal(pid, name) {
  try {
    process.kill(pid, name);
  } catch {
    // Already gone.
  }
}

const processes = () =>
  (spawnSync("ps", ["-eo", "pid=,ppid=,stat=,lstart="]).stdout ?? "")
    .toString()
    .split("\n")
    .map((line) => line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+)$/))
    .filter((m) => m && !m[3].startsWith("Z"))
    .map(([, pid, ppid, , started]) => ({
      pid: Number(pid),
      ppid: Number(ppid),
      started,
    }));

function descendants(pid) {
  const all = processes();
  const found = [];
  const queue = [pid];
  while (queue.length > 0) {
    const parent = queue.shift();
    for (const p of all.filter((other) => other.ppid === parent)) {
      found.push(p);
      queue.push(p.pid);
    }
  }
  return found;
}

// After the command itself ended: what it left behind, also in a process group of its own, is
// asked, then forced. The start time tells a leftover from a new process with the same number.
async function clearFamily(child) {
  const family = families.get(child) ?? [];
  families.delete(child);
  const left = () => {
    const now = processes();
    return family.filter((p) =>
      now.some((q) => q.pid === p.pid && q.started === p.started),
    );
  };
  for (const p of left()) signal(p.pid, "SIGINT");
  const end = Date.now() + LEFTOVER_MS;
  while (left().length > 0 && Date.now() < end)
    await new Promise((r) => setTimeout(r, 200));
  for (const p of left()) signal(p.pid, "SIGKILL");
  signal(-child.pid, "SIGKILL"); // anything its group started while it was stopping
}

// For Ctrl+C or a kill of this tool: nothing it started may live on.
export function stopEverything() {
  stopping = true;
  if (running.size === 0) process.exit(130);
  for (const child of running) stopTree(child);
  setTimeout(() => process.exit(130), GRACE_MS + 2 * LEFTOVER_MS);
}

export function runNode(args, { cwd, env, log, silentMs = SILENT_MS }) {
  if (stopping) return new Promise(() => {}); // the process is about to exit
  const fd = fs.openSync(log, "a");
  let timer;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd,
      env,
      stdio: ["ignore", fd, fd],
      detached: !WINDOWS, // a group of its own, so stopTree reaches its children
    });
    running.add(child);
    let size = 0;
    let quietMs = 0; // counted in ticks: a laptop that slept must not look like a hung test
    let stopped = false;
    const tick = Math.min(silentMs / 5, 30_000);
    timer = setInterval(() => {
      const now = fs.fstatSync(fd).size;
      quietMs = now === size ? quietMs + tick : 0;
      size = now;
      if (!stopped && quietMs >= silentMs) {
        stopped = true;
        stopTree(child);
      }
    }, tick);
    const done = async (code, message) => {
      if (families.has(child)) await clearFamily(child);
      running.delete(child);
      if (message) fs.appendFileSync(log, `\n${message}\n`);
      if (stopping) {
        if (running.size === 0) process.exit(130);
        return;
      }
      resolve({ code, stopped });
    };
    child.on("error", (err) => done(1, err.message));
    child.on("close", (code) =>
      stopped
        ? done(
            1,
            `stopped: no output for ${Math.round(silentMs / 1000)} seconds`,
          )
        : done(code ?? 1),
    );
  }).finally(() => {
    clearInterval(timer);
    fs.closeSync(fd);
  });
}

const tail = (log, n) =>
  fs.existsSync(log)
    ? fs
        .readFileSync(log, "utf8")
        .replace(ANSI, "")
        .split("\n")
        .filter((l) => l.trim())
        .slice(-n)
        .join("\n")
    : "";

// A forced stop can cut a results file off in the middle, so what cannot be read counts as absent.
const parse = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export const readJson = (file) =>
  fs.existsSync(file) ? parse(fs.readFileSync(file, "utf8")) : null;

export const readJsonLines = (file) =>
  fs.existsSync(file)
    ? fs.readFileSync(file, "utf8").split("\n").map(parse).filter(Boolean)
    : [];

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
    const pkg = JSON.parse(
      fs.readFileSync(path.join(repoRoot, dir, "package.json"), "utf8"),
    );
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
  fs.mkdirSync(logsDir, { recursive: true });
  const log = path.join(logsDir, `${group}.log`);
  const started = Date.now();
  let code;
  let stopped = false;
  let failures = [];

  if (group === "journeys") {
    const cwd = path.join(repoRoot, "apps/web");
    const cli = createRequire(path.join(cwd, "package.json")).resolve(
      "@playwright/test/cli",
    );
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
export async function atMostTwo(jobs) {
  const results = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await jobs[i]();
    }
  };
  await Promise.all([worker(), worker()]);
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
  const results = await atMostTwo([
    () => run("api-unit", selection.apiUnit),
    ...packageRuns(selection.packageUnit, repoRoot).map(
      (p) => () => run(p.group, p.files, p),
    ),
  ]);
  results.push(await run("flows", selection.flows));
  results.push(await run("journeys", selection.journeys));
  return results.filter(Boolean);
}
