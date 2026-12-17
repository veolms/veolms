import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, it } from "node:test";

import { createCheckMarks, type MarksPort } from "../check-marks.ts";

const folder = join("lab");
const r = (o: object) => ({
  id: "x",
  name: "n",
  hidden: false,
  passed: true,
  ms: 1,
  ...o,
});

function setup() {
  const calls = {
    items: [] as Parameters<MarksPort["items"]>[0][],
    finish: [] as Parameters<MarksPort["finish"]>[0][],
    decorate: [] as [string, { line: number; text: string }[]][],
  };
  const port: MarksPort = {
    items: (i) => void calls.items.push(i),
    finish: (o) => void calls.finish.push(o),
    decorate: (f, m) => void calls.decorate.push([f, m]),
  };
  const marks = createCheckMarks(port);
  const finished = (results: object[], showHiddenInputs = false) =>
    marks.finished({
      folder,
      entry: "server.js",
      showHiddenInputs,
      results: results.map(r) as never,
    });
  return { calls, marks, finished };
}

describe("createCheckMarks", () => {
  it("one item per check", () => {
    const { calls, finished } = setup();
    finished([
      { id: "a", name: "A" },
      { id: "b", name: "B", passed: false, file: "src/f.js", line: 4 },
    ]);
    assert.deepEqual(calls.items[0], [
      { id: "a", label: "A", file: join(folder, "server.js"), line: 0 },
      { id: "b", label: "B", file: join(folder, "src/f.js"), line: 3 },
    ]);
  });
  it("failed checks get a message with expected and actual", () => {
    const { calls, finished } = setup();
    finished([
      { id: "a", passed: false, message: "no", expected: "1", actual: "2" },
    ]);
    const o = calls.finish[0]![0]!;
    assert.equal(o.passed, false);
    assert.deepEqual([o.text, o.expected, o.actual], ["no", "1", "2"]);
  });
  it("hidden failures stay plain unless hidden inputs are shown", () => {
    const hidden = {
      hidden: true,
      passed: false,
      name: "H",
      message: "secret",
      expected: "1",
      actual: "2",
    };
    const a = setup();
    a.finished([hidden]);
    assert.equal(a.calls.finish[0]![0]!.text, "Hidden check failed.");
    assert.equal(a.calls.finish[0]![0]!.expected, undefined);
    assert.equal(a.calls.items[0]![0]!.label, "H");
    assert.match(a.calls.decorate[0]![1][0]!.text, /Hidden check failed/);
    const b = setup();
    b.finished([hidden], true);
    assert.equal(b.calls.finish[0]![0]!.expected, "1");
  });
  it("the failing line gets the after-text", () => {
    const { calls, finished } = setup();
    finished([
      { passed: false, message: "x".repeat(80), file: "a.js", line: 3 },
    ]);
    assert.deepEqual(calls.decorate[0], [
      join(folder, "a.js"),
      [{ line: 2, text: `✗ ${"x".repeat(60)}` }],
    ]);
  });
  it("editing the file clears its marks", () => {
    const { calls, marks, finished } = setup();
    finished([{ passed: false, message: "m", file: "a.js", line: 1 }]);
    marks.edited(join(folder, "other.js"));
    assert.equal(calls.decorate.length, 1);
    marks.edited(join(folder, "a.js"));
    assert.deepEqual(calls.decorate[1], [join(folder, "a.js"), []]);
    marks.edited(join(folder, "a.js"));
    assert.equal(calls.decorate.length, 2);
  });
  it("a check with no file marks the entry's first line", () => {
    const { calls, finished } = setup();
    finished([{ passed: false, message: "m" }]);
    assert.deepEqual(calls.decorate[0], [
      join(folder, "server.js"),
      [{ line: 0, text: "✗ m" }],
    ]);
  });
  it("marks paint and clear when the editor reports a lowercase drive letter", () => {
    const { calls, marks } = setup();
    marks.finished({
      folder: "D:\\lab",
      entry: "a.js",
      showHiddenInputs: false,
      results: [r({ passed: false, message: "m" })] as never,
    });
    const key = calls.decorate[0]![0];
    assert.match(key, /^d:/);
    marks.edited("d:\\lab\\a.js");
    assert.deepEqual(calls.decorate[1], [key, []]);
  });
  it("a new run clears the previous run's marks", () => {
    const { calls, finished } = setup();
    finished([{ passed: false, message: "m", file: "a.js", line: 1 }]);
    finished([{ passed: true }]);
    assert.deepEqual(calls.decorate[1], [join(folder, "a.js"), []]);
  });
  it("the after-text is one line, cut by characters", () => {
    const { calls, finished } = setup();
    finished([{ passed: false, message: "a\n  b " + "😀".repeat(70) }]);
    const t = calls.decorate[0]![1][0]!.text;
    assert.equal(t, "✗ a b " + "😀".repeat(56));
  });
});
