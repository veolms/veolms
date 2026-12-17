/**
 * Chat tasks: in a private group where everyone is chat staff, a message is
 * made a task, listed, finished, re-opened and removed; the chat shows its
 * open count; a learner among the members, or someone outside the chat,
 * gets nothing; a deleted message drops out; the 10:00 reminder goes to the
 * right people, once a day.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createChatTaskReminders } from "../../src/modules/chat/task-items/tasks.reminder.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const staff = await signedUpLearner(flow, "tasksstaff");
const learner = await signedUpLearner(flow, "taskslearner");
const outsider = await signedUpLearner(flow, "tasksoutsider");

// Teaching a course makes a person chat staff.
const course = await createCourse(flow, {
  title: "Tasks Staff Course",
  pricing: "free",
});
await flow.database
  .updateTable("courses")
  .set({ creator_id: staff.userId })
  .where("id", "=", course.id)
  .execute();

interface Task {
  seq: number;
  body: string;
  task?: {
    status: string;
    title: string;
    assignee: { id: string } | null;
  } | null;
}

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

async function team(title: string, memberIds: string[]) {
  return ok<{ room: { id: string } }>(
    await admin.post("/v1/chat/team-rooms", { title, memberIds }),
    201,
  ).room.id;
}

async function say(client: FlowClient, roomId: string, body: string) {
  return ok<{ message: Task }>(
    await client.post(`/v1/chat/rooms/${roomId}/messages`, {
      clientId: crypto.randomUUID(),
      body,
    }),
    201,
  ).message;
}

const tasksUrl = (roomId: string, status = "todo") =>
  `/v1/chat/rooms/${roomId}/tasks?status=${status}`;
const taskUrl = (roomId: string, seq: number) =>
  `/v1/chat/rooms/${roomId}/messages/${seq}/task`;

async function listed(client: FlowClient, roomId: string, status = "todo") {
  return ok<{ messages: Task[]; nextCursor: number | null }>(
    await client.get(tasksUrl(roomId, status)),
  );
}

async function openCount(client: FlowClient, roomId: string) {
  const rooms = ok<{ rooms: Array<{ id: string; openTaskCount?: number }> }>(
    await client.get("/v1/chat/rooms"),
  ).rooms;
  return rooms.find((room) => room.id === roomId)?.openTaskCount ?? 0;
}

const adminId = (await admin.whoAmI())!;

const room = await team("Tasks: Anurag to Bhupesh", [staff.userId]);

await test("make a task, list it, finish it, open it again, remove it", async () => {
  const first = await say(admin, room, "Record the intro video");
  const second = await say(admin, room, "Fix the typo on page 3");

  const made = ok<{ message: Task }>(await admin.put(taskUrl(room, first.seq)));
  assert.equal(made.message.task?.status, "todo");
  assert.equal(made.message.task?.title, "Record the intro video");
  // Made in a 2-person chat: it goes to the other person.
  assert.equal(made.message.task?.assignee?.id, staff.userId);
  // Idempotent.
  ok(await admin.put(taskUrl(room, first.seq)));
  ok(await staff.client.put(taskUrl(room, second.seq)));

  assert.deepEqual(
    (await listed(staff.client, room)).messages.map((m) => m.seq),
    [second.seq, first.seq],
    "newest first, for either person",
  );
  assert.equal(await openCount(admin, room), 2);
  assert.equal(await openCount(staff.client, room), 2);
  const detail = ok<{ room: { tasksEnabled?: boolean } }>(
    await admin.get(`/v1/chat/rooms/${room}`),
  );
  assert.equal(detail.room.tasksEnabled, true);

  // The chip is on the message itself.
  const page = ok<{ messages: Task[] }>(
    await staff.client.get(`/v1/chat/rooms/${room}/messages`),
  ).messages;
  assert.equal(page.find((m) => m.seq === first.seq)?.task?.status, "todo");

  // Either person finishes it.
  const done = ok<{ message: Task }>(
    await staff.client.patch(taskUrl(room, first.seq), { status: "done" }),
  );
  assert.equal(done.message.task?.status, "done");
  assert.equal((await listed(admin, room)).messages.length, 1);
  assert.deepEqual(
    (await listed(admin, room, "done")).messages.map((m) => m.seq),
    [first.seq],
  );
  assert.equal(await openCount(admin, room), 1);

  ok(await admin.patch(taskUrl(room, first.seq), { status: "todo" }));
  assert.equal(await openCount(admin, room), 2);

  ok(await admin.delete(taskUrl(room, first.seq)));
  assert.deepEqual(
    (await listed(admin, room)).messages.map((m) => m.seq),
    [second.seq],
  );
  const plain = ok<{ messages: Task[] }>(
    await admin.get(`/v1/chat/rooms/${room}/messages`),
  ).messages.find((m) => m.seq === first.seq);
  assert.equal(plain?.task ?? null, null);

  // Finishing something that is not a task, or an unknown message.
  assert.equal(
    (await admin.patch(taskUrl(room, first.seq), { status: "done" })).status,
    404,
  );
  assert.equal((await admin.put(taskUrl(room, 9999))).status, 404);
});

await test("the list pages by cursor and never repeats a task", async () => {
  const many = await team("Tasks: many", [staff.userId]);
  // Written straight into the tables: sending 35 messages would meet the
  // send limit, and this test is about the list.
  const seqs = Array.from({ length: 35 }, (_, i) => i + 1);
  await flow.database
    .insertInto("chat_messages")
    .values(
      seqs.map((seq) => ({
        room_id: many,
        seq,
        id: crypto.randomUUID(),
        version_seq: seq,
        sender_id: adminId,
        body: `Task ${seq}`,
      })),
    )
    .execute();
  await flow.database
    .insertInto("chat_tasks")
    .values(
      seqs.map((seq) => ({
        room_id: many,
        message_seq: seq,
        created_by: adminId,
        title: `Task ${seq}`,
      })),
    )
    .execute();
  const one = await listed(admin, many);
  assert.equal(one.messages.length, 30);
  assert.ok(one.nextCursor);
  const two = await admin.get<{ messages: Task[]; nextCursor: number | null }>(
    `${tasksUrl(many)}&cursor=${one.nextCursor}`,
  );
  const rest = ok<{ messages: Task[]; nextCursor: number | null }>(two);
  assert.equal(rest.messages.length, 5);
  assert.equal(rest.nextCursor, null);
  assert.deepEqual(
    [...one.messages, ...rest.messages].map((m) => m.seq),
    [...seqs].reverse(),
  );
});

await test("a learner among the members, or a stranger, gets nothing", async () => {
  const mixed = await team("Tasks: with a learner", [
    staff.userId,
    learner.userId,
  ]);
  const message = await say(admin, mixed, "Not a task room");
  assert.equal((await admin.put(taskUrl(mixed, message.seq))).status, 403);
  assert.equal((await admin.get(tasksUrl(mixed))).status, 403);
  assert.equal((await learner.client.get(tasksUrl(mixed))).status, 403);
  const detail = ok<{ room: { tasksEnabled?: boolean } }>(
    await admin.get(`/v1/chat/rooms/${mixed}`),
  );
  assert.equal(detail.room.tasksEnabled, false);

  // Not in the chat: refused, and the task room's tasks stay private.
  assert.equal((await outsider.client.get(tasksUrl(room))).status, 403);
  assert.equal((await outsider.client.put(taskUrl(room, 1))).status, 403);
  // A learner joining the task room later switches the feature off there.
  ok(
    await admin.post(`/v1/chat/rooms/${room}/members`, {
      userIds: [learner.userId],
    }),
  );
  assert.equal((await admin.get(tasksUrl(room))).status, 403);
  assert.equal(await openCount(admin, room), 0);
  ok(await admin.delete(`/v1/chat/rooms/${room}/members/${learner.userId}`));
  assert.equal((await admin.get(tasksUrl(room))).status, 200);
});

await test("a team member with any team role (a TA) keeps tasks on", async () => {
  // Not chat staff (no chat.moderate, creates no course), but on the team.
  const ta = await signedUpLearner(flow, "tasksta");
  await flow.database
    .insertInto("user_roles")
    .values((eb) => ({
      user_id: ta.userId,
      role_id: eb
        .selectFrom("roles")
        .select("id")
        .where("name", "=", "teaching_assistant"),
    }))
    .execute();
  const withTa = await team("Tasks: with a TA", [staff.userId, ta.userId]);
  const message = await say(admin, withTa, "A task for the TA");
  ok(await admin.put(taskUrl(withTa, message.seq)));
  assert.equal((await ta.client.get(tasksUrl(withTa))).status, 200);
  // Leave no open task behind: the reminder test counts them all.
  ok(await admin.delete(taskUrl(withTa, message.seq)));
});

await test("a deleted message drops out of the list and the count", async () => {
  const before = await openCount(admin, room);
  const doomed = await say(admin, room, "Delete me after tasking");
  ok(await admin.put(taskUrl(room, doomed.seq)));
  assert.equal(await openCount(admin, room), before + 1);
  ok(await admin.delete(`/v1/chat/rooms/${room}/messages/${doomed.seq}`));
  assert.equal(
    (await listed(admin, room)).messages.some((m) => m.seq === doomed.seq),
    false,
  );
  assert.equal(await openCount(admin, room), before);
});

await test("the reminder goes to each member with open tasks, once a day", async () => {
  const reminders = createChatTaskReminders();
  const pushed = async (day: string) =>
    (
      await flow.database
        .selectFrom("outbox_events")
        .select(["dedupe_key", "payload"])
        .where("event_type", "=", "chat.task_reminder")
        .where("dedupe_key", "like", `%:${day}`)
        .execute()
    ).map((row) => row.dedupe_key);

  // 07:30 in India: too early, and the day is not used up.
  assert.equal(
    await reminders.run(flow.database, new Date("2030-01-10T02:00:00Z")),
    0,
  );
  assert.deepEqual(await pushed("2030-01-10"), []);

  // Tasks nobody has go to every member of their chat (the new model gives
  // a task made in a chat an assignee, so these start out unassigned).
  await flow.database
    .updateTable("chat_tasks")
    .set({ assignee_id: null })
    .execute();

  // 11:30 in India.
  const at = new Date("2030-01-10T06:00:00Z");
  const queued = await reminders.run(flow.database, at);
  // Two task chats (Tasks: Anurag to Bhupesh, Tasks: many) x two people.
  assert.equal(queued, 4);
  const keys = await pushed("2030-01-10");
  assert.equal(keys.length, 4);
  assert.ok(keys.some((key) => key.includes(staff.userId)));
  assert.ok(!keys.some((key) => key.includes(learner.userId)));
  assert.ok(!keys.some((key) => key.includes(outsider.userId)));

  // Later the same day: nothing again.
  assert.equal(
    await reminders.run(flow.database, new Date("2030-01-10T09:00:00Z")),
    0,
  );
  assert.equal((await pushed("2030-01-10")).length, 4);

  // Everything done: nobody is reminded next day.
  await flow.database
    .updateTable("chat_tasks")
    .set({ status: "done", done_at: new Date(), done_by: adminId })
    .execute();
  assert.equal(
    await reminders.run(flow.database, new Date("2030-01-11T06:00:00Z")),
    0,
  );
});

await flow.close();
