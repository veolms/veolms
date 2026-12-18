// Run: node --test apps/web/src/orders/refundLines.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import type { AdminOrder } from "@veolms/contracts";
import { canRefundPartially, refundTargets } from "./refundLines.ts";

type Item = AdminOrder["items"][number];

const item = (over: Partial<Item>): Item => ({
  id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  titleSnapshot: "Item",
  lineRole: "primary",
  refundableAmount: 0,
  courseId: "11111111-1111-4111-8111-111111111111",
  ...over,
});

const order = (items: Item[], totalAmount = 1180): AdminOrder =>
  ({ totalAmount, items }) as AdminOrder;

test("an order without a bump line has only the whole-order target", () => {
  const targets = refundTargets(
    order([item({ refundableAmount: 1180 })], 1180),
  );
  assert.deepEqual(targets, [
    { key: "order", label: "Whole order", refundable: 1180 },
  ]);
});

test("a bump order offers whole order, course and add-on with line remainders", () => {
  const targets = refundTargets(
    order(
      [
        item({ id: "p", titleSnapshot: "Course", refundableAmount: 1000 }),
        item({
          id: "b",
          titleSnapshot: "Add-on",
          lineRole: "bump",
          refundableAmount: 180,
          courseId: "22222222-2222-4222-8222-222222222222",
        }),
      ],
      1180,
    ),
  );
  assert.deepEqual(
    targets.map((t) => [t.key, t.label, t.orderItemId, t.refundable]),
    [
      ["order", "Whole order", undefined, 1180],
      ["p", "Course only", "p", 1000],
      ["b", "Add-on only", "b", 180],
    ],
  );
});

test("a primary line without a course is a bundle", () => {
  const targets = refundTargets(
    order([
      item({ courseId: null, refundableAmount: 900 }),
      item({ lineRole: "bump", refundableAmount: 100 }),
    ]),
  );
  assert.equal(targets[1]?.label, "Bundle only");
});

test("whole order is what the lines still hold after the add-on was refunded", () => {
  const targets = refundTargets(
    order(
      [
        item({ id: "p", refundableAmount: 1000 }),
        item({ id: "b", lineRole: "bump", refundableAmount: 0 }),
      ],
      1180,
    ),
  );
  assert.equal(targets[0]?.refundable, 1000);
});

test("a custom amount is offered on a plain order and on one line, not on the whole of an add-on order", () => {
  const plain = refundTargets(order([item({ refundableAmount: 1180 })]));
  assert.equal(canRefundPartially(plain, plain[0]!), true);

  const withBump = refundTargets(
    order([
      item({ id: "p", refundableAmount: 1000 }),
      item({ id: "b", lineRole: "bump", refundableAmount: 180 }),
    ]),
  );
  assert.equal(canRefundPartially(withBump, withBump[0]!), false);
  assert.equal(canRefundPartially(withBump, withBump[1]!), true);
  assert.equal(canRefundPartially(withBump, withBump[2]!), true);
});
