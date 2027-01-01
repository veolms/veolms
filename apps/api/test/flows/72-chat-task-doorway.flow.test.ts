/**
 * Chat keeps a doorway to Tasks (TASK_MODULE_PLAN.md 3.3): a message made a
 * task shows its chip, read from the tasks table; changes made in the
 * Tasks module reach the chip and the chat's open count; a forward leaves a
 * card in the new assignee's private chat.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  ChatMessage,
  TaskDetailResponse,
  TaskListResponse,
} from "@veolms/contracts";
import { grantPlatformRole } from "@veolms/database";
import { sql } from "kysely";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const ann = await signedUpLearner(flow, "dwann");
const bob = await signedUpLearner(flow, "dwbob");
const cy = await signedUpLearner(flow, "dwcy");
for (const person of [ann, bob, cy]) {
  await grantPlatformRole(flow.database, {
    userId: person.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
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

const room = ok<{ room: { id: string } }>(
  await admin.post("/v1/chat/team-rooms", {
    title: "Doorway",
    memberIds: [ann.userId, bob.userId, cy.userId],
  }),
  201,
).room.id;

async function say(body: string) {
  return ok<{ message: ChatMessage }>(
    await ann.client.post(`/v1/chat/rooms/${room}/messages`, {
      clientId: crypto.randomUUID(),
      body,
    }),
    201,
  ).message;
}

async function chipOf(seq: number) {
  const { messages } = ok<{ messages: ChatMessage[] }>(
    await ann.client.get(`/v1/chat/rooms/${room}/messages`),
  );
  return messages.find((message) => message.seq === seq)?.task ?? null;
}

async function openCount() {
  const { rooms } = ok<{
    rooms: Array<{ id: string; openTaskCount?: number }>;
  }>(await ann.client.get("/v1/chat/rooms"));
  return rooms.find((item) => item.id === room)?.openTaskCount ?? 0;
}

await test("a message made a task shows its chip; the Tasks module's changes reach it", async () => {
  const said = await say("Please record the intro video");
  assert.equal(await chipOf(said.seq), null);

  const made = ok<TaskDetailResponse>(
    await ann.client.post("/v1/tasks/from-message", {
      roomId: room,
      seq: said.seq,
      assigneeId: bob.userId,
      dueOn: "2030-02-01",
    }),
    201,
  );
  const chip = await chipOf(said.seq);
  assert.equal(chip?.id, made.task.id);
  assert.equal(chip?.status, "todo");
  assert.equal(chip?.assignee?.id, bob.userId);
  assert.equal(chip?.dueOn, "2030-02-01");
  assert.equal(await openCount(), 1);

  ok(await bob.client.patch(`/v1/tasks/${made.task.id}`, { status: "doing" }));
  assert.equal((await chipOf(said.seq))?.status, "doing");
  assert.equal(await openCount(), 1);

  ok(await bob.client.patch(`/v1/tasks/${made.task.id}`, { status: "review" }));
  assert.equal((await chipOf(said.seq))?.status, "review");
  assert.equal(await openCount(), 1, "a task to test is still open");

  ok(await bob.client.patch(`/v1/tasks/${made.task.id}`, { status: "done" }));
  assert.equal((await chipOf(said.seq))?.status, "done");
  assert.equal(await openCount(), 0, "a finished task is not counted");
});

await test("the message's change number moves with the task, so devices catch up", async () => {
  const said = await say("Check the pricing page");
  const made = ok<TaskDetailResponse>(
    await ann.client.post("/v1/tasks/from-message", {
      roomId: room,
      seq: said.seq,
    }),
    201,
  );
  const version = async () =>
    ok<{ messages: ChatMessage[] }>(
      await ann.client.get(`/v1/chat/rooms/${room}/messages`),
    ).messages.find((message) => message.seq === said.seq)!.eventSeq;
  const before = await version();
  ok(await ann.client.patch(`/v1/tasks/${made.task.id}`, { title: "Pricing" }));
  assert.ok((await version()) > before);
  assert.equal((await chipOf(said.seq))?.title, "Pricing");
});

await test("a forward re-assigns the one task and leaves a card in the new person's private chat", async () => {
  const said = await say("Edit the launch video");
  const made = ok<TaskDetailResponse>(
    await ann.client.post("/v1/tasks/from-message", {
      roomId: room,
      seq: said.seq,
      assigneeId: bob.userId,
    }),
    201,
  );
  const forwarded = ok<TaskDetailResponse>(
    await bob.client.post(`/v1/tasks/${made.task.id}/forward`, {
      assigneeId: cy.userId,
    }),
  );
  assert.equal(forwarded.task.assignee?.id, cy.userId);
  assert.equal((await chipOf(said.seq))?.assignee?.id, cy.userId);

  // Bob forwarded it: the card is in the chat between Bob and Cy, and counts
  // toward that chat's open tasks.
  const { rooms } = ok<{
    rooms: Array<{
      id: string;
      kind: string;
      openTaskCount?: number;
      lastMessage?: { body?: string };
    }>;
  }>(await cy.client.get("/v1/chat/rooms"));
  const directs = rooms.filter((item) => item.kind === "direct");
  let bobCyRoomId: string | null = null;
  for (const direct of directs) {
    const { messages } = ok<{ messages: ChatMessage[] }>(
      await cy.client.get(`/v1/chat/rooms/${direct.id}/messages`),
    );
    const hasCard = messages.some(
      (message) =>
        message.sender?.id === bob.userId &&
        message.body.includes(`Task #${made.task.id} forwarded to you`) &&
        message.body.includes(`/tasks/${made.task.id}`),
    );
    if (hasCard) {
      bobCyRoomId = direct.id;
      assert.equal(
        direct.openTaskCount,
        1,
        "forwarded task counts in Bob-Cy chat",
      );
    }
  }
  assert.ok(bobCyRoomId, "Cy has the card");

  // Cy can answer there, though they share no course that allows private chats.
  const opened = ok<{
    room: { me: { canPost: boolean; cannotPostReason: string | null } };
  }>(await cy.client.get(`/v1/chat/rooms/${bobCyRoomId}`));
  assert.equal(opened.room.me.cannotPostReason, null);
  assert.equal(opened.room.me.canPost, true);
  ok(
    await cy.client.post(`/v1/chat/rooms/${bobCyRoomId}/messages`, {
      clientId: crypto.randomUUID(),
      body: "Which video is it?",
    }),
    201,
  );

  // Also add an open task created directly in Bob-Cy's chat: total should be 2.
  const directMsg = ok<{ message: ChatMessage }>(
    await bob.client.post(`/v1/chat/rooms/${bobCyRoomId}/messages`, {
      clientId: crypto.randomUUID(),
      body: "Fix the thumbnail",
    }),
    201,
  );
  const second = ok<TaskDetailResponse>(
    await bob.client.post("/v1/tasks/from-message", {
      roomId: bobCyRoomId,
      seq: directMsg.message.seq,
      assigneeId: cy.userId,
    }),
    201,
  );
  const countInBobCy = async () => {
    const list = ok<{
      rooms: Array<{ id: string; openTaskCount?: number }>;
    }>(await bob.client.get("/v1/chat/rooms"));
    return (
      list.rooms.find((item) => item.id === bobCyRoomId)?.openTaskCount ?? 0
    );
  };
  assert.equal(await countInBobCy(), 2, "1 existing + 1 forwarded = 2");

  const roomTasks = ok<TaskListResponse>(
    await admin.get(`/v1/tasks?scope=team&roomId=${bobCyRoomId}`),
  );
  assert.ok(roomTasks.items.some((t) => t.id === made.task.id));
  assert.ok(roomTasks.items.some((t) => t.id === second.task.id));

  // Finishing the forwarded task brings Bob-Cy's count back to 1.
  ok(await cy.client.patch(`/v1/tasks/${made.task.id}`, { status: "done" }));
  assert.equal(await countInBobCy(), 1);
});

/** `from` makes a task of their own and forwards it to `to`. */
async function forwardOwn(
  from: { client: typeof ann.client; userId: string },
  toUserId: string,
) {
  const made = ok<TaskDetailResponse>(
    await from.client.post("/v1/tasks", {
      title: "Check the captions",
      assigneeId: from.userId,
    }),
    201,
  );
  ok(
    await from.client.post(`/v1/tasks/${made.task.id}/forward`, {
      assigneeId: toUserId,
    }),
  );
}

