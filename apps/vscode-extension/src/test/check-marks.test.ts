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
    folders: [] as string[],
    outdated: [] as string[][],
    cleared: 0,
  };
  const port: MarksPort = {
    items: (i, folder) => {
      calls.items.push(i);
      calls.folders.push(folder);
    },
    finish: (o) => void calls.finish.push(o),
    outdated: (ids) => void calls.outdated.push(ids),
    clear: () => void calls.cleared++,
  };
  const marks = createCheckMarks(port);
  const finished = (
    results: object[],
    showHiddenInputs = false,
    entryLine?: number,
  ) =>
    marks.finished({
      folder,
      entry: "server.js",
      files: ["server.js", "src/f.js"],
      entryLine,
      showHiddenInputs,
      results: results.map(r) as never,
    });
  return { calls, marks, finished };
}

describe("the list before and between runs", () => {
  const checks = [
    { id: "a", name: "A" },
    { id: "b", name: "B" },
  ];
  const lab = { folder, entry: "server.js", checks };

  it("has the checks as soon as the lab is open, once", () => {
    const { calls, marks } = setup();
    marks.listed(lab);
    marks.listed(lab);
    assert.deepEqual(
      calls.items.map((i) => i.map((x) => x.label)),
      [["A", "B"]],
    );
    assert.equal(marks.entryFile(), join(folder, "server.js"));
    marks.listed({ ...lab, folder: join("other") });
    assert.equal(calls.items.length, 2);
  });

  const some = (over: object = {}) => ({
    folder,
    entry: "server.js",
    files: ["server.js"],
    showHiddenInputs: false,
    results: [r({ id: "b" })] as never,
    ...over,
  });
  const file = join(folder, "server.js");

  it("an edit of the lab's code makes the marks old, once; other files do not", () => {
    const { calls, marks, finished } = setup();
    marks.listed(lab);
    marks.edited(file); // nothing ran yet
    assert.deepEqual(calls.outdated, []);
    finished([{ id: "a" }, { id: "b" }]);
    marks.edited(join("elsewhere", "x.js"));
    assert.deepEqual(calls.outdated, []);
    marks.edited(file);
    marks.edited(file);
    assert.deepEqual(calls.outdated, [["a", "b"]]);
    // The items stay: VS Code's "Rerun" buttons look for them.
    assert.equal(calls.items.length, 2);
  });

  it("after one check ran alone, an edit makes only that one old", () => {
    const { calls, marks } = setup();
    marks.listed(lab);
    marks.finished(some(), true);
    marks.edited(file);
    assert.deepEqual(calls.outdated, [["b"]]);
  });

  it("results for code that was changed while the checks ran are old at once", () => {
    const { calls, marks } = setup();
    marks.listed(lab);
    const edits = marks.edits(folder);
    marks.edited(file);
    marks.finished(some({ edits }), true);
    assert.deepEqual(calls.outdated, [["b"]]);
    marks.finished(some({ edits: marks.edits(folder) }), true);
    assert.equal(calls.outdated.length, 1);
  });

  it("a run that ends when another lab is open leaves that lab's list alone", () => {
    const { calls, marks } = setup();
    const other = { ...lab, folder: join("other") };
    for (const one of [true, false]) {
      marks.listed(lab);
      marks.listed(other);
      const { length } = calls.items;
      marks.finished(some(), one);
      assert.equal(calls.items.length, length);
      assert.equal(calls.finish.length, 0);
      assert.equal(marks.entryFile(), join("other", "server.js"));
    }
  });

  it("back from another lab, an edit still makes the marks old, and old ones are listed as old", () => {
    const { calls, marks, finished } = setup();
    const other = { ...lab, folder: join("other") };
    finished([{ id: "a" }, { id: "b" }]);
    marks.listed(other);
    marks.listed(lab);
    assert.ok(calls.items.at(-1)!.every((i) => !i.old));
    marks.edited(file);
    assert.deepEqual(calls.outdated, [["a", "b"]]);
    marks.listed(other);
    marks.listed(lab);
    assert.ok(calls.items.at(-1)!.every((i) => i.old));
  });

  it("another learner finds nothing of the last one's", () => {
    const { calls, marks, finished } = setup();
    finished([{ id: "a" }]);
    marks.clear();
    assert.equal(calls.cleared, 1);
    assert.equal(marks.entryFile(), undefined);
    marks.listed(lab);
    assert.equal(calls.items.length, 2);
  });
});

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
  it("failed checks get a message", () => {
    const { calls, finished } = setup();
    finished([
      { id: "a", passed: false, message: "no", expected: "1", actual: "2" },
    ]);
    const o = calls.finish[0]![0]!;
    assert.equal(o.passed, false);
    assert.equal(o.text, "Should be 1, you got 2");
    finished([{ id: "a", passed: false, message: "no" }]);
    assert.equal(calls.finish[1]![0]!.text, "no");
  });
  it("a wrong object is laid out under a plain first line", () => {
    const { calls, finished } = setup();
    finished([{ id: "a", passed: false, message: 'Expected {"a":1}, got 2.' }]);
    assert.equal(
      calls.finish[0]![0]!.text,
      'You got a different result.\n\nShould be:\n{\n  "a": 1\n}\n\nYou got:\n2',
    );
  });
  it("some checks run by themselves leave the others in the list", () => {
    const { calls, marks, finished } = setup();
    finished([{ id: "a" }, { id: "b" }]);
    marks.finished(
      {
        folder,
        entry: "server.js",
        files: ["server.js"],
        showHiddenInputs: false,
        results: [r({ id: "b" })] as never,
      },
      true,
    );
    assert.equal(calls.items.length, 1);
    assert.deepEqual(
      calls.finish[1]!.map((o) => o.id),
      ["b"],
    );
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
    assert.equal(a.calls.items[0]![0]!.label, "H");
    const b = setup();
    b.finished([hidden], true);
    assert.equal(b.calls.finish[0]![0]!.text, "Should be 1, you got 2");
  });
  it("a check with no file points at the entry's first line", () => {
    const { calls, finished } = setup();
    finished([{ passed: false, message: "m" }]);
    assert.deepEqual(calls.items[0], [
      { id: "x", label: "n", file: join(folder, "server.js"), line: 0 },
    ]);
  });
  it("a check with no file points at the function line when known", () => {
    const { calls, finished } = setup();
    finished([{ id: "a", passed: false }], false, 5);
    assert.equal(calls.items[0]![0]!.line, 4);
  });
  it("a failure in a hidden file is placed on the entry", () => {
    const { calls, finished } = setup();
    finished(
      [{ id: "a", passed: false, file: "support/h.js", line: 9 }],
      false,
      2,
    );
    assert.deepEqual(calls.items[0]![0], {
      id: "a",
      label: "n",
      file: join(folder, "server.js"),
      line: 1,
    });
  });
});
