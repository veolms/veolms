/*
 * Runs ONE case of a function lab in real Node, with the website sandbox's
 * rules (apps/web/src/coding-practice/runner/sandbox/worker.js). Started by
 * run-checks as `node [--import tsx] harness <job.json>`; talks by stdout
 * lines that start with PREFIX (learner console output is ignored).
 */
import { readFileSync, rmSync, writeSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import { compileModule, loadCompiler, needsCompile } from "./compile.ts";
import { pristine } from "./pristine.ts";
import { snapshot } from "./snapshot.ts";
import { createTestApi, type Veo } from "./test-api.ts";
import { PREFIX, type CaseJob, type ScriptJob } from "./types.ts";

let nonce = "";
let sent = false;

// A test may replace process.exit; the harness keeps the real one.
const realExit = process.exit.bind(process);
// Learner code can replace fs.writeSync (and re-sync the ESM binding), so the harness
// keeps the originals it reports through; every other built-in is covered by pristine().
const rawWrite = writeSync;
// The line is encoded by hand: Buffer.from and TextEncoder run code the learner can lock.
const nativeSlice = String.prototype.slice;
const nativeCharCodeAt = String.prototype.charCodeAt;
const HEX = "0123456789abcdef";
const nativeCreate = Object.create;
const nativeAssign = Object.assign;
const NativePromise = Promise;
const nativeThen = Promise.prototype.then;
const nativeApply = Reflect.apply;
// JSON.stringify can be replaced AND locked by the learner; the report is serialised with this.
const nativeStringify = JSON.stringify;

const SOURCE_EXTENSIONS = [
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".mts",
  ".cts",
  ".jsx",
  ".tsx",
];

/** A JSON text in ASCII only: every non-ASCII character becomes a backslash-u escape, which JSON.parse reads back. */
function asciiText(text: string) {
  let ascii = "";
  for (let i = 0; i < text.length; i++) {
    const code = nativeApply(nativeCharCodeAt, text, [i]) as number;
    ascii +=
      code < 127
        ? text[i]
        : "\\u" +
          HEX[(code >> 12) & 15] +
          HEX[(code >> 8) & 15] +
          HEX[(code >> 4) & 15] +
          HEX[code & 15];
  }
  return ascii;
}

function send(message: Record<string, unknown>, done = false) {
  if (message.type === "result") {
    if (sent) return;
    sent = true;
  }
  // Only functions captured at load run here (no pristine(), no Buffer): learner code can
  // replace and lock any built-in, but not the references taken before it ran. The leading
  // newline keeps a learner's unfinished line from swallowing ours; a null prototype keeps an
  // Object.prototype.toJSON from rewriting the message.
  const plain = nativeAssign(nativeCreate(null), message);
  // A string, never a typed array: fs.writeSync reads a buffer's byteLength, and learner
  // code can put a getter there (or on length) that rewrites the bytes. A string's length
  // cannot be hooked, and in ASCII one character is one byte written.
  const line = asciiText(
    "\n" + PREFIX + nonce + " " + nativeStringify(plain) + "\n",
  );
  for (let offset = 0; offset < line.length;) {
    try {
      offset += rawWrite(1, nativeApply(nativeSlice, line, [offset]) as string);
    } catch (error) {
      if ((error as { code?: string }).code !== "EAGAIN") throw error;
    }
  }
  if (done) realExit(0);
}

/** The learner file and line an error came from. Compiled code keeps every line in place. */
function locate(error: unknown, files: string[], dir: string) {
  const stack = String((error as { stack?: string })?.stack ?? "");
  for (const file of files) {
    const escaped = path.join(dir, file).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = new RegExp(escaped + ":(\\d+)").exec(stack);
    if (match) return { file, line: Math.max(1, Number(match[1])) };
  }
  return null;
}

function clone(value: unknown) {
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value));
  }
}

function race(promise: Promise<unknown>, ms: number, text?: string) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Error(
            text ??
              `The returned promise did not settle within ${ms / 1000} s.`,
          ),
        ),
      ms,
    );
    promise.then(
      (value) => (clearTimeout(timer), resolve(value)),
      (error) => (clearTimeout(timer), reject(error)),
    );
  });
}