/** Their private chat, and writing in it. */
async function directRoom(one: string, other: string) {
  const room = await flow.database
    .selectFrom("chat_rooms")
    .select("id")
    .where("direct_key", "=", [one, other].sort().join(":"))
    .executeTakeFirstOrThrow();
  return room.id;
}

const write = (client: typeof ann.client, roomId: string, body: string) =>
  client.post(`/v1/chat/rooms/${roomId}/messages`, {
    clientId: crypto.randomUUID(),
    body,
  });

await test("who forwards a task to an admin can add a line before the admin answers", async () => {
  const me = ok<{ id: string }>(await admin.get("/v1/auth/me"));
  await forwardOwn(bob, me.id);
  const direct = await directRoom(bob.userId, me.id);
  const opened = ok<{ room: { me: { cannotPostReason: string | null } } }>(
    await bob.client.get(`/v1/chat/rooms/${direct}`),
  );
  assert.equal(opened.room.me.cannotPostReason, null);
  ok(await write(bob.client, direct, "It is the one for Friday"), 201);
});

await test("a forward opens a chat that was still a request, whoever had asked", async () => {
  const course = await createCourse(flow, {
    title: "Doorway course",
    pricing: "free",
  });
  for (const person of [ann, bob, cy]) {
    await enrollForFree(person.client, course);
  }
  const group = ok<{ room: { id: string } }>(
    await admin.post(`/v1/chat/courses/${course.id}/room`),
  );
  ok(
    await admin.patch(`/v1/chat/rooms/${group.room.id}/settings`, {
      directMessagesAllowed: true,
    }),
  );
  const asked = ok<{ room: { id: string; directStatus: string } }>(
    await cy.client.post("/v1/chat/direct", {
      userId: ann.userId,
      message: { clientId: crypto.randomUUID(), body: "Hi Ann" },
    }),
    201,
  );
  assert.equal(asked.room.directStatus, "requested");

  await forwardOwn(ann, cy.userId);
  ok(await write(cy.client, asked.room.id, "Which captions?"), 201);

  // Ann asked Bob, then forwards him a task: she need not wait for his answer.
  const asking = ok<{ room: { id: string; directStatus: string } }>(
    await ann.client.post("/v1/chat/direct", {
      userId: bob.userId,
      message: { clientId: crypto.randomUUID(), body: "Hi Bob" },
    }),
    201,
  );
  assert.equal(asking.room.directStatus, "requested");
  await forwardOwn(ann, bob.userId);
  ok(await write(ann.client, asking.room.id, "It is for Friday"), 201);

  ok(
    await admin.patch(`/v1/chat/rooms/${group.room.id}/settings`, {
      directMessagesAllowed: false,
    }),
  );
});

