import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { functionLine, jumpTarget } from "../jump-target.ts";

describe("functionLine", () => {
  it("finds the usual ways to write a function", () => {
    assert.equal(
      functionLine("// a\n\nexport function add(a, b) {}\n", "add"),
      3,
    );
    assert.equal(functionLine("const add = (a, b) => a + b;", "add"), 1);
    assert.equal(functionLine("x\nasync function add() {}", "add"), 2);
    assert.equal(functionLine("let y;\nexports.add = () => 1;", "add"), 2);
    assert.equal(
      functionLine("module.exports.add = function () {};", "add"),
      1,
    );
    assert.equal(functionLine("export const add = 1;", "add"), 1);
  });
  it("does not match a longer name or a call", () => {
    assert.equal(functionLine("function addAll() {}", "add"), undefined);
    assert.equal(functionLine("add(1, 2);", "add"), undefined);
  });
  it("takes the first match", () => {
    assert.equal(functionLine("function add() {}\nconst add = 1;", "add"), 1);
  });
});

describe("jumpTarget", () => {
  const lab = { files: ["index.js", "util.js"], entry: "index.js" };
  it("a listed file goes to its own line", () => {
    assert.deepEqual(jumpTarget({ file: "util.js", line: 7 }, lab), {
      file: "util.js",
      line: 7,
    });
  });
  it("a listed file with no line goes to the top of that file", () => {
    assert.deepEqual(
      jumpTarget({ file: "util.js" }, { ...lab, entryLine: 3 }),
      {
        file: "util.js",
        line: 1,
      },
    );
  });
  it("a file that is not listed (hidden or support) goes to the entry", () => {
    assert.deepEqual(
      jumpTarget(
        { file: "support/helper.js", line: 9 },
        { ...lab, entryLine: 3 },
      ),
      { file: "index.js", line: 3 },
    );
    assert.deepEqual(jumpTarget({ file: "support/helper.js", line: 9 }, lab), {
      file: "index.js",
      line: 1,
    });
  });
  it("a wrong answer goes to the entry function when it is known", () => {
    assert.deepEqual(jumpTarget({}, { ...lab, entryLine: 3 }), {
      file: "index.js",
      line: 3,
    });
  });
  it("a node lab's wrong answer has no target", () => {
    assert.equal(jumpTarget({}, lab), undefined);
  });
});
