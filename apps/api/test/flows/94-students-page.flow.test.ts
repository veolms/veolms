/**
 * The Students page: who counts as paid, several courses or all but these,
 * the order by newest course and every order turned round, and who is told
 * about payments at all.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { grantPlatformRole } from "@veolms/database";
import type {
  StudentDetailResponse,
  StudentListResponse,
} from "@veolms/contracts";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { countTotalStudents } from "../../src/modules/students/students.repository.ts";

const flow = await startFlowApp();
const db = flow.database;
const admin = await signedInAdmin(flow);
test.after(() => flow.close());

const MARK = `stu${process.pid}`;
const DAY = 24 * 60 * 60 * 1000;
const first = await createCourse(flow, { lessons: [{}] });
const second = await createCourse(flow, { lessons: [{}] });

const host = await signedUpLearner(flow, "studentshost");
const workshopId = crypto.randomUUID();
await db
  .insertInto("workshops")
  .values({
    id: workshopId,
    slug: `${MARK}-workshop`,
    title: "Students workshop",
    summary: "A workshop somebody bought",
    description: null,
    cover_media_id: null,
    cover_url: null,
    host_user_id: host.userId,
    status: "published",
    course_id: null,
    price_minor: null,
    currency: "INR",
    capacity: null,
    resources: "[]",
    cancel_reason: null,
    created_by: host.userId,
    published_at: new Date(),
    cancelled_at: null,
    deleted_at: null,
  })
  .execute();

const quizPricingId = crypto.randomUUID();
await db
  .insertInto("course_quiz_pricing")
  .values({
    id: quizPricingId,
    course_id: second.id,
    pricing_type: "paid",
    price: 100_00,
    sale_price: null,
  })
  .execute();

/** A student of this file, by name. */
async function student(name: string) {
  const id = crypto.randomUUID();
  const username = `${MARK}_${name}`;
  await db
    .insertInto("users")
    .values({
      id,
      email: `${username}@flow.test`,
      username,
      display_name: `${MARK} ${name}`,
    })
    .execute();
  const role = await db
    .selectFrom("roles")
    .select("id")
    .where("name", "=", "student")
    .executeTakeFirstOrThrow();
  await db
    .insertInto("user_roles")
    .values({ user_id: id, role_id: role.id })
    .execute();
  return { id, username };
}

/** An order with one line per item, and the courses it opened. */
async function order(
  userId: string,
  items: (string | "workshop" | "quiz")[],
  status: "paid" | "partially_refunded" | "refunded" = "paid",
  total = 100_00,
) {
  const orderId = crypto.randomUUID();
  await db
    .insertInto("orders")
    .values({
      id: orderId,
      order_number: `ST-${orderId.slice(0, 13)}`,
      user_id: userId,
      status,
      currency: "INR",
      subtotal_amount: total,
      total_amount: total,
      expires_at: new Date(),
      paid_at: new Date(),
    } as never)
    .execute();
  for (const item of items) {
    const workshop = item === "workshop";
    const quiz = item === "quiz";
    await db
      .insertInto("order_items")
      .values({
        id: crypto.randomUUID(),
        order_id: orderId,
        item_type: workshop ? "workshop" : quiz ? "quiz" : "course",
        course_id: workshop || quiz ? null : item,
        bundle_id: null,
        quiz_pricing_id: quiz ? quizPricingId : null,
        workshop_id: workshop ? workshopId : null,
        title_snapshot: "Bought",
        unit_price: total,
        final_amount: total,
      } as never)
      .execute();
  }
  return orderId;
}

async function enrol(
  userId: string,
  courseId: string,
  daysAgo: number,
  orderId: string | null = null,
) {
  await db
    .insertInto("enrollments")
    .values({
      id: crypto.randomUUID(),
      user_id: userId,
      course_id: courseId,
      order_id: orderId,
      status: "active",
      source: orderId ? "direct_purchase" : "admin_grant",
      access_expires_at: null,
      created_at: new Date(Date.now() - daysAgo * DAY),
    })
    .execute();
}

