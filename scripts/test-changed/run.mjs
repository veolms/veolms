// Runs the chosen tests with the repo's own commands; logs go to disk.
import { spawn } from "node:child_process";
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

function runNode(args, { cwd, env, log }) {
  const fd = fs.openSync(log, "a");
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd,
      env,
      stdio: ["ignore", fd, fd],
    });
    child.on("error", (err) => {
      fs.appendFileSync(log, `\n${err.message}\n`);
      resolve(1);
    });
    child.on("close", (code) => resolve(code ?? 1));
  }).finally(() => fs.closeSync(fd));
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

const readJsonLines = (file) =>
  fs.existsSync(file)
    ? fs
        .readFileSync(file, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l))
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
    code = await runNode([cli, "test", ...rel, "--reporter=line,json"], {
      cwd,
      env: { ...env, PLAYWRIGHT_JSON_OUTPUT_NAME: json },
      log,
    });
    if (fs.existsSync(json))
      failures = journeyFailures(
        JSON.parse(fs.readFileSync(json, "utf8")),
        repoRoot,
      );
  } else {
    const g = { extra: [], ...config };
    const cwd = path.join(repoRoot, g.dir);
    const failuresFile = path.join(logsDir, `${group}.failures.jsonl`);
    code = g.setup ? await runNode(g.setup, { cwd, env, log }) : 0;
    if (code !== 0) {
      failures = [
        { name: `setup failed: ${g.setup.join(" ")}`, message: tail(log, 8) },
      ];
    } else {
      const rel = files.map((f) =>
        toRepoPath(path.relative(cwd, path.join(repoRoot, f))),
      );
      code = await runNode(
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
      );
      failures = readJsonLines(failuresFile).map((f) => ({
        ...f,
        file: f.file ? toRepoPath(path.relative(repoRoot, f.file)) : undefined,
      }));
    }
  }
  if (code !== 0 && failures.length === 0)
    failures = [{ name: "command failed", message: tail(log, 8) }];
  return {
    group,
    files,
    ok: code === 0,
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
