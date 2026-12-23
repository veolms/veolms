import assert from "node:assert/strict";
import { test } from "node:test";

import { isUsNumber } from "./us-numbers.ts";
import { codesReserve, sendableNow, tierLimit } from "./whatsapp-limit.ts";

await test("Meta's tiers; an unknown one counts as 250", () => {
  assert.equal(tierLimit("TIER_250"), 250);
  assert.equal(tierLimit("TIER_2K"), 2_000);
  assert.equal(tierLimit("TIER_10K"), 10_000);
  assert.equal(tierLimit("TIER_100K"), 100_000);
  assert.equal(tierLimit("TIER_UNLIMITED"), null);
  assert.equal(tierLimit("TIER_NEW"), 250);
  assert.equal(tierLimit(null), 250);
});

await test("campaigns leave the reserve for sign-in codes", () => {
  assert.equal(sendableNow(2_000, 500, 0), 1_500);
  assert.equal(sendableNow(2_000, 500, 1_400), 100);
  assert.equal(sendableNow(2_000, 500, 1_800), 0);
  assert.equal(sendableNow(null, 500, 9_000), null);
  // A reserve larger than the limit leaves half of it.
  assert.equal(codesReserve(250, 500), 125);
  assert.equal(sendableNow(250, 500, 25), 100);
});

await test("US numbers are told apart from the rest of +1", () => {
  assert.equal(isUsNumber("+14155550123"), true);
  assert.equal(isUsNumber("+12125550123"), true);
  assert.equal(isUsNumber("+14165550123"), false); // Toronto
  assert.equal(isUsNumber("+18765550123"), false); // Jamaica
  assert.equal(isUsNumber("+919876543210"), false);
});
