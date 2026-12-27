import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { getChanges, readAtBase } from "./changes.mjs";

const repo = fs.mkdtempSync(path.join(os.tmpdir(), "test-changed-"));
const git = (...args) =>
  execFileSync("git", args, { cwd: repo, encoding: "utf8" });
const write = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
};

git("init", "-q", "-b", "main");
git("config", "user.email", "t@example.com");
git("config", "user.name", "t");
write("keep.ts", "a\n");
write("old-name.ts", "rename me\n".repeat(20));
write("gone.ts", "b\n");
write("edited.ts", "c\n");
git("add", ".");
git("commit", "-q", "-m", "base");
const base = git("rev-parse", "HEAD").trim();

write("committed.ts", "d\n");
git("add", "committed.ts");
git("commit", "-q", "-m", "on branch");
write("staged.ts", "e\n");
git("add", "staged.ts");
write("edited.ts", "c2\n");
write("src/new-untracked.ts", "f\n");
git("mv", "old-name.ts", "new-name.ts");
git("rm", "-q", "gone.ts");

test("lists committed, staged, unstaged and untracked files", () => {
  const { changed, error } = getChanges({ cwd: repo, base });
  assert.equal(error, null);
  const paths = changed.map((c) => c.path);
  for (const p of [
    "committed.ts",
    "staged.ts",
    "edited.ts",
    "src/new-untracked.ts",
  ]) {
    assert.ok(paths.includes(p), `${p} listed`);
  }
  assert.ok(!paths.includes("keep.ts"));
  assert.deepEqual(
    changed.find((c) => c.path === "gone.ts"),
    { path: "gone.ts", status: "D" },
  );
});

test("rename lists the old and the new path", () => {
  const { changed } = getChanges({ cwd: repo, base });
  assert.deepEqual(
    changed.find((c) => c.path === "old-name.ts"),
    { path: "old-name.ts", status: "D" },
  );
  assert.deepEqual(
    changed.find((c) => c.path === "new-name.ts"),
    { path: "new-name.ts", status: "A" },
  );
});

test("a missing base returns an error instead of throwing", () => {
  const result = getChanges({ cwd: repo, base: "nope" });
  assert.equal(result.base, null);
  assert.deepEqual(result.changed, []);
  assert.match(result.error, /\S/);
});

test("default base is the merge-base with origin/dev; without it, an error", () => {
  const result = getChanges({ cwd: repo });
  assert.equal(result.base, null);
  assert.match(result.error, /\S/);
});

test("a file's text at the base is read back; a file that was not there gives null", () => {
  assert.equal(readAtBase({ cwd: repo, base, path: "gone.ts" }), "b\n");
  assert.equal(readAtBase({ cwd: repo, base, path: "edited.ts" }), "c\n");
  assert.equal(readAtBase({ cwd: repo, base, path: "staged.ts" }), null);
});
