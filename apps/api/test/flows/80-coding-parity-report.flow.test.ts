/**
 * The parity report (pnpm code-check:parity): every published lab's solution
 * must pass and its starter must fail, in the in-process checker.
 */
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { parityLines } from "../../src/modules/coding-practice/check/check-parity.ts";
import { signedInAdmin, startFlowApp } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { createLab } from "./setup/flow-labs.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

const SOLUTION = [
  { path: "index.js", content: "function sum(a, b) {\n  return a + b;\n}\n" },
];

async function lab(title: string, starterFiles?: unknown[]) {
  const course = await createCourse(flow, { pricing: "free" });
  const { exerciseId } = await createLab(
    flow,
    admin,
    course,
    course.lessons[1]!.id,
    title,
    starterFiles,
  );
  return exerciseId;
}

await test("each lab gets ok, starter passes or solution fails", async () => {
  await lab("Parity ok");
  await lab("Parity starter passes", SOLUTION);
  const broken = await lab("Parity solution fails");
  await flow.database
    .updateTable("coding_exercise_versions")
    .set({
      solution_files: JSON.stringify([
        {
          path: "index.js",
          content: "function sum(a, b) {\n  return a - b;\n}\n",
        },
      ]),
    })
    .where("exercise_id", "=", broken)
    .execute();

  const lines = await parityLines(flow.database);
  const verdict = (title: string) =>
    lines.find((line) => line.startsWith(`- ${title} (`))?.split("): ")[1];
  assert.equal(verdict("Parity ok"), "ok");
  assert.equal(verdict("Parity starter passes"), "starter passes");
  assert.equal(verdict("Parity solution fails"), "solution fails: t1, t2");
});

await test("a lab with no tests says so instead of 'starter passes'", async () => {
  const noTests = await lab("Parity no tests");
  await flow.database
    .updateTable("coding_exercise_versions")
    .set({ tests: JSON.stringify({ format: "cases", cases: [] }) })
    .where("exercise_id", "=", noTests)
    .execute();
  const lines = await parityLines(flow.database);
  const line = lines.find((entry) => entry.startsWith("- Parity no tests ("));
  assert.ok(line?.endsWith("): no tests"), line);
});

await test("a lab that was never published is not in the report", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const created = await admin.post(
    `/v1/courses/${course.id}/coding-exercises`,
    {
      lessonId: course.lessons[1]!.id,
      title: "Parity draft",
      kind: "function",
    },
  );
  assert.equal(created.status, 201);
  const lines = await parityLines(flow.database);
  assert.ok(!lines.some((line) => line.includes("Parity draft")));
});

await flow.close();
