/**
 * `enrollment.created` is recorded when a learner gets a course they did not
 * have at that moment, by every way there is, and never otherwise.
 */
import "./setup/webhooks-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { sql } from "kysely";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import {
  createCourse,
  enrollForFree,
  type FlowCourse,
} from "./setup/flow-courses.ts";
import {
  addEndpoint,
  clearWebhooks,
  recordedEvents,
  whileRecordingFails,
} from "./setup/flow-webhooks.ts";

const { syncLinkedCourseAccess } =
  await import("../../src/modules/access/linked-course-access.ts");
const { createCourseAccessService } =
  await import("../../src/modules/commerce/shared/course-access.service.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const { database } = flow;
await clearWebhooks(database);
await addEndpoint(database, { eventTypes: ["enrollment.created"] });
test.after(async () => {
  await clearWebhooks(database);
  await flow.close();
});

interface Started {
  enrollmentId: string;
  kind: string;
  source: string;
  startsAt: string;
  endsAt: string | null;
  orderId: string | null;
  sectionIds: string[] | null;
}

function ok<T>(response: { status: number; body: { data?: T } }): T {
  assert.ok(response.status < 300, JSON.stringify(response.body));
  return response.body.data as T;
}

/** What started for the learner, in words: "new direct_purchase". */
async function starts(userId: string, course: FlowCourse) {
  const events = await recordedEvents<Started>(
    database,
    "enrollment.created",
    userId,
  );
  return events
    .filter((event) => event.course_id === course.id)
    .map((event) => event.facts);
}
async function assertStarts(
  userId: string,
  course: FlowCourse,
  expected: string[],
  message?: string,
) {
  assert.deepEqual(
    (await starts(userId, course)).map((item) => `${item.kind} ${item.source}`),
    expected,
    message,
  );
}

async function order(client: FlowClient, item: object) {
  const started = ok<{
    order: { id: string };
    gateway: { gatewayOrderId: string } | null;
  }>(await client.post("/v1/checkout/orders", { items: [item] }));
  assert.ok(started.gateway);
  const gatewayOrderId = started.gateway.gatewayOrderId;
  return {
    id: started.order.id,
    pay: async () => {
      const paid = flow.gateway.pay(gatewayOrderId);
      const body = { orderId: started.order.id, gatewayOrderId, ...paid };
      ok(await client.post("/v1/payments/verify", body));
      return body;
    },
  };
}
const buyCourse = async (client: FlowClient, course: FlowCourse) => {
  const placed = await order(client, {
    itemType: "course",
    courseId: course.id,
  });
  await placed.pay();
  return placed.id;
};
const grant = async (userId: string, course: FlowCourse, validUntil?: Date) =>
  ok(
    await admin.post("/v1/access/grants", {
      userId,
      courseId: course.id,
      ...(validUntil ? { validUntil: validUntil.toISOString() } : {}),
    }),
  );
const accessPath = (userId: string, course: FlowCourse) =>
  `/v1/access/users/${userId}/courses/${course.id}`;
const link = async (course: FlowCourse, linked: FlowCourse) =>
  ok(
    await admin.post(`/v1/courses/${course.id}/linked-courses`, {
      linkedCourseId: linked.id,
    }),
  );

/** Ends access a week ago, while the rows go on saying `active`. */
async function endLastWeek(userId: string, course: FlowCourse) {
  const ended = new Date(Date.now() - 7 * 86_400_000);
  await database
    .updateTable("enrollments")
    .set({ access_expires_at: ended })
    .where("user_id", "=", userId)
    .where("course_id", "=", course.id)
    .execute();
  await database
    .updateTable("access_grants")
    .set({ valid_until: ended })
    .where("user_id", "=", userId)
    .where("course_id", "=", course.id)
    .execute();
}

test("a free course, a bought one and one given by staff", async () => {
  const [free, paid, given] = await Promise.all([
    createCourse(flow, { pricing: "free" }),
    createCourse(flow, { price: 499 }),
    createCourse(flow, { price: 499 }),
  ]);
  const { client, userId } = await signedUpLearner(flow, "access");
  ok(await enrollForFree(client, free));
  const orderId = await buyCourse(client, paid);
  const until = new Date(Date.now() + 30 * 86_400_000);
  await grant(userId, given, until);

  await assertStarts(userId, free, ["new direct_purchase"]);
  await assertStarts(userId, given, ["new admin_grant"]);
  const [bought, ...more] = await starts(userId, paid);
  assert.equal(more.length, 0);
  assert.equal(bought!.orderId, orderId);
  assert.equal(bought!.endsAt, null);
  assert.equal(bought!.sectionIds, null);
  const [gift] = await starts(userId, given);
  assert.equal(new Date(gift!.endsAt!).getTime(), until.getTime());
  const row = await database
    .selectFrom("enrollments")
    .select("id")
    .where("user_id", "=", userId)
    .where("course_id", "=", paid.id)
    .executeTakeFirstOrThrow();
  assert.equal(bought!.enrollmentId, row.id);
});

test("a bundle records one per course", async () => {
  const courses = await Promise.all(
    [1, 2, 3].map(() => createCourse(flow, { price: 499 })),
  );
  const bundle = ok<{ id: string }>(
    await admin.post("/v1/bundles", {
      slug: `webhooks-${crypto.randomUUID().slice(0, 8)}`,
      title: "Webhook bundle",
      status: "published",
      price: 900,
      courseIds: courses.map((course) => course.id),
    }),
  );
  const { client, userId } = await signedUpLearner(flow, "bundle");
  const placed = await order(client, {
    itemType: "bundle",
    bundleId: bundle.id,
  });
  await placed.pay();
  await assertStarts(userId, courses[0]!, ["new bundle_purchase"]);
  await assertStarts(userId, courses[1]!, ["new bundle_purchase"]);
  await assertStarts(userId, courses[2]!, ["new bundle_purchase"]);
});

test("access that ended last week but still says active, then bought: reactivated", async () => {
  const course = await createCourse(flow, { price: 499 });
  const { client, userId } = await signedUpLearner(flow, "lapsed");
  await grant(userId, course, new Date(Date.now() + 86_400_000));
  await endLastWeek(userId, course);
  await buyCourse(client, course);
  await assertStarts(userId, course, [
    "new admin_grant",
    "reactivated direct_purchase",
  ]);
});

test("extending access sends nothing, unless it had ended", async () => {
  const course = await createCourse(flow, { price: 499 });
  const { userId } = await signedUpLearner(flow, "extended");
  await grant(userId, course, new Date(Date.now() + 86_400_000));
  const extend = async () =>
    ok(
      await admin.post(`${accessPath(userId, course)}/validity`, {
        kind: "extend",
        amount: 1,
        unit: "months",
      }),
    );
  await extend();
  await grant(userId, course, new Date(Date.now() + 90 * 86_400_000));
  await assertStarts(userId, course, ["new admin_grant"]);

  await endLastWeek(userId, course);
  await extend();
  await assertStarts(userId, course, [
    "new admin_grant",
    "reactivated admin_grant",
  ]);
});

test("taken away and restored: reactivated; linked courses follow", async () => {
  const [course, linked] = await Promise.all([
    createCourse(flow, { price: 499 }),
    createCourse(flow, { price: 499 }),
  ]);
  await link(course, linked);
  const { userId } = await signedUpLearner(flow, "restored");
  await grant(userId, course);
  await assertStarts(userId, linked, ["new linked_course"]);
  ok(await admin.delete(accessPath(userId, course)));
  ok(await admin.post(`${accessPath(userId, course)}/restore`));
  await assertStarts(userId, course, [
    "new admin_grant",
    "reactivated admin_grant",
  ]);
  await assertStarts(userId, linked, [
    "new linked_course",
    "reactivated linked_course",
  ]);
});

test("a refund that moves the course to another order or to a link sends nothing", async () => {
  const [course, parent] = await Promise.all([
    createCourse(flow, { price: 499 }),
    createCourse(flow, { price: 499 }),
  ]);
  const { client, userId } = await signedUpLearner(flow, "moved");
  const orderId = await buyCourse(client, course);
  await link(parent, course);
  await grant(userId, parent);
  const refund = await admin.post("/v1/refunds", {
    orderId,
    idempotencyKey: crypto.randomUUID(),
  });
  ok(refund);
  const row = await database
    .selectFrom("enrollments")
    .select(["status", "source"])
    .where("user_id", "=", userId)
    .where("course_id", "=", course.id)
    .executeTakeFirstOrThrow();
  assert.deepEqual(row, { status: "active", source: "linked_course" });
  await assertStarts(userId, course, ["new direct_purchase"]);

  // To another paid order for the same course, as older sites have them.
  const other = await signedUpLearner(flow, "twoorders");
  const first = await buyCourse(other.client, course);
  const second = crypto.randomUUID();
  await sql`
    insert into orders
    select copy.* from orders o, jsonb_populate_record(o, jsonb_build_object(
      'id', ${second}::text, 'order_number', left(${`W-${second}`}, 30),
      'idempotency_key', ${second}::text, 'invoice_number', null
    )) copy
    where o.id = ${first}
  `.execute(database);
  await sql`
    insert into order_items
    select copy.* from order_items i, jsonb_populate_record(i,
      jsonb_build_object('id', gen_random_uuid(), 'order_id', ${second}::text)
    ) copy
    where i.order_id = ${first}
  `.execute(database);
  ok(
    await admin.post("/v1/refunds", {
      orderId: first,
      idempotencyKey: crypto.randomUUID(),
    }),
  );
  const moved = await database
    .selectFrom("enrollments")
    .select(["status", "order_id"])
    .where("user_id", "=", other.userId)
    .executeTakeFirstOrThrow();
  assert.deepEqual(moved, { status: "active", order_id: second });
  await assertStarts(other.userId, course, ["new direct_purchase"]);
});

test("a refund that did not happen gives access back without an event", async () => {
  const [course, linked] = await Promise.all([
    createCourse(flow, { price: 499 }),
    createCourse(flow, { price: 499 }),
  ]);
  await link(course, linked);
  const { client, userId } = await signedUpLearner(flow, "heldback");
  const id = await buyCourse(client, course);
  const service = createCourseAccessService();
  const heldOrder = { id, user_id: userId };
  await database
    .transaction()
    .execute((trx) => service.holdAccessForRefund(trx, heldOrder, null));
  await database
    .transaction()
    .execute((trx) => service.releaseRefundHold(trx, heldOrder));
  const rows = await database
    .selectFrom("enrollments")
    .select("status")
    .where("user_id", "=", userId)
    .execute();
  assert.deepEqual(rows, [{ status: "active" }, { status: "active" }]);
  await assertStarts(userId, course, ["new direct_purchase"]);
  await assertStarts(userId, linked, ["new linked_course"]);
});

test("two purchases of one course at the same moment, and a repeated payment message: one event", async () => {
  const course = await createCourse(flow, { price: 499 });
  const { client, userId } = await signedUpLearner(flow, "twice");
  const insert = async () => {
    const { insertEnrollment } =
      await import("../../src/modules/commerce/enrollments/enrollment.repository.ts");
    await database.transaction().execute(async (trx) => {
      await insertEnrollment(trx, {
        id: crypto.randomUUID(),
        user_id: userId,
        course_id: course.id,
        status: "active",
        source: "direct_purchase",
      });
      // Both are inside their transaction at once.
      await sql`select pg_sleep(0.3)`.execute(trx);
    });
  };
  await Promise.all([insert(), insert(), insert()]);
  await assertStarts(userId, course, ["new direct_purchase"]);

  const other = await signedUpLearner(flow, "repeated");
  const placed = await order(other.client, {
    itemType: "course",
    courseId: course.id,
  });
  const body = await placed.pay();
  await Promise.all(
    [1, 2, 3].map(() => client.post("/v1/payments/verify", body)),
  );
  await Promise.all(
    [1, 2, 3].map(() => other.client.post("/v1/payments/verify", body)),
  );
  await assertStarts(other.userId, course, ["new direct_purchase"]);
});

test("linked courses synced twice for many learners: one event per real start", async () => {
  const [course, linked] = await Promise.all([
    createCourse(flow, { price: 499 }),
    createCourse(flow, { price: 499 }),
  ]);
  const label = `sync${process.pid}`;
  // More than one round of the sync (1,000 learners).
  await sql`
    insert into users (id, email, username, display_name)
    select gen_random_uuid(), ${label} || n || '@flow.test', ${label} || '_' || n, 'Flow many'
    from generate_series(1, 1200) n
  `.execute(database);
  const many = await database
    .selectFrom("users")
    .select("id")
    .where("username", "like", `${label}\\_%`)
    .execute();
  await sql`
    insert into access_grants (id, user_id, course_id, status, source)
    select gen_random_uuid(), id, ${course.id}::uuid, 'active', 'admin_grant'
    from users where username like ${`${label}\\_%`}
  `.execute(database);
  await link(course, linked);
  const ids = many.map((user) => user.id);
  for (let round = 0; round < 2; round += 1) {
    await database
      .transaction()
      .execute((trx) => syncLinkedCourseAccess(trx, ids));
  }
  const events = await database
    .selectFrom("outgoing_webhook_events")
    .select(["user_id", "facts"])
    .where("course_id", "=", linked.id)
    .execute();
  assert.equal(events.length, 1200);
  assert.equal(new Set(events.map((event) => event.user_id)).size, 1200);
});

test("a link that opens only some sections says which", async () => {
  const [course, linked] = await Promise.all([
    createCourse(flow, { price: 499 }),
    createCourse(flow, { price: 499 }),
  ]);
  const section = await database
    .selectFrom("course_sections")
    .select("id")
    .where("course_id", "=", linked.id)
    .executeTakeFirstOrThrow();
  await link(course, linked);
  await database
    .updateTable("course_links")
    .set({ section_ids: [section.id] })
    .where("course_id", "=", course.id)
    .execute();
  const { userId } = await signedUpLearner(flow, "sections");
  await grant(userId, course);
  const [started] = await starts(userId, linked);
  assert.deepEqual(started!.sectionIds, [section.id]);
});

test("when recording fails the course is still bought and opens", async () => {
  const [course, linked] = await Promise.all([
    createCourse(flow, { price: 499 }),
    createCourse(flow, { price: 499 }),
  ]);
  await link(course, linked);
  const { client, userId } = await signedUpLearner(flow, "saved");
  await whileRecordingFails(database, async () => {
    await buyCourse(client, course);
  });
  const rows = await database
    .selectFrom("enrollments")
    .select("status")
    .where("user_id", "=", userId)
    .execute();
  assert.deepEqual(rows, [{ status: "active" }, { status: "active" }]);
  await assertStarts(userId, course, []);
});
