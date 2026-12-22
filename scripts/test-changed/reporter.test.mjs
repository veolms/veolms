import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

const reporter = pathToFileURL(
  path.join(import.meta.dirname, "reporter.mjs"),
).href;

test("reporter writes one JSON line per failed test, pointing at the assertion line", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reporter-"));
  const file = path.join(dir, "sample.test.mjs");
  fs.writeFileSync(
    file,
    [
      'import assert from "node:assert/strict";',
      'import { test } from "node:test";',
      'test("passes", () => {});',
      'test("adds numbers", () => {',
      "  const total = 1 + 1;",
      "  assert.equal(total, 3);",
      "});",
      "",
    ].join("\n"),
  );
  const out = path.join(dir, "failures.jsonl");
  const run = spawnSync(
    process.execPath,
    [
      "--test",
      `--test-reporter=${reporter}`,
      `--test-reporter-destination=${out}`,
      file,
    ],
    // NODE_TEST_CONTEXT, inherited from this test run, would make the child ignore its reporters.
    {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    },
  );
  assert.equal(run.status, 1);
  const failures = fs
    .readFileSync(out, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  assert.equal(failures.length, 1);
  assert.equal(failures[0].name, "adds numbers");
  assert.equal(path.resolve(failures[0].file), path.resolve(file));
  assert.equal(failures[0].line, 6);
  assert.match(
    failures[0].message,
    /2 !== 3|Expected values to be strictly equal/,
  );
});

test("a broken hook is kept as a failure; a suite that only sums up its failed tests is not", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reporter-"));
  const file = path.join(dir, "hooks.test.mjs");
  fs.writeFileSync(
    file,
    [
      'import assert from "node:assert/strict";',
      'import { after, describe, it } from "node:test";',
      'describe("suite with a bad hook", () => {',
      '  after(() => { throw new Error("after hook broke"); });',
      '  it("passes", () => {});',
      "});",
      'describe("suite with a bad test", () => {',
      '  it("fails", () => { assert.equal(1, 2); });',
      "});",
      "",
    ].join("\n"),
  );
  const out = path.join(dir, "failures.jsonl");
  const run = spawnSync(
    process.execPath,
    [
      "--test",
      `--test-reporter=${reporter}`,
      `--test-reporter-destination=${out}`,
      file,
    ],
    {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, NODE_TEST_CONTEXT: undefined },
    },
  );
  assert.equal(run.status, 1);
  const failures = fs
    .readFileSync(out, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  assert.deepEqual(failures.map((f) => f.name).sort(), [
    "fails",
    "suite with a bad hook",
  ]);
  const hook = failures.find((f) => f.name === "suite with a bad hook");
  assert.equal(path.resolve(hook.file), path.resolve(file));
  assert.match(hook.message, /after hook broke/);
});
