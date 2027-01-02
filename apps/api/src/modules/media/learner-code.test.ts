import { test } from "node:test";
import assert from "node:assert/strict";
import { learnerCode } from "./learner-code.ts";

const ACCOUNT = "cde2df45-e73d-5746-85a0-7b2a58e84986";

void test("a learner's code stays the same, is their own, and does not hold the account", () => {
  const code = learnerCode(ACCOUNT);
  assert.equal(learnerCode(ACCOUNT), code);
  assert.notEqual(learnerCode("7dd43825-4d70-48e4-af71-56b1cd2fc6db"), code);
  assert.match(code, /^[\w-]{22}$/u);
  const held = Buffer.from(code, "base64url").toString("hex");
  assert.ok(!ACCOUNT.replaceAll("-", "").includes(held.slice(0, 8)));
});

void test("someone not signed in gets a new code each time", () => {
  assert.match(learnerCode(undefined), /^[\w-]{22}$/u);
  assert.notEqual(learnerCode(undefined), learnerCode(undefined));
});
