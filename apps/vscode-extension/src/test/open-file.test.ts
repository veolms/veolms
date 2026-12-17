import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import {
  OpenFileError,
  checkRelativePath,
  createFileOpener,
  lessonFolderParts,
} from "../open-file.ts";

const FOLDER = {
  site: "https://learn.example.com",
  courseSlug: "node-js",
  lessonSlug: "3",
};

describe("checkRelativePath", () => {
  it("takes 1 to 4 plain segments with an allowed extension", () => {
    assert.deepEqual(checkRelativePath("a.js"), ["a.js"]);
    assert.deepEqual(checkRelativePath("src/lib/a-b_c.test.ts"), [
      "src",
      "lib",
      "a-b_c.test.ts",
    ]);
    assert.deepEqual(checkRelativePath("a/b/c/d.md"), ["a", "b", "c", "d.md"]);
  });

  const refused: [string, unknown][] = [
    ["an absolute path", "/etc/passwd.txt"],
    ["a drive letter", "C:/x.js"],
    ["a drive letter with a backslash", "C:\\x.js"],
    ["a UNC path", "\\\\server\\share\\x.js"],
    ["a UNC path with slashes", "//server/share/x.js"],
    ["a parent segment", "../x.js"],
    ["a parent segment in the middle", "a/../x.js"],
    ["a dot segment", "./x.js"],
    ["a backslash", "a\\b.js"],
    ["a NUL", "a\u0000b.js"],
    ["five segments", "a/b/c/d/e.js"],
    ["an empty path", ""],
    ["an empty segment", "a//b.js"],
    ["a space", "a b.js"],
    ["a segment of dots", "a/.../b.js"],
    ["an extension that is not allowed", "run.exe"],
    ["a file with no extension", "Makefile"],
    ["a hidden file with no name", ".js"],
    ["a trailing dot", "a.js."],
    ["a Windows device name", "con.js"],
    ["a Windows device name in a folder", "src/NUL.txt"],
    ["a number", 5],
    ["null", null],
  ];
  for (const [name, path] of refused)
    it(`refuses ${name}`, () => {
      assert.throws(() => checkRelativePath(path), OpenFileError);
    });
});

describe("lessonFolderParts", () => {
  it("keeps only a-z, 0-9 and dashes", () => {
    assert.deepEqual(
      lessonFolderParts({
        site: "http://localhost:5173",
        courseSlug: "Node.js & More!",
        lessonSlug: "../3",
      }),
      ["localhost-5173", "node-js-more", "3"],
    );
  });

  it("never gives an empty part", () => {
    assert.deepEqual(
      lessonFolderParts({
        site: "https://a.example",
        courseSlug: "",
        lessonSlug: "--",
      }),
      ["a-example", "course", "lesson"],
    );
  });
});

describe("the file opener", () => {
  let root: string;
  let outside: string;
  before(async () => {
    root = await mkdtemp(join(tmpdir(), "veolms-root-"));
    outside = await mkdtemp(join(tmpdir(), "veolms-outside-"));
  });
  after(async () => {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });

  function setup(confirm = true) {
    const asked: string[] = [];
    const opened: string[] = [];
    const openFile = createFileOpener({
      root,
      confirmOverwrite: async (file) => (asked.push(file), confirm),
      open: async (file) => void opened.push(file),
    });
    return { openFile, asked, opened };
  }
  const lessonDir = () => join(root, "learn-example-com", "node-js", "3");

  it("writes a good file inside the lesson folder and opens it", async () => {
    const { openFile, opened } = setup();
    await openFile(FOLDER, "src/index.js", "console.log(1);\n");
    const written = join(lessonDir(), "src", "index.js");
    assert.equal(await readFile(written, "utf8"), "console.log(1);\n");
    assert.equal(opened.length, 1);
    assert.ok(opened[0]!.endsWith(join("src", "index.js")));
  });

  it("does not ask when the file already holds the same text", async () => {
    const { openFile, asked, opened } = setup();
    await openFile(FOLDER, "same.js", "x");
    await openFile(FOLDER, "same.js", "x");
    assert.deepEqual(asked, []);
    assert.equal(opened.length, 2);
  });

  it("asks before replacing different text, and keeps the learner's file on No", async () => {
    const { openFile, asked, opened } = setup(false);
    await openFile(FOLDER, "mine.js", "first");
    await openFile(FOLDER, "mine.js", "second");
    assert.equal(asked.length, 1);
    assert.equal(await readFile(join(lessonDir(), "mine.js"), "utf8"), "first");
    assert.equal(opened.length, 2); // the learner's own file is still shown
  });

  it("replaces the file when the learner says Overwrite", async () => {
    const { openFile, asked } = setup(true);
    await openFile(FOLDER, "over.js", "first");
    await openFile(FOLDER, "over.js", "second");
    assert.equal(asked.length, 1);
    assert.equal(
      await readFile(join(lessonDir(), "over.js"), "utf8"),
      "second",
    );
  });

  it("refuses a bad path, a bad type or a big file, and writes nothing", async () => {
    const { openFile, opened } = setup();
    const before = await readdir(root);
    for (const path of ["../escape.js", "/abs.js", "a.exe", "C:/x.js"])
      await assert.rejects(openFile(FOLDER, path, "x"), OpenFileError);
    await assert.rejects(openFile(FOLDER, "n.js", 5), OpenFileError);
    await assert.rejects(
      openFile(FOLDER, "big.js", "x".repeat(256 * 1024 + 1)),
      OpenFileError,
    );
    // Counted in bytes: 3 bytes each.
    await assert.rejects(
      openFile(FOLDER, "wide.js", "€".repeat(Math.ceil((256 * 1024) / 3) + 1)),
      OpenFileError,
    );
    assert.equal(opened.length, 0);
    assert.deepEqual(await readdir(root), before);
    assert.deepEqual(await readdir(outside), []);
  });

  it("takes a file of exactly 256 KB", async () => {
    const { openFile, opened } = setup();
    await openFile(FOLDER, "edge.js", "x".repeat(256 * 1024));
    assert.equal(opened.length, 1);
  });

  it("refuses a folder that is a link out of the lesson folder", async () => {
    const { openFile, opened } = setup();
    await mkdir(lessonDir(), { recursive: true });
    // "junction" needs no special rights on Windows and is ignored elsewhere.
    await symlink(outside, join(lessonDir(), "sneaky"), "junction");
    await assert.rejects(
      openFile(FOLDER, "sneaky/pwned.js", "x"),
      OpenFileError,
    );
    await assert.rejects(
      openFile(FOLDER, "sneaky/deeper/pwned.js", "x"),
      OpenFileError,
    );
    assert.deepEqual(await readdir(outside), []);
    assert.equal(opened.length, 0);
  });

  it("refuses to write over a file that is a link out of the lesson folder", async (t) => {
    const { openFile } = setup();
    await mkdir(lessonDir(), { recursive: true });
    const target = join(outside, "secret.js");
    await writeFile(target, "keep");
    try {
      await symlink(target, join(lessonDir(), "link.js"), "file");
    } catch {
      // Making a file link needs rights some Windows accounts lack; the folder
      // link test above covers the same rule there.
      t.diagnostic("file links not allowed here");
      return;
    }
    await assert.rejects(openFile(FOLDER, "link.js", "x"), OpenFileError);
    assert.equal(await readFile(target, "utf8"), "keep");
  });
});
