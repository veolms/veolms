import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { describe, it } from "node:test";

import {
  checkNode,
  codeStamp,
  createNodeCheck,
  folderOf,
  isRunnable,
  nodeSupportsTs,
  runCommand,
} from "../lab-run.ts";

describe("nodeSupportsTs", () => {
  const cases: [string, boolean][] = [
    ["v22.17.9", false],
    ["v22.18.0", true],
    ["v23.5.0", false],
    ["v23.6.0", true],
    ["v24.0.0", true],
    ["v20.11.1", false],
    ["garbage", false],
  ];
  for (const [version, want] of cases)
    it(`${version} -> ${want}`, () =>
      assert.equal(nodeSupportsTs(version), want));
});

describe("isRunnable", () => {
  for (const f of ["a.js", "a.mjs", "a.cjs", "a.ts", "a.mts", "a.cts"])
    it(`${f} runs`, () => assert.equal(isRunnable(f), true));
  for (const f of ["a.json", "a.sh", "a.txt", "a.md"])
    it(`${f} does not`, () => assert.equal(isRunnable(f), false));
});

describe("codeStamp", () => {
  it("changes with the lab's code, not with what its program writes or installs", async () => {
    const folder = await mkdtemp(join(tmpdir(), "stamp-"));
    const write = (name: string, text: string) =>
      writeFile(join(folder, name), text, "utf8");
    try {
      await write("server.js", "1");
      const first = await codeStamp(folder);
      // Saved again with the same text.
      await write("server.js", "1");
      await write("data.json", "[]");
      for (const dir of ["node_modules", ".procodrr"]) {
        await mkdir(join(folder, dir));
        await writeFile(join(folder, dir, "x.js"), "x", "utf8");
      }
      assert.equal(await codeStamp(folder), first);
      await write("server.js", "2");
      const second = await codeStamp(folder);
      assert.notEqual(second, first);
      await mkdir(join(folder, "routes"));
      await writeFile(join(folder, "routes", "users.js"), "1", "utf8");
      const third = await codeStamp(folder);
      assert.notEqual(third, second);
      await write("package.json", '{"type":"module"}');
      assert.notEqual(await codeStamp(folder), third);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });
});

describe("runCommand", () => {
  for (const good of ["src/index.ts", "my file.js", "नमस्ते.js"])
    it(`accepts ${good}`, () =>
      assert.equal(runCommand(good), `node "./${good}"`));
  const hostile = [
    "a$(x).js",
    "a`x`.js",
    "a;x.js",
    "a&x.js",
    "a|x.js",
    'a"x.js',
    "a%PATH%.js",
    "a!x.js",
    "a\nx.js",
    "-e.js",
    "../x.js",
    "a/../x.js",
    "/x.js",
    "a//x.js",
  ];
  // On Windows a backslash is the separator; elsewhere it is a character and is refused.
  if (sep !== "\\") hostile.push("a\\x.js");
  for (const bad of hostile)
    it(`refuses ${JSON.stringify(bad)}`, () =>
      assert.equal(runCommand(bad), undefined));
});

describe("folderOf", () => {
  const w = join("w");
  const lab = join(w, "c", "l", "lab-x");
  it("picks the longest containing folder", () =>
    assert.equal(
      folderOf(join(lab, "src", "a.js"), [lab, join(w, "c", "l")]),
      lab,
    ));
  it("is undefined outside every folder", () =>
    assert.equal(folderOf(join(w, "other", "a.js"), [lab]), undefined));
  it("a folder is not inside itself", () =>
    assert.equal(folderOf(lab, [lab]), undefined));
});

describe("checkNode", () => {
  const NEW = { node: "/vs/code", version: "v24.0.0" };
  const OLD = { node: "/vs/code", version: "v20.16.0" };
  const ok = (v: string, inside = OLD) => ({ exec: async () => v, inside });
  const missing = (inside: typeof OLD) => ({
    exec: () => Promise.reject({ code: "ENOENT" }),
    inside,
  });
  it("not installed: VS Code's own copy runs it, and the learner can be told", async () => {
    assert.deepEqual(await checkNode(missing(OLD), "a.js"), {
      ok: true,
      ...OLD,
      none: true,
    });
    assert.deepEqual(await checkNode(missing(NEW), "a.ts"), {
      ok: true,
      ...NEW,
      none: true,
    });
  });
  it("their own is too old for TypeScript: VS Code's newer copy runs it", async () =>
    assert.deepEqual(await checkNode(ok("v20.0.0", NEW), "a.ts"), {
      ok: true,
      ...NEW,
    }));
  it("their own is used whenever it can run the file", async () =>
    assert.deepEqual(await checkNode(ok("v22.18.0\n", NEW), "a.ts"), {
      ok: true,
      node: "node",
      version: "v22.18.0",
    }));
  it("neither can run TypeScript and none is installed: says to install it", async () =>
    assert.deepEqual(await checkNode(missing(OLD), "a.ts"), {
      ok: false,
      message:
        "This file is TypeScript. Running it needs Node.js 22.18 or newer (or 23.6 or newer). Install it, then close and reopen VS Code.",
      link: "https://nodejs.org",
    }));
  for (const ext of ["ts", "mts", "cts"])
    it(`old Node cannot run .${ext}`, async () =>
      assert.deepEqual(await checkNode(ok("v20.0.0"), `a.${ext}`), {
        ok: false,
        message:
          "This file is TypeScript. Running it needs Node.js 22.18 or newer (or 23.6 or newer). You have v20.0.0.",
        link: "https://nodejs.org",
      }));
  it("old Node runs .js", async () =>
    assert.deepEqual(await checkNode(ok("v18.0.0"), "a.js"), {
      ok: true,
      node: "node",
      version: "v18.0.0",
    }));
  it("new Node runs .ts", async () =>
    assert.deepEqual(await checkNode(ok("v24.1.0\n"), "a.ts"), {
      ok: true,
      node: "node",
      version: "v24.1.0",
    }));
});

describe("createNodeCheck", () => {
  const OLD = { node: "/vs/code", version: "v20.16.0" };
  /** Answers each `node --version` with the next of these; the last one repeats. */
  const asks = (...answers: (string | Error)[]) => {
    let asked = 0;
    const exec = async () => {
      const a = answers[Math.min(asked++, answers.length - 1)]!;
      if (a instanceof Error) throw a;
      return a;
    };
    return { check: createNodeCheck(exec, OLD), asked: () => asked };
  };

  it("asks once, then remembers their version for every file", async () => {
    const { check, asked } = asks("v24.1.0\n");
    for (const file of ["a.js", "a.ts", "a.js"])
      assert.deepEqual(await check(file), {
        ok: true,
        node: "node",
        version: "v24.1.0",
      });
    assert.equal(asked(), 1);
  });
  it("does not remember that there is no Node", async () => {
    const { check, asked } = asks(new Error("ENOENT"), "v24.1.0");
    assert.deepEqual(await check("a.js"), { ok: true, ...OLD, none: true });
    assert.equal((await check("a.js")).ok, true);
    assert.equal((await check("a.js")).ok, true);
    assert.equal(asked(), 2);
  });
  it("asks again when VS Code's own Node had to stand in for theirs", async () => {
    let own = "v20.11.0";
    const inside = { node: "/vs/code", version: "v22.19.0" };
    const check = createNodeCheck(async () => own, inside);
    assert.deepEqual(await check("a.ts"), { ok: true, ...inside });
    own = "v24.1.0";
    assert.deepEqual(await check("a.ts"), {
      ok: true,
      node: "node",
      version: "v24.1.0",
    });
  });
  it("asks again after their version could not run the file", async () => {
    const { check, asked } = asks("v20.0.0", "v24.1.0");
    assert.equal((await check("a.js")).ok, true);
    assert.equal((await check("a.ts")).ok, false);
    assert.deepEqual(await check("a.ts"), {
      ok: true,
      node: "node",
      version: "v24.1.0",
    });
    assert.equal(asked(), 2);
  });
});
