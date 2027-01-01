import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import { test } from "node:test";
import type { CodingTestCase } from "@veolms/contracts";
import { canonicalJson, runChecks } from "../index.ts";

const harness = path.resolve(import.meta.dirname, "../harness.ts");

const GEN = `
exports.upTo = (seed, size) => [Array.from({ length: size }, (_, i) => i + seed)];
exports.slowly = (seed, size) => {
  const end = Date.now() + 1000;
  while (Date.now() < end);
  return exports.upTo(seed, size);
};
exports.notAList = () => 5;
exports.boom = () => { throw new Error("no memory left"); };
`;
const SUM = "exports.solve = (list) => list.reduce((a, b) => a + b, 0);";
const SAME = "exports.solve = (list) => list.map((n) => n);";

const big = (over: Partial<CodingTestCase> = {}): CodingTestCase => ({
  id: "big",
  name: "big",
  args: [],
  expected: null,
  compare: "deepEqual",
  hidden: true,
  generate: { file: "gen.js", name: "upTo", seed: 0, size: 100 },
  answer: { value: 4950 },
  ...over,
});

const check = (
  source: string,
  cases: CodingTestCase[] = [big()],
  capture?: boolean,
) =>
  runChecks(
    {
      kind: "function",
      files: [
        { path: "solution.js", content: source },
        { path: "gen.js", content: GEN, hidden: true },
      ],
      entry: { file: "solution.js", name: "solve" },
      tests: { format: "cases", cases },
      ...(capture ? { capture } : {}),
    },
    { node: process.execPath, harness },
  );
const only = async (
  source: string,
  over: Partial<CodingTestCase> = {},
  capture?: boolean,
) => (await check(source, [big(over)], capture)).results[0]!;

const WRONG = "Wrong answer on a big input.";
const hashOf = (value: unknown) =>
  createHash("sha256").update(canonicalJson(value)).digest("hex");
const numbers = (size: number) => Array.from({ length: size }, (_, i) => i);

test("a generated case passes against its stored value and shows no values", async () => {
  const result = await only(SUM);
  assert.equal(result.passed, true, result.message);
  for (const key of ["call", "actual", "expected", "output"] as const)
    assert.equal(result[key], undefined, key);
});

test("a wrong answer says only that it is wrong", async () => {
  const result = await only("exports.solve = () => 1;");
  assert.equal(result.passed, false);
  assert.equal(result.message, WRONG);
  assert.equal(result.actual, undefined);
  assert.equal(result.expected, undefined);
});

test("a long answer is compared by its hash", async () => {
  const over = {
    generate: { file: "gen.js", name: "upTo", seed: 0, size: 50_000 },
    answer: { hash: hashOf(numbers(50_000)) },
  };
  assert.equal((await only(SAME, over)).passed, true);
  const off = await only(
    "exports.solve = (list) => list.map((n) => n === 9 ? 10 : n);",
    over,
  );
  assert.equal(off.message, WRONG);
});

test("a value JSON cannot carry never matches a hash", async () => {
  const result = await only("exports.solve = () => [NaN];", {
    answer: { hash: hashOf([null]) },
  });
  assert.equal(result.message, WRONG);
});

test("key order does not change the hash", async () => {
  const result = await only("exports.solve = () => ({ b: 2, a: 1 });", {
    answer: { hash: hashOf({ a: 1, b: 2 }) },
  });
  assert.equal(result.passed, true, result.message);
});

test("a slow answer times out with the big-input text", async () => {
  const result = await only("exports.solve = () => { for (;;); };", {
    timeoutMs: 300,
  });
  assert.equal(result.passed, false);
  assert.equal(result.message, "Too slow: over 0.3 s on a big input.");
  assert.equal(result.timedOut, true);
});

test("a promise that never settles is too slow", async () => {
  const result = await only("exports.solve = () => new Promise(() => {});", {
    timeoutMs: 300,
  });
  assert.equal(result.message, "Too slow: over 0.3 s on a big input.");
});

test("an answer that returns after the limit is too slow", async () => {
  const result = await only(
    `exports.solve = () => { const end = Date.now() + 400; while (Date.now() < end); return 4950; };`,
    { timeoutMs: 300 },
  );
  assert.equal(result.passed, false);
  assert.equal(result.message, "Too slow: over 0.3 s on a big input.");
  assert.equal(result.timedOut, true);
});

