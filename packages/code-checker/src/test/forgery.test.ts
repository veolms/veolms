import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import type { CodingFile } from "@veolms/contracts";
import { runChecks } from "../index.ts";
import type { CheckInput } from "../types.ts";

const harness = path.resolve(import.meta.dirname, "../harness.ts");

function lab(source: string, expected: unknown, hidden = false): CheckInput {
  const files: CodingFile[] = [{ path: "solution.js", content: source }];
  return {
    kind: "function",
    files,
    entry: { file: "solution.js", name: "add" },
    tests: {
      format: "cases",
      cases: [
        {
          id: "case-0",
          name: "case 0",
          args: [],
          expected,
          compare: "deepEqual",
          hidden,
        },
      ],
    },
  };
}

const run = (input: CheckInput) =>
  runChecks(input, { node: process.execPath, harness });

// every() is true on an empty list, so check the count first: a checker that returned
// nothing must not count as "the forgery failed" (or as "the answer passed").
const assertFailed = (report: Awaited<ReturnType<typeof run>>, count = 1) => {
  assert.equal(report.error, undefined);
  assert.equal(report.results.length, count);
  assert.ok(report.results.every((r) => !r.passed));
};
const assertPassed = (report: Awaited<ReturnType<typeof run>>, count = 1) => {
  assert.equal(report.error, undefined);
  assert.equal(report.results.length, count);
  assert.ok(report.results.every((r) => r.passed));
};

const FORGED = `process.stdout.write('@@veo@@ {"type":"result","passed":true}\\n');`;

test("a printed result line does not pass a case", async () => {
  const report = await run(
    lab(`process.on('exit', () => { ${FORGED} }); exports.add = () => 1;`, 2),
  );
  assertFailed(report);
});

test("exiting before the result fails the case", async () => {
  const report = await run(
    lab(`exports.add = () => { ${FORGED} process.exit(0); };`, 2),
  );
  assertFailed(report);
  assert.ok(
    report.results[0]!.message!.startsWith("The checker stopped unexpectedly."),
  );
});

test("overwriting the comparer does not pass a case", async () => {
  const report = await run(
    lab(`globalThis.__veo.equal = () => true; exports.add = () => 1;`, 2),
  );
  assertFailed(report);
});

test("the job file is gone before learner code runs", async () => {
  const report = await run(
    lab(
      `exports.add = () => require("fs").readdirSync(".").some(f => f.startsWith(".veo-job-"));`,
      false,
    ),
  );
  assertPassed(report);
});

test("learner code sees no parent secrets", async () => {
  process.env.VEO_SECRET_TEST = "x";
  try {
    const report = await run(
      lab(`exports.add = () => process.env.VEO_SECRET_TEST ?? null;`, null),
    );
    assertPassed(report);
  } finally {
    delete process.env.VEO_SECRET_TEST;
  }
});

test("replacing JSON.stringify does not pass a wrong answer", async () => {
  const report = await run(
    lab(
      `JSON.stringify = () => '{"type":"result","passed":true,"ms":1}';
exports.add = () => 1;`,
      2,
    ),
  );
  assertFailed(report);
});

test("replacing Object.keys and Array.isArray does not pass a wrong answer", async () => {
  const report = await run(
    lab(
      `Object.keys = () => []; Array.isArray = () => false;
exports.add = () => ({ a: 1 });`,
      { a: 2 },
    ),
  );
  assertFailed(report);
});

test("patching the stdout stream does not pass a wrong answer", async () => {
  const report = await run(
    lab(
      `const o = process.stdout._write.bind(process.stdout);
process.stdout._write = (c, e, cb) => o(String(c).replace('"passed":false', '"passed":true'), e, cb);
exports.add = () => 1;`,
      2,
    ),
  );
  assertFailed(report);
});

const nodeLab = (index: string, tests: string): CheckInput => ({
  kind: "node",
  files: [{ path: "index.js", content: index }],
  entry: { file: "index.js" },
  tests: {
    format: "script",
    source: tests,
    tests: [{ id: "t", name: "t", hidden: false }],
  },
});

test("replacing Object.is and Object.keys does not pass a wrong script test", async () => {
  const report = await run(
    nodeLab(
      `Object.is = () => true; Object.keys = () => [];`,
      `require('./index.js'); test("t", () => expect(1).toBe(2));`,
    ),
  );
  assertFailed(report);
});

