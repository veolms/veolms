/**
 * Lists longer than one page: the numbers above Students count every
 * matching student, and the coupon search, filters and sort look through
 * every coupon, not only through the page that was asked for.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import type {
  CouponListItem,
  CouponListResponse,
  StudentListItem,
  StudentListResponse,
} from "@veolms/contracts";
import { grantPlatformRole } from "@veolms/database";
import { sql } from "kysely";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const db = flow.database;
const admin = await signedInAdmin(flow);

const account = await signedUpLearner(flow, "wholelistteacher");
await grantPlatformRole(db, {
  userId: account.userId,
  roleId: SYSTEM_ROLES.instructor.id,
});
const instructor = flow.visitor();
await instructor.signIn(account.learner.email);

test.after(() => flow.close());

const DAY = 24 * 60 * 60 * 1000;
const MARK = `whole${process.pid}`;

async function firstPage<T>(client: FlowClient, path: string, query: object) {
  const response = await client.get<T>(
    `${path}?${new URLSearchParams({ ...query })}`,
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!;
}

async function everyPage<T extends { nextCursor: string | null }>(
  client: FlowClient,
  path: string,
  query: object,
): Promise<[T, ...T[]]> {
  const pages: [T, ...T[]] = [await firstPage<T>(client, path, query)];
  for (let cursor = pages[0].nextCursor; cursor;) {
    const page = await firstPage<T>(client, path, { ...query, cursor });
    pages.push(page);
    cursor = page.nextCursor;
    // Only for a list that never ends: a full run leaves hundreds of students.
    assert.ok(pages.length < 1000, "the list ends");
  }
  return pages;
}

// --- Students: 60 of them, over two courses with uneven progress. ---

// Eight lessons, so one done is 12.5% and the rounding is put to the test.
const eightLessons = await createCourse(flow, {
  lessons: Array.from({ length: 8 }, () => ({})),
});
const taughtByInstructor = await createCourse(flow, { lessons: [{}, {}, {}] });
await db
  .updateTable("courses")
  .set({ creator_id: account.userId })
  .where("id", "=", taughtByInstructor.id)
  .execute();
const noLessonsLeft = await createCourse(flow, { lessons: [{}, {}] });
const deletedCourse = await createCourse(flow, { lessons: [{}] });

const students = Array.from({ length: 60 }, (_, index) => ({
  id: crypto.randomUUID(),
  index,
}));
await db
  .insertInto("users")
  .values(
    students.map(({ id, index }) => ({
      id,
      email: `${MARK}.${index}@flow.test`,
      phone_no: null,
      phone_verified_at: null,
      username: `${MARK}_${index}`,
      display_name: `${MARK} Student ${index}`,
      avatar_data_url: null,
      bio: null,
      linkedin_url: null,
      github_url: null,
      website_url: null,
      email_verified_at: null,
    })),
  )
  .execute();
const studentRole = await db
  .selectFrom("roles")
  .select("id")
  .where("name", "=", "student")
  .executeTakeFirstOrThrow();
await db
  .insertInto("user_roles")
  .values(students.map(({ id }) => ({ user_id: id, role_id: studentRole.id })))
  .execute();

const enrolled = students.flatMap(({ id, index }) => [
  ...(index % 10 === 0 ? [] : [{ id, index, course: eightLessons }]),
  ...(index % 3 === 0 ? [{ id, index, course: taughtByInstructor }] : []),
  ...(index % 4 === 0 ? [{ id, index, course: noLessonsLeft }] : []),
  ...(index % 5 === 0 ? [{ id, index, course: deletedCourse }] : []),
]);
await db
  .insertInto("enrollments")
  .values(
    enrolled.map(({ id, index, course }) => ({
      id: crypto.randomUUID(),
      user_id: id,
      course_id: course.id,
      order_id: null,
      status: index % 7 === 0 ? ("expired" as const) : ("active" as const),
      source: "admin_grant" as const,
      access_expires_at: null,
    })),
  )
  .execute();
await db
  .insertInto("learning_progress")
  .values(
    enrolled.flatMap(({ id, index, course }) =>
      course.lessons
        .slice(0, 1 + (index % course.lessons.length))
        .map((lesson, position) => ({
          id: crypto.randomUUID(),
          user_id: id,
          course_id: course.id,
          lesson_id: lesson.id,
          progress_percent: [100, 90, 89, 35][(index + position) % 4]!,
          position_seconds: null,
          position_updated_at: null,
        })),
    ),
  )
  .execute();
await db
  .updateTable("course_lessons")
  .set({ is_published: false })
  .where("course_id", "=", noLessonsLeft.id)
  .execute();
await db
  .updateTable("courses")
  .set({ deleted_at: new Date() })
  .where("id", "=", deletedCourse.id)
  .execute();

/** What the page showed once every row had been scrolled into view. */
function countedByHand(rows: StudentListItem[]) {
  const sum = (pick: (row: StudentListItem) => number) =>
    rows.reduce((total, row) => total + pick(row), 0);
  return {
    activeLearnersCount: rows.filter((row) => row.enrolledCoursesCount > 0)
      .length,
    totalEnrollmentsCount: sum((row) => row.enrolledCoursesCount),
    averageProgressPercent: rows.length
      ? Math.round(sum((row) => row.averageProgressPercent) / rows.length)
      : 0,
  };
}

