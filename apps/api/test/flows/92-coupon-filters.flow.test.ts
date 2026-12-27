/**
 * The Coupons page's filters: several statuses or types at once, everything
 * but them, each sort turned round, and how many coupons end soon. That a
 * checkout reminder's one-person coupon is in none of it. And what a save
 * that leaves a field out keeps.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import {
  COUPON_ENDING_SOON_DAYS,
  type Coupon,
  type CouponListResponse,
} from "@veolms/contracts";

import { sql } from "kysely";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";

const flow = await startFlowApp();
const db = flow.database;
const admin = await signedInAdmin(flow);
test.after(() => flow.close());

const DAY = 24 * 60 * 60 * 1000;
const MARK = `filters${process.pid}`;

async function pageOf(query: object): Promise<CouponListResponse> {
  const response = await admin.get<CouponListResponse>(
    `/v1/coupons?${new URLSearchParams({ search: MARK, limit: "4", ...query })}`,
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!;
}

async function pagesOf(query: Record<string, string>) {
  const pages = [await pageOf(query)];
  for (let cursor = pages[0]!.nextCursor; cursor;) {
    const page = await pageOf({ ...query, cursor });
    pages.push(page);
    cursor = page.nextCursor;
    assert.ok(pages.length < 50, "the list ends");
  }
  return pages;
}
const codesOf = async (query: Record<string, string>) =>
  (await pagesOf(query)).flatMap((page) =>
    page.items.map((coupon) => coupon.code),
  );
const summaryNow = async () => (await pagesOf({}))[0]!.summary!;

const before = await summaryNow();
const now = Date.now();
const soonest = COUPON_ENDING_SOON_DAYS * DAY;
/** Name, start, end, on or off, type. */
const made = [
  ["SOON", -DAY, soonest - DAY, true, "percentage"],
  ["LATER", -DAY, soonest + DAY, true, "fixed"],
  ["AHEAD", DAY, soonest - DAY, true, "percentage"],
  ["OVER", -9 * DAY, -DAY, true, "fixed"],
  ["OFF", -DAY, soonest - DAY, false, "percentage"],
  ["OFFOVER", -9 * DAY, -DAY, false, "fixed"],
  // Same moment, same discount, same end as others: the id settles these.
  ["TWINA", -DAY, soonest + DAY, true, "fixed"],
  ["TWINB", -DAY, soonest + DAY, true, "fixed"],
  ["TWINC", -DAY, soonest + DAY, true, "fixed"],
] as const;
const code = (name: string) => `${name}${process.pid}`;
await db
  .insertInto("coupons")
  .values(
    made.map(([name, starts, expires, isActive, type], index) => ({
      id: crypto.randomUUID(),
      code: code(name),
      description: `Lot ${MARK}`,
      discount_type: type,
      discount_value: 10 * (1 + (index % 3)),
      starts_at: new Date(now + starts),
      expires_at: new Date(now + expires),
      is_active: isActive,
      created_at: new Date(now - Math.min(index, 6) * DAY),
    })),
  )
  .execute();

async function assertHas(query: Record<string, string>, names: string[]) {
  const pages = await pagesOf(query);
  assert.deepEqual(
    pages.flatMap((page) => page.items.map((coupon) => coupon.code)).sort(),
    names.map(code).sort(),
    JSON.stringify(query),
  );
  assert.equal(pages[0]!.matchingCount, names.length);
}

const everyName = made.map(([name]) => name);
const without = (...names: string[]) =>
  everyName.filter((name) => !names.includes(name));

test("several statuses show coupons with any of them, exclude shows the rest", async () => {
  await assertHas({ statuses: "scheduled,expired" }, ["AHEAD", "OVER"]);
  await assertHas(
    { statuses: "scheduled,expired", statusMode: "exclude" },
    without("AHEAD", "OVER"),
  );
  await assertHas({ statuses: "draft", statusMode: "include" }, [
    "OFF",
    "OFFOVER",
  ]);
  await assertHas({ statuses: "active,scheduled,expired,draft" }, everyName);
  await assertHas(
    { statuses: "active,scheduled,expired,draft", statusMode: "exclude" },
    [],
  );
});

test("several types work the same way, together with the statuses", async () => {
  await assertHas({ discountTypes: "percentage,fixed" }, everyName);
  await assertHas({ discountTypes: "fixed", discountTypeMode: "exclude" }, [
    "SOON",
    "AHEAD",
    "OFF",
  ]);
  await assertHas(
    {
      statuses: "draft",
      statusMode: "exclude",
      discountTypes: "percentage",
    },
    ["SOON", "AHEAD"],
  );
});

