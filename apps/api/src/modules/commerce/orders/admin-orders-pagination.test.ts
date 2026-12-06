import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ORDERS_COLLAPSED_HEAD_COUNT,
  ORDERS_COLLAPSED_TAIL_COUNT,
  ORDERS_COLLAPSE_THRESHOLD,
  ORDERS_DEFAULT_PAGE_SIZE,
  ORDERS_PAGE_SIZE_PRESETS,
  ordersListQuerySchema,
  type OrderScope,
} from "@veolms/contracts";
import {
  planAdminOrderPageFetch,
  validatePagedOrderSliceOptions,
} from "./admin-orders-pagination.ts";

const academy: OrderScope = { type: "academy", id: crypto.randomUUID() };
const learner: OrderScope = { type: "user", id: crypto.randomUUID() };

await test("orders defaults use 20 rows per page and collapse after 25", () => {
  assert.equal(ORDERS_DEFAULT_PAGE_SIZE, 20);
  assert.deepEqual([...ORDERS_PAGE_SIZE_PRESETS], [10, 20, 30, 50, 100]);
  assert.equal(ORDERS_COLLAPSE_THRESHOLD, 25);
  assert.equal(ORDERS_COLLAPSED_HEAD_COUNT, 5);
  assert.equal(ORDERS_COLLAPSED_TAIL_COUNT, 15);
});

await test("windowed queries collapse 50 and 100 row pages to top 5 + tail 15", () => {
  assert.deepEqual(
    planAdminOrderPageFetch({
      page: 1,
      pageSize: 50,
      total: 129,
      windowHead: 5,
      windowTail: 15,
    }),
    {
      kind: "window",
      head: { offset: 0, limit: 5 },
      tail: { offset: 35, limit: 15 },
    },
  );

  assert.deepEqual(
    planAdminOrderPageFetch({
      page: 2,
      pageSize: 50,
      total: 129,
      windowHead: 5,
      windowTail: 15,
    }),
    {
      kind: "window",
      head: { offset: 50, limit: 5 },
      tail: { offset: 85, limit: 15 },
    },
  );

  assert.deepEqual(
    planAdminOrderPageFetch({
      page: 1,
      pageSize: 100,
      total: 129,
      windowHead: 5,
      windowTail: 15,
    }),
    {
      kind: "window",
      head: { offset: 0, limit: 5 },
      tail: { offset: 85, limit: 15 },
    },
  );
});

await test("pages with 25 or fewer rows load normally without collapsing", () => {
  assert.deepEqual(
    planAdminOrderPageFetch({
      page: 1,
      pageSize: 20,
      total: 129,
      windowHead: 5,
      windowTail: 15,
    }),
    {
      kind: "single",
      offset: 0,
      limit: 20,
    },
  );

  // Page 2 of limit 50 when total is 70 only holds 20 orders (<= 25).
  assert.deepEqual(
    planAdminOrderPageFetch({
      page: 2,
      pageSize: 50,
      total: 70,
      windowHead: 5,
      windowTail: 15,
    }),
    {
      kind: "single",
      offset: 50,
      limit: 20,
    },
  );

  // Exactly 25 rows does not collapse ("after 25").
  assert.deepEqual(
    planAdminOrderPageFetch({
      page: 1,
      pageSize: 25,
      total: 129,
      windowHead: 5,
      windowTail: 15,
    }),
    {
      kind: "single",
      offset: 0,
      limit: 25,
    },
  );
});

await test("incremental middle slices query exact page-relative offsets", () => {
  assert.deepEqual(
    planAdminOrderPageFetch({
      page: 1,
      pageSize: 50,
      total: 129,
      sliceOffset: 5,
      sliceLimit: 10,
    }),
    {
      kind: "single",
      offset: 5,
      limit: 10,
    },
  );

  assert.deepEqual(
    planAdminOrderPageFetch({
      page: 2,
      pageSize: 50,
      total: 129,
      sliceOffset: 15,
      sliceLimit: 20,
    }),
    {
      kind: "single",
      offset: 65,
      limit: 20,
    },
  );

  // Partial final page clamps cleanly to remaining rows on that page.
  assert.deepEqual(
    planAdminOrderPageFetch({
      page: 3,
      pageSize: 50,
      total: 129,
      sliceOffset: 5,
      sliceLimit: 20,
    }),
    {
      kind: "single",
      offset: 105,
      limit: 20,
    },
  );
});

await test("validation rejects malformed window or slice combinations", () => {
  assert.throws(
    () =>
      validatePagedOrderSliceOptions(academy, {
        page: 1,
        limit: 50,
        windowHead: 5,
      }),
    /windowHead and windowTail/,
  );
  assert.throws(
    () =>
      validatePagedOrderSliceOptions(academy, {
        page: 1,
        limit: 50,
        sliceOffset: 5,
      }),
    /sliceOffset and sliceLimit/,
  );
  assert.throws(
    () =>
      validatePagedOrderSliceOptions(academy, {
        page: 1,
        limit: 50,
        windowHead: 5,
        windowTail: 15,
        sliceOffset: 5,
        sliceLimit: 10,
      }),
    /Cannot combine/,
  );
  assert.throws(
    () =>
      validatePagedOrderSliceOptions(academy, {
        page: 1,
        limit: 20,
        sliceOffset: 20,
        sliceLimit: 5,
      }),
    /smaller than limit/,
  );
  assert.throws(
    () =>
      validatePagedOrderSliceOptions(learner, {
        page: 1,
        limit: 50,
        windowHead: 5,
        windowTail: 15,
      }),
    /admin page pagination/,
  );

  const parsed = ordersListQuerySchema.parse({
    page: "1",
    limit: "50",
    windowHead: "5",
    windowTail: "15",
  });
  assert.equal(parsed.windowHead, 5);
  assert.equal(parsed.windowTail, 15);
});
