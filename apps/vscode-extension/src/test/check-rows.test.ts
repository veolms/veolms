import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { CheckResult } from "@veolms/code-checker";

import type { Attempt, AttemptStatus } from "../attempts.ts";
import { checkRows, plainWords } from "../check-rows.ts";
import type { RunState } from "../run-check.ts";

type Finished = Extract<RunState, { phase: "finished" }>;

const check = (over: Partial<CheckResult> = {}): CheckResult => ({
  id: "t1",
  name: "Adds 2 and 3",
  hidden: false,
  passed: false,
  ms: 1,
  message: "Expected 5, got 0.",
  expected: "5",
  actual: "0",
  ...over,
});
const serverSaid = (results: CheckResult[]): Attempt["server"] => ({
  passed: results.filter((r) => r.passed).length,
  total: results.length,
  nodeVersion: null,
  results,
});
const finished = (
  results: CheckResult[],
  over: {
    status?: AttemptStatus;
    server?: Attempt["server"];
    showHiddenInputs?: boolean;
    entryLine?: number;
  } = {},
): Finished => ({
  phase: "finished",
  attempt: {} as Attempt,
  report: { durationMs: 1, results },
  status: over.status ?? "waiting",
  server: over.server,
  folder: "/lab",
  entry: "index.js",
  files: ["index.js", "helper.js"],
  entryLine: "entryLine" in over ? over.entryLine : 2,
  showHiddenInputs: over.showHiddenInputs ?? false,
});
const HIDDEN = "This check is hidden, so its details are not shown.";

describe("check rows", () => {
  it("leaves out the error's own name in front of what was expected", () => {
    const said = (message: string) =>
      checkRows(
        finished([check({ message, expected: undefined, actual: undefined })]),
      )[0]!.reason;
    assert.equal(
      said('AssertionError: Expected {"a":1}, got {"b":2}.'),
      'Expected {"a":1}, got {"b":2}',
    );
    assert.equal(
      said("TypeError: x is not a function"),
      "TypeError: x is not a function",
    );
  });

  it("a failed check says what was expected and where", () => {
    assert.deepEqual(checkRows(finished([check()])), [
      {
        name: "Adds 2 and 3",
        passed: false,
        reason: "Expected 5, got 0",
        want: "5",
        got: "0",
        at: { file: "index.js", line: 2 },
      },
    ]);
  });

  it("a passed check has no reason and no place", () => {
    assert.deepEqual(checkRows(finished([check({ passed: true })])), [
      { name: "Adds 2 and 3", passed: true, want: "5", got: "0" },
    ]);
  });

  it("carries what was sent, wanted and given, each cut when very long", () => {
    const [row] = checkRows(
      finished([check({ call: "add(2, 3)", actual: "y".repeat(5000) })]),
    );
    assert.equal(row!.sent, "add(2, 3)");
    assert.equal(row!.want, "5");
    assert.equal(row!.got, `${"y".repeat(2000)} (cut)`);
  });

  it("a hidden check carries none of them unless its details may show", () => {
    const hidden = check({ hidden: true, call: "add(2, 3)" });
    for (const passed of [true, false]) {
      const [off] = checkRows(finished([{ ...hidden, passed }]));
      assert.ok(!("sent" in off!) && !("want" in off!) && !("got" in off!));
      const [on] = checkRows(
        finished([{ ...hidden, passed }], { showHiddenInputs: true }),
      );
      assert.equal(on!.sent, "add(2, 3)");
    }
  });

  it("points at the check's own file and line, else nowhere for a node lab", () => {
    const [other] = checkRows(
      finished([check({ file: "helper.js", line: 7 })]),
    );
    assert.deepEqual(other!.at, { file: "helper.js", line: 7 });
    const [none] = checkRows(finished([check()], { entryLine: undefined }));
    assert.ok(!("at" in none!));
  });

  it("a hidden check shows no expected value unless the lab allows it", () => {
    const hidden = check({ hidden: true });
    const [off] = checkRows(finished([hidden]));
    assert.equal(off!.reason, HIDDEN);
    assert.doesNotMatch(JSON.stringify(off), /5|Expected/);
    const [on] = checkRows(finished([hidden], { showHiddenInputs: true }));
    assert.equal(on!.reason, "Expected 5, got 0");
  });

  it('an expected value with nothing given back reads "got nothing"', () => {
    const [row] = checkRows(finished([check({ actual: undefined })]));
    assert.equal(row!.reason, "Expected 5, got nothing");
  });

  it("a very long message is one short line", () => {
    const message = `line one\nline two\r\n${"x".repeat(4000)}`;
    const [row] = checkRows(
      finished([check({ message, expected: undefined })]),
    );
    assert.ok(row!.reason!.length <= 200);
    assert.ok(row!.reason!.endsWith("…"));
    assert.doesNotMatch(row!.reason!, /[\r\n]/);
    assert.match(row!.reason!, /^line one line two x/);
  });

  it("a confirmed run keeps the learner's own details and line", () => {
    const server = serverSaid([
      check({ expected: undefined, message: "Server words." }),
    ]);
    const [row] = checkRows(
      finished([check()], { status: "confirmed", server }),
    );
    assert.equal(row!.reason, "Expected 5, got 0");
    assert.equal(row!.at!.line, 2);
  });

  it("a different result shows the server's rows, in its words", () => {
    const server = serverSaid([
      check({
        name: "Adds 10 and 5",
        expected: undefined,
        actual: undefined,
        message: "Expected 15, got 5.",
      }),
    ]);
    const rows = checkRows(
      finished([check({ passed: true })], { status: "different", server }),
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0]!.name, "Adds 10 and 5");
    assert.equal(rows[0]!.passed, false);
    assert.equal(rows[0]!.reason, "Expected 15, got 5");
  });

  it("a different result with pruned details has no rows", () => {
    const server = { passed: 1, total: 2, nodeVersion: null, results: [] };
    assert.deepEqual(
      checkRows(finished([check()], { status: "different", server })),
      [],
    );
  });
});

describe("a file, package or command the check cannot find", () => {
  it("a package: says checks do not see npm packages", () => {
    for (const message of [
      "Cannot find package 'express' imported from /tmp/x/index.mjs",
      "Your server stopped before it started listening. Cannot find module 'express'",
    ])
      assert.equal(
        plainWords(message),
        "Cannot find 'express'. Checks see only this lab's own files, not npm packages.",
      );
  });
  it("a file: says to check its name, and that added files are not seen", () => {
    for (const [message, name] of [
      [
        "Cannot find module './helper'\nRequire stack:\n- /tmp/index.js",
        "./helper",
      ],
      [
        "Cannot find module '/tmp/veo-check-1/helper.js' imported from /tmp",
        "helper.js",
      ],
      [
        "Cannot find module 'C:\\Temp\\veo-check-1\\helper.js' imported from C:\\",
        "helper.js",
      ],
    ] as const)
      assert.equal(
        plainWords(message),
        `Cannot find '${name}'. Check its name. Checks see only this lab's own files, not files you add.`,
      );
  });
  it("the node command: says it needs Node.js", () => {
    for (const message of [
      "Error: spawn node ENOENT",
      "/bin/sh: node: not found",
      "'node' is not recognized as an internal or external command",
    ])
      assert.match(plainWords(message), /needs Node\.js on your computer/);
  });
  it("what a check expected keeps its own words", () =>
    assert.equal(
      plainWords(
        "AssertionError: Expected 'Not found', got 'Cannot find package 'P1''.",
      ),
      "Expected 'Not found', got 'Cannot find package 'P1''.",
    ));
});
