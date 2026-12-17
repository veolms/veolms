/*
 * Runs ONE case of a function lab in real Node, with the website sandbox's
 * rules (apps/web/src/coding-practice/runner/sandbox/worker.js). Started by
 * run-checks as `node [--import tsx] harness <job.json>`; talks by stdout
 * lines that start with PREFIX (learner console output is ignored).
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import vm from "node:vm";
import { compileModule, needsCompile } from "./compile.ts";
import { PREFIX, type CaseJob } from "./types.ts";

interface Veo {
  equal(a: unknown, b: unknown, approx?: boolean): boolean;
  describe(value: unknown): string;
  errorText(error: unknown): string;
  slug(name: string): string;
}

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
  process.stdout.write(PREFIX + JSON.stringify(message) + "\n", () => {
    if (done) process.exit(0);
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

function race(promise: Promise<unknown>, ms: number) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Error(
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

async function main() {
  const job = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as CaseJob;
  const { dir, entry, test } = job;
  vm.runInThisContext(
    readFileSync(new URL("./sandbox/shared.js", import.meta.url), "utf8"),
  );
  const veo = (globalThis as unknown as { __veo: Veo }).__veo;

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
  const suffix = name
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
