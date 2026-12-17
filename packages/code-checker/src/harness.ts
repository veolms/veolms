/*
 * Runs ONE case of a function lab in real Node, with the website sandbox's
 * rules (apps/web/src/coding-practice/runner/sandbox/worker.js). Started by
 * run-checks as `node [--import tsx] harness <job.json>`; talks by stdout
 * lines that start with PREFIX (learner console output is ignored).
 */
import { readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import { compileModule, needsCompile } from "./compile.ts";
import { createTestApi, type Veo } from "./test-api.ts";
import { PREFIX, type CaseJob, type ScriptJob } from "./types.ts";

// Learner code may replace these; the harness keeps its own.
const write = process.stdout.write.bind(process.stdout);
let nonce = "";
let sent = false;

// A test may replace process.exit; the harness keeps the real one.
const realExit = process.exit.bind(process);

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

function send(message: Record<string, unknown>, done = false) {
  if (message.type === "result") {
    if (sent) return;
    sent = true;
  }
  write(PREFIX + nonce + " " + JSON.stringify(message) + "\n", () => {
    if (done) realExit(0);
  });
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
  const errors: unknown[] = [];
  process.on("uncaughtException", (error) => errors.push(error));
  process.on("unhandledRejection", (error) => errors.push(error));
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
  const mine = api.registered.find((t) => {
    let id = veo.slug(t.name);
    const count = (seen[id] = (seen[id] ?? 0) + 1);
    if (count > 1) id = id + "-" + count;
    return id === job.testId;
  });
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
    await new Promise((resolve, reject) => {
      clock.expire = () =>
        reject(
          new Error(
            "The test did not finish within " + job.timeoutMs / 1000 + " s.",
          ),
        );
      arm();
      Promise.resolve()
        .then(() => mine.fn())
        .then(resolve, reject);
    }).finally(() => clearTimeout(clock.timer));
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (errors.length) throw errors[0];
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
  const jobFile = process.argv[2]!;
  const job = JSON.parse(readFileSync(jobFile, "utf8")) as CaseJob | ScriptJob;
  // Gone before any learner code can read it (it holds the nonce).
  rmSync(jobFile, { force: true });
  nonce = job.nonce;
  if ("testSource" in job) return runScript(job);
  const { dir, test } = job;
  const { veo, require, entryAbs, name } = await prepare(job, true);

  const uncaught: unknown[] = [];
  process.on("uncaughtException", (error) => uncaught.push(error));
  process.on("unhandledRejection", (error) => uncaught.push(error));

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
    if (uncaught.length) throw uncaught[0];
    const actual = veo.describe(value);
    if (veo.equal(value, test.expected, test.compare === "approx")) {
      finish({ passed: true, actual, expected: veo.describe(test.expected) });
    } else {
      finish({
        passed: false,
        message: `Expected ${veo.describe(test.expected)}, got ${actual}.`,
        actual,
        expected: veo.describe(test.expected),
      });
    }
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
