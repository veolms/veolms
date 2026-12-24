import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { z } from "zod";

import { ApiError } from "../api.ts";
import { createTreeModel } from "../tree-model.ts";

const SITE = "https://learn.example.com";
const course = { id: crypto.randomUUID(), title: "Node", slug: "node" };
const saved = {
  readCourses: async () => undefined,
  writeCourses: async () => {},
  // A saved copy exists.
  readOutline: async () => ({ course, sections: [] }),
  writeOutline: async () => {},
};

function model(error: unknown) {
  return createTreeModel({
    sites: { active: () => SITE },
    tokens: { get: async () => ({ token: "t", tokenId: "i", userName: "A" }) },
    saved,
    who: async () => "a",
    api: {
      get: async (_s: string, _p: string, _schema: z.ZodType) => {
        throw error;
      },
    },
  } as never);
}

describe("a download needs the site itself", () => {
  it("says what the site answered, not that the internet is missing, when a saved copy exists", async () => {
    await assert.rejects(
      model(new ApiError(503, "down")).outline(SITE, course.id, true, true),
      (e: unknown) => e instanceof ApiError && e.status === 503,
    );
  });

  it("keeps the offline wording for a network failure", async () => {
    await assert.rejects(
      model(new ApiError(0, "offline")).outline(SITE, course.id, true, true),
      (e: unknown) => e instanceof ApiError && e.status === 0,
    );
  });

  it("the tree itself still falls back to the saved copy", async () => {
    const copy = await model(new ApiError(503, "down")).outline(
      SITE,
      course.id,
    );
    assert.equal(copy.course.id, course.id);
  });
});
