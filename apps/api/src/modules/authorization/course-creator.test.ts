import assert from "node:assert/strict";
import { test } from "node:test";

import { canManageCourse } from "../courses/shared/courses.utils.ts";
import { actsAsCourseCreator } from "./course-creator.ts";

const CREATOR = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const course = { creator_id: CREATOR };

void test("having created a course counts only while on the team", () => {
  for (const [roles, counts] of [
    [["instructor"], true],
    [["Student", "course_manager"], true],
    [["student"], false],
    [["Student"], false],
    [[], false],
    [undefined, false],
  ] as const) {
    assert.equal(
      actsAsCourseCreator(course, { id: CREATOR, roles }),
      counts,
      String(roles),
    );
    assert.equal(canManageCourse(course, CREATOR, roles), counts);
  }
});

void test("a team role gives nobody another person's course, or one with no creator", () => {
  const instructor = { id: OTHER, roles: ["instructor"] };
  assert.equal(actsAsCourseCreator(course, instructor), false);
  assert.equal(actsAsCourseCreator({ creator_id: null }, instructor), false);
  assert.equal(actsAsCourseCreator(course, null), false);
});