test("the single status and type an older web version sends still work", async () => {
  await assertHas({ status: "draft" }, ["OFF", "OFFOVER"]);
  await assertHas({ status: "draft", discountType: "fixed" }, ["OFFOVER"]);
});

test("a status or type that does not exist is refused", async () => {
  for (const query of ["statuses=active,gone", "discountTypes=free"]) {
    const response = await admin.get(`/v1/coupons?${query}`);
    assert.equal(response.status, 400, query);
  }
});

test("a search that is too long, and a made-up place in the list, are refused", async () => {
  const tooFar = Buffer.from(
    JSON.stringify([new Date(now).toISOString(), crypto.randomUUID(), 1e20]),
  ).toString("base64url");
  const queries: Record<string, string>[] = [
    { search: "a".repeat(201) },
    { sortBy: "discount_high", cursor: tooFar },
  ];
  for (const query of queries) {
    const response = await admin.get(
      `/v1/coupons?${new URLSearchParams(query)}`,
    );
    assert.equal(response.status, 400, JSON.stringify(response.body));
  }
});

test("coupons saved within one thousandth of a second are each listed once", async () => {
  // The database keeps millionths, a JavaScript date only thousandths.
  const words = `Instant${process.pid}`;
  await db
    .insertInto("coupons")
    .values(
      [1, 2, 3].map((millionths) => ({
        id: crypto.randomUUID(),
        code: code(`INSTANT${millionths}`),
        description: words,
        discount_type: "fixed" as const,
        discount_value: 10,
        starts_at: new Date(now - 3 * DAY),
        expires_at: sql<Date>`${new Date(now + soonest + DAY)}::timestamptz + ${millionths} * interval '1 microsecond'`,
        is_active: false,
        created_at: sql<Date>`${new Date(now)}::timestamptz + ${millionths} * interval '1 microsecond'`,
      })),
    )
    .execute();
  try {
    for (const sortBy of ["newest", "oldest", "expiring_soon"]) {
      for (const reverse of ["false", "true"]) {
        const codes = await codesOf({
          search: words,
          limit: "1",
          sortBy,
          reverse,
        });
        assert.deepEqual(
          codes.toSorted(),
          [1, 2, 3].map((each) => code(`INSTANT${each}`)),
          `${sortBy}, reverse ${reverse}`,
        );
      }
    }
  } finally {
    await db.deleteFrom("coupons").where("description", "=", words).execute();
  }
});

test("a reversed sort is the same list from its end, over every page", async () => {
  for (const sortBy of ["newest", "oldest", "discount_high", "expiring_soon"]) {
    const forward = await codesOf({ sortBy });
    assert.equal(forward.length, made.length, sortBy);
    assert.deepEqual(await codesOf({ sortBy, reverse: "false" }), forward);
    assert.deepEqual(
      await codesOf({ sortBy, reverse: "true" }),
      forward.toReversed(),
      sortBy,
    );
  }
});

test("ending soon counts active coupons that end within two weeks, whatever is filtered", async () => {
  const [page] = await pagesOf({ statuses: "expired" });
  // Not the one that is switched off, has not started, or has ended.
  assert.equal(page!.summary!.endingSoonCount, before.endingSoonCount + 1);
  assert.equal(page!.summary!.totalCount, before.totalCount + made.length);
});

