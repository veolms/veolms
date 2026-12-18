import assert from "node:assert/strict";
import { test } from "node:test";

import { orderItemSummarySchema } from "@veolms/contracts";

import {
  orderItemInvoiceTitle,
  toAdminOrder,
  toOrderItemDisplay,
} from "./order.mapper.ts";

const partRow = {
  line_role: "primary" as const,
  title_snapshot: "Master TypeScript Core Concepts",
  course_id: "00000000-0000-4000-8000-000000000001",
  course_title: "Master TypeScript Core Concepts",
  opens_course_id: "00000000-0000-4000-8000-000000000002",
  opens_course_title: "The Ultimate TypeScript Course",
  open_sections: 15,
  total_sections: 24,
  completes_part: false,
};

await test("part of a course is named by the course it opens, and how much of it", () => {
  const display = toOrderItemDisplay(partRow);
  assert.deepEqual(display, {
    kind: "partial_access",
    courseTitle: "The Ultimate TypeScript Course",
    openSections: 15,
    totalSections: 24,
  });
  assert.equal(
    orderItemInvoiceTitle(partRow),
    "The Ultimate TypeScript Course — Partial access (15 of 24 sections)",
  );
  assert.ok(
    orderItemSummarySchema.safeParse({
      id: "33333333-3333-4333-8333-333333333333",
      titleSnapshot: partRow.title_snapshot,
      lineRole: "primary",
      refundableAmount: 0,
      courseId: partRow.course_id,
      display,
    }).success,
  );
});

await test("the course bought after part of it is named by the course, as an upgrade", () => {
  const row = {
    line_role: "primary" as const,
    title_snapshot:
      "The Ultimate TypeScript Course (upgrade from Master TypeScript Core Concepts)",
    course_id: "00000000-0000-4000-8000-000000000002",
    course_title: "The Ultimate TypeScript Course",
    opens_course_id: null,
    opens_course_title: null,
    open_sections: null,
    total_sections: null,
    completes_part: true,
  };
  assert.deepEqual(toOrderItemDisplay(row), {
    kind: "upgrade",
    courseTitle: "The Ultimate TypeScript Course",
  });
  assert.equal(
    orderItemInvoiceTitle(row),
    "The Ultimate TypeScript Course — Upgrade to full access",
  );
});

await test("any other item keeps its stored title", () => {
  const row = {
    line_role: "primary" as const,
    title_snapshot: "Complete Backend with Node.js",
    course_id: "00000000-0000-4000-8000-000000000003",
    course_title: "Complete Backend with Node.js",
    opens_course_id: null,
    opens_course_title: null,
    open_sections: null,
    total_sections: null,
    completes_part: false,
  };
  assert.equal(toOrderItemDisplay(row), undefined);
  assert.equal(orderItemInvoiceTitle(row), "Complete Backend with Node.js");
});

await test("an add-on line is named as one on the invoice", () => {
  assert.equal(
    orderItemInvoiceTitle({ ...partRow, line_role: "bump" }),
    `Add-on: ${partRow.title_snapshot}`,
  );
});

await test("an unlisted course that opens a whole course is not called partial", () => {
  const row = { ...partRow, open_sections: null, total_sections: null };
  assert.equal(toOrderItemDisplay(row), undefined);
  assert.equal(orderItemInvoiceTitle(row), partRow.title_snapshot);
});

const adminRow = {
  id: "00000000-0000-4000-8000-000000000010",
  order_number: "ORD-1",
  invoice_number: null,
  status: "payment_failed" as const,
  currency: "INR",
  subtotal_amount: 79900,
  discount_amount: 0,
  tax_amount: 0,
  total_amount: 79900,
  after_commission_amount: null,
  paid_at: null,
  created_at: new Date("2026-11-11T08:00:00Z"),
};
const failedPayment = {
  gateway_provider: "razorpay",
  gateway_payment_id: "pay_1",
  payment_method: null,
  error_description: "  Payment declined by bank ",
};

await test("an order that was not paid says why its payment failed", () => {
  const order = toAdminOrder(adminRow, [], {
    avatarUrl: null,
    payment: failedPayment,
  });
  assert.equal(order.admin.payment?.failureReason, "Payment declined by bank");
});

await test("a paid order shows no failure from an earlier attempt", () => {
  const order = toAdminOrder({ ...adminRow, status: "paid" }, [], {
    avatarUrl: null,
    payment: failedPayment,
  });
  assert.equal(order.admin.payment?.failureReason, null);
});
