// Run: node --test apps/web/src/courses/overview/orderBump.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CartItemInput } from "@veolms/contracts/commerce/order";
import {
  bumpTotals,
  checkoutIntent,
  isBumpRefusal,
  withBump,
} from "./orderBump.ts";

const course: CartItemInput = {
  itemType: "course",
  courseId: "11111111-1111-4111-8111-111111111111",
};
const offered = { versionId: "22222222-2222-4222-8222-222222222222" };

await test("the checkout intent changes when only the bump changes", () => {
  const without = checkoutIntent(course, null, "SAVE10");
  const withIt = checkoutIntent(course, offered.versionId, "SAVE10");
  const otherVersion = checkoutIntent(
    course,
    "33333333-3333-4333-8333-333333333333",
    "SAVE10",
  );
  assert.notEqual(without, withIt);
  assert.notEqual(withIt, otherVersion);
  assert.equal(withIt, checkoutIntent(course, offered.versionId, "SAVE10"));
  assert.equal(
    checkoutIntent(course, offered.versionId, null),
    JSON.stringify([course, offered.versionId, null]),
  );
});

await test("withBump adds the ticked add-on and takes it off again", () => {
  const ticked = withBump(course, true, offered);
  assert.deepEqual(ticked, {
    ...course,
    bump: { offerVersionId: offered.versionId },
  });
  assert.deepEqual(withBump(ticked, false, offered), course);
  assert.equal("bump" in withBump(ticked, false, offered), false);
});

await test("withBump never adds a bump when none is offered", () => {
  assert.deepEqual(withBump(course, true, null), course);
  assert.equal("bump" in withBump(course, true, null), false);
});

await test("bumpTotals lists the course, the add-on and the total", () => {
  assert.deepEqual(
    bumpTotals(
      [
        { role: "primary", title: "Course A", amount: 2999 },
        { role: "bump", title: "Workbook", amount: 499 },
      ],
      "Course",
    ),
    [
      { label: "Course", amount: 2999 },
      { label: "Add-on", amount: 499 },
      { label: "Total", amount: 3498 },
    ],
  );
  assert.equal(
    bumpTotals(
      [
        { role: "primary", title: "Bundle B", amount: 100 },
        { role: "bump", title: "Workbook", amount: 50 },
      ],
      "Bundle",
    )[0]?.label,
    "Bundle",
  );
});

await test("bumpTotals is empty without a bump line", () => {
  assert.deepEqual(
    bumpTotals(
      [{ role: "primary", title: "Course A", amount: 2999 }],
      "Course",
    ),
    [],
  );
  assert.deepEqual(bumpTotals([], "Course"), []);
});

await test("isBumpRefusal maps the two 409 codes and nothing else", () => {
  const apiError = (code: string, status = 409) => ({
    status,
    code,
    message: "x",
  });
  assert.equal(isBumpRefusal(apiError("BUMP_OFFER_CHANGED")), "changed");
  assert.equal(isBumpRefusal(apiError("BUMP_UNAVAILABLE")), "unavailable");
  assert.equal(isBumpRefusal(apiError("CHECKOUT_IN_PROGRESS")), null);
  assert.equal(isBumpRefusal(apiError("BUMP_SINGLE_ITEM_ONLY", 400)), null);
  assert.equal(isBumpRefusal(null), null);
  assert.equal(isBumpRefusal(new Error("boom")), null);
});