// One of every way of being paid or not.
const bought = await student("bought");
const boughtOrder = await order(bought.id, [first.id]);
await enrol(bought.id, first.id, 5, boughtOrder);

const oneOfTwo = await student("oneoftwo");
const bothOrder = await order(
  oneOfTwo.id,
  [first.id, second.id],
  "partially_refunded",
);
await enrol(oneOfTwo.id, first.id, 9, bothOrder);
await enrol(oneOfTwo.id, second.id, 1, bothOrder);

const refunded = await student("refunded");
const refundedOrder = await order(refunded.id, [first.id], "refunded");
await enrol(refunded.id, first.id, 3, refundedOrder);
const payment = crypto.randomUUID();
await db
  .insertInto("payments")
  .values({
    id: payment,
    order_id: refundedOrder,
    gateway_provider: "razorpay",
    gateway_order_id: `order_${payment}`,
    amount: 100_00,
    currency: "INR",
    status: "refunded",
  } as never)
  .execute();
await db
  .insertInto("refunds")
  .values({
    id: crypto.randomUUID(),
    order_id: refundedOrder,
    payment_id: payment,
    amount: 100_00,
    currency: "INR",
    status: "processed",
  } as never)
  .execute();

const given = await student("given");
await enrol(given.id, second.id, 2);

const freeByCoupon = await student("coupon");
const zeroOrder = await order(freeByCoupon.id, [first.id], "paid", 0);
await enrol(freeByCoupon.id, first.id, 7, zeroOrder);

const workshopOnly = await student("workshop");
await order(workshopOnly.id, ["workshop"]);

const quizOnly = await student("quiz");
await order(quizOnly.id, ["quiz"]);

const nothing = await student("nothing");

const everyone = [
  bought,
  oneOfTwo,
  refunded,
  given,
  freeByCoupon,
  workshopOnly,
  quizOnly,
  nothing,
];
const nameOf = new Map(
  everyone.map((s) => [s.username, s.username.slice(MARK.length + 1)]),
);

async function ask(client: FlowClient, query: Record<string, string> = {}) {
  const response = await client.get<StudentListResponse>(
    `/v1/students?${new URLSearchParams({ search: `${MARK}_`, ...query })}`,
  );
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data!;
}

/** The names on every page, two at a time, in the order they come. */
async function names(query: Record<string, string> = {}) {
  const found: string[] = [];
  let cursor: string | null = null;
  do {
    const page: StudentListResponse = await ask(admin, {
      ...query,
      limit: "2",
      ...(cursor ? { cursor } : {}),
    });
    found.push(...page.students.map((s) => nameOf.get(s.username)!));
    cursor = page.nextCursor;
    assert.ok(found.length <= everyone.length, "the list ends");
  } while (cursor);
  return found;
}

const sorted = async (query: Record<string, string>) =>
  (await names(query)).sort();

test("paid is who bought a course and was not refunded all of it", async () => {
  assert.deepEqual(await sorted({ studentType: "paid" }), [
    "bought",
    "oneoftwo",
  ]);
  assert.deepEqual(await sorted({ studentType: "free" }), [
    "coupon",
    "given",
    "nothing",
    "quiz",
    "refunded",
    "workshop",
  ]);
  assert.equal((await ask(admin, { studentType: "paid" })).totalCount, 2);
});

test("several courses, and all except these", async () => {
  assert.deepEqual(await sorted({ courseIds: `${first.id},${second.id}` }), [
    "bought",
    "coupon",
    "given",
    "oneoftwo",
    "refunded",
  ]);
  assert.deepEqual(await sorted({ courseIds: second.id }), [
    "given",
    "oneoftwo",
  ]);
  assert.deepEqual(
    await sorted({ courseIds: second.id, courseMode: "exclude" }),
    ["bought", "coupon", "nothing", "quiz", "refunded", "workshop"],
  );
});

