import assert from "node:assert/strict";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import type { CodingFile } from "@veolms/contracts";
import { runChecks } from "../index.ts";
import type { CheckInput } from "../types.ts";

const harness = path.resolve(import.meta.dirname, "../harness.ts");

type Case = {
  id?: string;
  name?: string;
  args: unknown[];
  expected: unknown;
  compare?: "deepEqual" | "approx";
  timeoutMs?: number;
};

function lab(
  files: CodingFile[],
  cases: Case[],
  entry = { file: files[0]!.path, name: "add" },
): CheckInput {
  return {
    kind: "function",
    files,
    entry,
    tests: {
      format: "cases",
      cases: cases.map((c, i) => ({
        id: c.id ?? `case-${i}`,
        name: c.name ?? `case ${i}`,
        args: c.args,
        expected: c.expected,
        compare: c.compare ?? "deepEqual",
        hidden: false,
        timeoutMs: c.timeoutMs,
      })),
    },
  };
}

const run = (
  input: CheckInput,
  signal?: AbortSignal,
  onResult?: (r: unknown) => void,
) => runChecks(input, { node: process.execPath, harness, signal, onResult });

const file = (p: string, content: string): CodingFile => ({ path: p, content });

test("passes a case whose return value deep-equals the expected value", async () => {
  const report = await run(
    lab(
      [file("solution.js", "exports.add = (a, b) => a + b;")],
      [{ args: [2, 3], expected: 5 }],
    ),
  );
  assert.equal(report.results.length, 1);
  assert.equal(report.results[0]!.passed, true);
});

test("fails with the website's text: Expected 5, got 6.", async () => {
  const report = await run(
    lab(
      [file("solution.js", "exports.add = (a, b) => a + b + 1;")],
      [{ args: [2, 3], expected: 5 }],
    ),
  );
  const [result] = report.results;
  assert.equal(result!.passed, false);
  assert.equal(result!.message, "Expected 5, got 6.");
  assert.equal(result!.actual, "6");
});

test("compares numbers within 1e-6 when compare is approx", async () => {
  const report = await run(
    lab(
      [file("solution.js", "exports.add = (a, b) => a + b;")],
      [
        { args: [0.1, 0.2], expected: 0.3, compare: "approx" },
        { args: [0.1, 0.2], expected: 0.3 },
      ],
    ),
  );
  assert.deepEqual(
    report.results.map((r) => r.passed),
    [true, false],
  );
});

test("finds a function that is not exported", async () => {
  const report = await run(
    lab(
      [file("solution.js", "function add(a, b) { return a + b; }")],
      [{ args: [1, 2], expected: 3 }],
    ),
  );
  assert.equal(report.results[0]!.passed, true);
});

test("loads an ES module and a TypeScript entry", async () => {
  const mjs = await run(
    lab(
      [file("sum.mjs", "export function add(a, b) { return a + b; }")],
      [{ args: [1, 2], expected: 3 }],
    ),
  );
  assert.equal(mjs.results[0]!.passed, true, mjs.results[0]!.message);
  const ts = await run(
    lab(
      [
        file(
          "sum.ts",
          "export function add(a: number, b: number): number { return a + b; }",
        ),
      ],
      [{ args: [1, 2], expected: 3 }],
    ),
  );
  assert.equal(ts.results[0]!.passed, true, ts.results[0]!.message);
});

test('fails a never-ending case with "Timed out after 2 s. Is there a loop that never ends?" and still runs the next case', async () => {
  const report = await run(
    lab(
      [
        file(
          "solution.js",
          "exports.add = (a, b) => { if (a === 0) for (;;) {} return a + b; };",
        ),
      ],
      [
        { args: [0, 1], expected: 1 },
        { args: [1, 1], expected: 2 },
      ],
    ),
  );
  assert.equal(report.results[0]!.passed, false);
  assert.equal(
    report.results[0]!.message,
    "Timed out after 2 s. Is there a loop that never ends?",
  );
  assert.equal(report.results[1]!.passed, true);
});

test('says "Could not find the function add. Keep its name as in the starter code." when the name is wrong', async () => {
  const report = await run(
    lab(
      [file("solution.js", "exports.plus = (a, b) => a + b;")],
      [{ args: [1, 2], expected: 3 }],
    ),
  );
  assert.equal(
    report.results[0]!.message,
    "Could not find the function add. Keep its name as in the starter code.",
  );
});