// The 24 coupons of the coupon tests below, many sharing a date or a discount.
// Made here: set-up awaited after the first test lets the runner close the app early.
const now = Date.now();
const states = [
  { starts_at: -DAY, expires_at: 30 * DAY, is_active: true },
  { starts_at: 5 * DAY, expires_at: 30 * DAY, is_active: true },
  { starts_at: -9 * DAY, expires_at: -DAY, is_active: true },
  { starts_at: -9 * DAY, expires_at: -DAY, is_active: false },
];
const sharedMoment = new Date(now - DAY);
await db
  .insertInto("coupons")
  .values(
    Array.from({ length: 24 }, (_, index) => ({
      id: crypto.randomUUID(),
      code:
        index === 0 ? `DIWALI${process.pid}` : `BULK${process.pid}N${index}`,
      description:
        index === 0 ? "Festival offer for returning learners" : `Lot ${MARK}`,
      discount_type: index % 2 ? ("percentage" as const) : ("fixed" as const),
      discount_value: 10 * (1 + (index % 3)),
      max_discount_amount: null,
      starts_at: new Date(now + states[index % 4]!.starts_at),
      expires_at: new Date(now + states[index % 4]!.expires_at),
      is_active: states[index % 4]!.is_active,
      global_usage_limit: null,
      restricted_course_ids: null,
      restricted_bundle_ids: null,
      created_by: null,
      // The first is the oldest; the rest were all made in one go.
      created_at: index === 0 ? new Date(now - 90 * DAY) : sharedMoment,
    })),
  )
  .execute();

const studentLists: [string, FlowClient, Record<string, string>][] = [
  ["every student", admin, {}],
  ["a search", admin, { search: MARK }],
  ["one course", admin, { courseId: eightLessons.id }],
  ["active", admin, { search: MARK, status: "active" }],
  ["completed", admin, { search: MARK, status: "completed" }],
  ["inactive", admin, { search: MARK, status: "inactive" }],
  ["nobody", admin, { search: "zzqqxxnobody" }],
  ["an instructor's own learners", instructor, {}],
  [
    "another's course, asked by an instructor",
    instructor,
    { courseId: eightLessons.id },
  ],
];
for (const [name, client, filter] of studentLists) {
  test(`the student numbers are of every student, whatever is asked: ${name}`, async () => {
    const all = (
      await everyPage<StudentListResponse>(client, "/v1/students", {
        limit: "100",
      })
    ).flatMap((page) => page.students);
    const pages = await everyPage<StudentListResponse>(client, "/v1/students", {
      ...filter,
      limit: "10",
    });
    const rows = pages.flatMap((page) => page.students);
    assert.equal(pages[0].totalCount, rows.length);
    const {
      learnersCount,
      paidLearnersCount: _,
      ...counted
    } = pages[0].totals!;
    assert.equal(learnersCount, all.length);
    assert.deepEqual(counted, countedByHand(all));
    for (const later of pages.slice(1)) assert.equal(later.totals, undefined);
  });
}