test("by newest course, only those who have one, and both ways round", async () => {
  const newestFirst = ["oneoftwo", "given", "refunded", "bought", "coupon"];
  assert.deepEqual(await names({ sortBy: "enrolled" }), newestFirst);
  assert.deepEqual(
    await names({ sortBy: "enrolled", reverse: "true" }),
    newestFirst.toReversed(),
  );
  const page = await ask(admin, { sortBy: "enrolled" });
  assert.equal(page.totalCount, 5);
  assert.ok(page.students.every((s) => s.enrolledAt));
});

test("every order turns round, no student twice or skipped", async () => {
  for (const sortBy of ["recent", "name", "courses", "progress"]) {
    const forward = await names({ sortBy });
    assert.equal(new Set(forward).size, everyone.length, sortBy);
    assert.deepEqual(
      await names({ sortBy, reverse: "true" }),
      forward.toReversed(),
      sortBy,
    );
  }
});

test("the numbers above the list are of the academy, whatever is filtered", async () => {
  const all = (await ask(admin, { search: "" })).totals!;
  const narrowed = await ask(admin, {
    studentType: "paid",
    courseIds: second.id,
  });
  assert.equal(narrowed.totalCount, 1);
  assert.deepEqual(narrowed.totals, all);
  assert.ok(all.learnersCount >= everyone.length);
  assert.ok(all.paidLearnersCount! >= 2);
});

