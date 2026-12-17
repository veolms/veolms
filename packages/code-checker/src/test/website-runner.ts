import { readFileSync } from "node:fs";
import path from "node:path";
import { Worker } from "node:worker_threads";
import type { CheckInput } from "../types.ts";
import { compileModule, needsCompile } from "../compile.ts";

/** What the website's sandbox says about one test. */
export interface WebsiteVerdict {
  passed: boolean;
  message?: string;
}

const root = path.resolve(import.meta.dirname, "../../../..");
const sandbox = path.join(root, "apps/web/src/coding-practice/runner/sandbox");
const read = (p: string) => readFileSync(p, "utf8");
const shared = read(path.resolve(import.meta.dirname, "../sandbox/shared.js"));

const LOAD_BUDGET_MS = 3000;
const SUITE_TIMEOUT_MS = 10_000;
const DEFAULT_TEST_TIMEOUT_MS = 2000;

/** The sandbox's global is `self`: a worker thread's own realm, with a fake `postMessage`/`addEventListener`. */
const BOOT = `
const { parentPort, workerData } = require("node:worker_threads");
const vm = require("node:vm");
const proc = process;
globalThis.self = globalThis;
globalThis.postMessage = (m) => parentPort.postMessage(m);
globalThis.addEventListener = (type, fn) => {
  if (type === "unhandledrejection")
    proc.on("unhandledRejection", (reason) => fn({ reason, preventDefault() {} }));
};
// A browser Worker has none of Node's own globals: learner code must not see them.
for (const name of ["process", "Buffer", "setImmediate", "clearImmediate", "global", "require", "module", "exports", "__filename", "__dirname"])
  delete globalThis[name];
vm.runInThisContext(workerData.source);
globalThis.onmessage({ data: workerData.job });
`;

const compiled = (p: string, content: string) =>
  needsCompile(p, content) ? compileModule(p, content) : content;

/** Builds the job exactly as apps/web runner.ts does (runFunction / runNode). */
async function buildJob(input: CheckInput) {
  if (input.kind === "function") {
    if (input.tests.format !== "cases") throw new Error("function needs cases");
    const files: Record<string, string> = {};
    for (const f of input.files)
      files[f.path] = await compiled(f.path, f.content);
    const cases = input.tests.cases.map((t) => ({
      id: t.id,
      args: t.args,
      expected: t.expected,
      compare: t.compare,
      timeoutMs: t.timeoutMs,
    }));
    return {
      source: `${shared}\n${read(path.join(sandbox, "worker.js"))}`,
      job: {
        files,
        entry: input.entry,
        cases,
        mocks: undefined,
        defaultTimeoutMs: DEFAULT_TEST_TIMEOUT_MS,
        suiteTimeoutMs: SUITE_TIMEOUT_MS,
        paths: Object.keys(files),
        collect: false,
      },
    };
  }
  if (input.tests.format !== "script") throw new Error("node needs a script");
  const code: Record<string, string> = {};
  const raw: Record<string, string> = {};
  for (const f of input.files) {
    raw[f.path] = f.content;
    code[f.path] = /\.(js|cjs|mjs|ts)$/.test(f.path)
      ? await compiled(f.path, f.content)
      : f.content;
  }
  const testsPath = /\.tsx?$/.test(input.entry.file) ? "tests.ts" : "tests.js";
  const src = input.tests.source;
  const testSource = src.trim() ? await compiled(testsPath, src) : "";
  return {
    source: `${shared}\n${read(path.join(sandbox, "node.js"))}`,
    job: {
      kind: "node",
      code,
      raw,
      entry: input.entry,
      testSource,
      cases: input.tests.tests.map((t) => ({ id: t.id, hidden: t.hidden })),
      only: "all",
      discover: false,
      defaultTimeoutMs: input.tests.timeoutMs || DEFAULT_TEST_TIMEOUT_MS,
      suiteTimeoutMs: SUITE_TIMEOUT_MS,
      paths: Object.keys(code),
    },
  };
}

type Msg = Record<string, any>;

/** Plays the website's broker (sandbox/broker.js): per-test clock, terminate and restart the rest. */
export async function runOnWebsiteSandboxDetailed(
  input: CheckInput,
): Promise<Map<string, WebsiteVerdict>> {
  const { source, job } = await buildJob(input);
  const verdicts = new Map<string, WebsiteVerdict>();
  const deadline = Date.now() + SUITE_TIMEOUT_MS;
  const ids = () => (job.cases as { id: string }[]).map((c) => c.id);

  await new Promise<void>((resolve) => {
    let worker: Worker | undefined;
    let timer: NodeJS.Timeout | undefined;
    let current: Msg | null = null;

    const finish = () => {
      clearTimeout(timer);
      void worker?.terminate();
      resolve();
    };
    // Every test not finished counts as failed, with the reason given.
    const failRest = (message: string) => {
      for (const id of ids())
        if (!verdicts.has(id)) verdicts.set(id, { passed: false, message });
    };
    const onTimeout = () => {
      void worker?.terminate();
      if (!current) {
        failRest(
          "Your code did not finish loading within 3 s. Is there a loop at the top level that never ends?",
        );
        return finish();
      }
      const outOfTime = Date.now() >= deadline;
      verdicts.set(current.id, {
        passed: false,
        message: outOfTime
          ? "Stopped: the tests ran out of time."
          : `Timed out after ${current.timeoutMs / 1000} s. Is there a loop that never ends?`,
      });
      const next = current.index + 1;
      if (!outOfTime && next < (job.cases as unknown[]).length)
        return spawn(next);
      failRest("Not run: the tests ran out of time.");
      finish();
    };
    const spawn = (startIndex: number) => {
      current = null;
      clearTimeout(timer);
      timer = setTimeout(onTimeout, LOAD_BUDGET_MS);
      const w = new Worker(BOOT, {
        eval: true,
        workerData: {
          source,
          job: { ...job, startIndex, respawned: startIndex > 0 },
        },
      });
      worker = w;
      w.on("message", (message: Msg) => {
        if (worker !== w) return;
        if (message.type === "loaded") return clearTimeout(timer);
        if (message.type === "test-start") {
          current = message;
          clearTimeout(timer);
          timer = setTimeout(
            onTimeout,
            Math.max(
              50,
              Math.min(message.timeoutMs + 300, deadline - Date.now()),
            ),
          );
        } else if (message.type === "test-result") {
          clearTimeout(timer);
          current = null;
          verdicts.set(message.id, {
            passed: Boolean(message.passed),
            message: message.message,
          });
        } else if (message.type === "fatal") {
          failRest(message.message ?? "Your code could not run.");
          finish();
        } else if (message.type === "done") finish();
      });
      w.on("error", (e) => {
        if (worker !== w) return;
        failRest(String(e?.message ?? "The code runner stopped."));
        finish();
      });
    };
    spawn(0);
  });
  for (const id of ids())
    if (!verdicts.has(id))
      verdicts.set(id, { passed: false, message: "Not run." });
  return verdicts;
}

/** id -> passed, as the website's sandbox would decide. */
export async function runOnWebsiteSandbox(
  input: CheckInput,
): Promise<Map<string, boolean>> {
  const detailed = await runOnWebsiteSandboxDetailed(input);
  return new Map([...detailed].map(([id, v]) => [id, v.passed]));
}
