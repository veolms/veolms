// Run: node --test apps/web/src/marketing/whatsapp/messages/variableNames.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { defaultValue, plainName, takesOnlyWords } from "./variableNames.ts";

await test("a name variable is filled for each person", () => {
  const first = { source: "first_name", fallback: "there" };
  assert.deepEqual(defaultValue("first_name"), first);
  assert.deepEqual(defaultValue("name"), first);
  assert.deepEqual(defaultValue("full_name"), {
    source: "full_name",
    fallback: "there",
  });
  assert.deepEqual(defaultValue("academy_name"), { source: "academy_name" });
});

await test("any other name starts as an empty box", () => {
  for (const name of ["course_name", "lesson_count", "workshop_date"]) {
    assert.deepEqual(defaultValue(name), { source: "text", value: "" });
  }
});

await test("a numbered variable is never guessed", () => {
  assert.equal(defaultValue("1"), undefined);
});

await test("titles are plain words", () => {
  assert.equal(plainName("course_name"), "Course name");
  assert.equal(plainName("lesson_count"), "Lesson count");
});

await test("a course or lesson count can't be a person's name", () => {
  assert.ok(takesOnlyWords("course"));
  assert.ok(takesOnlyWords("lessons"));
  assert.ok(!takesOnlyWords("teacher_name"));
});
