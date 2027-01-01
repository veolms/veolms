import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { hasLabs } from "../tree-model.ts";

const lesson = (over: object = {}) => ({ title: "Intro", ...over });
const outlineOf = (...lessons: object[]) =>
  ({ sections: [{ lessons }] }) as never;

describe("a course with labs", () => {
  it("is one where any lesson has the field, even empty", () => {
    assert.equal(hasLabs(outlineOf(lesson(), lesson({ labs: [] }))), true);
  });

  it("is not one from an older server, which sends no such field", () => {
    assert.equal(hasLabs(outlineOf(lesson(), lesson())), false);
  });
});