test("the student numbers above are of a list longer than one page", async () => {
  const page = await firstPage<StudentListResponse>(admin, "/v1/students", {
    search: MARK,
  });
  assert.equal(page.students.length, 50);
  assert.equal(page.totalCount, 60);
  assert.ok(page.totals!.learnersCount >= 60);
  assert.ok(
    page.totals!.totalEnrollmentsCount >
      countedByHand(page.students).totalEnrollmentsCount,
  );
  const own = await firstPage<StudentListResponse>(
    instructor,
    "/v1/students",
    {},
  );
  assert.equal(own.totals!.activeLearnersCount, 20);
  assert.equal(own.totals!.totalEnrollmentsCount, 20);
});

// --- Coupons: 24 of them, many sharing a date or a discount. ---

const coupons = (query: Record<string, string> = {}) =>
  everyPage<CouponListResponse>(admin, "/v1/coupons", {
    limit: "10",
    ...query,
  });

/** As the web's `getCouponStatus` reads a coupon. */
function statusOf(coupon: CouponListItem) {
  if (!coupon.isActive) return "draft";
  if (new Date(coupon.startsAt).getTime() > Date.now()) return "scheduled";
  if (new Date(coupon.expiresAt).getTime() < Date.now()) return "expired";
  return "active";
}

test("a coupon beyond the first page is found by its code, a typo or its description", async () => {
  const [first] = await coupons();
  const code = `DIWALI${process.pid}`;
  assert.ok(!first.items.some((coupon) => coupon.code === code));
  for (const search of [
    code,
    code.toLowerCase().slice(0, 8),
    `diwli${process.pid}`,
    "returning learners",
    // A letter missing, wrong, or swapped; the words in another order.
    "diwal",
    "dixali",
    "idwali",
    "festval",
    "learners offer",
  ]) {
    const [page] = await coupons({ search });
    assert.ok(
      page.items.some((coupon) => coupon.code === code),
      `"${search}" finds the coupon`,
    );
  }
  const [none] = await coupons({ search: "zzqqxx" });
  assert.deepEqual(none.items, []);
  assert.equal(none.matchingCount, 0);
  // "%" is a letter like any other, not "anything".
  assert.equal((await coupons({ search: "%" }))[0].matchingCount, 0);
});

test("a coupon status shows every coupon of that status, as many as its count says", async () => {
  const everyCoupon = (await coupons()).flatMap((page) => page.items);
  const summary = (await coupons())[0].summary!;
  const countOf = {
    active: summary.activeCount,
    scheduled: summary.scheduledCount,
    expired: summary.expiredCount,
    draft: summary.inactiveCount,
  };
  for (const status of ["active", "scheduled", "expired", "draft"] as const) {
    const pages = await coupons({ status, limit: "4" });
    const items = pages.flatMap((page) => page.items);
    assert.ok(items.every((coupon) => statusOf(coupon) === status));
    assert.equal(items.length, countOf[status]);
    assert.equal(pages[0].matchingCount, countOf[status]);
    assert.deepEqual(
      items.map((coupon) => coupon.id),
      everyCoupon
        .filter((coupon) => statusOf(coupon) === status)
        .map((coupon) => coupon.id),
    );
    // The library's own counts stay whole whatever is filtered.
    assert.deepEqual(pages[0].summary, summary);
  }
  const fixed = (await coupons({ discountType: "fixed" })).flatMap(
    (page) => page.items,
  );
  assert.deepEqual(
    fixed.map((coupon) => coupon.id),
    everyCoupon
      .filter((coupon) => coupon.discountType === "fixed")
      .map((coupon) => coupon.id),
  );
});