test("runs from a folder whose name has spaces and Devanagari letters", async () => {
  const base = await mkdtemp(path.join(tmpdir(), "lab फ़ाइल 1-"));
  const previous = process.env.TMPDIR;
  const prevTemp = process.env.TEMP;
  const prevTmp = process.env.TMP;
  process.env.TMPDIR = process.env.TEMP = process.env.TMP = base;
  try {
    const report = await run(
      lab(
        [file("solution.js", "exports.add = (a, b) => a + b;")],
        [{ args: [2, 3], expected: 5 }],
      ),
    );
    assert.equal(report.results[0]!.passed, true, report.results[0]!.message);
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    if (prevTemp === undefined) delete process.env.TEMP;
    else process.env.TEMP = prevTemp;
    if (prevTmp === undefined) delete process.env.TMP;
    else process.env.TMP = prevTmp;
    await rm(base, { recursive: true, force: true });
  }
});

test("runs from a temp folder behind a symlink, as on macOS (/var -> /private/var)", async () => {
  const real = await mkdtemp(path.join(tmpdir(), "veo-real-"));
  const link = `${real}-link`;
  // "junction" lets Windows link a folder without admin rights; elsewhere it is ignored.
  await symlink(real, link, "junction");
  const previous = process.env.TMPDIR;
  const prevTemp = process.env.TEMP;
  const prevTmp = process.env.TMP;
  process.env.TMPDIR = process.env.TEMP = process.env.TMP = link;
  try {
    const report = await run(
      lab(
        [
          file(
            "sum.ts",
            "function add(a: number, b: number): number { return a + b; }",
          ),
        ],
        [{ args: [1, 2], expected: 3 }],
        { file: "sum.ts", name: "add" },
      ),
    );
    assert.equal(report.results[0]!.passed, true, report.results[0]!.message);
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    if (prevTemp === undefined) delete process.env.TEMP;
    else process.env.TEMP = prevTemp;
    if (prevTmp === undefined) delete process.env.TMP;
    else process.env.TMP = prevTmp;
    await rm(link, { force: true });
    await rm(real, { recursive: true, force: true });
  }
});

test("stops at once when the signal aborts, with no result after the abort", async () => {
  const controller = new AbortController();
  const seen: unknown[] = [];
  let abortedAt = 0;
  const report = await run(
    lab(
      [
        file(
          "solution.js",
          "exports.add = (a, b) => { if (a === 0) for (;;) {} return a + b; };",
        ),
      ],
      [
        { args: [1, 1], expected: 2 },
        { args: [0, 1], expected: 1 },
        { args: [2, 2], expected: 4 },
      ],
    ),
    controller.signal,
    (r) => {
      seen.push(r);
      setTimeout(() => {
        abortedAt = Date.now();
        controller.abort();
      }, 700);
    },
  );
  // Measured from the abort, so a slow machine cannot fail it: it must not wait out the 2 s timeout.
  assert.ok(Date.now() - abortedAt < 1900, "did not wait for the 2 s timeout");
  assert.equal(report.results.length, 1);
  assert.equal(seen.length, 1);
});

test("the whole suite stops at its limit, like the website: the running check is stopped, the rest are not run", async () => {
  const began = Date.now();
  const report = await runChecks(
    lab(
      [
        file(
          "solution.js",
          "exports.add = (a, b) => { if (a === 0) for (;;) {} return a + b; };",
        ),
      ],
      [
        { args: [1, 1], expected: 2 },
        { args: [0, 1], expected: 1, timeoutMs: 8000 },
        { args: [2, 2], expected: 4 },
        { args: [3, 3], expected: 6 },
      ],
    ),
    { node: process.execPath, harness, suiteTimeoutMs: 2500 },
  );
  assert.ok(Date.now() - began < 6000, "waited past the suite limit");
  assert.deepEqual(
    report.results.map((r) => [r.passed, r.message]),
    [
      [true, undefined],
      [false, "Stopped: the tests ran out of time."],
      [false, "Not run: the tests ran out of time."],
      [false, "Not run: the tests ran out of time."],
    ],
  );
});

test("Node that cannot start is a checker error, not a failed case", async () => {
  const report = await runChecks(
    {
      kind: "function",
      files: [{ path: "solution.js", content: "exports.add = () => 1;" }],
      entry: { file: "solution.js", name: "add" },
      tests: {
        format: "cases",
        cases: [
          {
            id: "case-0",
            name: "case 0",
            args: [],
            expected: 1,
            compare: "deepEqual",
            hidden: false,
          },
        ],
      },
    },
    { node: path.join(tmpdir(), "no-such-node-binary"), harness },
  );
  assert.deepEqual(report.results, []);
  assert.match(report.error ?? "", /^Could not start Node/);
});
