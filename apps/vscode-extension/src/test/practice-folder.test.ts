import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { OpenFileError } from "../local-fs.ts";
import { isFolder, makePracticeFolder } from "../practice-folder.ts";

describe("practice folder", () => {
  let home: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "veolms-home-"));
  });
  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it("knows a folder from a file and from nothing", async () => {
    await writeFile(join(home, "plain"), "x");
    assert.equal(await isFolder(home), true);
    assert.equal(await isFolder(join(home, "plain")), false);
    assert.equal(await isFolder(join(home, "gone")), false);
  });

  it("makes the folder and returns its path", async () => {
    const folder = await makePracticeFolder(home, "ProCodrr");
    assert.equal(folder, join(home, "ProCodrr"));
    assert.ok((await stat(folder)).isDirectory());
  });

  it("uses a folder that is already there and leaves its files alone", async () => {
    const folder = join(home, "ProCodrr");
    await mkdir(folder);
    await writeFile(join(folder, "mine.js"), "const a = 1;\n");
    assert.equal(await makePracticeFolder(home, "ProCodrr"), folder);
    assert.deepEqual(await readdir(folder), ["mine.js"]);
    assert.equal(
      await readFile(join(folder, "mine.js"), "utf8"),
      "const a = 1;\n",
    );
  });

  it("says to choose another when the folder cannot be made", async () => {
    // Inside a file: not the "already a file" case, any other error.
    await writeFile(join(home, "plain"), "x");
    await assert.rejects(
      makePracticeFolder(join(home, "plain"), "ProCodrr"),
      (error) => {
        assert.ok(error instanceof OpenFileError);
        assert.equal(
          error.message,
          "The folder could not be made. Choose a folder instead.",
        );
        return true;
      },
    );
  });

  it("says so when a file has that name", async () => {
    await writeFile(join(home, "ProCodrr"), "mine");
    await assert.rejects(makePracticeFolder(home, "ProCodrr"), (error) => {
      assert.ok(error instanceof OpenFileError);
      assert.equal(
        error.message,
        "There is already a file called ProCodrr in your home folder. Choose another folder.",
      );
      return true;
    });
    assert.equal(await readFile(join(home, "ProCodrr"), "utf8"), "mine");
  });
});
