// Run: node --test apps/web/src/courses/staticCurriculum.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { hasValidCourseCurriculum } from "./staticCurriculum.ts";

await test("hasValidCourseCurriculum accepts objects with course id/slug and sections array", () => {
  assert.equal(
    hasValidCourseCurriculum({
      course: { id: "course-1", slug: "redux-course" },
      sections: [],
    }),
    true,
  );
});

await test("hasValidCourseCurriculum rejects partial, empty, or malformed payloads", () => {
  assert.equal(hasValidCourseCurriculum(undefined), false);
  assert.equal(hasValidCourseCurriculum(null), false);
  assert.equal(hasValidCourseCurriculum({}), false);
  assert.equal(hasValidCourseCurriculum({ items: [] }), false);
  assert.equal(hasValidCourseCurriculum({ sections: [] }), false);
  assert.equal(
    hasValidCourseCurriculum({ course: { id: "course-1" }, sections: [] }),
    false,
  );
  assert.equal(
    hasValidCourseCurriculum({
      course: { id: "course-1", slug: "redux-course" },
      sections: null,
    }),
    false,
  );
});
