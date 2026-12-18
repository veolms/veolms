/**
 * Task management v3: a task moves to another team member in one step (same
 * task number, same timeline, now in the chat with the person forwarding);
 * admins see every task, others only those they gave; the task page has a
 * timeline; people with no part in a task cannot read or forward it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const ann = await signedUpLearner(flow, "fwdann");
const bob = await signedUpLearner(flow, "fwdbob");
const eve = await signedUpLearner(flow, "fwdeve");

// Teaching a course makes a person chat staff (team).
for (const [person, title] of [
  [ann, "Forward Ann Course"],
  [bob, "Forward Bob Course"],
  [eve, "Forward Eve Course"],
] as const) {
  const course = await createCourse(flow, { title, pricing: "free" });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: person.userId })
    .where("id", "=", course.id)
    .execute();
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

interface Msg {
  seq: number;
  task?: { id: string; assignee: { id: string } | null } | null;
}
interface Summary {
  id: string;
  roomId: string | null;
  stuck: boolean;
  assignee: { id: string } | null;
  forwardedBy: { id: string } | null;
}

async function newTask(maker: FlowClient, roomId: string, assigneeId: string) {
  const said = ok<{ message: Msg }>(
    await maker.post(`/v1/chat/rooms/${roomId}/messages`, {
      clientId: crypto.randomUUID(),
      body: "Fix the login page",
    }),
    201,
  ).message;
  return ok<{ message: Msg }>(
    await maker.put(`/v1/chat/rooms/${roomId}/messages/${said.seq}/task`, {
      assigneeId,
    }),
  ).message.task!.id;
}

const group = ok<{ room: { id: string } }>(
  await admin.post("/v1/chat/team-rooms", {
    title: "Forward: Ann and admin",
    memberIds: [ann.userId],
  }),
  201,
).room.id;

await test("the assignee forwards a task: it moves, keeps its number, and has a timeline", async () => {
  const taskId = await newTask(admin, group, ann.userId);

  const moved = ok<{ taskId: string; roomId: string; seq: number }>(
    await ann.client.post(`/v1/chat/tasks/${taskId}/forward`, {
      assigneeId: bob.userId,
    }),
  );
  assert.equal(moved.taskId, taskId);
  assert.notEqual(moved.roomId, group);

  // Bob sees it in his chat with Ann; the old message lost its chip.
  const bobs = ok<{ messages: Msg[] }>(
    await bob.client.get(`/v1/chat/rooms/${moved.roomId}/tasks?status=todo`),
  ).messages;
  assert.equal(bobs.length, 1);
  assert.equal(bobs[0]!.task?.id, taskId);
  assert.equal(bobs[0]!.task?.assignee?.id, bob.userId);
  const oldTasks = ok<{ messages: Msg[] }>(
    await ann.client.get(`/v1/chat/rooms/${group}/tasks?status=todo`),
  ).messages;
  assert.equal(oldTasks.length, 0);

  const detail = ok<{
    task: Summary;
    events: Array<{ kind: string }>;
    canForward: boolean;
  }>(await bob.client.get(`/v1/chat/tasks/${taskId}`));
  assert.deepEqual(
    detail.events.map((event) => event.kind),
    ["created", "assigned", "forwarded"],
  );
  assert.equal(detail.task.forwardedBy?.id, ann.userId);
  assert.equal(detail.task.roomId, moved.roomId);
  assert.equal(detail.canForward, true, "the new assignee can pass it on");
});

await test("someone with no part in a task can neither read nor forward it", async () => {
  const taskId = await newTask(admin, group, ann.userId);
  assert.equal((await eve.client.get(`/v1/chat/tasks/${taskId}`)).status, 403);
  assert.equal(
    (
      await eve.client.post(`/v1/chat/tasks/${taskId}/forward`, {
        assigneeId: bob.userId,
      })
    ).status,
    403,
  );
  // Not to yourself either.
  assert.equal(
    (
      await ann.client.post(`/v1/chat/tasks/${taskId}/forward`, {
        assigneeId: ann.userId,
      })
    ).status,
    400,
  );
});

await test("a task admin sees every task, outside its chat too; others only what they gave", async () => {
  const team = ok<{
    items: Summary[];
    summary?: Array<{ person: { id: string }; todo: number }>;
  }>(await admin.get("/v1/chat/tasks/overview?view=team&status=todo"));
  const forwarded = team.items.find((item) => item.forwardedBy);
  assert.ok(forwarded, "the forwarded task is in the team list");
  assert.equal(
    forwarded!.roomId,
    null,
    "the admin is not in Ann and Bob's chat",
  );
  assert.ok(
    team.summary?.some((row) => row.person.id === bob.userId && row.todo >= 1),
  );

  // A task admin can change it by its number without being in its chat.
  const changed = await admin.patch(`/v1/chat/tasks/${forwarded!.id}`, {
    status: "doing",
  });
  assert.equal(changed.status, 200);

  // Not an admin: no team view, but "given" lists what Ann passed on.
  assert.equal(
    (await ann.client.get("/v1/chat/tasks/overview?view=team")).status,
    403,
  );
  const given = ok<{ items: Summary[] }>(
    await ann.client.get("/v1/chat/tasks/overview?view=given&status=doing"),
  ).items;
  assert.ok(given.some((item) => item.id === forwarded!.id));
});

await test("an admin may forward any task, and it lands in the admin's chat with the new person", async () => {
  const taskId = await newTask(admin, group, ann.userId);
  const moved = ok<{ roomId: string }>(
    await admin.post(`/v1/chat/tasks/${taskId}/forward`, {
      assigneeId: eve.userId,
    }),
  );
  const eves = ok<{ messages: Msg[] }>(
    await eve.client.get(`/v1/chat/rooms/${moved.roomId}/tasks?status=todo`),
  ).messages;
  assert.equal(eves[0]?.task?.id, taskId);
});

await flow.close();
