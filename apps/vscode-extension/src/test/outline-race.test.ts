import assert from "node:assert/strict";
import { test } from "node:test";

import type { z } from "zod";

import { createTreeModel } from "../tree-model.ts";

const SITE = "https://learn.example.com";
const course = { id: crypto.randomUUID(), title: "Node", slug: "node" };
const outlineFor = (done: boolean) => ({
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
          done,
          hasNotes: false,
          quizAssignmentId: null,
          labs: [],
        },
      ],
    },
  ],
});

test("A's outline is not remembered for B when the switch lands during the saved-copy write", async () => {
  let who = "A";
  const model: ReturnType<typeof createTreeModel> = createTreeModel({
    sites: { active: () => SITE },
    tokens: { get: async () => ({ token: "t", tokenId: "i", userName: who }) },
    who: async () => who,
    saved: {
      readCourses: async () => undefined,
      writeCourses: async () => {},
      writeProgress: async () => {},
      readOutline: async () => undefined,
      // The switch (sign in as B, then model.refresh()) lands while A's copy is written to disk.
      writeOutline: async () => {
        who = "B";
        model.refresh();
      },
    },
    api: {
      get: async (_s: string, _p: string, schema: z.ZodType) =>
        schema.parse(outlineFor(who === "A")),
    },
  } as never);
  await model.outline(SITE, course.id); // A's read
  const forB = await model.outline(SITE, course.id); // B's read
  assert.equal(
    forB.sections[0]!.lessons[0]!.done,
    false,
    "B was given A's outline (lesson done) from memory",
  );
});
