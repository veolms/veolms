import assert from "node:assert/strict";
import { test } from "node:test";
import { VEO_AI_TOOLS } from "../tools/tools.ts";
import { MCP_DOORS } from "./doors.ts";
import { MCP_PROMPTS, promptText } from "./prompts.ts";

const known = new Set<string | undefined>([
  ...MCP_DOORS,
  ...VEO_AI_TOOLS.map((tool) => tool.action),
]);

await test("six ready-made requests, each naming only tools that are there", () => {
  assert.equal(MCP_PROMPTS.length, 6);
  for (const { name } of MCP_PROMPTS) {
    const text = promptText(name, { lesson: "Timers", course: "Node" })!;
    const tools = [...text.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/gu)].map(
      ([tool]) => tool,
    );
    assert.ok(tools.length > 0, name);
    for (const tool of tools) assert.ok(known.has(tool), `${name}: ${tool}`);
  }
});

await test("a lesson's request reads the lecture before it writes, and names the lesson", () => {
  const text = promptText("write_quiz", { lesson: "Timers" })!;
  assert.match(text, /Timers/u);
  const order = [
    "get_lecture_material",
    "get_house_standard",
    "check_draft",
    "save_draft",
  ].map((tool) => text.indexOf(tool));
  assert.deepEqual(
    order,
    order.toSorted((a, b) => a - b),
  );
  assert.ok(order[0]! > 0);
  assert.equal(promptText("unknown", {}), undefined);
});
