import assert from "node:assert/strict";
import test from "node:test";

import { chooseAssignee } from "./support-routing.ts";

const day = (n: number) => new Date(Date.UTC(2026, 11, n));

void test("nobody to give it to", () => {
  assert.equal(chooseAssignee([]), null);
});

void test("the person with the fewest open tickets takes it", () => {
  const choice = chooseAssignee([
    { id: "a", openCount: 4, lastAssignedAt: day(1) },
    { id: "b", openCount: 1, lastAssignedAt: day(9) },
    { id: "c", openCount: 3, lastAssignedAt: null },
  ]);
  assert.equal(choice?.id, "b");
  assert.match(choice!.reason, /fewest open tickets \(1\)/);
});

void test("a tie goes to whoever was given a ticket longest ago, never first", () => {
  const choice = chooseAssignee([
    { id: "a", openCount: 2, lastAssignedAt: day(5) },
    { id: "b", openCount: 2, lastAssignedAt: day(2) },
    { id: "c", openCount: 2, lastAssignedAt: null },
  ]);
  assert.equal(choice?.id, "c");
  assert.match(choice!.reason, /next in turn/);
});
