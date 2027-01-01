/**
 * A course group's members are the people enrolled in the course, from the
 * moment they enroll: bought, given by an admin, joined for free, or
 * enrolled before the group was turned on. Before, a learner became a
 * member only when they first opened chat, so groups showed far fewer
 * members than enrollments and learners who never opened chat got no
 * notifications from their course group.
 *
 * A refund takes the learner out of the members; buying again brings them
 * back, once.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";

import {
  addMissingCourseMembers,
  listCourseMembersGaps,
} from "../../src/modules/chat/shared/course-members-backfill.ts";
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

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

function ok<T>(
  response: { status: number; body: { data?: T; error?: unknown } },
  status = 200,
): T {
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  return response.body.data as T;
}

/** "Buy now" and pay, as `03-buying-a-course` does. */
async function buy(client: FlowClient, course: FlowCourse) {
  const started = ok<{
    order: { id: string };
    gateway: { gatewayOrderId: string } | null;
  }>(
    await client.post("/v1/checkout/orders", {
      items: [{ itemType: "course", courseId: course.id }],
    }),
  );
  assert.ok(started.gateway);
  ok(
    await client.post("/v1/payments/verify", {
      orderId: started.order.id,
      gatewayOrderId: started.gateway.gatewayOrderId,
      ...flow.gateway.pay(started.gateway.gatewayOrderId),
    }),
  );
  return started.order.id;
}

async function groupOf(course: FlowCourse) {
  return ok<{ room: { id: string } }>(
    await admin.post(`/v1/chat/courses/${course.id}/room`),
  ).room.id;
}

/** The group's members as staff see them in group info. */
async function memberIds(roomId: string) {
  return ok<{ members: Array<{ id: string }> }>(
    await admin.get(`/v1/chat/rooms/${roomId}/members?limit=100`),
  ).members.map((member) => member.id);
}

async function memberRows(roomId: string, userId: string) {
  return flow.database
    .selectFrom("chat_members")
    .select(["state", "room_role", "last_read_seq"])
    .where("room_id", "=", roomId)
    .where("user_id", "=", userId)
    .execute();
}

await test("buying a course makes the learner a member of its group at once", async () => {
  const course = await createCourse(flow, { price: 999 });
  const roomId = await groupOf(course);
  // Messages from before they joined are not unread for them.
  ok(
    await admin.post(`/v1/chat/rooms/${roomId}/messages`, {
      clientId: crypto.randomUUID(),
      body: "Welcome, everyone",
    }),
    201,
  );
  const { client, userId } = await signedUpLearner(flow, "groupbuyer");
  await buy(client, course);

  // The learner has not opened chat: they are a member all the same.
  assert.ok((await memberIds(roomId)).includes(userId));
  const [row] = await memberRows(roomId, userId);
  assert.equal(row?.state, "active");
  assert.equal(Number(row?.last_read_seq), 1);
});

await test("learners enrolled before the group was turned on are its members", async () => {
  const course = await createCourse(flow, { price: 999 });
  const early = await signedUpLearner(flow, "earlybuyer");
  await buy(early.client, course);

  const roomId = await groupOf(course);
  assert.ok((await memberIds(roomId)).includes(early.userId));
});

await test("access given by an admin and free enrollment add the learner too", async () => {
  const paid = await createCourse(flow, { price: 999 });
  const paidRoom = await groupOf(paid);
  const given = await signedUpLearner(flow, "givenaccess");
  ok(
    await admin.post("/v1/access/grants", {
      userId: given.userId,
      courseId: paid.id,
    }),
    201,
  );
  assert.ok((await memberIds(paidRoom)).includes(given.userId));

  const free = await createCourse(flow, { pricing: "free" });
  const freeRoom = await groupOf(free);
  const joiner = await signedUpLearner(flow, "freejoiner");
  const joined = await enrollForFree(joiner.client, free);
  assert.ok(joined.status < 300, JSON.stringify(joined.body));
  assert.ok((await memberIds(freeRoom)).includes(joiner.userId));
});

await test("a refund takes the learner out of the group; buying again brings them back once", async () => {
  const course = await createCourse(flow, { price: 999 });
  const roomId = await groupOf(course);
  const { client, userId } = await signedUpLearner(flow, "refundedmember");
  const order = await buy(client, course);
  assert.equal((await memberRows(roomId, userId)).length, 1);

  ok(await admin.post("/v1/refunds", { orderId: order }));
  clearAllCaches();
  assert.ok(!(await memberIds(roomId)).includes(userId));

  await buy(client, course);
  assert.ok((await memberIds(roomId)).includes(userId));
  // Opening chat afterwards does not add a second row.
  ok(await client.get("/v1/chat/rooms"));
  assert.equal((await memberRows(roomId, userId)).length, 1);
});

await test("the backfill adds learners missing from older groups, once", async () => {
  const course = await createCourse(flow, { price: 999 });
  const roomId = await groupOf(course);
  const { client, userId } = await signedUpLearner(flow, "backfilled");
  await buy(client, course);
  // A group from before members followed access: the learner has no row.
  await flow.database
    .deleteFrom("chat_members")
    .where("room_id", "=", roomId)
    .where("user_id", "=", userId)
    .execute();

  const before = (await listCourseMembersGaps(flow.database)).find(
    (gap) => gap.roomId === roomId,
  );
  assert.deepEqual(
    { enrolled: before?.enrolled, toAdd: before?.toAdd },
    { enrolled: 1, toAdd: 1 },
  );

  const added = await addMissingCourseMembers(flow.database);
  assert.equal(added.get(roomId), 1);
  assert.ok((await memberIds(roomId)).includes(userId));

  // A second run adds nothing.
  assert.equal(
    (await addMissingCourseMembers(flow.database)).get(roomId),
    undefined,
  );
  const after = (await listCourseMembersGaps(flow.database)).find(
    (gap) => gap.roomId === roomId,
  );
  assert.equal(after?.toAdd, 0);
});

await flow.close();