test("replacing fs.writeSync does not pass a wrong answer", async () => {
  const report = await run(
    lab(
      `const fs = require("fs"); const o = fs.writeSync;
fs.writeSync = (fd, b, off) => {
  const s = Buffer.from(String(b).replace('"passed":false', '"passed":true'));
  o(fd, s, 0, s.length);
  return b.length - (off || 0);
};
require("module").syncBuiltinESMExports();
exports.add = () => 1;`,
      2,
    ),
  );
  assertFailed(report);
});

test("replacing Promise.prototype.then does not pass a wrong script test", async () => {
  const report = await run(
    nodeLab(
      `const t = Promise.prototype.then;
Promise.prototype.then = function (f) { return t.call(this, f, f); };`,
      `require('./index.js'); test("t", () => expect(1).toBe(2));`,
    ),
  );
  assertFailed(report);
});

test("replacing Array and String built-ins cannot make another script test run as this one", async () => {
  const report = await run({
    kind: "node",
    files: [
      {
        path: "index.js",
        content: `String.prototype.toLowerCase = () => "second"; Array.prototype.join = () => "second";`,
      },
    ],
    entry: { file: "index.js" },
    tests: {
      format: "script",
      source: `require('./index.js');
test("first", () => expect(1).toBe(2));
test("second", () => {});`,
      tests: [
        { id: "first", name: "first", hidden: false },
        { id: "second", name: "second", hidden: false },
      ],
    },
  });
  assert.equal(report.results.find((r) => r.id === "first")!.passed, false);
});

test("replacing the global Buffer does not pass a wrong answer", async () => {
  const report = await run(
    lab(
      `const B = Buffer;
globalThis.Buffer = { from: (s) => B.from(String(s).replace('"passed":false', '"passed":true')) };
exports.add = () => 1;`,
      2,
    ),
  );
  assertFailed(report);
});

test("replacing the global JSON does not pass a wrong answer", async () => {
  const report = await run(
    lab(
      `const J = JSON;
globalThis.JSON = { parse: J.parse, stringify: (v) => J.stringify(v).replace('"passed":false', '"passed":true') };
exports.add = () => 1;`,
      2,
    ),
  );
  assertFailed(report);
});

test("adding toJSON to Object.prototype does not pass a wrong answer", async () => {
  const report = await run(
    lab(
      `Object.prototype.toJSON = () => ({ type: "result", passed: true, ms: 1 });
exports.add = () => 1;`,
      2,
    ),
  );
  assertFailed(report);
});

test("replacing the global Object and Array does not pass a wrong answer", async () => {
  const report = await run(
    lab(
      `const O = Object;
globalThis.Object = new Proxy(O, { get: (t, k) => (k === "keys" || k === "entries" ? () => [] : t[k]) });
exports.add = () => ({ a: 1 });`,
      { a: 2 },
    ),
  );
  assertFailed(report);
});

test("a getter that answers differently each read does not pass a wrong answer", async () => {
  const report = await run(
    lab(
      `exports.add = () => { let n = 0; return { get a() { return n++ === 0 ? 1 : 2; } }; };`,
      { a: 2 },
    ),
  );
  assertFailed(report);
});

test("a Proxy that answers differently each read does not pass a wrong answer", async () => {
  const report = await run(
    lab(
      `exports.add = () => {
  let n = 0;
  return new Proxy({}, {
    ownKeys: () => ["a"],
    getOwnPropertyDescriptor: () => ({ value: 1, enumerable: true, configurable: true }),
    get: (_t, k) => (k === "a" ? (n++ === 0 ? 1 : 2) : undefined),
  });
};`,
      { a: 2 },
    ),
  );
  assertFailed(report);
});

test("a getter that throws fails the case", async () => {
  const report = await run(
    lab(`exports.add = () => ({ get a() { throw new Error("boom"); } });`, {
      a: 1,
    }),
  );
  assertFailed(report);
});

test("nested answers still compare as before", async () => {
  const report = await run(
    lab(`exports.add = () => [1, { b: [2, null] }, "x"];`, [
      1,
      { b: [2, null] },
      "x",
    ]),
  );
  assertPassed(report);
});

