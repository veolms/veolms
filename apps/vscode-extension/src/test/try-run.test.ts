import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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

  it("a loop without braces, a sum over two lines and a remark run as they are typed", async () => {
    const at = await lab(
      "exports.add = (a, b) => a + b; exports.say = (n) => { console.log(n); return n; };",
    );
    const r = await tryCode(at, "for (const n of [1, 2, 3])\n  say(n)");
    assert.equal(r.printed, "1\n2\n3");
    for (const [typed, value] of [
      ["add(2, 3)\n- add(1, 1)", "3"],
      ["add(2, 3) // adds them; returns", "5"],
      ["add(2, 3) // ok; 7", "5"],
      ["add(2, 3); // 5", "5"],
      ["add(2, 3);\n// add(4, 5);", "5"],
      ["let n = 1\n++n", "2"],
      ["add(2, 3);\n[4, 5].length", "2"],
    ] as const)
      assert.equal((await tryCode(at, typed)).value, value, typed);
  });

  it("an exported variable that changes is read as it is now", async () => {
    const at = await lab(
      "export let count = 0;\nexport function inc() { count++; }",
      "index.mjs",
    );
    assert.equal((await tryCode(at, "inc();\ninc();\ncount")).value, "2");
    const r = await tryCode(at, "count = 10;\ncount");
    assert.match(r.value!, /^TypeError: count is an import/);
  });

  it("letters that are printed in pieces stay whole", async () => {
    const at = await lab(
      `exports.f = async () => {
        for (const byte of Buffer.from("नमस्ते 😀 café")) {
          process.stdout.write(Buffer.from([byte]));
          await new Promise((r) => setTimeout(r, 2));
        }
      };`,
    );
    assert.equal((await tryCode(at, "f()")).printed, "नमस्ते 😀 café");
  });

  it("a long value keeps its layout, and long output says it was cut", async () => {
    const at = await lab(
      "exports.f = () => { console.log('x'.repeat(30000)); return Array.from({ length: 3000 }, (_, id) => ({ id })); };",
    );
    const r = await tryCode(at, "f()");
    assert.match(r.value!, /\n/);
    assert.match(r.value!, /"id": 2999/);
    assert.match(r.printed!, /^\(Only the end is shown/);
  });

  it("code that takes over the output still gives its value", async () => {
    const at = await lab(
      "exports.f = () => { process.stdout.write = () => true; return 5; };",
    );
    assert.equal((await tryCode(at, "f()")).value, "5");
  });

  it("a program that ended is not waited for because of one it started", async () => {
    const at = await lab(
      `require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "inherit" });
      throw new Error("no good");`,
    );
    const r = await tryCommand(at, "node index.js");
    assert.doesNotMatch(r.words, /did not finish/);
    assert.match(r.value!, /no good/);
  });

  it("an error names its file with the folder; a file nobody needs does no harm", async () => {
    const at = await lab('exports.f = () => require("./routes").go();');
    await mkdir(join(at.folder, "routes"));
    await mkdir(join(at.folder, "chart.js"));
    await writeFile(join(at.folder, "old.mjs"), "export const = 1;");
    await writeFile(
      join(at.folder, "routes", "index.js"),
      "\nexports.go = () => a;",
    );
    const r = await tryCode(at, "f()");
    assert.match(r.value!, /a is not defined\n\nroutes\/index\.js, line 2$/);
  });

  it("a mistake in an ES module is said once, without the computer's own path", async () => {
    const at = await lab("import 'node:path';\nconst = 1;", "index.mjs");
    const r = await tryCode(at, "1");
    assert.match(r.value!, /^SyntaxError: (?!SyntaxError)/);
    assert.ok(!r.value!.includes(at.folder));
    assert.match(r.value!, /index\.mjs, line 2$/);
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
