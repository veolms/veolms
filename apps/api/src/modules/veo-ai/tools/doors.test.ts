import assert from "node:assert/strict";
import { test } from "node:test";
import { VEO_AI_DOOR_KIND } from "@veolms/contracts";
import { findJob, jobsOf } from "./registry.ts";
import { VEO_AI_TOOLS } from "./tools.ts";

const ID_FIELDS = ["courseId", "lessonId", "quizId", "labId", "couponId"];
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
  assert.equal(findJob(VEO_AI_TOOLS, "check_draft", "note"), undefined);
  assert.deepEqual(jobsOf(VEO_AI_TOOLS, "courses_read"), []);
});

await test("ownership checklist: every job that takes an id says where its check lives", () => {
  const lines: string[] = [];
  for (const tool of VEO_AI_TOOLS) {
    const ids = inputKeys(tool).filter((key) => ID_FIELDS.includes(key));
    lines.push(`${tool.name}: ${JSON.stringify(tool.ownership)}`);
    if (ids.length === 0) continue;
    assert.ok(
      tool.ownership.by === "registry" || tool.ownership.by === "job",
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