/** Two team members in a course that allows private chats: `from` asked. */
async function openRequest(name: string) {
  const from = await signedUpLearner(flow, `${name}from`);
  const to = await signedUpLearner(flow, `${name}to`);
  const course = await createCourse(flow, {
    title: `Requests ${name}`,
    pricing: "free",
  });
  for (const person of [from, to]) {
    await grantPlatformRole(flow.database, {
      userId: person.userId,
      roleId: SYSTEM_ROLES.instructor.id,
    });
    await enrollForFree(person.client, course);
  }
  const group = ok<{ room: { id: string } }>(
    await admin.post(`/v1/chat/courses/${course.id}/room`),
  );
  ok(
    await admin.patch(`/v1/chat/rooms/${group.room.id}/settings`, {
      directMessagesAllowed: true,
    }),
  );
  const asked = ok<{ room: { id: string; directStatus: string } }>(
    await from.client.post("/v1/chat/direct", {
      userId: to.userId,
      message: { clientId: crypto.randomUUID(), body: "Hi" },
    }),
    201,
  );
  assert.equal(asked.room.directStatus, "requested");
  return { from, to, roomId: asked.room.id };
}

const statusOf = async (roomId: string) =>
  (
    await flow.database
      .selectFrom("chat_rooms")
      .select("direct_status")
      .where("id", "=", roomId)
      .executeTakeFirstOrThrow()
  ).direct_status;

await test("someone who left the team does not open their own request by forwarding a task", async () => {
  const { from, to, roomId } = await openRequest("dwleft");
  const made = ok<TaskDetailResponse>(
    await from.client.post("/v1/tasks", {
      title: "Hand this over",
      assigneeId: from.userId,
    }),
    201,
  );
  ok(await admin.put(`/v1/team/members/${from.userId}/roles`, { roleIds: [] }));
  // Off the team, the task is not theirs to forward any more.
  const refused = await from.client.post(`/v1/tasks/${made.task.id}/forward`, {
    assigneeId: to.userId,
  });
  assert.equal(refused.status, 404);
  assert.equal(await statusOf(roomId), "requested");
});

await test("a forward does not open a request between two people when one blocked the other", async () => {
  const { from, to, roomId } = await openRequest("dwblock");
  ok(await from.client.put(`/v1/chat/blocks/${to.userId}`));
  await forwardOwn(from, to.userId);
  assert.equal(await statusOf(roomId), "requested");
});

