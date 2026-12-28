import assert from "node:assert/strict";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { createSavedOutlines } from "../saved-outline.ts";

const SITE = "https://learn.example.com";
const course = { id: crypto.randomUUID(), title: "Node", slug: "node" };
const outline = {
  course,
  sections: [
    {
      id: crypto.randomUUID(),
      title: "Basics",
      lessons: [
        {
          id: crypto.randomUUID(),
          title: "Intro",
          slug: "1",
          locked: false,
          lockReason: null,
          done: false,
          hasNotes: false,
          quizAssignmentId: null,
        },
      ],
    },
  ],
};

describe("saved outlines", () => {
  it("courses and outlines read back what was written", async () => {
    const saved = createSavedOutlines(await mkdtemp(join(tmpdir(), "so-")));
    await saved.writeCourses("a", SITE, [course]);
    await saved.writeOutline("a", SITE, course.id, outline as never);
    assert.deepEqual(await saved.readCourses("a", SITE), [course]);
    assert.deepEqual(await saved.readOutline("a", SITE, course.id), outline);
  });

  it("a course's new progress goes into the saved list, after a list write that was asked for first", async () => {
    const saved = createSavedOutlines(await mkdtemp(join(tmpdir(), "so-")));
    const node = { ...course, progress: { done: 1, total: 4 } };
    const git = { ...course, id: crypto.randomUUID(), title: "Git" };
    const progress = { done: 3, total: 4 };
    await saved.writeProgress("a", SITE, course.id, progress);
    assert.equal(await saved.readCourses("a", SITE), undefined);
    await Promise.all([
      saved.writeCourses("a", SITE, [node, git]),
      saved.writeProgress("a", SITE, course.id, progress),
      saved.writeProgress("a", SITE, git.id, { done: 1, total: 1 }),
    ]);
    assert.deepEqual(await saved.readCourses("a", SITE), [
      { ...course, progress },
      // The server sent no progress for this one: the row stays as sent.
      git,
    ]);
  });

  it("of two outline writes on the way together, the one asked for last stays", async () => {
    const saved = createSavedOutlines(await mkdtemp(join(tmpdir(), "so-")));
    // The older one is large, so its write takes longer than the newer one's.
    const older = { ...outline, course: { ...course, title: "x".repeat(5e6) } };
    await Promise.all([
      saved.writeOutline("a", SITE, course.id, older as never),
      saved.writeOutline("a", SITE, course.id, outline as never),
    ]);
    assert.deepEqual(await saved.readOutline("a", SITE, course.id), outline);
  });

  it("another account or site reads nothing", async () => {
    const saved = createSavedOutlines(await mkdtemp(join(tmpdir(), "so-")));
    await saved.writeCourses("a", SITE, [course]);
    await saved.writeOutline("a", SITE, course.id, outline as never);
    assert.equal(await saved.readCourses("b", SITE), undefined);
    assert.equal(await saved.readOutline("b", SITE, course.id), undefined);
    assert.equal(
      await saved.readOutline("a", "https://other.example", course.id),
      undefined,
    );
  });

  it("a corrupt or odd file reads as nothing", async () => {
    const root = await mkdtemp(join(tmpdir(), "so-"));
    const saved = createSavedOutlines(root);
    await saved.writeCourses("a", SITE, [course]);
    await saved.writeOutline("a", SITE, course.id, outline as never);
    for (const name of await readdir(join(root, "outlines")))
      await writeFile(
        join(root, "outlines", name),
        name.includes(".courses.") ? "{not json" : '{"x":1}',
      );
    assert.equal(await saved.readCourses("a", SITE), undefined);
    assert.equal(await saved.readOutline("a", SITE, course.id), undefined);
  });
});
