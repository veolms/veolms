import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { createKnownLabFolders } from "../known-folders.ts";

describe("known lab folders", () => {
  it("finds lab folders at start and takes added ones", async () => {
    const root = await mkdtemp(join(tmpdir(), "known-"));
    try {
      const lab = join(root, "course", "lab");
      await mkdir(join(lab, ".procodrr"), { recursive: true });
      await writeFile(
        join(lab, ".procodrr", "lab.json"),
        JSON.stringify({
          site: "https://a.test",
          courseId: crypto.randomUUID(),
          lessonId: null,
          assignmentId: crypto.randomUUID(),
          versionId: "v",
          kind: "function",
          entry: "index.js",
          syncedAt: null,
          files: {},
          readOnly: {},
        }),
      );
      const known = createKnownLabFolders();
      await known.scan([root]);
      known.add("/elsewhere");
      known.add("/elsewhere");
      assert.deepEqual(known.list().sort(), [lab, "/elsewhere"].sort());
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("finds example folders too, for Run only: they never join the lab list", async () => {
    const root = await mkdtemp(join(tmpdir(), "known-"));
    try {
      const examples = join(root, "course", "03-quiz", "examples");
      await mkdir(join(examples, ".procodrr"), { recursive: true });
      await writeFile(join(examples, ".procodrr", "examples.json"), "{}");
      const known = createKnownLabFolders();
      await known.scan([root]);
      known.addExamples("/more");
      assert.deepEqual(known.list(), []);
      assert.deepEqual(known.runnable().sort(), [examples, "/more"].sort());
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
