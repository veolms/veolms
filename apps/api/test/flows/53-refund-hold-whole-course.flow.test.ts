/**
 * A course bought by someone who also gets it, or part of it, through a
 * linked course. While a refund of the purchase waits at the gateway they
 * have what the link gives. When the refund fails they have the purchase
 * back exactly as it was, because they paid for it.
 */
import "./setup/webhooks-env.ts";
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";
import { sql } from "kysely";

import { fakePaymentGateways } from "./setup/fake-payment-gateway.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, type FlowCourse } from "./setup/flow-courses.ts";
import { addEndpoint, clearWebhooks } from "./setup/flow-webhooks.ts";

const { createRefundReconciliationWorker } =
  await import("../../src/modules/commerce/fulfillment/refund-reconciliation.worker.ts");

const { createAccessService } =
  await import("../../src/modules/access/access.service.ts");

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const { database } = flow;
test.after(() => flow.close());

function ok<T>(response: { status: number; body: { data?: T } }): T {
  assert.ok(response.status < 300, JSON.stringify(response.body));
  return response.body.data as T;
}

async function buy(client: FlowClient, ...items: object[]) {
  const started = ok<{
    order: { id: string };
    gateway: { gatewayOrderId: string } | null;
  }>(await client.post("/v1/checkout/orders", { items }));
  assert.ok(started.gateway);
  const { gatewayOrderId } = started.gateway;
  const paid = flow.gateway.pay(gatewayOrderId);
  ok(
    await client.post("/v1/payments/verify", {
      orderId: started.order.id,
      gatewayOrderId,
      ...paid,
    }),
  );
  return { orderId: started.order.id, paymentId: paid.gatewayPaymentId };
}

/** Everything the learner's access to the course is made of. */
async function access(userId: string, course: FlowCourse) {
  const grant = await database
    .selectFrom("access_grants")
    .select(["order_id", "status", "source", "valid_from", "valid_until"])
    .where("user_id", "=", userId)
    .where("course_id", "=", course.id)
    .executeTakeFirstOrThrow();
  const enrollment = await database
    .selectFrom("enrollments")
    .select([
      "order_id",
      "status",
      "source",
      "access_starts_at",
      "access_expires_at",
    ])
    .where("user_id", "=", userId)
    .where("course_id", "=", course.id)
    .executeTakeFirstOrThrow();
  return { grant, enrollment };
}

/** A learner who holds a course that opens `course`: all of it, or a part. */
async function linkedLearner(label: string, opens: "part" | "whole") {
  const [course, parent] = await Promise.all([
    createCourse(flow, { price: 499 }),
    createCourse(flow, { price: 499 }),
  ]);
  const { id: sectionId } = await database
    .selectFrom("course_sections")
    .select("id")
    .where("course_id", "=", course.id)
    .executeTakeFirstOrThrow();
  ok(
    await admin.post(`/v1/courses/${parent.id}/linked-courses`, {
      linkedCourseId: course.id,
    }),
  );
  if (opens === "part") {
    await database
      .updateTable("course_links")
      .set({ section_ids: [sectionId] })
      .where("course_id", "=", parent.id)
      .execute();
  }
  const { client, userId } = await signedUpLearner(flow, label);
  return {
    course,
    parent,
    client,
    userId,
    giveParent: async () =>
      ok(
        await admin.post("/v1/access/grants", { userId, courseId: parent.id }),
      ),
  };
}

const warnings: Record<string, unknown>[] = [];
const logger = {
  info() {},
  warn: (details: Record<string, unknown>) => warnings.push(details),
  error() {},
  debug() {},
  child: () => logger,
} as never;
const reconcile = () =>
  createRefundReconciliationWorker({
    database,
    paymentGateways: fakePaymentGateways(flow.gateway),
    logger,
    staleAfterMinutes: 0,
  }).reconcileStaleRefunds();