test("each coupon sort runs over the whole list, no coupon twice or skipped", async () => {
  const all = (await coupons()).flatMap((page) => page.items);
  const time = (value: string | Date) => new Date(value).getTime();
  const inOrder: Record<
    string,
    (a: CouponListItem, b: CouponListItem) => boolean
  > = {
    newest: (a, b) => time(a.createdAt) >= time(b.createdAt),
    oldest: (a, b) => time(a.createdAt) <= time(b.createdAt),
    discount_high: (a, b) => a.discountValue >= b.discountValue,
    expiring_soon: (a, b) => time(a.expiresAt) <= time(b.expiresAt),
  };
  for (const [sortBy, holds] of Object.entries(inOrder)) {
    const items = (await coupons({ sortBy, limit: "5" })).flatMap(
      (page) => page.items,
    );
    assert.equal(items.length, all.length, sortBy);
    assert.deepEqual(
      new Set(items.map((coupon) => coupon.id)),
      new Set(all.map((coupon) => coupon.id)),
      sortBy,
    );
    for (let index = 1; index < items.length; index++)
      assert.ok(holds(items[index - 1]!, items[index]!), `${sortBy} ${index}`);
  }
});

test("a cursor of one coupon sort is refused by another that cannot read it", async () => {
  const [{ nextCursor }] = await coupons({ limit: "5" });
  const response = await admin.get(
    `/v1/coupons?sortBy=discount_high&cursor=${nextCursor}`,
  );
  assert.equal(response.status, 400);
});

test("an instructor's coupon search and counts hold only their own coupons", async () => {
  await db
    .updateTable("coupons")
    .set({ created_by: account.userId })
    .where("code", "in", [`BULK${process.pid}N4`, `BULK${process.pid}N5`])
    .execute();
  const [page] = await everyPage<CouponListResponse>(
    instructor,
    "/v1/coupons",
    { search: MARK },
  );
  assert.deepEqual(page.items.map((coupon) => coupon.code).sort(), [
    `BULK${process.pid}N4`,
    `BULK${process.pid}N5`,
  ]);
  assert.equal(page.matchingCount, 2);
  assert.equal(page.summary!.totalCount, 2);
});

test("the average is over the same students as the progress it adds up", async () => {
  // A teacher of their own: one learner who has finished, and a second who
  // appears while the numbers are being read.
  const teacher = await signedUpLearner(flow, "racedteacher");
  await grantPlatformRole(db, {
    userId: teacher.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  const theirs = flow.visitor();
  await theirs.signIn(teacher.learner.email);
  const search = `raced${process.pid}`;
  const course = await createCourse(flow, { lessons: [{}] });
  await db
    .updateTable("courses")
    .set({ creator_id: teacher.userId })
    .where("id", "=", course.id)
    .execute();
  const [early, late] = [crypto.randomUUID(), crypto.randomUUID()];
  await db
    .insertInto("users")
    .values(
      [
        { id: early, username: `${search}_early` },
        { id: late, username: `later${process.pid}` },
      ].map((user) => ({
        ...user,
        display_name: search,
        email: `${user.username}@flow.test`,
      })),
    )
    .execute();
  const finish = async (executor: typeof db, userId: string) => {
    await executor
      .insertInto("enrollments")
      .values({
        id: crypto.randomUUID(),
        user_id: userId,
        course_id: course.id,
        order_id: null,
        status: "active",
        source: "admin_grant",
        access_expires_at: null,
      })
      .execute();
    await executor
      .insertInto("learning_progress")
      .values({
        id: crypto.randomUUID(),
        user_id: userId,
        course_id: course.id,
        lesson_id: course.lessons[0]!.id,
        progress_percent: 100,
        position_seconds: null,
        position_updated_at: null,
      })
      .execute();
  };
  await finish(db, early);

  // The progress cannot be read until the second one is there too.
  let asked: Promise<StudentListResponse>;
  await db.transaction().execute(async (trx) => {
    await sql`lock table learning_progress in access exclusive mode`.execute(
      trx,
    );
    asked = firstPage<StudentListResponse>(theirs, "/v1/students", {});
    await new Promise((resolve) => setTimeout(resolve, 800));
    await finish(trx, late);
  });
  const page = await asked!;
  assert.equal(page.totals?.averageProgressPercent, 100);
  assert.equal(page.totals?.learnersCount, page.totals?.activeLearnersCount);
});
