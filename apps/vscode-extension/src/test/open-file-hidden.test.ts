import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import {
  OpenFileError,
  checkRelativePath,
  createFileOpener,
} from "../open-file.ts";

const FOLDER = {
  site: "https://learn.example.com",
  courseSlug: "node-js",
  lessonSlug: "3",
};

// A page that can write .vscode/tasks.json or .vscode/settings.json runs
// code once the learner trusts the folder, so no segment may start with a dot.
describe("a page cannot write hidden files or folders", () => {
  const refused = [
    ".vscode/tasks.json",
    ".vscode/settings.json",
    ".vscode/launch.json",
    ".git/x.json",
    ".github/workflows/ci.yml",
    "src/.vscode/tasks.json",
    "src/.hidden/a.js",
    ".env.json",
    ".eslintrc.json",
    "src/.env.js",
    "..a.js",
    "a/..b/c.js",
  ];
  for (const path of refused)
    it(`refuses ${path}`, () => {
      assert.throws(() => checkRelativePath(path), OpenFileError);
    });

  it("still takes a dot inside a name", () => {
    assert.deepEqual(checkRelativePath("a.b.test.js"), ["a.b.test.js"]);
    assert.deepEqual(checkRelativePath("v1.2/a.js"), ["v1.2", "a.js"]);
    assert.deepEqual(checkRelativePath("_x/-y.md"), ["_x", "-y.md"]);
  });

  describe("and nothing is written for them", () => {
    let root: string;
    before(async () => {
      root = await mkdtemp(join(tmpdir(), "veolms-hidden-"));
    });
    after(async () => {
      await rm(root, { recursive: true, force: true });
    });

    it("creates no folder and opens nothing", async () => {
      const opened: string[] = [];
      const openFile = createFileOpener({
        root,
        confirmOverwrite: async () => true,
        open: async (file) => void opened.push(file),
      });
      for (const path of [".vscode/tasks.json", ".git/x.json"])
        await assert.rejects(
          openFile(FOLDER, path, '{"version":"2.0.0"}'),
          OpenFileError,
        );
      assert.deepEqual(opened, []);
      assert.deepEqual(await readdir(root), []);
    });
  });
});
