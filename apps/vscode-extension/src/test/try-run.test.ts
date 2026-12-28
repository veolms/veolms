import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { TRY_CHILD } from "./try-child-source.ts";
import { runTry, tryCode, tryCommand } from "../try-run.ts";

const made: string[] = [];
after(() =>
  Promise.all(
    made.map((d) => rm(d, { recursive: true, force: true, maxRetries: 5 })),
  ),
);
async function lab(code: string, entry = "index.js", timeoutMs = 30_000) {
  const folder = await mkdtemp(join(tmpdir(), "try-"));
  made.push(folder);
  await writeFile(join(folder, entry), code);
  return { node: process.execPath, child: TRY_CHILD, folder, entry, timeoutMs };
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

  it("a module that was not loaded is missing here too, as in the checks", async () => {
    for (const [code, entry] of [
      ['exports.f = () => fs.existsSync("x");', "index.js"],
      ['export const f = () => fs.existsSync("x");', "index.mjs"],
      ['function f() { return readFileSync("x"); }', "index.js"],
    ] as const) {
      const r = await tryCode(await lab(code, entry), "f()", "f");
      assert.match(r.value!, /^ReferenceError: \w+ is not defined/, code);
    }
  });

  it("finds a named function the way the checks do, whatever else is exported", async () => {
    for (const code of [
      "// This file needs no exports.\nfunction add(a, b) { return a + b; }",
      "function add(a, b) { return a + b; }\nmodule.exports = { helper: 1 };",
      "import path from 'node:path';\nfunction add(a, b) { return a + b; }",
      "export default function add(a, b) { return a + b; }",
      "module.exports = (a, b) => a + b;",
    ])
      assert.equal(
        (await tryCode(await lab(code), "add(1, 2)", "add")).value,
        "3",
        code,
      );
  });

  it("TypeScript runs, and Node's own warnings are not shown as the learner's output", async () => {
    const at = await lab(
      "function add(a: number, b: number): number { return a + b; }",
      "index.ts",
    );
    const r = await tryCode(at, "add(1, 2)", "add");
    assert.equal(r.value, "3");
    assert.equal(r.printed, undefined);
  });

  it("an export that is a reserved word does not spoil the others", async () => {
    const at = await lab("exports.get = () => 1; exports.delete = () => 2;");
    assert.equal((await tryCode(at, "get()")).value, "1");
  });

  it("shows what is printed a moment later, and does not wait for ever", async () => {
    const at = await lab(
      'exports.f = () => void setTimeout(() => console.log("later"), 200);\nexports.g = () => void setInterval(() => {}, 50);',
    );
    assert.equal((await tryCode(at, "f()")).printed, "later");
    assert.equal((await tryCode(at, "g()")).ok, true);
  });

  it("a file that is no code says which one and where", async () => {
    const at = await lab("import a from 'node:path';\nconst = 1;");
    const r = await tryCode(at, "f()");
    assert.equal(r.words, "Your code stopped with an error");
    assert.match(r.value!, /^SyntaxError: [^]*index\.js, line 2/);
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
    for (const typed of ["f()", "for (;;);"]) {
      const r = await tryCode(at, typed);
      assert.equal(r.ok, false);
      assert.match(r.words, /did not finish/);
    }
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

  it("the Windows way of a setting is told how it goes here", async () => {
    const at = await lab("");
    for (const typed of [
      "$env:APP_PORT=4000; node index.js",
      "set APP_PORT=4000 && node index.js",
    ])
      assert.match((await tryCommand(at, typed)).words, /settings in front/);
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