/** A refund the gateway accepts and settles later; returns its id there. */
async function startRefund(
  bought: { orderId: string; paymentId: string },
  course?: FlowCourse,
) {
  const item = course
    ? await database
        .selectFrom("order_items")
        .select("id")
        .where("order_id", "=", bought.orderId)
        .where("course_id", "=", course.id)
        .executeTakeFirstOrThrow()
    : undefined;
  flow.gateway.nextRefund("pending");
  ok(
    await admin.post("/v1/refunds", {
      orderId: bought.orderId,
      ...(item ? { orderItemId: item.id } : {}),
      idempotencyKey: crypto.randomUUID(),
    }),
  );
  return flow.gateway.refundsOf(bought.paymentId).at(-1)!.gatewayRefundId;
}
async function fail(refundId: string) {
  flow.gateway.failRefund(refundId);
  await reconcile();
}
async function complete(refundId: string) {
  flow.gateway.settleRefund(refundId);
  await reconcile();
}
const copiesOf = (orderId: string) =>
  database
    .selectFrom("refund_held_access")
    .selectAll()
    .where("order_id", "=", orderId)
    .execute();

const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY);
/** What is bought from now on lasts this many days. */
const lastsDays = (course: FlowCourse, days: number) =>
  database
    .updateTable("course_access_rules")
    .set({ duration_type: "fixed_duration", duration_days: days })
    .where("course_id", "=", course.id)
    .execute();
const give = async (userId: string, course: FlowCourse, validUntil?: Date) =>
  ok(
    await admin.post("/v1/access/grants", {
      userId,
      courseId: course.id,
      ...(validUntil ? { validUntil: validUntil.toISOString() } : {}),
    }),
  );
const accessPath = (userId: string, course: FlowCourse) =>
  `/v1/access/users/${userId}/courses/${course.id}`;
const item = (course: FlowCourse) => ({
  itemType: "course",
  courseId: course.id,
});
async function bundleOf(...courses: FlowCourse[]) {
  const { id } = ok<{ id: string }>(
    await admin.post("/v1/bundles", {
      slug: `held-${crypto.randomUUID().slice(0, 8)}`,
      title: "Held bundle",
      status: "published",
      price: 900,
      courseIds: courses.map((course) => course.id),
    }),
  );
  return { itemType: "bundle", bundleId: id };
}

/** Holds a part of the course, bought all of it, and a refund waits. */
async function waiting(label: string, days?: number) {
  const learner = await linkedLearner(label, "part");
  // Sections held for life would make what is bought last for life too.
  if (days) {
    await give(learner.userId, learner.parent, inDays(3));
    await lastsDays(learner.course, days);
  } else {
    await learner.giveParent();
  }
  const bought = await buy(learner.client, item(learner.course));
  const before = await access(learner.userId, learner.course);
  const refundId = await startRefund(bought);
  const part = await access(learner.userId, learner.course);
  assert.equal(part.grant.source, "linked_course");
  assert.equal((await copiesOf(bought.orderId)).length, 1);
  return { ...learner, ...bought, before, part, refundId };
}

test("a failed refund gives back the whole course to someone who also holds a part", async () => {
  const { course, userId, orderId, before, refundId } =
    await waiting("holdpart");
  await fail(refundId);
  assert.deepEqual(await access(userId, course), before);
  assert.deepEqual(await copiesOf(orderId), []);
});

test("and to someone who also has all of it through a linked course", async () => {
  const { course, client, userId, giveParent } = await linkedLearner(
    "holdwhole",
    "whole",
  );
  // Bought first: a course held whole is not sold again.
  const bought = await buy(client, item(course));
  await giveParent();
  const before = await access(userId, course);
  await fail(await startRefund(bought));
  assert.deepEqual(await access(userId, course), before);
});

