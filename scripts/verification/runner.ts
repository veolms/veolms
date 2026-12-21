import { spawn, spawnSync } from "node:child_process";
import { mkdir, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const LOG_DIR = path.join(ROOT_DIR, ".tmp", "logs");
const MAX_WORKERS = Number(process.env.MAX_WORKERS ?? 2);
const SUITE_TIMEOUT_MS = Number(process.env.SUITE_TIMEOUT_MS ?? 15 * 60 * 1000);
const KILL_GRACE_MS = Number(process.env.KILL_GRACE_MS ?? 5000);
const MAX_CAPTURE_HEAD_BYTES = 64 * 1024;
const MAX_CAPTURE_TAIL_BYTES = 512 * 1024;

const TEST_SUITES = [
  { name: "API", command: "test:api" },
  { name: "Lesson Notes", command: "test:notes" },
  { name: "Image Editor", command: "test:image-editor" },
  { name: "Web Core", command: "test:web-core" },
  {
    name: "API Flows",
    command: "test:flows",
    resource: "docker-postgres",
  },
  { name: "Browser", command: "test:browser", resource: "docker-postgres" },
];

const timestamp = new Date()
  .toISOString()
  .replaceAll(":", "-")
  .replaceAll(".", "-");

type Suite = { name: string; command: string };
type SuiteResult = {
  name: string;
  command: string;
  success: boolean;
  status: string;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  duration: number;
  timedOut: boolean;
  timeoutMs: number;
  truncated: boolean;
  omittedBytes: number;
  totalOutputBytes: number;
  output: string;
};

const results: SuiteResult[] = [];
const activeChildren = new Map<string, AnyActiveChild>();
const activeResources = new Set<string>();
let nextIndex = 0;
let interruptedSignal = null;

type AnyActiveChild = {
  child: ReturnType<typeof spawn>;
  forceTimer: NodeJS.Timeout | null;
  timeoutTimer: NodeJS.Timeout | null;
};

function createOutputCapture() {
  const headParts: Buffer[] = [];
  let headBytes = 0;
  const tailParts: Buffer[] = [];
  let tailBytes = 0;
  let totalBytes = 0;

  const append = (chunk) => {
    if (!chunk || chunk.length === 0) return;
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (headBytes < MAX_CAPTURE_HEAD_BYTES) {
      const take = Math.min(MAX_CAPTURE_HEAD_BYTES - headBytes, buffer.length);
      headParts.push(buffer.subarray(0, take));
      headBytes += take;
    }
    tailParts.push(buffer);
    tailBytes += buffer.length;
    while (tailBytes > MAX_CAPTURE_TAIL_BYTES && tailParts.length > 0) {
      const first = tailParts[0];
      const excess = tailBytes - MAX_CAPTURE_TAIL_BYTES;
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
    if (totalBytes <= MAX_CAPTURE_TAIL_BYTES) {
      return { buffer: tail, truncated: false, omittedBytes: 0, totalBytes };
    }
    if (totalBytes <= MAX_CAPTURE_HEAD_BYTES + MAX_CAPTURE_TAIL_BYTES) {
      return {
        buffer: Buffer.concat([
          head.subarray(0, totalBytes - MAX_CAPTURE_TAIL_BYTES),
          tail,
        ]),
        truncated: false,
        omittedBytes: 0,
        totalBytes,
      };
    }
    const omittedBytes = totalBytes - headBytes - tailBytes;
    return {
      buffer: Buffer.concat([
        head,
        Buffer.from(
          `\n... [output truncated: ${omittedBytes} bytes omitted; showing first ${headBytes} and last ${tailBytes} bytes] ...\n`,
          "utf8",
        ),
        tail,
      ]),
      truncated: true,
      omittedBytes,
      totalBytes,
    };
  };

  return { append, materialize };
}

function terminateChild(child, signal, { force = false } = {}) {
  if (!child?.pid) return false;
  if (process.platform === "win32") {
    // Check the actual taskkill result: a tree that is still alive must not
    // be reported as terminated. Force kills the whole tree; a graceful
    // request falls back to the direct child so the caller can escalate.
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
        // taskkill could not start; fall back below.
      }
      if (taskkillStatus === 0) return true;
      try {
        child.kill();
      } catch {
        // The child may have just exited.
      }
      return false;
    }
    try {
      child.kill();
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

function spawnSuite(command) {
  const pnpmArgs = ["run", command];
  if (process.platform === "win32") {
    return spawn(
      process.env.ComSpec || "cmd.exe",
      ["/d", "/s", "/c", "pnpm", ...pnpmArgs],
      {
        cwd: ROOT_DIR,
        shell: false,
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      },
    );
  }
  return spawn("pnpm", pnpmArgs, {
    cwd: ROOT_DIR,
    shell: false,
    env: process.env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
}

function runTest(suite: Suite): Promise<SuiteResult> {
  return new Promise((resolve) => {
    const capture = createOutputCapture();
    const startedAt = Date.now();
    let settled = false;
    let timedOut = false;
    let forceTimer = null;
    let timeoutTimer = null;

    console.log(`▶ Starting: ${suite.name}`);

    const child = spawnSuite(suite.command);
    activeChildren.set(suite.command, { child, forceTimer, timeoutTimer });

    const finish = (data) => {
      if (settled) return;
      settled = true;
      // On a timed-out or cancelled run the suite leader may exit while a
      // descendant still holds the output pipes; make sure the whole process
      // group is gone before we discard the escalation timer, so the timer
      // can never be the last thing keeping an orphan alive.
      if (timedOut || interruptedSignal !== null) {
        terminateChild(child, "SIGKILL", { force: true });
      }
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (forceTimer) clearTimeout(forceTimer);
      const active = activeChildren.get(suite.command);
      if (active?.forceTimer) clearTimeout(active.forceTimer);
      activeChildren.delete(suite.command);
      const duration = Date.now() - startedAt;
      const output = capture.materialize();
      const interrupted = interruptedSignal !== null;
      const cancelled = interrupted && !timedOut;
      const success = !cancelled && !timedOut && data.code === 0;
      resolve({
        ...suite,
        success,
        status: cancelled
          ? "cancelled"
          : timedOut
            ? "timed_out"
            : success
              ? "passed"
              : "failed",
        exitCode: data.code ?? null,
        signal: data.signal ?? null,
        duration,
        timedOut,
        timeoutMs: SUITE_TIMEOUT_MS,
        truncated: output.truncated,
        omittedBytes: output.omittedBytes,
        totalOutputBytes: output.totalBytes,
        output: output.buffer.toString("utf8"),
      });
    };

    const requestTermination = (signal) => {
      if (settled) return;
      // On Windows there is no signal delivery to the process group; terminate
      // the whole tree up front so a graceful request still stops descendants.
      if (process.platform === "win32") {
        terminateChild(child, signal, { force: true });
        const active = activeChildren.get(suite.command);
        if (active && signal !== "SIGKILL" && !active.forceTimer) {
          active.forceTimer = setTimeout(() => {
            if (!settled) {
              terminateChild(child, "SIGKILL", { force: true });
            }
          }, KILL_GRACE_MS);
        }
        return;
      }
      terminateChild(child, signal, { force: signal === "SIGKILL" });
      if (signal !== "SIGKILL") {
        const active = activeChildren.get(suite.command);
        if (active && !active.forceTimer) {
          active.forceTimer = setTimeout(() => {
            if (!settled) {
              // The suite leader may already have exited while a descendant
              // still holds the output pipes; escalate the process group
              // regardless so the run never blocks on a lingering child.
              terminateChild(child, "SIGKILL", { force: true });
            }
          }, KILL_GRACE_MS);
        }
      }
    };

    child.stdout.on("data", (chunk) => capture.append(chunk));
    child.stderr.on("data", (chunk) => capture.append(chunk));
    child.on("error", (error) => {
      capture.append(`\nProcess error: ${error.message}\n`);
      finish({ code: null, signal: null });
    });
    child.on("close", (code, signal) => {
      finish({ code, signal });
    });

    if (Number.isFinite(SUITE_TIMEOUT_MS) && SUITE_TIMEOUT_MS > 0) {
      timeoutTimer = setTimeout(() => {
        if (settled) return;
        timedOut = true;
        requestTermination("SIGTERM");
      }, SUITE_TIMEOUT_MS);
      const active = activeChildren.get(suite.command);
      if (active) active.timeoutTimer = timeoutTimer;
    }
  });
}

async function writeLogAtomic(filePath, content) {
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await writeFile(tempPath, content, "utf8");
    await rename(tempPath, filePath);
  } catch (error) {
    try {
      await unlink(tempPath);
    } catch {
      // Best effort cleanup.
    }
    throw error;
  }
}

async function claimNextSuite() {
  // Suites are claimed once. A suite whose shared resource is contended is
  // not skipped: the worker waits and retries so it is never dropped.
  for (;;) {
    if (interruptedSignal !== null) return null;
    const index = nextIndex++;
    if (index >= TEST_SUITES.length) return null;
    const suite = TEST_SUITES[index];
    const resource = suite.resource ?? null;
    if (resource && activeResources.has(resource)) {
      // Give the claim back and wait for the resource to free up.
      nextIndex -= 1;
      await new Promise((resolve) => setTimeout(resolve, 100));
      continue;
    }
    if (resource) activeResources.add(resource);
    return suite;
  }
}

async function worker() {
  while (true) {
    if (interruptedSignal !== null) return;
    const suite = await claimNextSuite();
    if (suite === null) return;

    const resource = suite.resource ?? null;
    try {
      const result = await runTest(suite);
      results.push(result);

      if (result.success) {
        console.log(
          `✓ ${suite.name} passed (${(result.duration / 1000).toFixed(1)}s)`,
        );
      } else {
        const logFile = path.join(LOG_DIR, `${timestamp}-${suite.command}.log`);
        await writeLogAtomic(
          logFile,
          [
            `Test suite: ${suite.name}`,
            `Command: pnpm run ${suite.command}`,
            `Status: ${result.status}`,
            `Exit code: ${result.exitCode ?? "unknown"}`,
            `Signal: ${result.signal ?? "none"}`,
            `Timeout: ${result.timeoutMs}ms`,
            `Truncated: ${result.truncated ? `${result.omittedBytes} bytes omitted` : "no"}`,
            `Duration: ${(result.duration / 1000).toFixed(2)}s`,
            "",
            "========== FAILED TEST OUTPUT ==========",
            result.output,
          ].join("\n"),
        );

        console.error(`✗ ${suite.name} ${result.status}`);
        console.error(`  Error log: ${path.relative(ROOT_DIR, logFile)}`);
      }
    } finally {
      if (resource) activeResources.delete(resource);
    }
  }
}

async function main() {
  if (!Number.isInteger(MAX_WORKERS) || MAX_WORKERS < 1) {
    throw new Error("MAX_WORKERS must be a positive integer.");
  }
  if (!Number.isFinite(SUITE_TIMEOUT_MS) || SUITE_TIMEOUT_MS <= 0) {
    throw new Error("SUITE_TIMEOUT_MS must be a positive number.");
  }
  if (!Number.isFinite(KILL_GRACE_MS) || KILL_GRACE_MS < 0) {
    throw new Error("KILL_GRACE_MS must be a non-negative number.");
  }

  await mkdir(LOG_DIR, { recursive: true });

  console.log("VeoLMS Parallel Test Runner");
  console.log(`Workers: ${MAX_WORKERS}`);
  console.log(`Suites: ${TEST_SUITES.length}`);
  console.log(`Logs: ${path.relative(ROOT_DIR, LOG_DIR)}`);
  console.log("");

  const startedAt = Date.now();
  const workerCount = Math.min(MAX_WORKERS, TEST_SUITES.length);
  const handleSignal = (signal) => {
    if (interruptedSignal === null) {
      interruptedSignal = signal;
      for (const [key, active] of activeChildren.entries()) {
        // Send SIGTERM to the whole process group; if the suite leader has
        // already exited but a descendant still holds the output pipes, the
        // force timer escalates the group so the run cannot block forever.
        terminateChild(active.child, "SIGTERM");
        if (!active.forceTimer) {
          active.forceTimer = setTimeout(() => {
            // Only escalate while the entry is still active: finish()
            // deletes it once the suite settles (which is about the whole
            // group, not the leader's own exit field).
            if (activeChildren.get(key) === active) {
              terminateChild(active.child, "SIGKILL", { force: true });
            }
          }, KILL_GRACE_MS);
        }
      }
    } else {
      for (const active of activeChildren.values()) {
        if (active.forceTimer) clearTimeout(active.forceTimer);
        terminateChild(active.child, "SIGKILL", { force: true });
      }
    }
  };
  const onSigint = () => handleSignal("SIGINT");
  const onSigterm = () => handleSignal("SIGTERM");
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);

  try {
    // Wait for every worker to settle before removing the cancellation
    // handlers, so an early failure in one worker cannot leave other active
    // workers running without signal handling. Propagate the first failure
    // once all of them have drained.
    const outcomes = await Promise.allSettled(
      Array.from({ length: workerCount }, () => worker()),
    );
    const failedWorker = outcomes.find(
      (outcome): outcome is PromiseRejectedResult =>
        outcome.status === "rejected",
    );
    if (failedWorker) throw failedWorker.reason;
  } finally {
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
  }

  const failed = results.filter((result) => !result.success);
  const passed = results.filter((result) => result.success);

  console.log("\n========== TEST SUMMARY ==========");
  console.log(`Passed: ${passed.length}`);
  console.log(`Failed: ${failed.length}`);
  console.log(`Total time: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
  if (interruptedSignal) {
    console.log(`Interrupted by: ${interruptedSignal}`);
  }

  if (failed.length > 0) {
    console.error("\nFailed suites:");
    for (const result of failed) {
      console.error(`- ${result.name} (${result.status})`);
    }
    process.exitCode =
      interruptedSignal === "SIGINT"
        ? 130
        : interruptedSignal === "SIGTERM"
          ? 143
          : 1;
  } else if (interruptedSignal) {
    process.exitCode = interruptedSignal === "SIGINT" ? 130 : 143;
  } else {
    console.log("\nAll test suites passed!");
  }
}

main().catch((error) => {
  console.error("Test runner error:", error);
  process.exitCode = 1;
});
