import assert from "node:assert/strict";
import { test } from "node:test";

import { passMarkOf } from "./attempt.pass-mark.ts";

await test("an attempt graded under a pass mark keeps it, even as text from the database", () => {
  assert.equal(
    passMarkOf({ pass_percentage: "70" }, { pass_percentage: "60" }),
    70,
  );
  assert.equal(passMarkOf({ pass_percentage: 0 }, { pass_percentage: 60 }), 0);
});

await test("an attempt without one (not graded, or graded before it was kept) follows the assignment", () => {
  assert.equal(
    passMarkOf({ pass_percentage: null }, { pass_percentage: 60 }),
    60,
  );
  assert.equal(passMarkOf({}, { pass_percentage: "65" }), 65);
});