test("the same for a bundle, and for one item of an order", async () => {
  const one = await linkedLearner("holdbundle", "part");
  await one.giveParent();
  const other = await createCourse(flow, { price: 499 });
  const bundle = await buy(one.client, await bundleOf(one.course, other));
  const both = async () => [
    await access(one.userId, one.course),
    await access(one.userId, other),
  ];
  const before = await both();
  assert.equal(before[0]!.enrollment.source, "bundle_purchase");
  await fail(await startRefund(bundle));
  assert.deepEqual(await both(), before);

  const two = await linkedLearner("holditem", "part");
  await two.giveParent();
  const order = await buy(two.client, item(two.course), item(other));
  const whole = await access(two.userId, two.course);
  const untouched = await access(two.userId, other);
  const refundId = await startRefund(order, two.course);
  assert.equal(
    (await access(two.userId, two.course)).grant.source,
    "linked_course",
  );
  assert.deepEqual(await access(two.userId, other), untouched);
  await fail(refundId);
  assert.deepEqual(await access(two.userId, two.course), whole);
});

test("a refund that completes leaves the part and no copy", async () => {
  const { course, userId, orderId, part, refundId } = await waiting("holddone");
  await complete(refundId);
  assert.deepEqual(await access(userId, course), part);
  assert.deepEqual(await copiesOf(orderId), []);
  // The gateway says failed after all: nothing comes back.
  await fail(refundId);
  assert.deepEqual(await access(userId, course), part);
});

test("two workers at once, and an old answer after a new refund started, change nothing", async () => {
  const held = await waiting("holdtwice");
  const { course, userId, orderId, before } = held;
  flow.gateway.failRefund(held.refundId);
  const results = await Promise.all([reconcile(), reconcile(), reconcile()]);
  assert.equal(
    results.reduce((sum, result) => sum + result.resolved, 0),
    1,
  );
  assert.deepEqual(await access(userId, course), before);

  // A slow worker asked about the second refund; before it writes, that one
  // is settled and a third is started.
  const second = await startRefund(held);
  flow.gateway.failRefund(second);
  const ask = flow.gateway.fetchRefund.bind(flow.gateway);
  let third = "";
  flow.gateway.fetchRefund = async (id) => {
    const answer = await ask(id);
    if (id === second && !third) {
      third = "starting";
      await reconcile();
      assert.deepEqual(await access(userId, course), before);
      third = await startRefund(held);
    }
    return answer;
  };
  await reconcile();
  flow.gateway.fetchRefund = ask;
  assert.equal((await access(userId, course)).grant.source, "linked_course");
  assert.equal((await copiesOf(orderId)).length, 1);
  await fail(third);
  assert.deepEqual(await access(userId, course), before);
});

test("two refunds of one order: each gives back its own, and the first copy stays", async () => {
  const one = await linkedLearner("holdtwo", "part");
  await one.giveParent();
  const other = await createCourse(flow, { price: 499 });
  const order = await buy(one.client, item(one.course), item(other));
  const course = () => access(one.userId, one.course);
  const second = () => access(one.userId, other);
  const before = { course: await course(), second: await second() };

  const first = await startRefund(order, one.course);
  // The rest of the order: together they take back all of it.
  const rest = await startRefund(order, other);
  assert.equal((await copiesOf(order.orderId)).length, 2);
  await fail(rest);
  assert.deepEqual(await second(), before.second);
  assert.equal((await course()).grant.source, "linked_course");
  await fail(first);
  assert.deepEqual(await course(), before.course);
  assert.deepEqual(await copiesOf(order.orderId), []);

  // One completes and the other fails.
  const again = await startRefund(order, one.course);
  await complete(again);
  const part = await course();
  assert.equal(part.grant.source, "linked_course");
  await fail(await startRefund(order, other));
  assert.deepEqual(await second(), before.second);
  assert.deepEqual(await course(), part);
});