test("a coupon made for a checkout reminder is in no list, search, filter or total", async () => {
  const reminders = [
    { status: "active", starts: -DAY, expires: DAY, isActive: true },
    { status: "scheduled", starts: DAY, expires: 2 * DAY, isActive: true },
    { status: "expired", starts: -2 * DAY, expires: -DAY, isActive: true },
    { status: "draft", starts: -DAY, expires: DAY, isActive: false },
  ].map((each) => ({
    ...each,
    id: crypto.randomUUID(),
    code: code(`REMIND${each.status.toUpperCase()}`),
  }));
  const codes = reminders.map((each) => each.code);
  const listedReminders = async (query: Record<string, string>) =>
    (await codesOf(query)).filter((each) => codes.includes(each)).sort();
  const summaryBefore = await summaryNow();

  const { userId } = await signedUpLearner(flow, "reminded");
  await db
    .insertInto("coupons")
    .values(
      reminders.map((each) => ({
        id: each.id,
        code: each.code,
        description: `Lot ${MARK}`,
        discount_type: "percentage" as const,
        discount_value: 20,
        starts_at: new Date(now + each.starts),
        expires_at: new Date(now + each.expires),
        is_active: each.isActive,
      })),
    )
    .execute();
  const orderId = crypto.randomUUID();
  await db
    .insertInto("orders")
    .values({
      id: orderId,
      order_number: `RC-${orderId.slice(0, 8)}`,
      user_id: userId,
      status: "paid",
      currency: "INR",
      subtotal_amount: 1000,
      total_amount: 800,
      expires_at: new Date(),
      paid_at: new Date(),
    } as never)
    .execute();
  await db
    .insertInto("coupon_redemptions")
    .values({
      id: crypto.randomUUID(),
      coupon_id: reminders[0]!.id,
      user_id: userId,
      order_id: orderId,
      discount_amount: 200,
    })
    .execute();

  // Until an email carries them they are ordinary coupons, seen and counted.
  assert.deepEqual(await listedReminders({}), codes.toSorted());
  const counted = await summaryNow();
  for (const total of [
    "activeCount",
    "scheduledCount",
    "expiredCount",
    "inactiveCount",
    "endingSoonCount",
    "totalRedemptions",
  ] as const) {
    assert.equal(counted[total], summaryBefore[total] + 1, total);
  }
  const used = await admin.get<Coupon>(`/v1/coupons/${reminders[0]!.id}`);
  assert.equal(used.body.data!.redemptionCount, 1);

  for (const { id } of reminders) {
    const email = await db
      .insertInto("marketing_emails")
      .values({ kind: "broadcast", name: "Reminder", status: "sent" } as never)
      .returning("id")
      .executeTakeFirstOrThrow();
    await db
      .insertInto("marketing_email_recipients")
      .values({
        email_id: email.id,
        user_id: userId,
        email: "reminded@example.com",
        coupon_id: id,
        status: "sent",
      } as never)
      .execute();
  }

  assert.deepEqual(await summaryNow(), summaryBefore);
  await assertHas({}, everyName);
  for (const each of reminders) {
    assert.deepEqual(await listedReminders({ search: each.code }), []);
    const filters: Record<string, string>[] = [
      { status: each.status },
      { statuses: each.status },
      { statuses: each.status, statusMode: "exclude" },
    ];
    for (const query of filters) {
      const [first] = await pagesOf(query);
      assert.deepEqual(await listedReminders(query), [], JSON.stringify(query));
      assert.equal(first!.matchingCount, (await codesOf(query)).length);
    }
  }
  for (const sortBy of ["newest", "oldest", "discount_high", "expiring_soon"]) {
    const query = { sortBy, discountTypes: "percentage" };
    assert.deepEqual(await listedReminders(query), [], sortBy);
  }
});

test("switching and saving a coupon keep its words, its bundle and what else is left out", async () => {
  const bundle = await db
    .insertInto("course_bundles")
    .values({
      id: crypto.randomUUID(),
      slug: `pack-${MARK}`,
      title: "Pack",
      description: null,
      thumbnail_media_id: null,
      status: "published",
      price: 1000,
      currency: "INR",
      deleted_at: null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();
  const words = `__v1__:${JSON.stringify({ t: "Old title", d: "Old words" })}`;
  const created = await admin.post<Coupon>("/v1/coupons", {
    code: code("WORDS"),
    description: words,
    discountType: "percentage",
    discountValue: 20,
    maxDiscountAmount: 500,
    startsAt: new Date(now - DAY).toISOString(),
    expiresAt: new Date(now + 30 * DAY).toISOString(),
    restrictedBundleIds: [bundle.id],
    discountRules: [
      {
        targetType: "bundle",
        targetId: bundle.id,
        discountType: "fixed",
        discountValue: 300,
        maxDiscountAmount: null,
      },
    ],
  });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const { id, discountRules } = created.body.data!;

  // The switch in the list, then the form: neither sends the words.
  for (const change of [
    { isActive: false },
    { discountValue: 25, isActive: true, discountRules },
  ]) {
    const saved = await admin.patch(`/v1/coupons/${id}`, change);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
  }
  const read = await admin.get<Coupon>(`/v1/coupons/${id}`);
  const coupon = read.body.data!;
  assert.equal(coupon.description, words);
  assert.equal(coupon.discountValue, 25);
  assert.equal(coupon.maxDiscountAmount, 500);
  assert.deepEqual(coupon.restrictedBundleIds, [bundle.id]);
  assert.deepEqual(coupon.discountRules, discountRules);
  assert.equal(coupon.redemptionCount, 0);
});
