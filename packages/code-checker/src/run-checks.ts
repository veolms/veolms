import { createHash, randomBytes } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CODING_LIMITS } from "@veolms/contracts";
import { canonicalJson } from "./canonical-json.ts";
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
/** Building a big input is not the learner's time. */
const GENERATE_LIMIT_MS = 5000;
/** All a learner is told about a big test they got wrong, or that crashed. */
export const WRONG_BIG = "Wrong answer on a big input.";
export const CRASH_BIG = "Your code stopped with an error on a big input.";
/** A stored answer longer than this is kept as its hash. */
const MAX_ANSWER_BYTES = 64 * 1024;
// An approximate compare needs the value itself, and a right one can be written
// with many more digits than the stored one.
const MAX_APPROX_BYTES = 1024 * 1024;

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
  if (
    !input.capture &&
    tests.format === "cases" &&
    tests.cases.some((test) => test.generate && !test.answer)
  )
    return {
      results: [],
      durationMs: 0,
      error: "A big test has no stored answer.",
    };
  for (const file of input.files) {
    const rel = path.relative(".", path.resolve(".", file.path));
    if (path.isAbsolute(rel) || rel === ".." || rel.startsWith(".." + path.sep))
      return {
        results: [],
        durationMs: Date.now() - began,
        error: `The file "${file.path}" is outside the lab folder.`,
      };
  }
  const generators = new Set(
    tests.format === "cases"
      ? tests.cases.flatMap((test) => test.generate?.file ?? [])
      : [],
  );
  const results: CheckResult[] = [];
  let error: string | undefined;
  // A lab with big tests gets a new folder for each case, so one case cannot
  // leave files for another; a generator's file is written for its case only.
  let shared: string | undefined;
  // Processes started early for the checks to come, by their place in the list.
  const early = new Map<number, ChildProcess>();
  try {
    if (generators.size === 0) shared = await makeFolder(input.files);
    const nodeArgs = options.harness.endsWith(".ts")
      ? ["--import", import.meta.resolve("tsx/esm"), options.harness]
      : [options.harness];
    const hookFile = fileURLToPath(
      new URL("./server-hook.cjs", import.meta.url),
    );
    const jobs: {
      base: CheckResult;
      job:
        | Omit<CaseJob, "nonce" | "dir" | "files">
        | Omit<ScriptJob, "nonce" | "dir" | "files">;
      timeoutMs: number;
      /** Set for a generated case: what the parent judges it by. */
      big?: BigCase;
    }[] =
      tests.format === "cases"
        ? tests.cases.map((test) => {
            const timeoutMs =
              test.timeoutMs ?? CODING_LIMITS.defaultTestTimeoutMs;
            return {
              timeoutMs,
              big: test.generate && {
                capture: input.capture === true,
                approx: test.compare === "approx",
                answer: test.answer,
              },
              base: {
                id: test.id,
                name: test.name,
                hidden: test.hidden,
                passed: false,
                ms: 0,
                ...(test.generate
                  ? {}
                  : {
                      call: `${input.entry.name ?? "fn"}(${test.args.map((a) => JSON.stringify(a)).join(", ")})`,
                    }),
              },
              job: {
                entry: input.entry,
                answerBytes:
                  test.compare === "approx"
                    ? MAX_APPROX_BYTES
                    : MAX_ANSWER_BYTES,
                // Never the stored answer: the learner's process could read it.
                test: {
                  id: test.id,
                  args: test.args,
                  expected: test.expected,
                  compare: test.compare,
                  timeoutMs,
                  generate: test.generate,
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
                entry: input.entry,
                node: options.node,
                hookFile,
                testSource: tests.source,
                testId: test.id,
                timeoutMs,
              },
            };
          });
    const jobFileOf = (dir: string, index: number) =>
      path.join(dir, `.veo-job-${index}.json`);
    const start = (dir: string, index: number, waits: boolean) => {
      const child = spawn(
        options.node,
        [...nodeArgs, jobFileOf(dir, index), ...(waits ? ["wait"] : [])],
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
    for (const [index, { base, job, timeoutMs, big }] of jobs.entries()) {
      if (options.signal?.aborted) break;
      if (outOfTime || Date.now() >= deadline) {
        const result: CheckResult = {
          ...base,
          message: NOT_RUN,
          // Cut off by the suite's limit: too slow, for publishing.
          ...(big && { timedOut: true }),
        };
        results.push(result);
        options.onResult?.(result);
        continue;
      }
      const own = "test" in job ? job.test.generate?.file : undefined;
      const files = input.files.filter(
        (file) => !generators.has(file.path) || file.path === own,
      );
      const dir = shared ?? (await makeFolder(files));
      // The nonce is made and written only now: a waiting process and earlier checks never see it.
      const nonce = randomBytes(16).toString("hex");
      const writeJob = () =>
        writeFile(
          jobFileOf(dir, index),
          JSON.stringify({
            ...job,
            dir,
            files: files.map((file) => file.path),
            nonce,
          }),
        );
      const runFresh = () =>
        runCase(
          options,
          nonce,
          start(dir, index, false),
          timeoutMs,
          deadline,
          big,
        );
      await writeJob();
      const waiting = early.get(index);
      early.delete(index);
      const running =
        // One that died while it waited is replaced, also when it dies as its turn comes.
        waiting && alive(waiting)
          ? runCase(
              options,
              nonce,
              waiting,
              timeoutMs,
              deadline,
              big,
              async () => {
                await writeJob();
                return options.signal?.aborted ? "aborted" : runFresh();
              },
            )
          : runFresh();
      // Only in the shared folder: a big test's own is made when its turn comes.
      if (shared) {
        const last = Math.min(jobs.length - 1, index + (options.ahead ?? 0));
        for (let next = index + 1; next <= last; next++)
          if (!early.has(next)) early.set(next, start(shared, next, true));
      }
      const outcome = await running;
      if (!shared) await removeFolder(dir);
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
    if (shared) await removeFolder(shared);
  }
  return { results, durationMs: Date.now() - began, error };
}

/** A new temporary folder holding `files`, whose paths are already checked. */
async function makeFolder(files: CheckInput["files"]) {
  const rawDir = await mkdtemp(path.join(tmpdir(), "veo-check-"));
  try {
    // The real path: on macOS the temp folder is behind a symlink (/var -> /private/var), and
    // Node's require uses real paths, so the harness's compiled-code lookup would miss.
    const dir = await realpath(rawDir);
    for (const file of files) {
      const target = path.resolve(dir, file.path);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, file.content);
    }
    return dir;
  } catch (error) {
    // Best effort: the error from above is the one the caller needs.
    await removeFolder(rawDir).catch(() => {});
    throw error;
  }
}

const removeFolder = (dir: string) =>
  rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

type BigCase = {
  capture: boolean;
  approx: boolean;
  answer?: { value?: unknown; hash?: string };
};

/** What the harness sends for a case; the last four for a big test only. */
type Raw = Partial<CheckResult> & {
  json?: unknown;
  hash?: unknown;
  problem?: unknown;
  crashed?: boolean;
};

const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

/** The sandbox's approximate compare (shared.js), for parsed JSON. */
function near(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number")
    return a === b || Math.abs(a - b) <= 1e-6;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b)
    return a === b;
  const keys = Object.keys(a);
  return (
    Array.isArray(a) === Array.isArray(b) &&
    keys.length === Object.keys(b).length &&
    keys.every(
      (key) =>
        Object.hasOwn(b, key) &&
        near(
          (a as Record<string, unknown>)[key],
          (b as Record<string, unknown>)[key],
        ),
    )
  );
}

/**
 * A big test's verdict, decided here: the learner's process holds no answer, so
 * nothing it sends can pass but the right one. A learner is told one of three
 * fixed texts, never a value or an exact time (both could carry the input out).
 */
function judgeBig(
  from: Raw,
  big: BigCase,
  timeoutMs: number,
  tooSlow: string,
): Partial<CheckResult> {
  const ms = from.ms ?? 0;
  const failed = (message: string): Partial<CheckResult> => ({
    passed: false,
    // Publishing sees the real time and what went wrong.
    ms: big.capture ? ms : 0,
    message: big.capture ? (from.message ?? message) : message,
  });
  if (from.timedOut)
    return {
      passed: false,
      timedOut: true,
      ms: big.capture ? ms : timeoutMs,
      message: tooSlow,
    };
  if (from.crashed) return failed(CRASH_BIG);
  const text = typeof from.json === "string" ? from.json : undefined;
  const hash =
    text !== undefined
      ? sha256(text)
      : typeof from.hash === "string"
        ? from.hash
        : undefined;
  if (big.capture) {
    if (typeof from.problem === "string")
      return failed(`The answer ${from.problem}.`);
    if (hash === undefined) return failed(WRONG_BIG);
    // The database cannot store a NUL or half a surrogate pair: keep the hash.
    const keep =
      text !== undefined &&
      Buffer.byteLength(text) <= MAX_ANSWER_BYTES &&
      !/\\u(0000|d[89a-f])/.test(text);
    return {
      passed: true,
      ms,
      output: keep ? { value: JSON.parse(text) } : { hash },
    };
  }
  const answer = big.answer!;
  let right = false;
  try {
    if (answer.hash !== undefined) right = hash === answer.hash;
    else if (big.approx)
      right = text !== undefined && near(JSON.parse(text), answer.value);
    else right = hash === sha256(canonicalJson(answer.value));
  } catch {
    // not JSON, or nested too deeply: wrong
  }
  return right ? { passed: true, ms: 0 } : failed(WRONG_BIG);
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
  big?: BigCase,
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
    let generating = false;
    // A big test: learner code runs only after "start".
    let started = false;
    const tooSlow = big
      ? `Too slow: over ${timeoutMs / 1000} s on a big input.`
      : `Timed out after ${timeoutMs / 1000} s. Is there a loop that never ends?`;
    const verdict = (from: Raw): Partial<CheckResult> =>
      !big || from.broken ? from : judgeBig(from, big, timeoutMs, tooSlow);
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
    const arm = (ms: number, message: string, flags?: Partial<CheckResult>) => {
      clearTimeout(timer);
      // Never past the whole suite's end; then the reason is the website's.
      const left = deadline - Date.now();
      if (ms >= left)
        [ms, message, flags] = [
          Math.max(50, left),
          STOPPED,
          big && { timedOut: true },
        ];
      timer = setTimeout(
        () => done({ passed: false, message, ms: timeoutMs, ...flags }),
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
        let message: { type: string } & Raw;
        try {
          message = JSON.parse(line.slice(marker.length));
        } catch {
          continue; // a learner line that only looks like ours
        }
        began = true;
        // Once a big test has started, a second "start" (or any other stage)
        // could only be learner code stretching its own time.
        if (big && started && message.type !== "result") continue;
        if (message.type === "generating") {
          generating = true;
          arm(
            GENERATE_LIMIT_MS,
            `The generator did not finish within ${GENERATE_LIMIT_MS / 1000} s.`,
            { broken: true },
          );
        } else if (message.type === "loading") {
          generating = false;
          arm(
            LOAD_LIMIT_MS,
            "Your code did not finish loading within 3 s. Is there a loop at the top level that never ends?",
          );
        } else if (message.type === "start") {
          generating = false;
          started = true;
          arm(timeoutMs + KILL_GRACE_MS, tooSlow, big && { timedOut: true });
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
          // Only the harness's own generator can call a run broken.
          if (big && started) delete rest.broken;
          result ??= verdict(rest); // the first result wins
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
        result ??
          verdict({
            passed: false,
            ...(big && { crashed: true }),
            message: `The checker stopped unexpectedly.${stderr ? " " + stderr.trim() : ""}`,
            ...(generating ? { broken: true } : {}),
          }),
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
