import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { tryKind } from "../try-example.ts";

const kind = (source: string, name?: string) =>
  tryKind({
    tests: { format: "script", source, tests: [] },
    entry: { file: "index.js", ...(name && { name }) },
  } as never);
const example = (source: string, name?: string) => {
  const k = kind(source, name);
  return "example" in k ? k.example : assert.fail(k.kind);
};

describe("tryKind: what fits the lab", () => {
  it("a web server only when the checks start one", () => {
    assert.deepEqual(kind("const s = await server();"), { kind: "server" });
    assert.deepEqual(kind("const s = await server ({ env })"), {
      kind: "server",
    });
    // In words or in a remark it starts nothing.
    assert.notEqual(kind('test("server()", () => {});').kind, "server");
    assert.notEqual(kind("// server()\nrun([])").kind, "server");
  });

  it("a request, with the first one the checks send", () => {
    assert.deepEqual(
      kind(`const { handleRequest } = require("./index.js");
test("GET /", () => {
  expect(handleRequest({ method: "GET", path: "/health" })).toEqual({});
});`),
      {
        kind: "request",
        fn: "handleRequest",
        key: "path",
        method: "GET",
        path: "/health",
        body: false,
      },
    );
  });

  it("the learner's function, with the values of the first check", () => {
    assert.equal(
      example(`const { add } = require("./index.js");
const two = 2;
const three = 3;
test("adds", () => {
  const sum = add(1, two); // one more
  expect(sum).toBe(3);
});`),
      "const two = 2;\nadd(1, two)",
    );
    assert.deepEqual(
      tryKind({
        tests: {
          format: "cases",
          cases: [
            { id: "h", name: "h", hidden: true, args: [9] },
            { id: "a", name: "a", args: ["x", [1]] },
          ],
        },
        entry: { file: "index.js", name: "f" },
      } as never),
      { kind: "call", name: "f", example: 'f("x", [1])' },
    );
  });

  it("a check that wants an error gives the call, not the arrow around it", () => {
    for (const looked of ['() => add("x")', '() => { add("x"); }'])
      assert.match(
        example(`const { add } = require("./index.js");
test("refuses words", () => { expect(${looked}).toThrow("no"); });`),
        /^add\("x"\);?$/,
      );
  });

  it("a hidden check never gives its values away", () => {
    const got = example(`const { add } = require("./index.js");
test.hidden("secret", () => { expect(add(41, 1)).toBe(42); });
test("adds", () => { expect(add(1, 2)).toBe(3); });`);
    assert.equal(got, "add(1, 2)");
    assert.doesNotMatch(
      example(`const { add } = require("./index.js");
test.hidden("secret", () => { expect(add(41, 1)).toBe(42); });`),
      /41/,
    );
  });

  it("a program, as the command a check runs", () => {
    assert.equal(
      example(`test("adds", async () => {
  const out = await run(["add", "Call Kabir"], { env: { PORT: "4000" } });
  expect(out.stdout).toBe("ok");
});`),
      'PORT=4000 node index.js add "Call Kabir"',
    );
    assert.equal(
      example(String.raw`test("reads", async () => {
  await run(["C:\\Users\\Riya", 'it\'s']);
});`),
      String.raw`node index.js C:\Users\Riya "it's"`,
    );
  });
});
