// Run: node --test apps/web/src/services/orders/*.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { convertRevenue } from "./convertRevenue.ts";

test("only money changes currency: counts, percentages and dates stay", () => {
  const converted = convertRevenue(
    {
      currency: "INR",
      revenue: {
        netRevenue: { value: 900000, changePercent: 12.5 },
        orders: { value: 8, changePercent: null },
        daily: [{ date: "2027-01-01", grossSales: 90000, orders: 3 }],
        paymentMethods: [{ method: "card", orders: 3, amount: 45000 }],
      },
    },
    1 / 90,
    "USD",
  );
  assert.deepEqual(converted, {
    currency: "USD",
    revenue: {
      netRevenue: { value: 10000, changePercent: 12.5 },
      orders: { value: 8, changePercent: null },
      daily: [{ date: "2027-01-01", grossSales: 1000, orders: 3 }],
      paymentMethods: [{ method: "card", orders: 3, amount: 500 }],
    },
  });
});

test("the dashboard's revenue and its chart change, its other figures do not", () => {
  const converted = convertRevenue(
    {
      revenue: { value: 90000, changePercent: -69.3, currency: "INR" },
      students: { total: 8546, newThisMonth: 5 },
      watchHours: { value: 211, changePercent: -95.8 },
      revenueOverview: {
        currency: "INR",
        trend: [{ date: "2027-01-01", value: 180000 }],
        orders: { value: 8, changePercent: null },
      },
    },
    1 / 90,
    "USD",
  );
  assert.deepEqual(converted, {
    revenue: { value: 1000, changePercent: -69.3, currency: "USD" },
    students: { total: 8546, newThisMonth: 5 },
    watchHours: { value: 211, changePercent: -95.8 },
    revenueOverview: {
      currency: "USD",
      trend: [{ date: "2027-01-01", value: 2000 }],
      orders: { value: 8, changePercent: null },
    },
  });
});