/** Loads shared.js and makes `require` compile the lab's JSX, TypeScript and import/export. */
async function prepare(job: CaseJob | ScriptJob, withEntrySuffix: boolean) {
  const { dir, entry } = job;
  vm.runInThisContext(
    readFileSync(new URL("./sandbox/shared.js", import.meta.url), "utf8"),
  );
  const veo = (globalThis as unknown as { __veo: Veo }).__veo;
  // Learner code can overwrite globalThis.__veo.equal; the harness keeps its own copy.
  const safe = { ...veo } as Veo;

  // Sucrase loads asynchronously and require hooks are synchronous: compile first.
  const compiled = new Map<string, string>();
  for (const file of job.files) {
    if (!SOURCE_EXTENSIONS.includes(path.extname(file))) continue;
    const abs = path.join(dir, file);
    const source = readFileSync(abs, "utf8");
    compiled.set(
      abs,
      needsCompile(file, source) ? await compileModule(file, source) : source,
    );
  }
  const name = entry.name;
  const suffix =
    withEntrySuffix && name
      ? `;try{module.exports.__veoEntry=typeof ${name}!=='undefined'?${name}:undefined}catch(__e){}`
      : "";
  const entryAbs = path.join(dir, entry.file);
  const require = createRequire(path.join(dir, "__veo_harness.cjs"));
  for (const ext of SOURCE_EXTENSIONS) {
    require.extensions[ext] = (module: NodeJS.Module, filename: string) => {
      const code = compiled.get(filename) ?? readFileSync(filename, "utf8");
      (
        module as unknown as { _compile(code: string, file: string): void }
      )._compile(filename === entryAbs ? code + "\n" + suffix : code, filename);
    };
  }
  return { veo: safe, require, entryAbs, name };
}

async function runScript(job: ScriptJob) {
  const { dir, entry } = job;
  const started = performance.now();
  const finish = (result: Record<string, unknown>) =>
    send(
      {
        type: "result",
        ms: Math.round(performance.now() - started),
        ...result,
      },
      true,
    );
  let prepared: Awaited<ReturnType<typeof prepare>>;
  try {
    prepared = await prepare(job, false);
  } catch (error) {
    // A file that does not compile fails every check, with the website's load-error text.
    const problem = (error as { problem?: { file: string; line?: number } })
      .problem;
    const veo = (globalThis as unknown as { __veo?: Veo }).__veo;
    finish({
      passed: false,
      message: veo
        ? veo.errorText(error)
        : String((error as Error)?.message ?? error),
      file: problem?.file,
      line: problem?.line,
    });
    return;
  }
  const { veo, require } = prepared;
  // Plain assignment, not Array.prototype.push, which the learner can replace.
  let crash: { error: unknown } | undefined;
  const onCrash = (error: unknown) => {
    crash ??= { error };
  };
  process.on("uncaughtException", onCrash);
  process.on("unhandledRejection", onCrash);
  // The test's deadline stops while server() waits for the server to start.
  const clock = {
    remaining: job.timeoutMs,
    since: 0,
    timer: undefined as NodeJS.Timeout | undefined,
    expire: () => {},
  };
  const arm = () => {
    clock.since = performance.now();
    clock.timer = setTimeout(clock.expire, clock.remaining);
  };
  const api = createTestApi({
    onWait(waiting) {
      if (waiting) {
        clearTimeout(clock.timer);
        clock.remaining -= performance.now() - clock.since;
        send({ type: "waiting" });
      } else {
        send({
          type: "resumed",
          remainingMs: Math.max(0, Math.round(clock.remaining)),
        });
        arm();
      }
    },
    veo,
    dir,
    entryFile: entry.file,
    node: job.node,
    hookFile: job.hookFile,
  });
  send({ type: "loading" });
  try {
    const testsName = /\.tsx?$/.test(entry.file) ? "tests.ts" : "tests.js";
    const source = needsCompile(testsName, job.testSource)
      ? await compileModule(testsName, job.testSource)
      : job.testSource;
    const load = new Function(
      "require",
      "test",
      "it",
      "expect",
      "run",
      "fn",
      "describe",
      "server",
      "exports",
      "module",
      source + "\n//# sourceURL=tests.js",
    );
    const holder = { exports: {} };
    load(
      require,
      api.test,
      api.test,
      api.expect,
      api.run,
      api.fn,
      api.describe,
      api.server,
      holder.exports,
      holder,
    );
  } catch (error) {
    finish({
      passed: false,
      message: "The tests could not load: " + veo.errorText(error),
    });
    return;
  }
  // The website's ids: slug of the name, a repeat gets -2, -3.
  const seen: Record<string, number> = {};
  const mine = pristine(() =>
    api.registered.find((t) => {
      let id = veo.slug(t.name);
      const count = (seen[id] = (seen[id] ?? 0) + 1);
      if (count > 1) id = id + "-" + count;
      return id === job.testId;
    }),
  );
  if (!mine) {
    finish({
      passed: false,
      message: "This check is no longer in the test file.",
    });
    return;
  }
  process.exit = ((code?: number) => {
    const error = new Error("process.exit(" + (code ?? 0) + ")");
    (error as { __veoExit?: boolean }).__veoExit = true;
    throw error;
  }) as typeof process.exit;
  send({ type: "start" });
  const begun = performance.now();
  try {
    // The verdict is written by native promise callbacks into `outcome`. Awaiting the
    // test's own promise (or .then/.finally on it) would run Promise.prototype code the
    // learner can replace to turn a rejection into a pass. `settled` only ever resolves.
    let outcome: { ok: boolean; error?: unknown } | undefined;
    let release!: () => void;
    const settled = new NativePromise<void>((resolve) => (release = resolve));
    const conclude = (ok: boolean, error?: unknown) => {
      if (outcome) return;
      outcome = { ok, error };
      release();
    };
    clock.expire = () =>
      conclude(
        false,
        new Error(
          "The test did not finish within " + job.timeoutMs / 1000 + " s.",
        ),
      );
    arm();
    try {
      const value = mine.fn() as { then?: unknown } | undefined;
      if (value && typeof value.then === "function") {
        // A real promise only: anything else makes the native then throw, which fails the test.
        nativeApply(nativeThen, value, [
          () => conclude(true),
          (error: unknown) => conclude(false, error),
        ]);
      } else conclude(true);
    } catch (error) {
      conclude(false, error);
    }
    await settled;
    clearTimeout(clock.timer);
    if (!outcome?.ok)
      throw outcome ? outcome.error : new Error("The test did not finish.");
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (crash) throw crash.error;
    api.stopAll();
    finish({ passed: true, ms: Math.round(performance.now() - begun) });
  } catch (error) {
    api.stopAll();
    const where = locate(error, job.files, dir);
    finish({
      passed: false,
      ms: Math.round(performance.now() - begun),
      message: (error as { __veoExit?: boolean })?.__veoExit
        ? "The program called " + (error as Error).message + " during the test."
        : veo.errorText(error),
      file: where?.file,
      line: where?.line,
    });
  }
}

