import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolActor } from "../tools/registry.ts";
import type { ReadToolServices } from "../tools/tool-services.ts";
import { VEO_AI_TOOLS } from "../tools/tools.ts";

const ID = "3f0c8a52-6a0e-4c53-9d0b-2b1d7a4f9e11";
const actor: ToolActor = { id: ID, roles: [] };
const actions = VEO_AI_TOOLS.filter((tool) => tool.spec);

/** Our API with one course in this state; it can only be read. */
const services = (status: string): ReadToolServices => {
  const text = { schemaVersion: 1, blocks: [] };
  const resource = { id: ID, mediaAssetId: ID, title: "Slides" };
  const lesson = {
    id: ID,
    title: "Timers",
    contentType: "video",
    contentMediaId: ID,
    isPublished: true,
    isPreview: false,
    detailsVersion: 1,
    resources: [resource],
    contents: [],
  };
  const course = { id: ID, title: "Node", status, version: 3 };
  const answers: Record<string, unknown> = {
    editor: {
      course,
      sections: [{ id: ID, title: "Basics", lessons: [lesson] }],
      includes: [{ id: ID, text: "3 lessons", detail: null }],
      pricing: null,
      settings: null,
      accessRules: null,
    },
    validation: { canPublish: true, errors: [] },
    draft: { doc: text, updatedAt: "2026-12-25T00:00:00.000Z" },
    notes: { doc: text },
    "partial-access": {
      items: [
        {
          courseId: ID,
          title: "Part",
          onSale: true,
          sectionIds: [ID],
          salePrice: 1,
          learnerCount: 0,
        },
      ],
    },
    "linked-courses": { items: [{ courseId: ID, title: "Other" }] },
    "course-include-options": { items: [{ id: ID, text: "Certificate" }] },
    "forensic-watermark": { enabled: false },
    categories: [{ id: ID, name: "Backend" }],
    mine: { courses: [course] },
    courses: { courses: [course], nextCursor: null },
    links: { links: [{ id: ID, path: "/a", destination: "/b" }] },
  };
  return {
    readAs: () => ({
      get: async (path: string) =>
        answers[path.split("?")[0]!.split("/").at(-1)!] ??
        assert.fail(`nothing answers ${path}`),
    }),
    deletedPart: async () => ({ title: "Timers", shown: true }),
    fileName: async () => "timers.mp4",
    openImports: async () => [],
  } as unknown as ReadToolServices;
};
const statusFor = (action: string | undefined) =>
  action === "unpublish_course" || action === "notify_learners"
    ? "published"
    : "draft";

await test("every action has its own name, and its example is right", () => {
  assert.ok(actions.length > 45);
  assert.equal(
    new Set(VEO_AI_TOOLS.map((tool) => tool.name)).size,
    VEO_AI_TOOLS.length,
  );
  for (const { name, spec } of actions)
    assert.ok(spec!.input.safeParse(spec!.example).success, name);
});

await test("an action that always asks only describes itself, whatever the course's state", async () => {
  for (const tool of actions.filter((one) => one.kind === "confirm")) {
    // Its services cannot write: a call would throw here.
    const draft = (await tool.run(
      services(statusFor(tool.action)) as never,
      actor,
      tool.input.parse(tool.help!.example) as never,
      { via: "mcp" } as never,
    )) as { summary: string; stamp: string };
    assert.ok(draft.summary.length > 10 && draft.stamp, tool.name);
  }
});

await test("an action learners may see at once asks on a published course, and not on a draft", async () => {
  const live = actions.filter((tool) => tool.asks);
  assert.ok(live.length > 12);
  for (const tool of live) {
    const input = tool.input.parse(tool.help!.example) as never;
    if (tool.action === "add_short_link") continue; // about no course
    assert.ok(
      await tool.asks!(services("published"), actor, input),
      `${tool.name} on a published course`,
    );
    assert.equal(
      await tool.asks!(services("draft"), actor, input),
      null,
      `${tool.name} on a draft`,
    );
  }
});

await test("what costs money or gives access asks for proof of the person", () => {
  assert.deepEqual(
    actions
      .filter((tool) => tool.spec!.proof)
      .map((tool) => tool.action)
      .sort(),
    [
      "add_linked_course",
      "add_partial_offer",
      "delete_partial_offer",
      "edit_partial_offer",
      "remove_linked_course",
      "set_access_rules",
      "set_price",
    ],
  );
});
