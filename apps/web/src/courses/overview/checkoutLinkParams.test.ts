// Run: node --test apps/web/src/courses/overview/checkoutLinkParams.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { readCheckoutLinkParams } from "./checkoutLinkParams.ts";

test("a checkout link carries the coupon, tidied like a pasted one", () => {
  assert.deepEqual(
    readCheckoutLinkParams("?checkout=1&coupon=remind-ab12cd34"),
    { checkout: true, coupon: "REMIND-AB12CD34" },
  );
});

test("a coupon that cannot be a code is dropped", () => {
  assert.deepEqual(readCheckoutLinkParams("?checkout=1&coupon=a b"), {
    checkout: true,
    coupon: null,
  });
});

test("a coupon alone is not a checkout link", () => {
  assert.equal(readCheckoutLinkParams("?coupon=X").checkout, false);
  assert.equal(readCheckoutLinkParams("?checkout=true").checkout, false);
  assert.equal(readCheckoutLinkParams("").checkout, false);
});