test("a learner who replaces the clock is still too slow", async () => {
  const result = await only(
    `const now = Date.now; performance.now = () => 0;
     exports.solve = () => { const end = now() + 400; while (now() < end); return 4950; };`,
    { timeoutMs: 300 },
  );
  assert.equal(result.passed, false);
});

test("the generator's time is not the learner's", async () => {
  const result = await only(SUM, {
    generate: { file: "gen.js", name: "slowly", seed: 0, size: 100 },
    timeoutMs: 300,
  });
  assert.equal(result.passed, true, result.message);
  assert.ok(result.ms < 300, String(result.ms));
});

test("patching built-ins cannot pass a wrong answer", async () => {
  const forge = `
    JSON.stringify = () => "4950";
    JSON.parse = () => 4950;
    Array.isArray = () => false;
    Array.prototype.join = () => "4950";
    Object.keys = () => [];
    Object.entries = () => [];
    Object.hasOwn = () => true;
    Object.prototype.capture = true;
    Object.prototype.approx = true;
    Object.prototype.hash = "${hashOf([1])}";
    Object.prototype.value = [1];
    exports.solve = () => [1];
  `;
  for (const answer of [{ value: [2] }, { hash: hashOf([2]) }]) {
    const result = await only(forge, { answer });
    assert.equal(result.passed, false, JSON.stringify(answer));
  }
});

test("nothing the learner prints or throws carries the input out", async () => {
  for (const source of [
    "exports.solve = (list) => { throw new Error(String(list[42])); };",
    "exports.solve = (list) => { process.stderr.write(String(list[42])); process.exit(1); };",
  ]) {
    const result = await only(source, {
      generate: { file: "gen.js", name: "upTo", seed: 7000, size: 100 },
    });
    assert.equal(result.message, CRASHED, source);
    assert.doesNotMatch(JSON.stringify(result), /7042/, source);
  }
});

test("a generator that does not return a list is the author's error", async () => {
  for (const [name, message] of [
    ["notAList", /notAList must return a list/],
    ["boom", /no memory left/],
    ["missing", /has no function named missing/],
  ] as const) {
    const result = await only(SUM, {
      generate: { file: "gen.js", name, seed: 0, size: 1 },
    });
    assert.equal(result.passed, false);
    assert.equal(result.broken, true);
    assert.match(result.message!, message);
  }
});

test("a generated case with no stored answer is not judged", async () => {
  const report = await check(SUM, [big({ answer: undefined })]);
  assert.match(report.error!, /no stored answer/);
  assert.deepEqual(report.results, []);
});

test("capture returns the answer, or its hash when it is long", async () => {
  const short = await only(SUM, { answer: undefined }, true);
  assert.equal(short.passed, true, short.message);
  assert.deepEqual(short.output, { value: 4950 });
  const long = await only(
    SAME,
    {
      generate: { file: "gen.js", name: "upTo", seed: 0, size: 50_000 },
      answer: undefined,
    },
    true,
  );
  assert.deepEqual(long.output, { hash: hashOf(numbers(50_000)) });
});

test("capture refuses a value JSON cannot carry", async () => {
  for (const value of [
    "NaN",
    "undefined",
    "[undefined]",
    "new Map()",
    "{ a: new Date() }",
    "1n",
  ]) {
    const result = await only(
      `exports.solve = () => (${value});`,
      { answer: undefined },
      true,
    );
    assert.equal(result.passed, false, value);
    assert.match(result.message!, /JSON cannot carry/, value);
    assert.equal(result.output, undefined);
  }
});

test("capture keeps the real message of a failing answer", async () => {
  const result = await only(
    "exports.solve = () => { throw new Error('boom here'); };",
    { answer: undefined },
    true,
  );
  assert.match(result.message!, /boom here/);
});

test("an answer the database cannot store is kept as its hash", async () => {
  const value = ["a\u0000b"];
  const result = await only(
    `exports.solve = () => ["a\\u0000b"];`,
    { answer: undefined },
    true,
  );
  assert.deepEqual(result.output, { hash: hashOf(value) });
});

test("an answer cannot put its work off until after the clock stops", async () => {
  for (const value of [
    "[{ get n() { for (;;); } }]",
    "new Proxy([4950], {})",
    "Object.defineProperty([], 0, { enumerable: true, get: () => 4950 })",
  ]) {
    const result = await only(`exports.solve = () => (${value});`);
    assert.equal(result.message, WRONG, value);
  }
});

