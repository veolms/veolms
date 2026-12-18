import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";

import { ApiError } from "../api.ts";
import { LabFilesError, createLabReader } from "../lab-read.ts";
import { createLabSync } from "../lab-sync.ts";
import { writeLabState, type LabState } from "../lab-state.ts";
import { sha256 } from "../local-fs.ts";

const LAB = crypto.randomUUID();

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "veolms-lab-read-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const put = async (path: string, text: string) => {
  await mkdir(dirname(join(root, path)), { recursive: true });
  await writeFile(join(root, path), text, "utf8");
};

async function setup(
  over: {
    check?: string;
    flush?: "uploaded" | "nothing" | "failed" | "blocked";
    state?: Partial<LabState>;
  } = {},
) {
  await put("index.js", "x");
  await put("README.md", "read me");
  await writeLabState(root, {
    site: "https://learn.example.com",
    courseId: crypto.randomUUID(),
    lessonId: "l",
    assignmentId: LAB,
    versionId: "v",
    kind: "function",
    entry: "index.js",
    syncedAt: null,
    files: { "index.js": sha256("x") },
    readOnly: { "README.md": sha256("read me") },
    ...over.state,
  });
  const calls: string[] = [];
  const reader = createLabReader({
    folderOf: async () => (calls.push("folderOf"), root),
    check: async (_f, opts) => {
      calls.push(`check wait=${opts.wait}`);
      return over.check ?? "none";
    },
    saveDirty: async () => void calls.push("saveDirty"),
    flush: async () => (calls.push("flush"), over.flush ?? "nothing"),
  });
  return { reader, calls };
}