test("an instructor's numbers count only the students of their own courses", async () => {
  const teacher = await signedUpLearner(flow, "studentsteacher");
  await grantPlatformRole(db, {
    userId: teacher.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  const theirs = flow.visitor();
  await theirs.signIn(teacher.learner.email);
  const course = await createCourse(flow, { lessons: [{}] });
  await db
    .updateTable("courses")
    .set({ creator_id: teacher.userId })
    .where("id", "=", course.id)
    .execute();
  // One of the academy's students joins the teacher's course.
  await enrol(nothing.id, course.id, 0);

  const { totals, students } = await ask(theirs, { search: "" });
  assert.equal(students.length, 1);
  assert.equal(totals!.learnersCount, 1);
  assert.equal(totals!.totalEnrollmentsCount, 1);
  assert.ok(totals!.activeLearnersCount <= 1);
  assert.equal(totals!.paidLearnersCount ?? 0, 0);
});

test("a course says whether it has an invoice and when it was refunded", async () => {
  const courseOf = async (username: string) => {
    const response = await admin.get<StudentDetailResponse>(
      `/v1/students/${username}`,
    );
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data!.courses[0]!;
  };
  const paid = await courseOf(bought.username);
  assert.equal(paid.hasInvoice, true);
  assert.equal(paid.refundedAt, null);
  const back = await courseOf(refunded.username);
  assert.equal(back.hasInvoice, true);
  assert.ok(back.refundedAt);
  assert.equal((await courseOf(given.username)).hasInvoice, false);
  assert.equal((await courseOf(freeByCoupon.username)).hasInvoice, false);
});

test("who may not see payments is told nothing about them", async () => {
  const staff = await signedUpLearner(flow, "nobilling");
  const role = await admin.post<{ id: string }>("/v1/team/roles", {
    name: `${MARK} reads students`,
    permissions: ["student.read"],
  });
  assert.ok(role.status < 300, JSON.stringify(role.body));
  const assigned = await admin.put(`/v1/team/members/${staff.userId}/roles`, {
    roleIds: [role.body.data!.id],
  });
  assert.ok(assigned.status < 300, JSON.stringify(assigned.body));
  const reader = flow.visitor();
  await reader.signIn(staff.learner.email);

  for (const studentType of ["paid", "free"]) {
    const response = await reader.get(
      `/v1/students?studentType=${studentType}`,
    );
    assert.equal(response.status, 403);
  }
  const list = await ask(reader);
  assert.equal("paidLearnersCount" in list.totals!, false);
  const detail = await reader.get<StudentDetailResponse>(
    `/v1/students/${refunded.username}`,
  );
  const course = detail.body.data!.courses[0]!;
  assert.equal(course.hasInvoice, false);
  assert.equal(course.refundedAt, null);
  // What today's page already shows: whether the course was bought or given.
  assert.equal(course.enrollmentSource, "direct_purchase");
});

test("a made-up place in the list is ignored, not a server error", async () => {
  const query = { sortBy: "enrolled", limit: "2" };
  const first = await ask(admin, query);
  for (const enrolledAt of [
    "Dec 26 2026 (x)",
    "2026-02-30 10:00:00+00",
    "2026-12-26 10:00:00+99",
    "not a date",
  ]) {
    const cursor = Buffer.from(
      JSON.stringify({
        sortBy: "enrolled",
        enrolledAt,
        id: crypto.randomUUID(),
      }),
    ).toString("base64url");
    assert.deepEqual(
      (await ask(admin, { ...query, cursor })).students,
      first.students,
      enrolledAt,
    );
  }
});

test("a course refunded out of a larger order is not paid any more", async () => {
  /** A student with one order of two lines, one of them refunded. */
  const sentBack = async (
    name: string,
    items: (string | "workshop")[],
    refundedLine: number,
  ) => {
    const who = await student(`part${name}`);
    const orderId = await order(who.id, items, "partially_refunded");
    for (const item of items) {
      if (item !== "workshop") await enrol(who.id, item, 1, orderId);
    }
    const lines = await db
      .selectFrom("order_items")
      .select(["id", "course_id"])
      .where("order_id", "=", orderId)
      .execute();
    const line = lines.find((l) =>
      items[refundedLine] === "workshop"
        ? l.course_id === null
        : l.course_id === items[refundedLine],
    )!;
    const paymentId = crypto.randomUUID();
    await db
      .insertInto("payments")
      .values({
        id: paymentId,
        order_id: orderId,
        gateway_provider: "razorpay",
        gateway_order_id: `order_${paymentId}`,
        amount: 200_00,
        currency: "INR",
        status: "captured",
      } as never)
      .execute();
    await db
      .insertInto("refunds")
      .values({
        id: crypto.randomUUID(),
        order_id: orderId,
        order_item_id: line.id,
        payment_id: paymentId,
        amount: 100_00,
        currency: "INR",
        status: "processed",
      } as never)
      .execute();
    return who;
  };
  const teacher = await signedUpLearner(flow, "partteacher");
  await grantPlatformRole(db, {
    userId: teacher.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  const course = await createCourse(flow, { lessons: [{}] });
  await db
    .updateTable("courses")
    .set({ creator_id: teacher.userId })
    .where("id", "=", course.id)
    .execute();

  const courseBack = await sentBack("course", ["workshop", first.id], 1);
  const workshopBack = await sentBack("workshop", ["workshop", first.id], 0);
  // The teacher's course went back; somebody else's stayed bought.
  const theirsBack = await sentBack("theirs", [course.id, first.id], 0);

  const isPaid = async (username: string) =>
    (await ask(admin, { search: username, studentType: "paid" })).students
      // The search is a fuzzy one: the others of this test match it too.
      .some((found) => found.username === username);
  assert.equal(await isPaid(courseBack.username), false);
  assert.equal(await isPaid(workshopBack.username), true);
  assert.equal(await isPaid(theirsBack.username), true);
  // For that teacher alone, their one bought course went back. A teacher may
  // not see payments by default, so the rule is asked itself.
  assert.equal(
    await countTotalStudents(db, {
      creatorId: teacher.userId,
      studentType: "paid",
      search: theirsBack.username,
    }),
    0,
  );
});