async function main() {
  // Started early (run-checks `ahead`): everything is loaded; wait to be told before the job is read.
  if (process.argv[3] === "wait") {
    await loadCompiler();
    // fd 0 itself, not process.stdin: learner code then finds an untouched stdin that has ended.
    if (!readFileSync(0).length) realExit(0); // the checker went away without a word
    process.argv.length = 3;
  }
  const jobFile = process.argv[2]!;
  const job = JSON.parse(readFileSync(jobFile, "utf8")) as CaseJob | ScriptJob;
  // Gone before any learner code can read it (it holds the nonce).
  rmSync(jobFile, { force: true });
  nonce = job.nonce;
  if ("testSource" in job) return runScript(job);
  const { dir, test } = job;
  const { veo, require, entryAbs, name } = await prepare(job, true);

  let crash: { error: unknown } | undefined;
  const onCrash = (error: unknown) => {
    crash ??= { error };
  };
  process.on("uncaughtException", onCrash);
  process.on("unhandledRejection", onCrash);

  const timeoutMs = test.timeoutMs;
  const started = performance.now();
  const finish = (result: Record<string, unknown>) =>
    send(
      {
        type: "result",
        ms: Math.round(performance.now() - started),
        ...result,
      },
      true,
    );
  send({ type: "loading" });
  try {
    const exported = require(entryAbs);
    const fn =
      exported &&
      (exported.__veoEntry ||
        (name && exported[name]) ||
        (typeof exported === "function" ? exported : exported.default));
    if (typeof fn !== "function") {
      throw new Error(
        `Could not find the function ${name || "to test"}. Keep its name as in the starter code.`,
      );
    }
    send({ type: "start" });
    let value = fn.apply(undefined, clone(test.args ?? []));
    if (value && typeof value.then === "function")
      value = await race(value, timeoutMs);
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (crash) throw crash.error;
    // Copied first (its own call, so a getter that patches built-ins is undone). The copies
    // have no prototype, so describe()'s JSON.stringify can run no learner toJSON on either
    // side; the verdict is decided before anything is described.
    const answer = pristine(() => snapshot(value));
    const verdict = pristine(() => {
      const want = snapshot(test.expected);
      const ok = veo.equal(answer, want, test.compare === "approx");
      const actual = veo.describe(answer);
      const expected = veo.describe(want);
      return ok
        ? { passed: true, actual, expected }
        : {
            passed: false,
            message: `Expected ${expected}, got ${actual}.`,
            actual,
            expected,
          };
    });
    finish(verdict);
  } catch (error) {
    const where = locate(error, job.files, dir);
    finish({
      passed: false,
      message: veo.errorText(error),
      file: where?.file,
      line: where?.line,
    });
  }
}

main().catch((error) => {
  send(
    {
      type: "result",
      passed: false,
      ms: 0,
      message: String(error?.message ?? error),
    },
    true,
  );
});
