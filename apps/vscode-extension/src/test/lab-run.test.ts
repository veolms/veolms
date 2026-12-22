import assert from "node:assert/strict";
import { join, sep } from "node:path";
import { describe, it } from "node:test";

import {
  checkNode,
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
  const ok = (v: string) => ({ exec: async () => v });
  it("not installed", async () =>
    assert.deepEqual(
      await checkNode(
        { exec: () => Promise.reject({ code: "ENOENT" }) },
        "a.js",
      ),
      {
        ok: false,
        message:
          "Node.js is not on this computer yet. Install it, then close and reopen VS Code.",
        link: "https://nodejs.org",
      },
    ));
  for (const ext of ["ts", "mts", "cts"])
    it(`old Node cannot run .${ext}`, async () =>
      assert.deepEqual(await checkNode(ok("v20.0.0"), `a.${ext}`), {
        ok: false,
        message:
          "This file is TypeScript. Running it needs Node.js 22.18 or newer (or 23.6 or newer). You have v20.0.0.",
      }));
  it("old Node runs .js", async () =>
    assert.deepEqual(await checkNode(ok("v18.0.0"), "a.js"), { ok: true }));
  it("new Node runs .ts", async () =>
    assert.deepEqual(await checkNode(ok("v24.1.0\n"), "a.ts"), { ok: true }));
});
