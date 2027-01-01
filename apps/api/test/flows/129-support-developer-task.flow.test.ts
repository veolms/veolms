/**
 * The team makes a developer task from a support ticket with one press.
 * Each shows the other, only to who may open it. When the task is done, who
 * has the ticket hears it; the learner is not written to and the ticket
 * stays as it is.
 */
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import type {
  SupportTicketDetail,
  TaskDetailResponse,
} from "@veolms/contracts";
import { grantPlatformRole } from "@veolms/database";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { ok } from "./setup/flow-veo-agent.ts";

const flow = await startFlowApp();
test.after(() => flow.close());
const admin = await signedInAdmin(flow);
/** Answers tickets; has no part in developers' tasks. */
const helper = await signedUpLearner(flow, "dt_helper");
const colleague = await signedUpLearner(flow, "dt_colleague");
/** Has the bugs. */
const developer = await signedUpLearner(flow, "dt_developer");
/** On the team, with no part in support. */
const outsider = await signedUpLearner(flow, "dt_outsider");
const learner = await signedUpLearner(flow, "dt_learner");

const roleId = crypto.randomUUID();
await flow.database
  .insertInto("roles")
  .values({ id: roleId, name: `support_${Date.now()}` })
  .execute();
for (const key of ["support.read", "support.manage"]) {
  const permission = await flow.database
    .selectFrom("permissions")
    .select("id")
    .where("permission_key", "=", key)
    .executeTakeFirstOrThrow();
  await flow.database
    .insertInto("role_permissions")
    .values({ role_id: roleId, permission_id: permission.id, effect: "allow" })
    .execute();
}
await flow.database
  .insertInto("user_roles")
  .values(
    [helper, colleague, developer].map(({ userId }) => ({
      user_id: userId,
      role_id: roleId,
    })),
  )
  .execute();
await grantPlatformRole(flow.database, {
  userId: outsider.userId,
  roleId: SYSTEM_ROLES.instructor.id,
});
await flow.database.deleteFrom("support_routes").execute();
for (const [category, owner] of [
  ["bug", developer],
  ["video", helper],
] as const) {
  ok(
    await admin.put(`/v1/support/admin/routes/${category}`, {
      userIds: [owner.userId],
    }),
  );
}

const WORDS = "Lesson 3 is black, my number is 9876543210, I am Kavya";
async function newTicket(category = "video") {
  return ok<{ id: string; number: number }>(
    await learner.client.post("/v1/support/tickets", {
      kind: "problem",
      category,
      content: `${WORDS} (${crypto.randomUUID()})`,
    }),
    201,
  );
}
const press = async (client: FlowClient, ticketId: string) =>
  await client.post<SupportTicketDetail>(
    `/v1/support/tickets/${ticketId}/developer-task`,
    {},
  );
const make = async (client: FlowClient, ticketId: string) => {
  const task = ok(await press(client, ticketId)).staff!.developerTask!;
  return { ...task, id: task.path!.split("/").at(-1)! };
};
const asStaff = async (client: FlowClient, ticketId: string) =>
  ok(
    await client.get<SupportTicketDetail>(
      `/v1/support/tickets/${ticketId}?as=staff`,
    ),
  );
const taskOf = async (client: FlowClient, id: string) =>
  ok(await client.get<TaskDetailResponse>(`/v1/tasks/${id}`));
const finish = async (client: FlowClient, id: string, status = "done") =>
  ok(await client.patch(`/v1/tasks/${id}`, { status }));
/** Who heard of it, by the kind of note. */
async function told(type: string, words: string) {
  const events = await flow.database
    .selectFrom("outbox_events")
    .select("payload")
    .where("event_type", "=", type)
    .execute();
  return events
    .map(({ payload }) => payload as Record<string, unknown>)
    .filter((payload) => JSON.stringify(payload).includes(words))
    .map((payload) => payload.recipientUserId);
}