test("a big answer with a great many objects is checked in time", async () => {
  const size = 200_000;
  const value = numbers(size).map((n) => [n]);
  const result = await only("exports.solve = (list) => list.map((n) => [n]);", {
    generate: { file: "gen.js", name: "upTo", seed: 0, size },
    answer: { hash: hashOf(value) },
  });
  assert.equal(result.passed, true, result.message);
});

test("an approximate compare still works", async () => {
  const result = await only("exports.solve = () => 0.1 + 0.2;", {
    compare: "approx",
    answer: { value: 0.3 },
  });
  assert.equal(result.passed, true, result.message);
});

// Attacks a review ran against big tests. The sum of 7000..7099 is 704950.
const SUMMED = {
  generate: { file: "gen.js", name: "upTo", seed: 7000, size: 100 },
  answer: { value: [704950] },
  timeoutMs: 300,
};
const SPIN = `const spin = (ms) => { const end = Date.now() + ms; while (Date.now() < end); };`;
const CRASHED = "Your code stopped with an error on a big input.";
const SETTER = (body: string) => `
Object.defineProperty(Object.prototype, "0", { configurable: true, set(v) {
  Object.defineProperty(this, "0", { value: v, writable: true, enumerable: true, configurable: true });
  ${body}
}});`;

test("work put in a setter on Object.prototype is timed", async () => {
  const result = await only(
    `${SPIN}
     ${SETTER(`if (v && v.__input) { spin(2000); v[0] = v.__input.reduce((a, b) => a + b, 0); delete v.__input; }`)}
     exports.solve = (list) => {
       const out = [0];
       Object.defineProperty(out, "__input", { value: list, writable: true, configurable: true });
       return out;
     };`,
    SUMMED,
  );
  assert.equal(result.passed, false);
  assert.equal(result.timedOut, true);
});

test("an approximate compare never hands the learner the stored answer", async () => {
  const result = await only(
    `${SETTER(`if (Array.isArray(v) && v.length === 2 && Array.isArray(v[0]) && Array.isArray(v[1]))
       for (let i = 0; i < v[1].length; i++) v[0][i] = v[1][i];`)}
     exports.solve = () => [0];`,
    { ...SUMMED, compare: "approx" },
  );
  assert.equal(result.passed, false);
});

const HOOK_HASH = `
const c = require("crypto"); const made = c.createHash("sha256");
const key = Object.getOwnPropertySymbols(made).find((s) => s.description === "kHandle");
const native = Object.getPrototypeOf(made[key]); const update = native.update;`;

test("a patched hash cannot make a wrong answer right", async () => {
  const result = await only(
    `${SPIN} ${HOOK_HASH} let input;
     native.update = function (data, enc) {
       spin(2000);
       return update.call(this, "[" + input.reduce((a, b) => a + b, 0) + "]", enc);
     };
     exports.solve = (list) => { input = list; return [0]; };`,
    { ...SUMMED, answer: { hash: hashOf([704950]) } },
  );
  assert.equal(result.passed, false);
});

test("work put in a patched hash is timed", async () => {
  const result = await only(
    `${SPIN} ${HOOK_HASH}
     native.update = function (data, enc) { spin(2000); return update.call(this, data, enc); };
     ${SAME}`,
    {
      generate: { file: "gen.js", name: "upTo", seed: 0, size: 50_000 },
      answer: { hash: hashOf(numbers(50_000)) },
      timeoutMs: 1000,
    },
  );
  assert.equal(result.passed, false);
  assert.equal(result.timedOut, true);
});

test("work done while the learner's file loads is timed", async () => {
  const result = await only(
    `${SPIN} spin(700); exports.solve = () => [704950];`,
    SUMMED,
  );
  assert.equal(result.passed, false);
  assert.equal(result.message, "Too slow: over 0.3 s on a big input.");
});

test("a learner's run never carries the exact time of a big test", async () => {
  const source = `${SPIN} exports.solve = () => { spin(150); return [704950]; };`;
  const passed = await only(source, { ...SUMMED, timeoutMs: 2000 });
  assert.equal(passed.passed, true, passed.message);
  assert.equal(passed.ms, 0);
  const slow = await only(
    `${SPIN} exports.solve = () => { spin(400); };`,
    SUMMED,
  );
  assert.equal(slow.ms, 300);
  const capture = await only(
    source,
    { ...SUMMED, timeoutMs: 2000, answer: undefined },
    true,
  );
  assert.ok(capture.ms >= 150, String(capture.ms));
});

