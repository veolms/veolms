import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { runTry, tryCode, tryCommand } from "../try-run.ts";

const made: string[] = [];
after(() =>
  Promise.all(
    made.map((d) => rm(d, { recursive: true, force: true, maxRetries: 5 })),
  ),
);
async function lab(code: string, entry = "index.js", timeoutMs?: number) {
  const folder = await mkdtemp(join(tmpdir(), "try-"));
  made.push(folder);
  await writeFile(join(folder, entry), code);
  return { node: process.execPath, folder, entry, timeoutMs };
}

describe("tryCode", () => {
  it("gives the last value, laid out, and what was printed", async () => {
    const at = await lab(
      'exports.greet = (n) => { console.log("hi"); return { hello: n }; };',
    );
    const r = await tryCode(at, 'const n = "Asha";\ngreet(n);');
    assert.equal(r.ok, true);
    assert.equal(r.words, "Your code returned");
    assert.match(r.value!, /"hello": "Asha"/);
    assert.equal(r.printed, "hi");
  });

  it("waits for a promise, and works with an ES module", async () => {
    const at = await lab(
      "export const later = async (n) => n * 2;",
      "index.mjs",
    );
    assert.equal((await tryCode(at, "later(21)")).value, "42");
  });

  it("finds the function of a script that exports nothing", async () => {
    const at = await lab("function add(a, b) { return a + b; }");
    assert.equal((await tryCode(at, "add(1, 2)", "add")).value, "3");
  });

  it("an error in the code says where; one in what was typed says so", async () => {
    const at = await lab("exports.f = () => {\n  return x.y;\n};");
    const broke = await tryCode(at, "f()");
    assert.equal(broke.words, "Your code stopped with an error");
    assert.match(broke.value!, /x is not defined[^]*index\.js, line 2/);
    assert.equal(
      (await tryCode(at, "f(")).words,
      "There is a mistake in what you typed",
    );
  });

  it("a loop that never ends is stopped", async () => {
    const at = await lab("exports.f = () => { for (;;); };", "index.js", 1500);
    const r = await tryCode(at, "f()");
    assert.equal(r.ok, false);
    assert.match(r.words, /did not finish/);
  });
});

describe("tryCommand", () => {
  it("runs the program with its words and settings", async () => {
    const at = await lab(
      "console.log(process.argv.slice(2).join('|'), process.env.WHO);",
    );
    const r = await tryCommand(at, 'WHO=me node index.js add "Call Kabir"');
    assert.equal(r.words, "Your program printed");
    assert.equal(r.value, "add|Call Kabir me");
  });

  it("only ever runs the lab's own program", async () => {
    const at = await lab("");
    for (const typed of ["del *", "node other.js", "node -e 1", ""])
      assert.match((await tryCommand(at, typed)).words, /^Start with: node/);
  });
});

describe("runTry", () => {
  it("hands the request to the learner's function", async () => {
    const at = await lab("exports.handle = (r) => ({ status: 404, body: r });");
    const kind = {
      kind: "request",
      fn: "handle",
      key: "path",
      method: "GET",
      path: "/",
      body: true,
    } as const;
    const r = await runTry(at, kind, {
      method: "POST",
      path: '/a"b',
      body: '{"n":1}',
    });
    assert.equal(r.status, 404);
    assert.match(r.value!, /"n": 1/);
    assert.match(r.value!, /\/a\\"b/);
  });
});
