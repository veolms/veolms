import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CheckReport } from "@veolms/code-checker";

import { formatChecklist, verdictLines } from "../checklist.ts";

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
    assert.equal(strip(lines[0]!), "1 of 2 checks passed (attempt 7)");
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
    assert.deepEqual(l.slice(2, 5), [
      '    Should be  "Not found"',
      '    You got    ""',
      "    server.js:10",
    ]);
  });
  it("lays out a wrong reply line by line, and colours only the wrong line", () => {
    const l = run([
      {
        passed: false,
        message:
          'Expected {"status":404,"body":"Not found"}, got {"status":404,"body":"Not foun"}.',
      },
    ]);
    assert.deepEqual(l.slice(2, -1), [
      "    Should be",
      "      {",
      '        "status": 404,',
      '      \u001b[32m  "body": "Not found"\u001b[0m',
      "      }",
      "    You got",
      "      {",
      '        "status": 404,',
      '      \u001b[31m  "body": "Not foun"\u001b[0m',
      "      }",
    ]);
  });
  it("some checks run by themselves are no attempt", () => {
    const [head] = formatChecklist({
      report: { durationMs: 1, results: [r({})] } as CheckReport,
      files: [],
      showHiddenInputs: false,
    });
    assert.equal(strip(head!), "1 of 1 check passed");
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
      /Should be  E1\n    You got    G1/,
    );
  });
});

describe("verdictLines", () => {
  const base = {
    name: "ProCodrr",
    localPassed: true,
    attempt: 7,
    files: ["server.js"],
    showHiddenInputs: false,
  };
  const server = {
    passed: 1,
    total: 2,
    nodeVersion: "v20.1.0" as string | null,
    results: [
      r({ name: "a" }),
      r({ name: "b", passed: false, message: "nope" }),
    ] as never,
  };
  it("says each status in the Copy table's words", () => {
    assert.deepEqual(verdictLines({ ...base, status: "waiting" }), [
      "Passed on your computer. It is sent to ProCodrr when you are back online.",
    ]);
    assert.deepEqual(
      verdictLines({ ...base, name: "VeoLMS", status: "waiting" }),
      [
        "Passed on your computer. It is sent to VeoLMS when you are back online.",
      ],
    );
    assert.deepEqual(
      verdictLines({ ...base, localPassed: false, status: "waiting" }),
      ["Waiting to send. It is sent when you are back online."],
    );
    assert.deepEqual(verdictLines({ ...base, status: "checking" }), [
      "Passed on your computer. ProCodrr is checking…",
    ]);
    assert.deepEqual(
      verdictLines({ ...base, localPassed: false, status: "checking" }),
      ["ProCodrr is checking…"],
    );
    assert.deepEqual(
      verdictLines({
        ...base,
        status: "confirmed",
        server: { ...server, passed: 2, rerun: true },
      }),
      ["Confirmed by ProCodrr"],
    );
    assert.deepEqual(verdictLines({ ...base, status: "not-checked" }), [
      "ProCodrr could not check this attempt. Press Run again.",
    ]);
    assert.deepEqual(verdictLines({ ...base, status: "local" }), []);
  });
  it("an agreed fail says nothing: only a server-agreed pass is confirmed", () => {
    assert.deepEqual(
      verdictLines({ ...base, status: "confirmed", server }),
      [],
    );
    assert.deepEqual(
      verdictLines({
        ...base,
        status: "confirmed",
        server: { ...server, passed: 2, rerun: true },
      }),
      ["Confirmed by ProCodrr"],
    );
  });
  it('a pass the server took without running the checks says "Saved on", never "Confirmed by"', () => {
    const pass = { ...server, passed: 2 };
    assert.deepEqual(
      verdictLines({ ...base, status: "confirmed", server: pass }),
      ["Saved on ProCodrr"],
    );
    assert.deepEqual(
      verdictLines({
        ...base,
        status: "confirmed",
        server: { ...pass, rerun: false },
      }),
      ["Saved on ProCodrr"],
    );
    assert.deepEqual(verdictLines({ ...base, status: "confirmed" }), [
      "Saved on ProCodrr",
    ]);
  });
  it("a disagreement lists the server's checklist, and the Node line only when the majors differ", () => {
    const lines = verdictLines({ ...base, status: "different", server });
    assert.equal(lines[0], "ProCodrr got a different result");
    assert.equal(strip(lines[1]!), "1 of 2 checks passed (attempt 7)");
    assert.ok(lines.some((l) => strip(l).includes("nope")));
    assert.ok(!lines.some((l) => l.startsWith("Your Node")));
    const other = verdictLines({
      ...base,
      status: "different",
      server,
      localNode: "v22.3.0",
    });
    assert.equal(
      other.at(-1),
      "Node.js v22.3.0 on your computer gave a different result from ProCodrr's (v20.1.0).",
    );
    const same = verdictLines({
      ...base,
      status: "different",
      server: { ...server, nodeVersion: "v22.9.9" },
      localNode: "v22.3.0",
    });
    assert.ok(!same.some((l) => l.startsWith("Your Node")));
  });
});

describe("formatChecklist links", () => {
  const lines = (
    results: object[],
    jump: { entry: string; entryLine?: number },
    mac = false,
  ) =>
    formatChecklist({
      attempt: 1,
      report: { durationMs: 1, results: results.map(r) } as CheckReport,
      files: ["index.js"],
      showHiddenInputs: false,
      jump,
      mac,
    }).map(strip);
  const wrong = { passed: false, name: "w", expected: "1", actual: "2" };
  it("a wrong answer in a function lab links the function's line", () => {
    const l = lines([wrong], { entry: "index.js", entryLine: 3 });
    assert.ok(
      l.some((x) => x.endsWith("    index.js:3")),
      l.join("\n"),
    );
  });
  it("a node lab's wrong answer has no link and no Ctrl+click line", () => {
    const l = lines([wrong], { entry: "index.js" });
    assert.ok(!l.some((x) => x.includes("index.js:")), l.join("\n"));
    assert.ok(!l.some((x) => x.includes("click")));
  });
  it("the Ctrl+click line shows once under a checklist with links", () => {
    const l = lines([wrong, { ...wrong, name: "v" }], {
      entry: "index.js",
      entryLine: 3,
    });
    assert.equal(l.filter((x) => x.includes("click")).length, 1);
    assert.equal(l.at(-1), "Ctrl+click a file:line to open it.");
  });
  it("says Cmd+click on a Mac", () => {
    const l = lines([wrong], { entry: "index.js", entryLine: 3 }, true);
    assert.equal(l.at(-1), "Cmd+click a file:line to open it.");
  });
});