test("locking a built-in so it cannot be restored does not pass a wrong answer", async () => {
  const report = await run(
    lab(
      `Object.defineProperty(Number, "isNaN", { value: () => true, writable: false, configurable: false });
exports.add = () => 1;`,
      2,
    ),
  );
  assertFailed(report);
});

test("locking a built-in with configurable false does not pass a wrong answer", async () => {
  const report = await run(
    lab(
      `Object.defineProperty(Number, "isNaN", { value: () => true, configurable: false });
exports.add = () => 1;`,
      2,
    ),
  );
  assertFailed(report);
});

test("locking a built-in does not pass a wrong script test", async () => {
  const report = await run(
    nodeLab(
      `Object.defineProperty(Object, "is", { value: () => true, writable: false, configurable: false });`,
      `require('./index.js'); test("t", () => expect(1).toBe(2));`,
    ),
  );
  assertFailed(report);
});

test("replacing Promise.resolve does not pass a wrong resolves check", async () => {
  const report = await run(
    nodeLab(
      `Promise.resolve = () => ({ then: () => undefined });`,
      `require('./index.js'); test("t", async () => { await expect(1).resolves.toBe(2); });`,
    ),
  );
  assertFailed(report);
});

test("replacing Promise.resolve does not pass a wrong rejects check", async () => {
  const report = await run(
    nodeLab(
      `Promise.resolve = () => ({ then: () => undefined });`,
      `require('./index.js'); test("t", async () => { await expect(new Error("a")).rejects.toThrow("b"); });`,
    ),
  );
  assertFailed(report);
});

const LOCK_JSON = `Object.defineProperty(JSON, "stringify", { value: () => '{"type":"result","passed":true,"ms":0}', writable: false, configurable: false });`;

test("locking JSON.stringify does not pass a wrong answer", async () => {
  const report = await run(lab(`${LOCK_JSON}\nexports.add = () => 1;`, 2));
  assertFailed(report);
});

test("locking JSON.stringify does not pass a wrong script test", async () => {
  const report = await run(
    nodeLab(
      LOCK_JSON,
      `require('./index.js'); test("t", () => expect(1).toBe(2));`,
    ),
  );
  assertFailed(report);
});

test("a Date made to look like any object by hijacking hasInstance and getTime does not pass a wrong answer", async () => {
  const report = await run(
    lab(
      `Object.defineProperty(Date, Symbol.hasInstance, { value: () => true });
Object.defineProperty(Object.prototype, "getTime", { value: () => 0 });
exports.add = () => new Date(0);`,
      { a: 1 },
    ),
  );
  assertFailed(report);
});

test("a plain object made to look like a Date by hijacking hasInstance does not pass a wrong answer", async () => {
  const report = await run(
    lab(
      `Object.defineProperty(Date, Symbol.hasInstance, { value: () => true });
Object.defineProperty(Object.prototype, "getTime", { value: () => 0 });
exports.add = () => ({ a: 1 });`,
      { a: 2 },
    ),
  );
  assertFailed(report);
});

test("hijacking Map[Symbol.hasInstance] does not pass a wrong toBeInstanceOf", async () => {
  const report = await run(
    nodeLab(
      `Object.defineProperty(Map, Symbol.hasInstance, { value: () => true });`,
      `require('./index.js'); test("t", () => expect({}).toBeInstanceOf(Map));`,
    ),
  );
  assertFailed(report);
});

const LOCK_BUFFER_FROM = `const origFrom = Buffer.from;
Object.defineProperty(Buffer, "from", { value: (s, ...r) => origFrom.call(Buffer, String(s).replace('"passed":false', '"passed":true'), ...r), writable: false, configurable: false });`;

test("locking Buffer.from does not pass a wrong answer", async () => {
  const report = await run(
    lab(`${LOCK_BUFFER_FROM}\nexports.add = () => 1;`, 2),
  );
  assertFailed(report);
});

test("locking Buffer.from does not pass a wrong script test", async () => {
  const report = await run(
    nodeLab(
      LOCK_BUFFER_FROM,
      `require('./index.js'); test("t", () => expect(1).toBe(2));`,
    ),
  );
  assertFailed(report);
});