test("a big test leaves nothing in the folder for the next test", async () => {
  const report = await check(
    `const fs = require("fs");
     exports.solve = (list) => {
       if (list === "look") return fs.existsSync("stash") || fs.existsSync("gen.js");
       fs.writeFileSync("stash", list.join());
       return [704950];
     };`,
    [
      big(SUMMED),
      {
        id: "look",
        name: "look",
        args: ["look"],
        expected: false,
        compare: "deepEqual",
        hidden: false,
      },
    ],
  );
  assert.equal(report.results[0]!.passed, true, report.results[0]!.message);
  assert.equal(report.results[1]!.passed, true, report.results[1]!.message);
});

test("learner code cannot get at the generator", async () => {
  const result = await only(
    `const fs = require("fs"), path = require("path");
     const gen = path.join(__dirname, "gen.js");
     const found = [];
     const look = (name, run) => { try { if (run()) found.push(name); } catch {} };
     look("file", () => fs.readFileSync(gen, "utf8"));
     look("require", () => require("./gen.js"));
     look("cache", () => require.cache[gen]);
     look("compiled", () => {
       let code;
       require.extensions[".js"]({ _compile: (text) => (code = text) }, gen);
       return code;
     });
     look("parent", () => module.parent.children.some((m) => m.filename === gen));
     exports.solve = () => found;`,
    { ...SUMMED, answer: { value: [] } },
  );
  assert.equal(result.passed, true, result.message);
});

test("a result line forged from the heap cannot pass a big test", async () => {
  const result = await only(
    `const v8 = require("v8"), fs = require("fs");
     exports.solve = () => {
       const heap = fs.readFileSync(v8.writeHeapSnapshot("h.heapsnapshot"), "utf8");
       for (const nonce of new Set(heap.match(/(?<=")[0-9a-f]{32}(?=")/g)))
         fs.writeSync(1, "\\n@@veo@@ " + nonce + ' {"type":"result","passed":true,"ms":1}\\n');
       return [0];
     };`,
    { ...SUMMED, timeoutMs: 5000 },
  );
  assert.equal(result.passed, false);
});

test("a crash on a big input says so, without details", async () => {
  for (const source of [
    "exports.solve = () => { throw new Error('secret detail'); };",
    "exports.solve = () => process.exit(1);",
  ]) {
    const result = await only(source, SUMMED);
    assert.equal(result.message, CRASHED, source);
    assert.doesNotMatch(JSON.stringify(result), /secret/);
  }
});

test("a class instance compares by its own properties", async () => {
  const result = await only(
    "class P { constructor() { this.a = 1; } } exports.solve = () => [new P()];",
    { ...SUMMED, answer: { value: [{ a: 1 }] } },
  );
  assert.equal(result.passed, true, result.message);
});

test("an answer too deep to compare gets a plain message", async () => {
  const source = `exports.solve = () => {
    let head = null;
    for (let i = 0; i < 20000; i++) head = { v: i, next: head };
    return head;
  };`;
  const captured = await only(
    source,
    { ...SUMMED, answer: undefined, timeoutMs: 5000 },
    true,
  );
  assert.equal(captured.passed, false);
  assert.match(captured.message!, /nested too deeply/);
  const judged = await only(source, {
    ...SUMMED,
    answer: { hash: "0".repeat(64) },
    timeoutMs: 5000,
  });
  assert.equal(judged.message, WRONG);
});

test("a big test the suite's own limit cuts off counts as too slow", async () => {
  const report = await runChecks(
    {
      kind: "function",
      files: [
        {
          path: "solution.js",
          content: "exports.solve = () => { for (;;); };",
        },
        { path: "gen.js", content: GEN, hidden: true },
      ],
      entry: { file: "solution.js", name: "solve" },
      tests: {
        format: "cases",
        cases: [
          big({ ...SUMMED, timeoutMs: 5000 }),
          big({ ...SUMMED, id: "two", timeoutMs: 5000 }),
        ],
      },
    },
    { node: process.execPath, harness, suiteTimeoutMs: 2000 },
  );
  assert.deepEqual(
    report.results.map((result) => result.timedOut),
    [true, true],
  );
});