describe("reading a lab's local files", () => {
  it("returns the editable files from disk, in order", async () => {
    const { reader, calls } = await setup();
    assert.deepEqual(await reader.read(LAB), {
      files: [{ path: "index.js", content: "x" }],
      ignoredEdits: false,
    });
    // Unsaved edits are saved before the check, so it sees them.
    assert.deepEqual(calls, [
      "folderOf",
      "saveDirty",
      "check wait=false",
      "flush",
    ]);
  });

  it("omits an editable file that is deleted", async () => {
    const { reader } = await setup();
    await rm(join(root, "index.js"));
    assert.deepEqual((await reader.read(LAB)).files, []);
  });

  it("refuses a file over 64 KB", async () => {
    const { reader } = await setup();
    await put("index.js", "a".repeat(65 * 1024));
    await assert.rejects(
      reader.read(LAB),
      (e) =>
        e instanceof LabFilesError && e.message === "index.js is over 64 KB.",
    );
  });

  it("flags a changed read-only file", async () => {
    const { reader } = await setup();
    await put("README.md", "changed");
    assert.equal((await reader.read(LAB)).ignoredEdits, true);
  });

  it("flags an extra file", async () => {
    const { reader } = await setup();
    await put("scratch.js", "1");
    assert.equal((await reader.read(LAB)).ignoredEdits, true);
  });

  it("does not flag the extension's own files or backups", async () => {
    const { reader } = await setup();
    await put(".procodrr/notes.txt", "1");
    await put("index.js.local-backup", "old");
    await put("index.js.local-backup-2", "older");
    assert.equal((await reader.read(LAB)).ignoredEdits, false);
  });

  it("is stopped by a question and does not upload", async () => {
    const { reader, calls } = await setup({ check: "blocked" });
    await assert.rejects(
      reader.read(LAB),
      (e) =>
        e instanceof LabFilesError &&
        e.message ===
          "Your online and local code differ. Answer the question in VS Code, then press the button again.",
    );
    assert.deepEqual(calls, ["folderOf", "saveDirty", "check wait=false"]);
  });

  it("is stopped when the upload opens a question", async () => {
    const { reader } = await setup({ flush: "blocked" });
    await assert.rejects(
      reader.read(LAB),
      (e) => e instanceof LabFilesError && /differ/.test(e.message),
    );
  });

  it("says the site could not be reached, not that the code differs", async () => {
    const { reader, calls } = await setup({ check: "offline" });
    await assert.rejects(
      reader.read(LAB),
      (e) =>
        e instanceof LabFilesError &&
        e.message === "Could not reach the site to check your code. Try again.",
    );
    assert.ok(!calls.includes("flush"));
  });

  it("allowOffline reads the disk files when the site cannot be reached", async () => {
    const { reader, calls } = await setup({ check: "offline" });
    assert.equal(
      (await reader.read(LAB, { allowOffline: true })).files.length,
      1,
    );
    assert.ok(!calls.includes("flush"));
  });

  it("signed out (a 401): allowOffline reads the disk files, otherwise it asks to sign in", async () => {
    const run = await setup({ check: "signed-out" });
    assert.equal(
      (await run.reader.read(LAB, { allowOffline: true })).files.length,
      1,
    );
    assert.ok(!run.calls.includes("flush"));
    await assert.rejects(
      run.reader.read(LAB),
      (e) =>
        e instanceof LabFilesError &&
        e.message ===
          "You are signed out of the site. Sign in, then press the button again.",
    );
  });

  it("a local disk error stops the read, even with allowOffline, and does not blame the site", async () => {
    for (const opts of [{}, { allowOffline: true }]) {
      const { reader, calls } = await setup({ check: "error" });
      await assert.rejects(
        reader.read(LAB, opts),
        (e) =>
          e instanceof LabFilesError &&
          /on this computer/.test(e.message) &&
          !/site/.test(e.message),
      );
      assert.ok(!calls.includes("flush"));
    }
  });

  it("a site that answered and refused stops the read, even with allowOffline", async () => {
    for (const opts of [{}, { allowOffline: true }]) {
      const { reader, calls } = await setup({ check: "failed" });
      await assert.rejects(
        reader.read(LAB, opts),
        (e) =>
          e instanceof LabFilesError &&
          e.message ===
            "The site would not check your code. Open this lab from the course list again.",
      );
      assert.ok(!calls.includes("flush"));
    }
  });

  it("with the real sync, an unreachable site says so and does not claim the code differs", async () => {
    await setup();
    const sync = createLabSync({
      api: {
        get: async () => {
          throw new ApiError(0, "offline");
        },
        put: async () => assert.fail("nothing to upload"),
      } as never,
      now: () => 0,
      timers: { setTimeout: () => 0, clearTimeout: () => {} },
      ask: async () => assert.fail("no question"),
      compare: async () => {},
      showError: () => {},
    });
    const reader = createLabReader({
      folderOf: async () => root,
      check: (folder, opts) => sync.check(folder, opts),
      saveDirty: async () => {},
      flush: (folder) => sync.flush(folder),
    });
    await assert.rejects(
      reader.read(LAB),
      (e) =>
        e instanceof LabFilesError &&
        e.message === "Could not reach the site to check your code. Try again.",
    );
    sync.dispose();
  });

  it("does not omit an editable file that is there but cannot be read", async () => {
    const { reader } = await setup();
    await rm(join(root, "index.js"));
    await mkdir(join(root, "index.js")); // a folder where the file should be
    await assert.rejects(
      reader.read(LAB),
      (e) =>
        e instanceof LabFilesError &&
        e.message ===
          "index.js could not be read. Close any program using it, then press the button again.",
    );
  });

  it("refuses an editable file that is a link out of the folder", async (t) => {
    const { reader } = await setup();
    const outside = await mkdtemp(join(tmpdir(), "veolms-lab-outside-"));
    try {
      await writeFile(join(outside, "secret.js"), "secret", "utf8");
      await rm(join(root, "index.js"));
      try {
        await symlink(join(outside, "secret.js"), join(root, "index.js"));
      } catch {
        return t.skip("a link cannot be made here without rights");
      }
      await assert.rejects(
        reader.read(LAB),
        (e) =>
          e instanceof LabFilesError &&
          e.message === "index.js is outside the lab folder." &&
          !e.message.includes(outside),
      );
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it("refuses a lab with no folder", async () => {
    const reader = createLabReader({
      folderOf: async () => undefined,
      check: async () => assert.fail("no check"),
      saveDirty: async () => assert.fail("no save"),
      flush: async () => assert.fail("no flush"),
    });
    await assert.rejects(
      reader.read(LAB),
      (e) =>
        e instanceof LabFilesError &&
        e.message === "Open this lab from the course list first.",
    );
  });

  it("still returns the files when the upload failed", async () => {
    const { reader } = await setup({ flush: "failed" });
    assert.equal((await reader.read(LAB)).files.length, 1);
  });

  it("skips a state path that is not a safe name, and never reads it", async () => {
    const { reader } = await setup({
      state: {
        files: {
          "index.js": sha256("x"),
          "../outside.js": "h",
          ".vscode/tasks.json": "h",
        },
      },
    });
    await writeFile(join(root, "..", "outside.js"), "secret", "utf8");
    try {
      assert.deepEqual(
        (await reader.read(LAB)).files.map((f) => f.path),
        ["index.js"],
      );
    } finally {
      await rm(join(root, "..", "outside.js"), { force: true });
    }
  });

  it("refuses a folder holding another lab's state", async () => {
    const { reader } = await setup();
    await assert.rejects(reader.read(crypto.randomUUID()), LabFilesError);
  });
});
