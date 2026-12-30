import assert from "node:assert/strict";
import { test } from "node:test";
import { VEO_AI_DOOR_KIND } from "@veolms/contracts";
import { z } from "zod";
import { findJob, jobsOf } from "./registry.ts";
import { VEO_AI_TOOLS } from "./tools.ts";

const ID_FIELDS = [
  "courseId",
  "lessonId",
  "quizId",
  "labId",
  "couponId",
  "mediaId",
];
const inputKeys = (tool: (typeof VEO_AI_TOOLS)[number]) =>
  Object.keys((tool.input as unknown as { shape?: object }).shape ?? {});

await test("every job sits in a door whose kind fits it", () => {
  for (const tool of VEO_AI_TOOLS) {
    const doorKind = VEO_AI_DOOR_KIND[tool.door];
    assert.ok(
      doorKind === "read" ? tool.kind === "read" : tool.kind !== "read",
      `${tool.name} (${tool.kind}) in ${tool.door} (${doorKind})`,
    );
  }
});

await test("no read gives an address: an AI app gets a lesson's words, not its video", () => {
  const giving = VEO_AI_TOOLS.filter(
    (tool) =>
      tool.kind === "read" &&
      // The reading links staff typed for a workshop.
      tool.name !== "team_open_workshop" &&
      /"\w*(url|href)":/iu.test(
        JSON.stringify(z.toJSONSchema(tool.output, { unrepresentable: "any" })),
      ),
  );
  assert.deepEqual(
    giving.map((tool) => tool.name),
    [],
  );
});

await test("door and action name one job only", () => {
  const keys = VEO_AI_TOOLS.map((tool) => `${tool.door}/${tool.action ?? ""}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(
    findJob(VEO_AI_TOOLS, "check_draft", "quiz")?.name,
    "check_quiz",
  );
  assert.equal(
    findJob(VEO_AI_TOOLS, "save_draft", "quiz")?.name,
    "save_quiz_draft",
  );
  assert.equal(
    findJob(VEO_AI_TOOLS, "list_my_courses")?.name,
    "list_my_courses",
  );
  for (const door of ["check_draft", "save_draft"] as const)
    assert.deepEqual(
      jobsOf(VEO_AI_TOOLS, door).map((tool) => tool.action),
      ["quiz", "note", "lab"],
    );
  assert.deepEqual(
    jobsOf(VEO_AI_TOOLS, "courses_read").map((tool) => tool.action),
    [
      "open",
      "catalogue",
      "public_page",
      "home_preview",
      "check_before_publish",
      "preview",
      "uses",
      "lesson_content",
      "notes_draft",
      "notes_link_options",
      "settings",
      "access_and_price",
      "include_options",
      "categories",
      "media_status",
      "upload_status",
      "static_page_status",
      "bin",
      "short_links",
    ],
  );
});

await test("ownership checklist: every job that takes an id says where its check lives", () => {
  const lines: string[] = [];
  for (const tool of VEO_AI_TOOLS) {
    const ids = inputKeys(tool).filter((key) => ID_FIELDS.includes(key));
    lines.push(`${tool.name}: ${JSON.stringify(tool.ownership)}`);
    if (ids.length === 0) continue;
    // A media file is not tied to a course: its service checks the owner.
    const mediaOnly = ids.join() === "mediaId";
    assert.ok(
      tool.ownership.by === "registry" ||
        tool.ownership.by === "job" ||
        (mediaOnly && tool.ownership.by === "service"),
      `${tool.name} takes ${ids.join(", ")} but its check is ${tool.ownership.by}`,
    );
    if (tool.ownership.by === "registry") {
      assert.ok(ids.includes("courseId"), tool.name);
      const sample = Object.fromEntries(ids.map((key) => [key, `x-${key}`]));
      assert.equal(tool.courseOf(sample), "x-courseId", tool.name);
    }
  }
  // The door map, printed for whoever reads the test output.
  process.stdout.write(`${lines.join("\n")}\n`);
});
