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
    let outOfTime = false;
    for (const [index, { base, job, timeoutMs }] of jobs.entries()) {
      if (options.signal?.aborted) break;
      if (outOfTime || Date.now() >= deadline) {
        const result: CheckResult = { ...base, message: NOT_RUN };
        results.push(result);
        options.onResult?.(result);
        continue;
      }
      const jobFile = path.join(dir, `.veo-job-${index}.json`);
      const nonce = randomBytes(16).toString("hex");
      await writeFile(jobFile, JSON.stringify({ ...job, nonce }));
      const outcome = await runCase(
        options,
        nonce,
        [...nodeArgs, jobFile],
        dir,
        timeoutMs,
        deadline,
      );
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

/** Runs one harness process; resolves "aborted" when the signal fires first. */
function runCase(
  options: CheckOptions,
  nonce: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
  deadline: number,
): Promise<Outcome | "aborted"> {
  return new Promise((resolve) => {
    const child = spawn(options.node, args, {
      shell: false,
      cwd,
      env: options.env ?? defaultEnv(options.node),
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    let timer: NodeJS.Timeout | undefined;
    let settled = false;
    let result: Partial<CheckResult> | undefined;
    let buffer = "";
    const marker = PREFIX + nonce + " ";
    let stderr = "";
    const done = (value: Outcome | "aborted") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      // Wait for the process to go: Windows cannot delete its working folder while it runs.
      if (child.exitCode === null && child.signalCode === null) {
        // A stuck kill must not hang the caller: give up waiting after 2 s.
        const giveUp = setTimeout(() => resolve(value), 2000);
        child.once("close", () => {
          clearTimeout(giveUp);
          resolve(value);
        });
        killTree(child);
      } else resolve(value);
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

    child.stdout.on("data", (chunk: Buffer) => {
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
    child.stderr.on(
      "data",
      (chunk: Buffer) => (stderr = (stderr + chunk).slice(-500)),
    );
    child.on("error", (error) =>
      done({ unavailable: `Could not start Node: ${error.message}` }),
    );
    child.on("close", () =>
      done(
        result ?? {
          passed: false,
          message: `The checker stopped unexpectedly.${stderr ? " " + stderr.trim() : ""}`,
        },
      ),
    );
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
