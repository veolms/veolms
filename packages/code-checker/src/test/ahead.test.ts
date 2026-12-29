import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { pathToFileURL } from "node:url";
import { runChecks } from "../index.ts";
import type { CheckInput, CheckOptions } from "../types.ts";

const harness = path.resolve(import.meta.dirname, "../harness.ts");

// The harness, wrapped to note each process's id, so no process can hide.
let folder = "";
let spy = "";
let log = "";
before(async () => {
  folder = await mkdtemp(path.join(tmpdir(), "veo-ahead-"));
  log = path.join(folder, "pids.txt");
  spy = path.join(folder, "spy.ts");
  await writeFile(
    spy,
    `import { appendFileSync } from "node:fs";
appendFileSync(${JSON.stringify(log)}, process.pid + "\\n");
import(${JSON.stringify(pathToFileURL(harness).href)});
`,
  );
});
after(() => rm(folder, { recursive: true, force: true }));

const pids = async () =>
  (await readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean);
const alive = (pid: string) => {
  try {
    process.kill(Number(pid), 0);
    return true;
  } catch {
    return false;
  }
};

/** `add(n)` once for each given number, expecting "ok". */
function lab(source: string, count: number): CheckInput {
  return {
    kind: "function",
    files: [{ path: "solution.js", content: source }],
    entry: { file: "solution.js", name: "add" },
    tests: {
      format: "cases",
      cases: Array.from({ length: count }, (_, n) => ({
        id: `case-${n}`,
        name: `case ${n}`,
        args: [n],
        expected: "ok",
        compare: "deepEqual" as const,
        hidden: false,
        timeoutMs: 8000,
      })),
    },
  };
}

async function run(input: CheckInput, options: Partial<CheckOptions> = {}) {
  await rm(log, { force: true });
  return runChecks(input, {
    node: process.execPath,
    harness: spy,
    ahead: 3,
    ...options,
  });
}

const sleep = (ms: number) =>
  `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms});`;

test("starts the next processes early, but runs one check at a time, in order", async () => {
  const seen: string[] = [];
  const report = await run(
    lab(
      `const fs = require("node:fs");
       exports.add = (n) => {
         if (fs.existsSync("busy")) return "two at once";
         fs.writeFileSync("busy", "");
         ${sleep(1500)}
         const started = fs.readFileSync(${JSON.stringify("LOG")}, "utf8").trim().split("\\n").length;
         fs.rmSync("busy");
         return n === 0 && started < 2 ? "nothing started early" : "ok";
       };`.replace('"LOG"', JSON.stringify(log)),
      5,
    ),
    { onResult: (r) => seen.push(r.id), suiteTimeoutMs: 30_000 },
  );
  assert.equal(report.error, undefined);
  assert.deepEqual(
    report.results.map((r) => r.message),
    [undefined, undefined, undefined, undefined, undefined],
  );
  assert.deepEqual(seen, ["case-0", "case-1", "case-2", "case-3", "case-4"]);
  assert.equal((await pids()).length, 5, "one process per check, no more");
  assert.deepEqual((await pids()).filter(alive), []);
});

test("a process started early reads the learner's files only when its turn comes", async () => {
  const report = await run(
    lab(
      `const fs = require("node:fs");
       exports.add = (n) => {
         if (n === 0) {
           ${sleep(1500)}
           fs.writeFileSync("solution.js", "exports.add = () => 'ok';");
           return "ok";
         }
         return "old code";
       };`,
      3,
    ),
    { suiteTimeoutMs: 30_000 },
  );
  assert.deepEqual(
    report.results.map((r) => r.passed),
    [true, true, true],
  );
});

test("learner code still finds an ended stdin and the usual arguments", async () => {
  const report = await run(
    lab(
      `exports.add = async () => {
         const text = await new Promise((done) => {
           let all = "";
           process.stdin.on("data", (c) => (all += c)).on("end", () => done(all));
         });
         return text === "" && process.argv.length === 3 ? "ok" : JSON.stringify([text, process.argv]);
       };`,
      3,
    ),
  );
  assert.deepEqual(
    report.results.map((r) => r.message),
    [undefined, undefined, undefined],
  );
});

test("a process that died while waiting is replaced", async () => {
  const report = await run(
    lab(
      `const fs = require("node:fs");
       exports.add = (n) => {
         if (n === 0) {
           ${sleep(1500)}
           for (const pid of fs.readFileSync(LOG, "utf8").trim().split("\\n"))
             if (Number(pid) !== process.pid) process.kill(Number(pid), "SIGKILL");
         }
         return "ok";
       };`.replace("LOG", JSON.stringify(log)),
      3,
    ),
    { suiteTimeoutMs: 30_000 },
  );
  assert.equal(report.error, undefined);
  assert.ok((await pids()).length > 3, "the dead ones were replaced");
  assert.deepEqual(
    report.results.map((r) => r.message),
    [undefined, undefined, undefined],
  );
});

test("a process that dies just as its turn comes is replaced too", async () => {
  // Killed in the same moment its check starts: nothing has told us yet that it is gone.
  const report = await run(
    lab(
      `exports.add = (n) => { if (n === 0) ${sleep(1500)} return "ok"; };`,
      3,
    ),
    {
      suiteTimeoutMs: 30_000,
      onResult: ({ id }) => {
        if (id !== "case-0") return;
        for (const pid of readFileSync(log, "utf8").trim().split("\n"))
          if (alive(pid)) process.kill(Number(pid), "SIGKILL");
      },
    },
  );
  assert.deepEqual(
    report.results.map((r) => r.message),
    [undefined, undefined, undefined],
  );
});

const LOOPS_AT_1 = `exports.add = (n) => { if (n === 1) for (;;) {} ${sleep(1000)} return "ok"; };`;

test("an abort leaves no waiting process behind", async () => {
  const controller = new AbortController();
  const report = await run(lab(LOOPS_AT_1, 6), {
    signal: controller.signal,
    onResult: () => void setTimeout(() => controller.abort(), 700),
    suiteTimeoutMs: 30_000,
  });
  assert.equal(report.error, "Stopped.");
  assert.ok((await pids()).length > 2, "processes were waiting");
  assert.deepEqual((await pids()).filter(alive), []);
});

test("the suite's end leaves no waiting process behind", async () => {
  const report = await run(lab(LOOPS_AT_1, 6), { suiteTimeoutMs: 4000 });
  assert.deepEqual(
    report.results.slice(1).map((r) => r.message),
    [
      "Stopped: the tests ran out of time.",
      ...Array(4).fill("Not run: the tests ran out of time."),
    ],
  );
  assert.ok((await pids()).length > 2, "processes were waiting");
  assert.deepEqual((await pids()).filter(alive), []);
});

test("Node that cannot start is still one checker error", async () => {
  const report = await runChecks(lab("exports.add = () => 'ok';", 5), {
    node: path.join(tmpdir(), "no-such-node-binary"),
    harness,
    ahead: 3,
  });
  assert.deepEqual(report.results, []);
  assert.match(report.error ?? "", /^Could not start Node/);
});