test("one press makes the task, routed to the owner of bugs, with no private words", async () => {
  const ticket = await newTicket();
  assert.equal(
    (await asStaff(helper.client, ticket.id)).staff!.developerTask,
    null,
  );
  for (const { client } of [learner, outsider]) {
    assert.equal((await press(client, ticket.id)).status, 403);
  }
  const task = await make(helper.client, ticket.id);
  assert.equal(task.status, "todo");

  const { task: made, description } = await taskOf(developer.client, task.id);
  assert.equal(made.assignee?.id, developer.userId);
  assert.equal(made.createdBy?.id, helper.userId);
  assert.equal(made.category, "bug");
  assert.equal(made.title, `Support ticket #${ticket.number}`);
  assert.doesNotMatch(`${made.title} ${description}`, /black|98765|Kavya/);

  // Again, and by two at once: the same one.
  assert.equal((await make(helper.client, ticket.id)).id, task.id);
  const both = await newTicket();
  const [one, two] = await Promise.all([
    press(helper.client, both.id),
    press(admin, both.id),
  ]);
  assert.equal(ok(one).staff!.developerTask!.status, "todo");
  assert.equal(ok(two).staff!.developerTask!.status, "todo");
  const tasks = await flow.database
    .selectFrom("tasks")
    .select("id")
    .where("title", "=", `Support ticket #${both.number}`)
    .execute();
  assert.equal(tasks.length, 1);
  const { events } = (await asStaff(helper.client, ticket.id)).staff!;
  assert.equal(
    events.filter(({ type }) => type === "developer_task_made").length,
    1,
  );
});

test("each side shows the other only to who may open it", async () => {
  const ticket = await newTicket();
  const task = await make(helper.client, ticket.id);
  // A colleague in support has no part in the task, but sees there is one.
  assert.deepEqual(
    (await asStaff(colleague.client, ticket.id)).staff!.developerTask,
    { status: "todo", title: null, path: null },
  );
  const own = ok(
    await learner.client.get<SupportTicketDetail>(
      `/v1/support/tickets/${ticket.id}`,
    ),
  );
  assert.equal(own.staff, null);

  assert.deepEqual((await taskOf(developer.client, task.id)).supportTicket, {
    number: ticket.number,
    path: `/support-inbox?ticket=${ticket.id}`,
  });
  ok(
    await developer.client.post(`/v1/tasks/${task.id}/forward`, {
      assigneeId: outsider.userId,
    }),
  );
  const forOutsider = await taskOf(outsider.client, task.id);
  assert.equal(forOutsider.supportTicket, undefined);
});

test("when it is done the ticket's owner hears it once, the learner nothing", async () => {
  const ticket = await newTicket();
  const task = await make(helper.client, ticket.id);
  const before = await asStaff(helper.client, ticket.id);
  await finish(developer.client, task.id);
  const name = `ticket=${ticket.id}`;
  assert.deepEqual(await told("support.task_done", name), [helper.userId]);
  // The helper made the task too: one note is enough.
  assert.deepEqual(await told("task.done", `"/tasks/${task.id}"`), []);

  const after = await asStaff(helper.client, ticket.id);
  assert.equal(after.status, before.status);
  assert.equal(after.messages.length, before.messages.length);
  assert.equal(after.staff!.developerTask!.status, "done");

  // Opened again and done again is news again.
  await finish(developer.client, task.id, "todo");
  await finish(developer.client, task.id);
  assert.equal((await told("support.task_done", name)).length, 2);
});

test("a ticket nobody has: the admins hear it", async () => {
  const ticket = await newTicket("payment");
  const task = await make(helper.client, ticket.id);
  assert.equal((await asStaff(helper.client, ticket.id)).staff!.assignee, null);
  await finish(developer.client, task.id);
  const heard = await told("support.task_done", `ticket=${ticket.id}`);
  assert.ok(heard.length > 0);
  assert.ok(!heard.includes(helper.userId));
  // Who made the task still hears that it is done.
  assert.deepEqual(await told("task.done", `"/tasks/${task.id}"`), [
    helper.userId,
  ]);
});

test("a deleted task leaves the ticket free for another", async () => {
  const ticket = await newTicket();
  const task = await make(helper.client, ticket.id);
  const gone = await helper.client.delete(`/v1/tasks/${task.id}`);
  assert.ok([200, 204].includes(gone.status), String(gone.status));
  assert.equal(
    (await asStaff(helper.client, ticket.id)).staff!.developerTask,
    null,
  );
  assert.notEqual((await make(helper.client, ticket.id)).id, task.id);
});