/** Runs `act` while `hold` keeps rows locked, until `act` waits for them. */
async function whileHeld(
  hold: (trx: typeof flow.database) => Promise<unknown>,
  act: () => Promise<{ status: number }>,
  whenWaiting: () => Promise<void> = async () => {},
) {
  let acting: Promise<{ status: number }> | undefined;
  await flow.database.transaction().execute(async (trx) => {
    await hold(trx);
    acting = act();
    for (let tries = 0; ; tries += 1) {
      const waiting = await sql`
        select 1 from pg_locks
        where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))
      `.execute(trx);
      if (waiting.rows.length > 0) break;
      assert.ok(tries < 200, "it never reached the locked chat");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await whenWaiting();
  });
  assert.equal((await acting)?.status, 200);
}

await test("a block waits for an answer being written, then still declines an open request", async () => {
  const { from, to, roomId } = await openRequest("dwhold");
  await whileHeld(
    (trx) =>
      trx
        .selectFrom("chat_rooms")
        .select("id")
        .where("id", "=", roomId)
        .forUpdate()
        .execute(),
    () => to.client.put(`/v1/chat/blocks/${from.userId}`),
    async () => {
      // Seen halfway, a forward could accept between the block and its decline.
      const blocks = await flow.database
        .selectFrom("chat_user_blocks")
        .select("blocker_id")
        .where("blocker_id", "=", to.userId)
        .execute();
      assert.equal(blocks.length, 0);
    },
  );
  assert.equal(await statusOf(roomId), "declined");
});

await test("a request declined while it is being accepted stays declined", async () => {
  const { to, roomId } = await openRequest("dwrace");
  await whileHeld(
    (trx) =>
      trx
        .updateTable("chat_rooms")
        .set({ direct_status: "declined" })
        .where("id", "=", roomId)
        .execute(),
    // Accepting reads the request as still open, then waits for the chat.
    () => to.client.post(`/v1/chat/direct/${roomId}/accept`),
  );
  assert.equal(await statusOf(roomId), "declined");
});

await test("a team role that runs out stops counting at once", async () => {
  const pat = await signedUpLearner(flow, "dwpat");
  await flow.database
    .insertInto("role_assignments")
    .values({
      id: crypto.randomUUID(),
      user_id: pat.userId,
      role_id: SYSTEM_ROLES.instructor.id,
      scope_type: "platform",
      expires_at: new Date(Date.now() + 3_600_000),
    })
    .execute();
  await forwardOwn(ann, pat.userId);
  const direct = await directRoom(ann.userId, pat.userId);
  ok(await write(pat.client, direct, "On it"), 201);
  // Its end time passes; nobody changes the role, so no cache is told.
  await flow.database
    .updateTable("role_assignments")
    .set({ expires_at: new Date(Date.now() - 1_000) })
    .where("user_id", "=", pat.userId)
    .execute();
  const refused = await write(pat.client, direct, "Still here");
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
});

await test("a team role that ran out no longer lets someone write to staff first", async () => {
  const me = ok<{ id: string }>(await admin.get("/v1/auth/me"));
  const kim = await signedUpLearner(flow, "dwkim");
  await flow.database
    .insertInto("role_assignments")
    .values({
      id: crypto.randomUUID(),
      user_id: kim.userId,
      role_id: SYSTEM_ROLES.instructor.id,
      scope_type: "platform",
      expires_at: new Date(Date.now() + 3_600_000),
    })
    .execute();
  await forwardOwn(kim, me.id);
  const direct = await directRoom(kim.userId, me.id);
  ok(await write(kim.client, direct, "It is for Friday"), 201);
  await flow.database
    .updateTable("role_assignments")
    .set({ expires_at: new Date(Date.now() - 1_000) })
    .where("user_id", "=", kim.userId)
    .execute();
  const refused = await write(kim.client, direct, "One more thing");
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
});

await test("deleting a task takes its chip off the message", async () => {
  const said = await say("A task made by mistake");
  const made = ok<TaskDetailResponse>(
    await ann.client.post("/v1/tasks/from-message", {
      roomId: room,
      seq: said.seq,
    }),
    201,
  );
  // Only its maker or a manager may delete it.
  assert.equal(
    (await cy.client.delete(`/v1/tasks/${made.task.id}`)).status,
    404,
    "Cy has no part in it",
  );
  assert.equal(
    (await ann.client.delete(`/v1/tasks/${made.task.id}`)).status,
    204,
  );
  assert.equal(await chipOf(said.seq), null);
  assert.equal((await ann.client.get(`/v1/tasks/${made.task.id}`)).status, 404);
});

await test("who leaves the team can no longer write in those chats, at once", async () => {
  await forwardOwn(bob, cy.userId);
  const direct = await directRoom(bob.userId, cy.userId);
  ok(await write(cy.client, direct, "Still on the team"), 201);
  ok(await admin.put(`/v1/team/members/${cy.userId}/roles`, { roleIds: [] }));
  const refused = await write(cy.client, direct, "No longer on the team");
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
});

await flow.close();