test("two refunds wait, one completes and the other fails: only the first takes its course", async () => {
  const { client, userId } = await signedUpLearner(flow, "holdmixed");
  const one = await createCourse(flow, { price: 499 });
  const two = await createCourse(flow, { price: 499 });
  const order = await buy(client, item(one), item(two));
  const before = await access(userId, two);
  const status = async () =>
    (
      await database
        .selectFrom("orders")
        .select("status")
        .where("id", "=", order.orderId)
        .executeTakeFirstOrThrow()
    ).status;
  const first = await startRefund(order, one);
  const second = await startRefund(order, two);
  await complete(first);
  assert.equal((await access(userId, one)).grant.status, "revoked");
  assert.equal((await access(userId, two)).grant.status, "suspended");
  await fail(second);
  assert.deepEqual(await access(userId, two), before);
  assert.equal((await access(userId, one)).grant.status, "revoked");
  assert.equal(await status(), "partially_refunded");

  // And when the other one completes too, all of it is gone.
  await complete(await startRefund(order, two));
  assert.equal((await access(userId, two)).grant.status, "revoked");
  assert.equal(await status(), "refunded");
  assert.deepEqual(await copiesOf(order.orderId), []);
});

for (const act of ["remove", "give"] as const) {
  test(`staff ${act} access in the moment the refund starts: what they did stands`, async () => {
    const staff = createAccessService();
    const course = await createCourse(flow, { price: 499 });
    await lastsDays(course, 30);
    const { client, userId } = await signedUpLearner(flow, `heldrace${act}`);
    const bought = await buy(client, item(course));
    const until = inDays(90);
    let starting: Promise<string> | undefined;
    await database.transaction().execute(async (trx) => {
      if (act === "remove") {
        await staff.revokeCourseAccess(trx, userId, course.id);
      } else {
        await staff.grantManualAccess(trx, {
          userId,
          courseId: course.id,
          validUntil: until,
        });
      }
      starting = startRefund(bought);
      // Until the hold waits for what staff have not saved yet.
      for (let tries = 0; tries < 100; tries++) {
        const { rows } = await sql`
          select 1 from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
        `.execute(database);
        if (rows.length > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.fail("The hold did not wait for the staff's change");
    });
    await fail(await starting!);
    const { grant } = await access(userId, course);
    if (act === "remove") {
      assert.equal(grant.status, "revoked");
    } else {
      assert.equal(grant.status, "active");
      assert.deepEqual(grant.valid_until, until);
    }
  });
}

test("staff gave the course while the refund waited: the longer end counts", async () => {
  for (const [label, days] of [
    ["giftlong", 90],
    ["giftshort", 5],
  ] as const) {
    const held = await waiting(label, 30);
    assert.ok(held.before.grant.valid_until);
    const until = inDays(days);
    await give(held.userId, held.course, until);
    await fail(held.refundId);
    const after = await access(held.userId, held.course);
    const end = days === 90 ? until : held.before.grant.valid_until;
    assert.deepEqual(after, {
      grant: { ...held.before.grant, valid_until: end },
      enrollment: { ...held.before.enrollment, access_expires_at: end },
    });
  }
});

test("staff extended the access while the refund waited: the longer end counts", async () => {
  const learner = await linkedLearner("holdextend", "part");
  await give(learner.userId, learner.parent, inDays(20));
  await lastsDays(learner.course, 30);
  const bought = await buy(learner.client, item(learner.course));
  const before = await access(learner.userId, learner.course);
  const refundId = await startRefund(bought);
  const extended = ok<{ validUntil: string }>(
    await admin.post(`${accessPath(learner.userId, learner.course)}/validity`, {
      kind: "extend",
      amount: 6,
      unit: "months",
    }),
  );
  await fail(refundId);
  const after = await access(learner.userId, learner.course);
  assert.equal(after.grant.order_id, bought.orderId);
  assert.equal(after.grant.source, "purchase");
  assert.deepEqual(after.grant.valid_from, before.grant.valid_from);
  assert.equal(
    after.grant.valid_until?.getTime(),
    new Date(extended.validUntil).getTime(),
  );
  assert.deepEqual(after.enrollment.access_expires_at, after.grant.valid_until);
});

test("another paid order covers the course: the better of the two stays", async () => {
  const course = await createCourse(flow, { price: 499 });
  await lastsDays(course, 10);
  const { client, userId } = await signedUpLearner(flow, "heldorders");
  const short = await buy(client, item(course));
  const refundOfShort = await startRefund(short);

  // Bought again while the refund waits, for longer.
  await lastsDays(course, 90);
  const long = await buy(client, item(course));
  const better = await access(userId, course);
  assert.equal(better.grant.order_id, long.orderId);
  await fail(refundOfShort);
  assert.deepEqual(await access(userId, course), better);

  // Now the longer one waits: the shorter order covers the course meanwhile.
  await lastsDays(course, 10);
  const refundOfLong = await startRefund(long);
  const between = await access(userId, course);
  assert.equal(between.grant.order_id, short.orderId);
  assert.ok(between.grant.valid_until! < better.grant.valid_until!);
  await fail(refundOfLong);
  assert.deepEqual(await access(userId, course), better);
});

test("staff took the course away while the refund waited: it stays away, unless they restore it", async () => {
  const held = await waiting("heldtaken");
  ok(await admin.delete(accessPath(held.userId, held.course)));
  await fail(held.refundId);
  assert.equal(
    (await access(held.userId, held.course)).grant.status,
    "revoked",
  );
  assert.deepEqual(await copiesOf(held.orderId), []);

  const restored = await waiting("heldrestored");
  const path = accessPath(restored.userId, restored.course);
  ok(await admin.delete(path));
  ok(await admin.post(`${path}/restore`));
  await fail(restored.refundId);
  assert.deepEqual(
    await access(restored.userId, restored.course),
    restored.before,
  );
});

test("the sections ended while the refund waited: the whole course comes back", async () => {
  const held = await waiting("heldpartgone");
  ok(await admin.delete(accessPath(held.userId, held.parent)));
  assert.equal(
    (await access(held.userId, held.course)).grant.status,
    "expired",
  );
  await fail(held.refundId);
  assert.deepEqual(await access(held.userId, held.course), held.before);
});

test("access that would have ended while the refund waited does not come back", async () => {
  const past = new Date(Date.now() - 60_000);
  const end = async (orderId: string) => {
    await database
      .updateTable("refund_held_access")
      .set({ valid_until: past, access_expires_at: past })
      .where("order_id", "=", orderId)
      .execute();
    await database
      .updateTable("access_grants")
      .set({ valid_until: past })
      .where("order_id", "=", orderId)
      .execute();
  };
  const held = await waiting("heldended", 30);
  await end(held.orderId);
  await fail(held.refundId);
  assert.deepEqual(await access(held.userId, held.course), held.part);

  const course = await createCourse(flow, { price: 499 });
  await lastsDays(course, 30);
  const { client, userId } = await signedUpLearner(flow, "heldendedalone");
  const bought = await buy(client, item(course));
  const refundId = await startRefund(bought);
  await end(bought.orderId);
  await fail(refundId);
  const after = await access(userId, course);
  assert.equal(after.grant.status, "expired");
  assert.equal(after.enrollment.status, "expired");
});

test("linked courses follow what was given back, and no webhook event is sent", async () => {
  await clearWebhooks(database);
  await addEndpoint(database, { eventTypes: ["enrollment.created"] });
  const { course, parent, client, userId } = await linkedLearner(
    "heldlinked",
    "whole",
  );
  const bought = await buy(client, item(parent));
  const events = async () =>
    (
      await database
        .selectFrom("outgoing_webhook_events")
        .select("id")
        .where("user_id", "=", userId)
        .execute()
    ).length;
  assert.equal((await access(userId, course)).grant.status, "active");
  const sent = await events();
  assert.equal(sent, 2);
  const refundId = await startRefund(bought);
  assert.equal((await access(userId, course)).grant.status, "expired");
  await fail(refundId);
  assert.equal((await access(userId, course)).grant.status, "active");
  assert.equal(await events(), sent);

  const held = await waiting("heldsilent");
  const count = () =>
    database
      .selectFrom("outgoing_webhook_events")
      .select("id")
      .where("user_id", "=", held.userId)
      .execute();
  const already = await count();
  await fail(held.refundId);
  assert.deepEqual(await count(), already);
  await clearWebhooks(database);
});

test("giving back and the refund's result are saved together or not at all", async () => {
  const held = await waiting("heldatomic");
  const refund = () =>
    database
      .selectFrom("refunds")
      .select("status")
      .where("order_id", "=", held.orderId)
      .executeTakeFirstOrThrow();
  await sql`
    create or replace function flow_refuse_enrollment() returns trigger
    language plpgsql as $$ begin raise exception 'flow: not today'; end $$
  `.execute(database);
  await sql`
    create or replace trigger flow_refuse before update on enrollments
      for each statement execute function flow_refuse_enrollment()
  `.execute(database);
  try {
    flow.gateway.failRefund(held.refundId);
    assert.equal((await reconcile()).resolved, 0);
  } finally {
    await sql`drop trigger flow_refuse on enrollments`.execute(database);
  }
  assert.equal((await refund()).status, "pending");
  assert.equal((await copiesOf(held.orderId)).length, 1);
  assert.deepEqual(await access(held.userId, held.course), held.part);
  await reconcile();
  assert.equal((await refund()).status, "failed");
  assert.deepEqual(await access(held.userId, held.course), held.before);
});

test("a refund that waited before copies were kept: as before, and logged with ids only", async () => {
  const held = await waiting("heldnocopy");
  await database
    .deleteFrom("refund_held_access")
    .where("order_id", "=", held.orderId)
    .execute();
  warnings.length = 0;
  await fail(held.refundId);
  assert.deepEqual(await access(held.userId, held.course), held.part);
  const said = warnings.find((details) => "courseIds" in details)!;
  assert.deepEqual(Object.keys(said).sort(), [
    "courseIds",
    "orderId",
    "refundId",
  ]);
  assert.equal(said.orderId, held.orderId);
  assert.deepEqual(said.courseIds, [held.course.id]);

  const course = await createCourse(flow, { price: 499 });
  const { client, userId } = await signedUpLearner(flow, "heldnocopyalone");
  const bought = await buy(client, item(course));
  const before = await access(userId, course);
  const refundId = await startRefund(bought);
  await database
    .deleteFrom("refund_held_access")
    .where("order_id", "=", bought.orderId)
    .execute();
  warnings.length = 0;
  await fail(refundId);
  assert.deepEqual(await access(userId, course), before);
  assert.ok(warnings.some((details) => details.orderId === bought.orderId));

  // With a copy there is nothing to check.
  warnings.length = 0;
  await fail(await startRefund(bought));
  assert.ok(!warnings.some((details) => "courseIds" in details));
});

test("a deleted student or course takes its copy along", async () => {
  const { orderId, refundId } = await waiting("heldowner");
  for (const deleted of ["users", "courses"] as const) {
    const course = await createCourse(flow, { price: 499 });
    const { userId } = await signedUpLearner(flow, `held${deleted}`);
    await database
      .insertInto("refund_held_access")
      .values({
        order_id: orderId,
        course_id: course.id,
        user_id: userId,
        source: "purchase",
        valid_from: new Date(),
      })
      .execute();
    assert.equal((await copiesOf(orderId)).length, 2);
    await database
      .deleteFrom(deleted)
      .where("id", "=", deleted === "users" ? userId : course.id)
      .execute();
    assert.equal((await copiesOf(orderId)).length, 1);
  }
  await complete(refundId);
});
