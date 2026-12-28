import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { changedLines, pretty, readFailure } from "../pretty.ts";

describe("pretty", () => {
  it("puts each part of an object on its own line", () => {
    assert.equal(
      pretty('{"status":404,"body":{"error":"Not found","ids":[1,2]}}'),
      '{\n  "status": 404,\n  "body": {\n    "error": "Not found",\n    "ids": [1, 2]\n  }\n}',
    );
  });
  it("keeps short lists on one line and opens long ones", () => {
    assert.equal(pretty('[1,2,3,"a"]'), '[1, 2, 3, "a"]');
    const long = JSON.stringify(Array(40).fill("word"));
    assert.equal(pretty(long).split("\n").length, 42);
    assert.equal(pretty("[]"), "[]");
    assert.equal(pretty("{}"), "{}");
  });
  it("leaves single values and text that is no JSON alone", () => {
    for (const text of ["5", '"a b"', "undefined", "'Hello'", '{"cut":"o', ""])
      assert.equal(pretty(text), text);
  });
  it("knows the words the checks use that are not JSON", () => {
    assert.equal(
      pretty(
        '{"status":undefined,"say":"undefined","run":[Function go],"n":-0}',
      ),
      '{\n  "status": undefined,\n  "say": "undefined",\n  "run": [Function go],\n  "n": -0\n}',
    );
  });
  it("lays out JSON sent as text, and keeps its quotes so it still reads as text", () => {
    assert.equal(pretty(`'{"a":1}'`), `'{\n  "a": 1\n}'`);
  });
});

describe("readFailure", () => {
  it("takes expected and got apart", () => {
    assert.deepEqual(
      readFailure(
        'Expected {"status":404,"body":"Not found"}, got {"status":404,"body":"Not foun"}.',
      ),
      {
        word: "Should be",
        want: '{"status":404,"body":"Not found"}',
        got: '{"status":404,"body":"Not foun"}',
      },
    );
    assert.deepEqual(
      readFailure("AssertionError: Expected 'Hi', got undefined."),
      { word: "Should be", want: "'Hi'", got: "undefined" },
    );
  });
  it("is not fooled by the words inside a value", () => {
    assert.deepEqual(readFailure('Expected {"a":"x, got y"}, got [1].'), {
      word: "Should be",
      want: '{"a":"x, got y"}',
      got: "[1]",
    });
  });
  it("reads the checks that compare in other ways", () => {
    assert.deepEqual(readFailure('Expected {"a":1} to match {"a":2}.'), {
      word: "Should match",
      want: '{"a":2}',
      got: '{"a":1}',
    });
    assert.deepEqual(readFailure("Expected [1,2] to contain 3."), {
      word: "Should contain",
      want: "3",
      got: "[1,2]",
    });
    assert.deepEqual(readFailure("Expected 3 to be at least 5."), {
      word: "Should be at least",
      want: "5",
      got: "3",
    });
    assert.deepEqual(
      readFailure('Expected {"a":1} to have property body.id = 4.'),
      { word: "Should have", want: "body.id = 4", got: '{"a":1}' },
    );
  });
  it("leaves plain sentences as they are", () => {
    for (const text of [
      "Expected length 3, got 2.",
      "Expected a truthy value, got null.",
      "Expected it to throw an error.",
      "Cannot read properties of undefined (reading 'name')",
      'Expected {"a":1} not to match {"a":1}.',
    ])
      assert.equal(readFailure(text), undefined, text);
  });
});

describe("changedLines", () => {
  it("marks only the lines the other one does not have", () => {
    assert.deepEqual(changedLines("{\n  a,\n  b\n}", "{\n  a,\n  c\n}"), [
      { text: "{", changed: false },
      { text: "  a,", changed: false },
      { text: "  b", changed: true },
      { text: "}", changed: false },
    ]);
  });
  it("a missing last part does not mark the line before it for its comma", () => {
    assert.deepEqual(
      changedLines('{\n  "a": 1\n}', '{\n  "a": 1,\n  "b": 2\n}').map(
        (l) => l.changed,
      ),
      [false, false, false],
    );
  });
});
