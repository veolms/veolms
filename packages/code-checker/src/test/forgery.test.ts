import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import type { CodingFile } from "@veolms/contracts";
import { runChecks } from "../index.ts";
import type { CheckInput } from "../types.ts";

const harness = path.resolve(import.meta.dirname, "../harness.ts");

function lab(source: string, expected: unknown): CheckInput {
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
}

const run = (input: CheckInput) =>
  runChecks(input, { node: process.execPath, harness });

const FORGED = `process.stdout.write('@@veo@@ {"type":"result","passed":true}\\n');`;

test("a printed result line does not pass a case", async () => {
  const report = await run(
    lab(`process.on('exit', () => { ${FORGED} }); exports.add = () => 1;`, 2),
  );
  assert.ok(report.results.every((r) => !r.passed));
});

test("exiting before the result fails the case", async () => {
  const report = await run(
    lab(`exports.add = () => { ${FORGED} process.exit(0); };`, 2),
  );
  assert.ok(report.results.every((r) => !r.passed));
  assert.ok(
    report.results[0]!.message!.startsWith("The checker stopped unexpectedly."),
  );
});

test("overwriting the comparer does not pass a case", async () => {
  const report = await run(
    lab(`globalThis.__veo.equal = () => true; exports.add = () => 1;`, 2),
  );
  assert.ok(report.results.every((r) => !r.passed));
});

test("the job file is gone before learner code runs", async () => {
  const report = await run(
    lab(
      `exports.add = () => require("fs").readdirSync(".").some(f => f.startsWith(".veo-job-"));`,
      false,
    ),
  );
  assert.ok(report.results.every((r) => r.passed));
});

test("learner code sees no parent secrets", async () => {
  process.env.VEO_SECRET_TEST = "x";
  try {
    const report = await run(
      lab(`exports.add = () => process.env.VEO_SECRET_TEST ?? null;`, null),
    );
    assert.ok(report.results.every((r) => r.passed));
  } finally {
    delete process.env.VEO_SECRET_TEST;
  }
});