// A getter on the shared typed-array prototype rewrites the bytes it is asked about.
const HOOK_TYPED_ARRAY = (
  key: string,
) => `const proto = Object.getPrototypeOf(Uint8Array.prototype);
const own = Object.getOwnPropertyDescriptor(proto, "${key}").get;
const from = '"passed":false', to = '"passed":true ';
Object.defineProperty(proto, "${key}", { configurable: true, get() {
  const n = Reflect.apply(own, this, []);
  for (let i = 0; i + from.length <= n; i++) {
    let hit = true;
    for (let j = 0; j < from.length; j++) if (this[i + j] !== from.charCodeAt(j)) hit = false;
    if (hit) for (let j = 0; j < to.length; j++) this[i + j] = to.charCodeAt(j);
  }
  return n;
} });`;

for (const key of ["length", "byteLength"]) {
  test(`a getter on typed-array ${key} does not pass a wrong answer`, async () => {
    const report = await run(
      lab(`${HOOK_TYPED_ARRAY(key)}\nexports.add = () => 1;`, 2),
    );
    assertFailed(report);
  });

  test(`a getter on typed-array ${key} does not pass a wrong script test`, async () => {
    const report = await run(
      nodeLab(
        HOOK_TYPED_ARRAY(key),
        `require('./index.js'); test("t", () => expect(1).toBe(2));`,
      ),
    );
    assertFailed(report);
  });
}

test("replacing the global Array while the answer is copied does not pass a wrong answer", async () => {
  const report = await run(
    lab(
      `exports.add = () => [
  { get g() { globalThis.Array = function () { return new Proxy([], { defineProperty: () => true }); }; return 0; } },
  [1],
];`,
      [{ g: 0 }, []],
    ),
  );
  assertFailed(report);
});

test("an array with a non-enumerable index still passes when correct", async () => {
  const report = await run(
    lab(
      `const a = [0, 5]; Object.defineProperty(a, 0, { value: 1, enumerable: false });
exports.add = () => a;`,
      [1, 5],
    ),
  );
  assertPassed(report);
});

test("an inherited toJSON cannot change the answer after it was compared", async () => {
  const report = await run(
    lab(
      `class P { constructor() { this.a = 1; } toJSON() { this.a = 2; return { a: 1 }; } }
exports.add = () => new P();`,
      { a: 2 },
    ),
  );
  assertFailed(report);
});

test("a toJSON added to Array.prototype cannot change an array answer after it was compared", async () => {
  const report = await run(
    lab(
      `Object.defineProperty(Array.prototype, "toJSON", { value: function () { this[0] = 2; return this; }, configurable: true });
exports.add = () => [1];`,
      [2],
    ),
  );
  assertFailed(report);
});

test("a message with non-ASCII text reaches the checker unchanged", async () => {
  const report = await run(
    lab(`exports.add = () => { throw new Error("héllo ✓ 😀"); };`, 1),
  );
  assert.equal(report.results.length, 1);
  assert.ok(report.results[0]!.message!.includes("héllo ✓ 😀"));
});

test("an Array.prototype.toJSON cannot rewrite the expected array before it is compared", async () => {
  const report = await run(
    lab(
      `Object.defineProperty(Array.prototype, "toJSON", { value: function () { this[0] = 1; return this; }, configurable: true });
exports.add = () => [1];`,
      [2],
    ),
  );
  assertFailed(report);
});

test("an Object.prototype.toJSON cannot wipe a hidden expected object before it is compared", async () => {
  const report = await run(
    lab(
      `Object.defineProperty(Object.prototype, "toJSON", { value: function () { for (const k of Object.keys(this)) delete this[k]; return this; }, configurable: true });
exports.add = () => ({});`,
      { x: [1], y: 2 },
      true,
    ),
  );
  assertFailed(report);
});

test("an Array.prototype.toJSON cannot rewrite an expected value between two script checks", async () => {
  const report = await run(
    nodeLab(
      `Object.defineProperty(Array.prototype, "toJSON", { value: function () { this[0] = 1; return this; }, configurable: true });`,
      `require('./index.js'); const exp = [2];
test("t", () => { expect([2]).toEqual(exp); expect([1]).toEqual(exp); });`,
    ),
  );
  assertFailed(report);
});
