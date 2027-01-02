// Run: node --test apps/web/src/learning/player/persistentPlayerRegistration.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { shouldRestoreMiniPlayerForMatchingCourse } from "./persistentPlayerRegistration.ts";

const lesson5InTheSmallPlayer = {
  presentation: "mini",
  activeCourseRouteKey: "a-course",
  requestedCourseRouteKey: "a-course",
  activeLesson: 5,
} as const;

test("a way into the course that plays brings its small player back", () => {
  assert.equal(
    shouldRestoreMiniPlayerForMatchingCourse(lesson5InTheSmallPlayer),
    true,
  );
});

test("the lesson that plays, picked in a list, brings it back too", () => {
  assert.equal(
    shouldRestoreMiniPlayerForMatchingCourse({
      ...lesson5InTheSmallPlayer,
      pickedLesson: 5,
    }),
    true,
  );
});

test("another lesson picked in a list is opened instead", () => {
  assert.equal(
    shouldRestoreMiniPlayerForMatchingCourse({
      ...lesson5InTheSmallPlayer,
      pickedLesson: 1,
    }),
    false,
  );
});

test("another course, or a player in full size, is left alone", () => {
  for (const other of [
    { requestedCourseRouteKey: "another-course" },
    { presentation: "full" },
  ] as const) {
    assert.equal(
      shouldRestoreMiniPlayerForMatchingCourse({
        ...lesson5InTheSmallPlayer,
        ...other,
      }),
      false,
    );
  }
});
