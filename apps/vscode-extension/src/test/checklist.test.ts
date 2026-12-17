import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CheckReport } from "@veolms/code-checker";

import { formatChecklist } from "../checklist.ts";

const strip = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, "");
const r = (o: object) => ({
  id: "x",
  name: "n",
  hidden: false,
  passed: true,
  ms: 3,
  ...o,
});
const run = (results: object[], showHiddenInputs = false) => {
  const report = { durationMs: 1, results: results.map(r) } as CheckReport;
  return formatChecklist({
    attempt: 7,
    report,
    files: ["server.js"],
    showHiddenInputs,
  });
};

describe("formatChecklist", () => {
  it("heading and passing row", () => {
    const lines = run([{ name: "a" }, { name: "b", passed: false }]);
    assert.equal(strip(lines[0]!), "Attempt 7 · 1 of 2 checks passed");
    assert.match(strip(lines[1]!), /^✓ a\s+3 ms$/);
  });
  it("heading is green only when all pass", () => {
    assert.match(run([{}])[0]!, /\u001b\[32m/);
    assert.doesNotMatch(run([{ passed: false }])[0]!, /\u001b\[32m/);
  });
  it("failing row shows expected, got and a linked file:line", () => {
    const l = run([
      {
        name: "f",
        passed: false,
        expected: '"Not found"',
        actual: '""',
        file: "server.js",
        line: 10,
      },
    ]).map(strip);
    assert.ok(
      l.some((x) =>
        x.includes('expected  "Not found"   got  ""   server.js:10'),
      ),
    );
  });
  it("file:line only for listed files", () => {
    const l = run([
      { passed: false, expected: "1", actual: "2", file: "other.js", line: 4 },
    ])
      .map(strip)
      .join("\n");
    assert.doesNotMatch(l, /other\.js/);
  });
  it("hidden: name shown, values only when allowed", () => {
    const h = {
      name: "secret",
      hidden: true,
      passed: false,
      expected: "E1",
      actual: "G1",
    };
    const off = run([h]).map(strip).join("\n");
    assert.match(off, /secret/);
    assert.doesNotMatch(off, /E1|G1/);
    assert.match(
      run([h], true).map(strip).join("\n"),
      /expected  E1   got  G1/,
    );
  });
});
