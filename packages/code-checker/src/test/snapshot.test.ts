import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import type { CodingFile } from "@veolms/contracts";
import { runChecks } from "../index.ts";
import { snapshot } from "../snapshot.ts";
import type { CheckInput } from "../types.ts";
import type { Veo } from "../test-api.ts";

vm.runInThisContext(
  readFileSync(new URL("../sandbox/shared.js", import.meta.url), "utf8"),
);
const veo = (globalThis as unknown as { __veo: Veo }).__veo;

class Point {
  x: number;
  y: number;
  constructor(x: number, y: number) {
    this.x = x;
    this.y = y;
  }
}
const sparse = [1, , 3];
const cyclic: Record<string, unknown> = { a: 1 };
cyclic.self = cyclic;
const withExtra = Object.assign([1, 2], { extra: 9 });
const answers: Record<string, unknown> = {
  buffer: Buffer.from([1, 2, 3]),
  uint8: new Uint8Array([1, 2, 3]),
  uint16: new Uint16Array([1, 2]),
  float64: new Float64Array([1.5, NaN]),
  arrayBuffer: new Uint8Array([1, 2]).buffer,
  dataView: new DataView(new ArrayBuffer(2)),
  point: new Point(1, 2),
  error: new Error("x"),
  typeError: new TypeError("y"),
  errorWithProps: Object.assign(new Error("x"), { code: "E1" }),
  date: new Date(5),
  invalidDate: new Date(NaN),
  map: new Map([[1, 2]]),
  set: new Set([1]),
  regexp: /a/g,
  boxedNumber: new Number(5),
  boxedString: new String("ab"),
  promise: Promise.resolve(1),
  fn: () => 1,
  sparse,
  withExtra,
  cyclic,
  nan: NaN,
  negZero: -0,
  undef: undefined,
  nul: null,
  big: 5n,
  sym: Symbol("s"),
  nested: [1, { b: [2, null, undefined] }, "x", new Date(7)],
  nullProto: Object.assign(Object.create(null), { a: 1 }),
  protoKey: JSON.parse('{"__proto__": 1}'),
};
const expecteds: unknown[] = [
  { 0: 1, 1: 2, 2: 3 },
  { 0: 1, 1: 2 },
  [1, 2, 3],
  [1, 2],
  { type: "Buffer", data: [1, 2, 3] },
  { x: 1, y: 2 },
  {},
  { code: "E1" },
  "1970-01-01T00:00:00.005Z",
  { a: 1 },
  { a: 1, self: { a: 1 } },
  [1, null, 3],
  [1, undefined, 3],
  [1, 2],
  [1, { b: [2, null, undefined] }, "x", "1970-01-01T00:00:00.007Z"],
  5,
  "ab",
  { 0: "a", 1: "b" },
  null,
  undefined,
  -0,
  0,
  JSON.parse('{"__proto__": 1}'),
];

test("snapshot keeps equal() verdicts for every kind of answer", () => {
  for (const [name, answer] of Object.entries(answers)) {
    for (const expected of expecteds) {
      for (const approx of [false, true]) {
        assert.equal(
          veo.equal(snapshot(answer), expected, approx),
          veo.equal(answer, expected, approx),
          `${name} vs ${JSON.stringify(expected)} approx=${approx}`,
        );
      }
    }
  }
});

test("snapshot keeps describe() text except typed arrays and boxed primitives (failure text only)", () => {
  const same = Object.keys(answers).filter(
    (k) =>
      ![
        "buffer",
        "uint8",
        "uint16",
        "float64",
        "dataView",
        "boxedNumber",
        "boxedString",
      ].includes(k),
  );
  for (const name of same) {
    assert.equal(
      veo.describe(snapshot(answers[name])),
      veo.describe(answers[name]),
      name,
    );
  }
});

const lab = (source: string, expected: unknown): CheckInput => {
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
          hidden: false,
        },
      ],
    },
  };
};
const harness = path.resolve(import.meta.dirname, "../harness.ts");
const passed = async (source: string, expected: unknown) =>
  (await runChecks(lab(source, expected), { node: process.execPath, harness }))
    .results[0]!.passed;

for (const [type, make] of [
  ["Buffer", "Buffer.from([1, 2, 3])"],
  ["Uint8Array", "new Uint8Array([1, 2, 3])"],
] as const) {
  test(`${type}: a correct answer passes, a wrong one fails`, async () => {
    const right = { 0: 1, 1: 2, 2: 3 };
    assert.equal(await passed(`exports.add = () => ${make};`, right), true);
    assert.equal(
      await passed(`exports.add = () => ${make};`, { 0: 1, 1: 2, 2: 4 }),
      false,
    );
    assert.equal(
      await passed(`exports.add = () => ${make};`, { 0: 1, 1: 2 }),
      false,
    );
  });
}

test("a class instance, an Error, a Date and a Map still compare as before", async () => {
  assert.equal(
    await passed(
      `class P { constructor(){ this.x = 1; } } exports.add = () => new P();`,
      { x: 1 },
    ),
    true,
  );
  assert.equal(await passed(`exports.add = () => new Error("x");`, {}), true);
  assert.equal(
    await passed(`exports.add = () => new Error("x");`, { message: "x" }),
    false,
  );
  assert.equal(
    await passed(
      `exports.add = () => new Date(0);`,
      "1970-01-01T00:00:00.000Z",
    ),
    false,
  );
  assert.equal(
    await passed(`exports.add = () => new Map([[1, 2]]);`, {}),
    true,
  );
});
