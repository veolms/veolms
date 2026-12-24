// Run: node --test apps/web/src/marketing/whatsapp/templates/testNumber.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";

import { defaultTestNumber, rememberTestNumber } from "./testNumber.ts";

function memory() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
}

const blocked = {
  getItem: () => {
    throw new Error("blocked");
  },
  setItem: () => {
    throw new Error("full");
  },
};

const own = { id: "one", phoneNo: "+919000000001", mobileVerified: true };

await test("the last number sent to comes before the account's own", () => {
  const storage = memory();
  assert.equal(defaultTestNumber(own, storage), "+919000000001");
  rememberTestNumber("one", "+919000000002", storage);
  assert.equal(defaultTestNumber(own, storage), "+919000000002");
  // Another account on the same device is not offered it.
  assert.equal(defaultTestNumber({ id: "two" }, storage), null);
});

await test("an unverified number is not offered", () => {
  const unverified = { ...own, mobileVerified: false };
  assert.equal(defaultTestNumber(unverified, memory()), null);
  assert.equal(defaultTestNumber(null, memory()), null);
});

await test("blocked or full storage breaks nothing", () => {
  rememberTestNumber("one", "+919000000002", blocked);
  assert.equal(defaultTestNumber(own, blocked), "+919000000001");
});
