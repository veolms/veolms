import assert from "node:assert/strict";
import { test } from "node:test";
import { settleAll } from "./written-grading.service.ts";

void test("when one of several AI calls fails, scoring waits for the others to end before it fails", async () => {
  let slowEnded = false;
  const fast = Promise.reject(new Error("TypeSafe is busy."));
  const slow = new Promise<number>((resolve) =>
    setTimeout(() => {
      slowEnded = true;
      resolve(1);
    }, 30),
  );
  await assert.rejects(settleAll([fast, slow]), /TypeSafe is busy/u);
  assert.equal(
    slowEnded,
    true,
    "a call still running could write to the AI ledger after the worker stops",
  );
});

void test("when every AI call succeeds, the results keep their order", async () => {
  const later = new Promise<string>((resolve) =>
    setTimeout(() => resolve("a"), 10),
  );
  assert.deepEqual(await settleAll([later, Promise.resolve("b")]), ["a", "b"]);
});
