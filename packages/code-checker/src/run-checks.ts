import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { CODING_LIMITS } from "@veolms/contracts";
import {
  PREFIX,
  type CaseJob,
  type CheckInput,
  type CheckOptions,
  type CheckReport,
  type CheckResult,
} from "./types.ts";

const KILL_GRACE_MS = 300;
// The website gives the code 3 s to load; node (and tsx) start-up is not counted.
const LOAD_LIMIT_MS = 3000;

export async function runChecks(
  input: CheckInput,
  options: CheckOptions,
): Promise<CheckReport> {
  const began = Date.now();
  const { tests } = input;
  if (tests.format !== "cases") {
    return {
      results: [],
      durationMs: 0,
      error: "This check format is not supported yet.",
    };
  }
  const dir = await mkdtemp(path.join(tmpdir(), "veo-check-"));
  const results: CheckResult[] = [];
  let error: string | undefined;
  try {
    for (const file of input.files) {
      const target = path.resolve(dir, file.path);
      if (path.relative(dir, target).startsWith("..")) continue; // never write outside the folder
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, file.content);
    }
    const nodeArgs = options.harness.endsWith(".ts")
      ? ["--import", import.meta.resolve("tsx/esm"), options.harness]
      : [options.harness];
    const files = input.files.map((file) => file.path);
    for (const [index, test] of tests.cases.entries()) {
      if (options.signal?.aborted) break;
      const timeoutMs = test.timeoutMs ?? CODING_LIMITS.defaultTestTimeoutMs;
      const job: CaseJob = {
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
      };
      const jobFile = path.join(dir, `.veo-job-${index}.json`);
      await writeFile(jobFile, JSON.stringify(job));
      const outcome = await runCase(
        options,
        [...nodeArgs, jobFile],
        dir,
        timeoutMs,
      );
      if (outcome === "aborted") break;
      const result: CheckResult = {
        id: test.id,
        name: test.name,
        hidden: test.hidden,
        passed: false,
        ms: 0,
        call: `${input.entry.name ?? "fn"}(${test.args.map((a) => JSON.stringify(a)).join(", ")})`,
        ...outcome,
      };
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

type Outcome = Partial<CheckResult>;

/** Runs one harness process; resolves "aborted" when the signal fires first. */
function runCase(
  options: CheckOptions,
  args: string[],
  cwd: string,
  timeoutMs: number,
): Promise<Outcome | "aborted"> {
  return new Promise((resolve) => {
    const child = spawn(options.node, args, {
      shell: false,
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let timer: NodeJS.Timeout | undefined;
    let settled = false;
    let result: Outcome | undefined;
    let buffer = "";
    let stderr = "";
    const done = (value: Outcome | "aborted") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      // Wait for the process to go: Windows cannot delete its working folder while it runs.
      if (child.exitCode === null && child.signalCode === null) {
        child.once("close", () => resolve(value));
        child.kill();
      } else resolve(value);
    };
    const onAbort = () => done("aborted");
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const arm = (ms: number, message: string) => {
      clearTimeout(timer);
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
        if (!line.startsWith(PREFIX)) continue;
        const message = JSON.parse(line.slice(PREFIX.length)) as {
          type: string;
        } & Outcome;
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
        } else if (message.type === "result") {
          const { type: _type, ...rest } = message;
          result = rest;
        }
      }
    });
    child.stderr.on(
      "data",
      (chunk: Buffer) => (stderr = (stderr + chunk).slice(-500)),
    );
    child.on("error", (error) =>
      done({
        passed: false,
        message: `Could not start Node: ${error.message}`,
      }),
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
