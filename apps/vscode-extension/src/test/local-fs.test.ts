import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import {
  OpenFileError,
  backupPath,
  placeFile,
  readIfExists,
  sha256,
  writeKeepingMine,
} from "../local-fs.ts";

describe("local-fs", () => {
  let dir: string;
  let outside: string;
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), "veolms-fs-"));
    outside = await mkdtemp(join(tmpdir(), "veolms-fs-out-"));
  });
  after(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });

  it("sha256 of 'a'", () => {
    assert.equal(
      sha256("a"),
      "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb",
    );
  });

  it("placeFile makes nested folders and returns a path inside base", async () => {
    const base = join(dir, "place");
    const file = await placeFile(base, ["a", "b", "x.js"]);
    await writeFile(file, "1");
    assert.equal(await readFile(join(base, "a", "b", "x.js"), "utf8"), "1");
    assert.ok(file.endsWith(join("a", "b", "x.js")));
  });

  it("placeFile refuses a folder link and a file link that leave base", async () => {
    const base = join(dir, "links");
    await mkdir(base, { recursive: true });
    await symlink(outside, join(base, "out"), "junction");
    await assert.rejects(placeFile(base, ["out", "x.js"]), OpenFileError);
    await writeFile(join(outside, "t.js"), "t");
    await symlink(join(outside, "t.js"), join(base, "t.js"), "file").catch(
      () => undefined,
    );
    if ((await readIfExists(join(base, "t.js"))) !== undefined)
      await assert.rejects(placeFile(base, ["t.js"]), OpenFileError);
  });

  it("backupPath is x.js.local-backup, then x.js.local-backup-2 when the first exists", async () => {
    const file = join(dir, "x.js");
    assert.equal(await backupPath(file), `${file}.local-backup`);
    await writeFile(`${file}.local-backup`, "");
    assert.equal(await backupPath(file), `${file}.local-backup-2`);
  });

  it("writeKeepingMine: new file 'written'; same text 'same'; other text 'backed-up' and the old text is in the backup", async () => {
    const file = join(dir, "keep.js");
    assert.equal(await writeKeepingMine(file, "one"), "written");
    assert.equal(await writeKeepingMine(file, "one"), "same");
    assert.equal(await writeKeepingMine(file, "two"), "backed-up");
    assert.equal(await readFile(file, "utf8"), "two");
    assert.equal(await readFile(`${file}.local-backup`, "utf8"), "one");
    assert.equal(await writeKeepingMine(file, "three"), "backed-up");
    assert.equal(await readFile(`${file}.local-backup-2`, "utf8"), "two");
  });
});
