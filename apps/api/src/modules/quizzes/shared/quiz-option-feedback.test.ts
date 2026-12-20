import assert from "node:assert/strict";
import { test } from "node:test";
import { quizOptionInputSchema, quizOptionSchema } from "@veolms/contracts";

await test("an option accepts a 300-character reason and refuses 301", () => {
  assert.ok(
    quizOptionInputSchema.safeParse({
      text: "A",
      isCorrect: false,
      feedback: "x".repeat(300),
    }).success,
  );
  assert.ok(
    !quizOptionInputSchema.safeParse({
      text: "A",
      isCorrect: false,
      feedback: "x".repeat(301),
    }).success,
  );
});

await test("the learner attempt option has no feedback field", () => {
  assert.deepEqual(Object.keys(quizOptionSchema.shape).sort(), ["id", "text"]);
});
