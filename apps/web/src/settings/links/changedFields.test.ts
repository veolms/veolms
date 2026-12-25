// Run: node --test apps/web/src/settings/links/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { changedFields } from "./changedFields.ts";

test("only the fields that differ are kept", () => {
  const before = { name: "Old", couponCode: null, status: 302 };
  assert.deepEqual(changedFields({ ...before, name: "New" }, before), {
    name: "New",
  });
  assert.deepEqual(changedFields({ ...before }, before), {});
});

test("a field cleared to null is a change", () => {
  assert.deepEqual(changedFields({ code: null }, { code: "SAVE10" as const }), {
    code: null,
  });
});
