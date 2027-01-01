import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { readLabState, writeLabState, type LabState } from "../lab-state.ts";

const STATE: LabState = {
  site: "https://learn.example.com",
  courseId: crypto.randomUUID(),
  lessonId: null,
  assignmentId: crypto.randomUUID(),
  versionId: crypto.randomUUID(),
  kind: "function",
  entry: "index.js",
  syncedAt: null,
  files: { "index.js": "abc" },
  readOnly: { "spec.json": "def" },
};

describe("lab state", () => {
  let dir: string;
  before(
    async () => void (dir = await mkdtemp(join(tmpdir(), "veolms-state-"))),
  );
  after(async () => rm(dir, { recursive: true, force: true }));

  it("round trips, at <folder>/.procodrr/lab.json", async () => {
    const folder = join(dir, "ok");
    await writeLabState(folder, STATE);
    assert.deepEqual(await readLabState(folder), STATE);
    assert.ok(
      JSON.parse(await readFile(join(folder, ".procodrr", "lab.json"), "utf8")),
    );
  });

  it("is undefined when missing or not JSON", async () => {
    const folder = join(dir, "bad");
    assert.equal(await readLabState(folder), undefined);
    await mkdir(join(folder, ".procodrr"), { recursive: true });
    const file = join(folder, ".procodrr", "lab.json");
    await writeFile(file, "{not json");
    assert.equal(await readLabState(folder), undefined);
  });

  it("reads a folder a newer version wrote more into", async () => {
    const folder = join(dir, "newer");
    await writeLabState(folder, STATE);
    const file = join(folder, ".procodrr", "lab.json");
    await writeFile(file, JSON.stringify({ ...STATE, extra: 1 }));
    assert.deepEqual(await readLabState(folder), STATE);
  });

  it("is undefined when the assignment or course id is not a uuid", async () => {
    const folder = join(dir, "not-uuid");
    await mkdir(join(folder, ".procodrr"), { recursive: true });
    const file = join(folder, ".procodrr", "lab.json");
    for (const bad of [
      { assignmentId: "../../escape" },
      { courseId: "not-a-uuid" },
    ]) {
      await writeFile(file, JSON.stringify({ ...STATE, ...bad }));
      assert.equal(await readLabState(folder), undefined);
    }
  });
});
