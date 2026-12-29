import { randomBytes } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CODING_LIMITS } from "@veolms/contracts";
import {
  PREFIX,
  type CaseJob,
  type CheckInput,
  type CheckOptions,
  type CheckReport,
  type CheckResult,
  type ScriptJob,
} from "./types.ts";

const KILL_GRACE_MS = 300;
// The website gives the code 3 s to load; node (and tsx) start-up is not counted.
const LOAD_LIMIT_MS = 3000;
/** The website stops the whole suite after 10 s (runner.ts SUITE_TIMEOUT_MS). */
export const SUITE_TIMEOUT_MS = 10_000;
const STOPPED = "Stopped: the tests ran out of time.";
const NOT_RUN = "Not run: the tests ran out of time.";

/** VS Code has no separate node inside it: its own program acts as one when this is set. */
export const runAsNode = (node: string): Record<string, string> =>
  process.versions.electron && node === process.execPath
    ? { ELECTRON_RUN_AS_NODE: "1" }
    : {};

/** Only what node needs to start; the parent's secrets stay out. */
function defaultEnv(node: string): Record<string, string> {
  const env: Record<string, string> = runAsNode(node);
  for (const key of ["PATH", "SystemRoot", "TEMP", "TMP"]) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

export async function runChecks(
  input: CheckInput,
  options: CheckOptions,
): Promise<CheckReport> {
  const began = Date.now();
  const deadline = began + (options.suiteTimeoutMs ?? SUITE_TIMEOUT_MS);
  const { tests } = input;
  const rawDir = await mkdtemp(path.join(tmpdir(), "veo-check-"));
  // The real path: on macOS the temp folder is behind a symlink (/var -> /private/var), and
  // Node's require uses real paths, so the harness's compiled-code lookup would miss.
  let dir: string;
  try {
    dir = await realpath(rawDir);
  } catch (err) {
    // mkdtemp succeeded but realpath did not: clean up the folder it made before giving up.
    try {
      await rm(rawDir, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
    } catch {
      // best effort: the realpath error below is the one the caller needs
    }
    throw err;
  }
  const results: CheckResult[] = [];
  let error: string | undefined;
  // Processes started early for the checks to come, by their place in the list.
  const early = new Map<number, ChildProcess>();
  try {
    for (const file of input.files) {
      const target = path.resolve(dir, file.path);
      const rel = path.relative(dir, target);
      if (
        path.isAbsolute(rel) ||
        rel === ".." ||
        rel.startsWith(".." + path.sep)
      )
        return {
          results: [],
          durationMs: Date.now() - began,
          error: `The file "${file.path}" is outside the lab folder.`,
        };
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, file.content);
    }
    const nodeArgs = options.harness.endsWith(".ts")
      ? ["--import", import.meta.resolve("tsx/esm"), options.harness]
      : [options.harness];
    const files = input.files.map((file) => file.path);
    const hookFile = fileURLToPath(
      new URL("./server-hook.cjs", import.meta.url),
    );
    const jobs: {
      base: CheckResult;
      job: Omit<CaseJob, "nonce"> | Omit<ScriptJob, "nonce">;
      timeoutMs: number;
    }[] =
      tests.format === "cases"
        ? tests.cases.map((test) => {
            const timeoutMs =
              test.timeoutMs ?? CODING_LIMITS.defaultTestTimeoutMs;
            return {
              timeoutMs,
              base: {
                id: test.id,
                name: test.name,
                hidden: test.hidden,
                passed: false,
                ms: 0,
                call: `${input.entry.name ?? "fn"}(${test.args.map((a) => JSON.stringify(a)).join(", ")})`,
              },
              job: {
                dir,
                entry: input.entry,
                files,
                test: {
                  id: test.id,
                  args: test.args,
                  expected: test.expected,
                  compare: test.compare,
                  timeoutMs,
                },
              },
            };
          })
        : tests.tests.map((test) => {
            const timeoutMs =
              tests.timeoutMs ?? CODING_LIMITS.defaultTestTimeoutMs;
            return {
              timeoutMs,
              base: {
                id: test.id,
                name: test.name,
                hidden: test.hidden,
                passed: false,
                ms: 0,
              },
              job: {
                dir,
                entry: input.entry,
                files,
                node: options.node,
                hookFile,
                testSource: tests.source,
                testId: test.id,
                timeoutMs,
              },
            };
          });
    const jobFileOf = (index: number) =>
      path.join(dir, `.veo-job-${index}.json`);
    const start = (index: number, waits: boolean) => {
      const child = spawn(
        options.node,
        [...nodeArgs, jobFileOf(index), ...(waits ? ["wait"] : [])],
        {
          shell: false,
          cwd: dir,
          env: options.env ?? defaultEnv(options.node),
          stdio: [waits ? "pipe" : "ignore", "pipe", "pipe"],
          detached: process.platform !== "win32",
        },
      );
      // One that fails while nobody waits for it yet must not crash us; alive() finds it.
      child.on("error", () => {});
      child.stdin?.on("error", () => {});
      return child;
    };
    let outOfTime = false;
    for (const [index, { base, job, timeoutMs }] of jobs.entries()) {
      if (options.signal?.aborted) break;
      if (outOfTime || Date.now() >= deadline) {
        const result: CheckResult = { ...base, message: NOT_RUN };
        results.push(result);
        options.onResult?.(result);
        continue;
      }
      // The nonce is made and written only now: a waiting process and earlier checks never see it.
      const nonce = randomBytes(16).toString("hex");
      const writeJob = () =>
        writeFile(jobFileOf(index), JSON.stringify({ ...job, nonce }));
      const runFresh = () =>
        runCase(options, nonce, start(index, false), timeoutMs, deadline);
      await writeJob();
      const waiting = early.get(index);
      early.delete(index);
      const running =
        // One that died while it waited is replaced, also when it dies as its turn comes.
        waiting && alive(waiting)
          ? runCase(options, nonce, waiting, timeoutMs, deadline, async () => {
              await writeJob();
              return options.signal?.aborted ? "aborted" : runFresh();
            })
          : runFresh();
      const last = Math.min(jobs.length - 1, index + (options.ahead ?? 0));
      for (let next = index + 1; next <= last; next++)
        if (!early.has(next)) early.set(next, start(next, true));
      const outcome = await running;
      if (outcome === "aborted") break;
      if ("unavailable" in outcome) {
        // Node itself would not start: not a verdict on the learner's code.
        error = outcome.unavailable;
        break;
      }
      if (outcome.message === STOPPED) outOfTime = true;
      const result: CheckResult = { ...base, ...outcome };
      results.push(result);
      options.onResult?.(result);
    }
    if (options.signal?.aborted) error = "Stopped.";
  } finally {
    // They have run nothing of the learner's, so there is no program of theirs to stop.
    await Promise.all(
      [...early.values()].map((child) =>
        stop(child, () => child.kill("SIGKILL")),
      ),
    );
    await rm(dir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
  return { results, durationMs: Date.now() - began, error };
}

type Outcome = Partial<CheckResult> | { unavailable: string };

const alive = (child: ChildProcess) =>
  child.pid !== undefined &&
  child.exitCode === null &&
  child.signalCode === null;

/** Kills it and waits for it to go: Windows cannot delete its working folder while it runs. */
function stop(child: ChildProcess, kill: () => void) {
  return new Promise<void>((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve();
    // A stuck kill must not hang the caller: give up waiting after 2 s.
    const giveUp = setTimeout(resolve, 2000);
    child.once("close", () => {
      clearTimeout(giveUp);
      resolve();
    });
    kill();
  });
}

/** Runs one harness process; resolves "aborted" when the signal fires first. */
function runCase(
  options: CheckOptions,
  nonce: string,
  child: ChildProcess,
  timeoutMs: number,
  deadline: number,
  /** Runs the check again when this process went away before any learner code. */
  again?: () => Promise<Outcome | "aborted">,
): Promise<Outcome | "aborted"> {
  return new Promise((resolve) => {
    // A waiting process is told to go, and its stdin ends here; the others have none.
    child.stdin?.end("go");
    let timer: NodeJS.Timeout | undefined;
    let settled = false;
    let began = false;
    let result: Partial<CheckResult> | undefined;
    let buffer = "";
    const marker = PREFIX + nonce + " ";
    let stderr = "";
    const done = (
      value: Outcome | "aborted" | Promise<Outcome | "aborted">,
    ) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      void stop(child, () => killTree(child)).then(() => resolve(value));
    };
    const onAbort = () => done("aborted");
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const arm = (ms: number, message: string) => {
      clearTimeout(timer);
      // Never past the whole suite's end; then the reason is the website's.
      const left = deadline - Date.now();
      if (ms >= left) [ms, message] = [Math.max(50, left), STOPPED];
      timer = setTimeout(
        () => done({ passed: false, message, ms: timeoutMs }),
        ms,
      );
    };
    // Start-up of node is not the learner's time; the clock starts when the harness says so.
    arm(30_000, "The checker did not start.");

    child.stdout!.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith(marker)) continue;
        let message: { type: string } & Partial<CheckResult>;
        try {
          message = JSON.parse(line.slice(marker.length));
        } catch {
          continue; // a learner line that only looks like ours
        }
        began = true;
        if (message.type === "loading") {
          arm(
            LOAD_LIMIT_MS,
            "Your code did not finish loading within 3 s. Is there a loop at the top level that never ends?",
          );
        } else if (message.type === "start") {
          arm(
            timeoutMs + KILL_GRACE_MS,
            `Timed out after ${timeoutMs / 1000} s. Is there a loop that never ends?`,
          );
        } else if (message.type === "waiting") {
          // server() waiting for the server (up to 5 s) is not the test's time.
          arm(
            5000 + KILL_GRACE_MS + 1000,
            "Your server did not start listening within 5 s.",
          );
        } else if (message.type === "resumed") {
          arm(
            ((message as { remainingMs?: number }).remainingMs ?? 0) +
              KILL_GRACE_MS,
            `Timed out after ${timeoutMs / 1000} s. Is there a loop that never ends?`,
          );
        } else if (message.type === "result") {
          const { type: _type, ...rest } = message;
          result ??= rest; // the first result wins
        }
      }
    });
    child.stderr!.on(
      "data",
      (chunk: Buffer) => (stderr = (stderr + chunk).slice(-500)),
    );
    child.on("error", (error) =>
      done({ unavailable: `Could not start Node: ${error.message}` }),
    );
    child.on("close", () => {
      if (settled) return;
      if (again && !began) return done(again());
      done(
        result ?? {
          passed: false,
          message: `The checker stopped unexpectedly.${stderr ? " " + stderr.trim() : ""}`,
        },
      );
    });
  });
}

/** Stops the harness and any server or program it started. */
function killTree(child: ChildProcess) {
  if (child.pid === undefined) return;
  if (process.platform === "win32")
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
    });
  else {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      child.kill("SIGKILL");
    }
  }
}
