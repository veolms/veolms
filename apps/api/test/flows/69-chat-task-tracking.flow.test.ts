/**
 * Chat task tracking: a task gets a title, an assignee, a status and a due
 * day; each change leaves a line in the chat and the new assignee a push;
 * "Mine" and the all-tasks list across chats; someone outside the chat
 * can't be given a task; an assignee who leaves is unassigned; the 10:00
 * reminder goes to assignees.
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
const adminId = (await admin.whoAmI())!;
const ann = await signedUpLearner(flow, "trackann");
const bob = await signedUpLearner(flow, "trackbob");
const outsider = await signedUpLearner(flow, "trackoutsider");
const learner = await signedUpLearner(flow, "tracklearner");

// Teaching a course makes a person chat staff.
for (const [person, title] of [
  [ann, "Tracking Ann Course"],
  [bob, "Tracking Bob Course"],
  [outsider, "Tracking Outsider Course"],
] as const) {
  const course = await createCourse(flow, { title, pricing: "free" });
  await flow.database
    .updateTable("courses")
    .set({ creator_id: person.userId })
    .where("id", "=", course.id)
    .execute();
}

interface Task {
  status: "todo" | "doing" | "done";
  title: string;
  assignee: { id: string } | null;
  dueOn: string | null;
  statusChangedAt: string;
}
interface Msg {
  seq: number;
  kind: string;
  body: string;
  task?: Task | null;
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
  return ok<{ message: Msg }>(
    await client.post(`/v1/chat/rooms/${roomId}/messages`, {
      clientId: crypto.randomUUID(),
      body,
    }),
    201,
  ).message;
}

const taskUrl = (roomId: string, seq: number) =>
  `/v1/chat/rooms/${roomId}/messages/${seq}/task`;

async function make(
  client: FlowClient,
  roomId: string,
  seq: number,
  body: Record<string, unknown> = {},
) {
  return ok<{ message: Msg }>(await client.put(taskUrl(roomId, seq), body))
    .message;
}

async function change(
  client: FlowClient,
  roomId: string,
  seq: number,
  body: Record<string, unknown>,
) {
  return ok<{ message: Msg }>(await client.patch(taskUrl(roomId, seq), body))
    .message;
}

async function lines(roomId: string) {
  return ok<{ messages: Msg[] }>(
    await admin.get(`/v1/chat/rooms/${roomId}/messages`),
  ).messages.filter((m) => m.kind === "system");
}

interface AllTasks {
  items: Array<{ roomId: string; roomTitle: string; message: Msg }>;
  nextCursor: number | null;
  summary?: Array<{
    person: { id: string };
    todo: number;
    doing: number;
    overdue: number;
  }>;
}
async function allTasks(client: FlowClient, query: string) {
  return ok<AllTasks>(await client.get(`/v1/chat/tasks?${query}`));
}

async function assignedPushes(userId: string) {
  return (
    await flow.database
      .selectFrom("outbox_events")
      .select("payload")
      .where("event_type", "=", "chat.task_assigned")
      .execute()
  ).filter(
    (row) =>
      (row.payload as { recipientUserId?: string }).recipientUserId === userId,
  );
}

const room = await team("Track: three of us", [ann.userId, bob.userId]);

await test("a task starts with a title, an assignee and a due day, and the chat says so", async () => {
  const message = await say(admin, room, "Fix the login page");
  // Nothing given: the title is the message, the maker has it.
  const plain = await make(admin, room, message.seq);
  assert.equal(plain.task?.title, "Fix the login page");
  assert.equal(plain.task?.status, "todo");
  assert.equal(plain.task?.assignee?.id, adminId);
  assert.equal(plain.task?.dueOn, null);
  assert.equal(
    (await assignedPushes(adminId)).length,
    0,
    "no push to yourself",
  );

  const second = await say(admin, room, "Record the intro video");
  const given = await make(admin, room, second.seq, {
    title: "Record intro",
    assigneeId: ann.userId,
    dueOn: "2030-06-01",
  });
  assert.equal(given.task?.title, "Record intro");
  assert.equal(given.task?.assignee?.id, ann.userId);
  assert.equal(given.task?.dueOn, "2030-06-01");
  assert.equal((await assignedPushes(ann.userId)).length, 1);

  const said = (await lines(room)).map((m) => m.body);
  assert.ok(
    said.some((body) => /assigned 'Record intro' to /.test(body)),
    said.join(" | "),
  );

  // Not a real day, and no title at all.
  const third = await say(admin, room, "Third");
  assert.equal(
    (await admin.put(taskUrl(room, third.seq), { dueOn: "2030-02-31" })).status,
    400,
  );
  assert.equal(
    (await admin.put(taskUrl(room, third.seq), { title: "   " })).status,
    400,
  );
});

await test("a task moves through to do, doing and done, and each move is a line in the chat", async () => {
  const message = await say(admin, room, "Write the release notes");
  const made = await make(admin, room, message.seq, {
    assigneeId: bob.userId,
  });
  const since = made.task!.statusChangedAt;

  // Any member may move it.
  await new Promise((resolve) => setTimeout(resolve, 20));
  const doing = await change(bob.client, room, message.seq, {
    status: "doing",
  });
  assert.equal(doing.task?.status, "doing");
  assert.ok(doing.task!.statusChangedAt > since, "its time in a status resets");
  // Same status again: nothing moves.
  const again = await change(bob.client, room, message.seq, {
    status: "doing",
  });
  assert.equal(again.task?.statusChangedAt, doing.task?.statusChangedAt);

  const done = await change(ann.client, room, message.seq, {
    status: "done",
  });
  assert.equal(done.task?.status, "done");
  const back = await change(admin, room, message.seq, { status: "todo" });
  assert.equal(back.task?.status, "todo");

  const said = (await lines(room)).map((m) => m.body);
  assert.ok(
    said.some((b) => /moved 'Write the release notes' to Doing$/.test(b)),
  );
  assert.ok(said.some((b) => /marked 'Write the release notes' done$/.test(b)));
  assert.ok(
    said.some((b) => /moved 'Write the release notes' to To do$/.test(b)),
  );

  // Edit the title, the assignee and the day; clear the day.
  const edited = await change(admin, room, message.seq, {
    title: "Release notes v2",
    assigneeId: ann.userId,
    dueOn: "2030-07-01",
  });
  assert.equal(edited.task?.title, "Release notes v2");
  assert.equal(edited.task?.assignee?.id, ann.userId);
  assert.equal(edited.task?.status, "todo", "editing does not move it");
  const cleared = await change(admin, room, message.seq, {
    assigneeId: null,
    dueOn: null,
  });
  assert.equal(cleared.task?.assignee, null);
  assert.equal(cleared.task?.dueOn, null);
  assert.ok(
    (await lines(room)).some((m) =>
      /unassigned 'Release notes v2'/.test(m.body),
    ),
  );

  // A person outside the chat can't change it.
  assert.equal(
    (
      await outsider.client.patch(taskUrl(room, message.seq), {
        status: "done",
      })
    ).status,
    403,
  );
  // Nothing to change is not a change.
  assert.equal((await admin.patch(taskUrl(room, message.seq), {})).status, 400);
});

await test("a task can only be given to someone in the chat", async () => {
  const message = await say(admin, room, "Only ours");
  assert.equal(
    (
      await admin.put(taskUrl(room, message.seq), {
        assigneeId: outsider.userId,
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await admin.put(taskUrl(room, message.seq), {
        assigneeId: learner.userId,
      })
    ).status,
    400,
  );
  const made = await make(admin, room, message.seq, { assigneeId: ann.userId });
  assert.equal(
    (
      await admin.patch(taskUrl(room, message.seq), {
        assigneeId: outsider.userId,
      })
    ).status,
    400,
  );
  assert.equal(made.task?.assignee?.id, ann.userId);
});

await test("in a 2-person chat a task goes to the other person", async () => {
  const pair = await team("Track: two of us", [ann.userId]);
  const message = await say(admin, pair, "For you");
  const made = await make(admin, pair, message.seq);
  assert.equal(made.task?.assignee?.id, ann.userId);
});

await test("Mine, and the all-tasks list across chats", async () => {
  const other = await team("Track: other", [ann.userId, bob.userId]);
  const fresh = await say(ann.client, other, "Other room task");
  await make(ann.client, other, fresh.seq, {
    assigneeId: ann.userId,
    dueOn: "2020-01-01",
  });
  const second = await say(bob.client, other, "Other room, Bob's");
  await make(bob.client, other, second.seq, { assigneeId: bob.userId });

  // Mine in one chat.
  const mine = ok<{ messages: Msg[] }>(
    await ann.client.get(`/v1/chat/rooms/${other}/tasks?status=todo&mine=1`),
  ).messages;
  assert.deepEqual(
    mine.map((m) => m.task?.title),
    ["Other room task"],
  );
  const everyone = ok<{ messages: Msg[] }>(
    await ann.client.get(`/v1/chat/rooms/${other}/tasks?status=todo`),
  ).messages;
  assert.equal(everyone.length, 2);

  // Across chats: Ann's tasks come from both rooms.
  const annsOwn = await allTasks(ann.client, "status=todo&person=me");
  const titles = annsOwn.items.map(
    (i) => `${i.roomTitle}: ${i.message.task?.title}`,
  );
  assert.ok(titles.includes("Track: other: Other room task"), titles.join("|"));
  assert.ok(titles.includes("Track: three of us: Record intro"));
  assert.ok(
    annsOwn.items.every((i) => i.message.task?.assignee?.id === ann.userId),
  );
  // Filtering by someone else.
  const bobs = await allTasks(ann.client, `status=todo&person=${bob.userId}`);
  assert.ok(bobs.items.length >= 1);
  assert.ok(
    bobs.items.every((i) => i.message.task?.assignee?.id === bob.userId),
  );

  // The summary: one line a person; Ann has one task past its day.
  const line = annsOwn.summary?.find((s) => s.person.id === ann.userId);
  assert.ok(line);
  assert.ok(line.todo >= 2);
  assert.equal(line.overdue, 1);
  // The summary is only on the first page.
  assert.equal(
    (
      await allTasks(
        ann.client,
        `status=todo&cursor=${annsOwn.nextCursor ?? 1}`,
      )
    ).summary,
    undefined,
  );

  // Nothing from chats the person is not in.
  const outsiders = await allTasks(outsider.client, "status=todo");
  assert.equal(outsiders.items.length, 0);
  // A learner has no task chats at all.
  assert.equal((await allTasks(learner.client, "status=todo")).items.length, 0);

  // Done tasks are in "done", not "todo", and stop counting as overdue.
  await change(ann.client, other, fresh.seq, { status: "done" });
  const doneList = await allTasks(ann.client, "status=done&person=me");
  assert.ok(doneList.items.some((i) => i.message.seq === fresh.seq));
  const after = await allTasks(ann.client, "status=todo&person=me");
  assert.equal(
    after.summary?.find((s) => s.person.id === ann.userId)?.overdue,
    0,
  );
});

await test("the all-tasks list pages by cursor and never repeats a task", async () => {
  const many = await team("Track: many", [ann.userId]);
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
        body: `Bulk ${seq}`,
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
        title: `Bulk ${seq}`,
        assignee_id: ann.userId,
      })),
    )
    .execute();
  const one = await allTasks(admin, `status=todo&person=${ann.userId}`);
  assert.equal(one.items.length, 30);
  assert.ok(one.nextCursor);
  const seen = new Set(one.items.map((i) => `${i.roomId}:${i.message.seq}`));
  let cursor: number | null = one.nextCursor;
  while (cursor) {
    const next = await allTasks(
      admin,
      `status=todo&person=${ann.userId}&cursor=${cursor}`,
    );
    for (const item of next.items) {
      const key = `${item.roomId}:${item.message.seq}`;
      assert.ok(!seen.has(key), `${key} came twice`);
      seen.add(key);
    }
    cursor = next.nextCursor;
  }
  assert.ok(seen.size >= 35);
  // Done with these, so later reminders only count the real ones.
  await flow.database
    .updateTable("chat_tasks")
    .set({ status: "done" })
    .where("room_id", "=", many)
    .execute();
});

await test("an assignee who leaves the chat is unassigned", async () => {
  const group = await team("Track: leaving", [ann.userId, bob.userId]);
  const message = await say(admin, group, "Bob's job");
  await make(admin, group, message.seq, { assigneeId: bob.userId });
  ok(await admin.delete(`/v1/chat/rooms/${group}/members/${bob.userId}`));
  const page = ok<{ messages: Msg[] }>(
    await admin.get(`/v1/chat/rooms/${group}/messages`),
  ).messages.find((m) => m.seq === message.seq);
  assert.equal(page?.task?.assignee, null);
  assert.equal(page?.task?.status, "todo", "the task stays");
  // And now the task can't be given back to them.
  assert.equal(
    (await admin.patch(taskUrl(group, message.seq), { assigneeId: bob.userId }))
      .status,
    400,
  );
});

await test("the reminder tells each assignee their count, and unassigned tasks keep the chat note", async () => {
  // Start clean: only what this test sets up is open.
  await flow.database
    .updateTable("chat_tasks")
    .set({ status: "done" })
    .execute();
  const group = await team("Track: reminders", [ann.userId, bob.userId]);
  const first = await say(ann.client, group, "R1");
  const second = await say(bob.client, group, "R2");
  const third = await say(ann.client, group, "R3");
  await make(ann.client, group, first.seq, {
    assigneeId: ann.userId,
    dueOn: "2020-01-01",
  });
  await make(bob.client, group, second.seq, { assigneeId: ann.userId });
  await make(ann.client, group, third.seq, { assigneeId: null });

  const day = "2031-03-05";
  const queued = await createChatTaskReminders().run(
    flow.database,
    new Date(`${day}T06:00:00Z`),
  );
  const rows = await flow.database
    .selectFrom("outbox_events")
    .select(["dedupe_key", "payload"])
    .where("event_type", "=", "chat.task_reminder")
    .where("dedupe_key", "like", `%:${day}`)
    .execute();
  assert.equal(rows.length, queued);

  const mine = rows.find(
    (row) => row.dedupe_key === `chat.task_reminder:mine:${ann.userId}:${day}`,
  );
  assert.deepEqual(
    {
      openCount: (mine?.payload as { openCount: number }).openCount,
      overdueCount: (mine?.payload as { overdueCount: number }).overdueCount,
    },
    { openCount: 2, overdueCount: 1 },
  );
  assert.ok(
    !rows.some((row) => row.dedupe_key.includes(`mine:${bob.userId}`)),
    "Bob has nothing assigned",
  );
  // The unassigned task: everyone in that chat gets the chat note.
  const chatNotes = rows
    .filter((row) => row.dedupe_key.startsWith(`chat.task_reminder:${group}:`))
    .map((row) => row.dedupe_key);
  assert.equal(chatNotes.length, 3);
  assert.ok(chatNotes.some((key) => key.includes(bob.userId)));
});

await flow.close();
