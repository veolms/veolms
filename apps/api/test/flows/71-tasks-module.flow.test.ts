/**
 * Tasks as their own module (TASK_MODULE_PLAN.md): anyone on the team makes a
 * task and gives it to a team member; people see what they own, made or
 * gave; managers see everyone's; the owner changes, forwards and discusses
 * it; learners and strangers are kept out.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  TaskDetailResponse,
  TaskListResponse,
  TaskStatsResponse,
} from "@veolms/contracts";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { cacheTags, invalidateCache } from "@veolms/api-core";

import { grantPlatformRole, revokePlatformRole } from "@veolms/database";
import { createChatRepository } from "../../src/modules/chat/shared/chat.repository.ts";

import { SYSTEM_ROLES } from "../../../../packages/database/src/seed/rbac.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";

// After the flow setup: this one reads the database address when it loads.
import { createTaskReminders } from "../../src/modules/tasks/tasks.reminder.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const ann = await signedUpLearner(flow, "tmann");
const bob = await signedUpLearner(flow, "tmbob");
const eve = await signedUpLearner(flow, "tmeve");
const learner = await signedUpLearner(flow, "tmlearner");

// Ann, Bob and Eve are on the team (a platform role other than student).
for (const person of [ann, bob, eve]) {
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

function errorCode(response: { body: { error?: unknown } }) {
  return (response.body.error as { code?: string } | undefined)?.code;
}

async function makeTask(
  maker: typeof ann.client,
  body: Record<string, unknown>,
) {
  return ok<TaskDetailResponse>(await maker.post("/v1/tasks", body), 201);
}

await test("a team member makes a task for another, with a timeline", async () => {
  const made = await makeTask(ann.client, {
    title: "Fix the login page",
    description: "It **fails** on Safari",
    assigneeId: bob.userId,
    priority: "high",
    dueOn: "2030-01-15",
  });
  assert.match(made.task.id, /^\d+$/);
  assert.equal(made.task.status, "todo");
  assert.equal(made.task.priority, "high");
  assert.equal(made.task.assignee?.id, bob.userId);
  assert.equal(made.task.createdBy?.id, ann.userId);
  assert.equal(made.task.source.kind, "manual");
  assert.equal(made.canChange, true);
  assert.deepEqual(
    made.events.map((event) => event.kind),
    ["created", "assigned"],
  );

  const mine = ok<TaskListResponse>(await bob.client.get("/v1/tasks"));
  assert.ok(mine.items.some((task) => task.id === made.task.id));
  const given = ok<TaskListResponse>(
    await ann.client.get("/v1/tasks?scope=given"),
  );
  assert.ok(given.items.some((task) => task.id === made.task.id));
  // The giver does not own it any more than the maker's own list shows.
  const annMine = ok<TaskListResponse>(await ann.client.get("/v1/tasks"));
  assert.ok(!annMine.items.some((task) => task.id === made.task.id));
});

await test("a task made with no assignee is the maker's own", async () => {
  const made = await makeTask(ann.client, { title: "Plan the week" });
  assert.equal(made.task.assignee?.id, ann.userId);
  const nobody = await makeTask(ann.client, {
    title: "Unowned",
    assigneeId: null,
  });
  assert.equal(nobody.task.assignee, null);
});

await test("learners cannot make tasks or be given them", async () => {
  const refused = await learner.client.post("/v1/tasks", { title: "Nope" });
  assert.equal(refused.status, 403);
  const toLearner = await ann.client.post("/v1/tasks", {
    title: "For a learner",
    assigneeId: learner.userId,
  });
  assert.equal(toLearner.status, 400);
  assert.equal(errorCode(toLearner), "TASK_ASSIGNEE_NOT_TEAM");
  assert.equal((await learner.client.get("/v1/tasks")).status, 200);
});

await test("a day that is not a day is refused", async () => {
  const response = await ann.client.post("/v1/tasks", {
    title: "Bad day",
    dueOn: "2030-02-31",
  });
  assert.equal(response.status, 400);
  assert.equal(errorCode(response), "TASK_DAY_INVALID");
});

await test("people with no part in a task cannot see it; the team view needs tasks.read", async () => {
  const made = await makeTask(ann.client, {
    title: "Private to Ann and Bob",
    assigneeId: bob.userId,
  });
  assert.equal((await eve.client.get(`/v1/tasks/${made.task.id}`)).status, 404);
  assert.equal(
    (await eve.client.patch(`/v1/tasks/${made.task.id}`, { status: "done" }))
      .status,
    404,
  );
  const team = await eve.client.get("/v1/tasks?scope=team");
  assert.equal(team.status, 403);
  assert.equal(errorCode(team), "TASK_FORBIDDEN");

  const seen = ok<TaskDetailResponse>(
    await admin.get(`/v1/tasks/${made.task.id}`),
  );
  assert.equal(seen.canManage, true);
  const everyone = ok<TaskListResponse>(
    await admin.get("/v1/tasks?scope=team"),
  );
  assert.ok(everyone.items.some((task) => task.id === made.task.id));
});

await test("the assignee changes a task; the timeline records each change", async () => {
  const made = await makeTask(ann.client, {
    title: "Write the report",
    assigneeId: bob.userId,
  });
  const doing = ok<TaskDetailResponse>(
    await bob.client.patch(`/v1/tasks/${made.task.id}`, {
      status: "doing",
      priority: "urgent",
      title: "Write the weekly report",
      dueOn: "2030-03-01",
    }),
  );
  assert.equal(doing.task.status, "doing");
  assert.equal(doing.task.priority, "urgent");
  assert.equal(doing.task.title, "Write the weekly report");
  assert.equal(doing.task.dueOn, "2030-03-01");
  const kinds = doing.events.map((event) => event.kind);
  for (const kind of ["status", "priority", "title", "due"]) {
    assert.ok(kinds.includes(kind as never), `timeline has ${kind}`);
  }
  const again = ok<TaskDetailResponse>(
    await bob.client.patch(`/v1/tasks/${made.task.id}`, { status: "doing" }),
  );
  assert.equal(again.events.length, doing.events.length, "no change, no event");

  const done = ok<TaskDetailResponse>(
    await bob.client.patch(`/v1/tasks/${made.task.id}`, { status: "done" }),
  );
  assert.equal(done.task.status, "done");
});

await test("only a manager gives a task to someone by changing it; others forward", async () => {
  const made = await makeTask(ann.client, {
    title: "Reassign me",
    assigneeId: bob.userId,
  });
  const refused = await bob.client.patch(`/v1/tasks/${made.task.id}`, {
    assigneeId: eve.userId,
  });
  assert.equal(refused.status, 403);
  const reassigned = ok<TaskDetailResponse>(
    await admin.patch(`/v1/tasks/${made.task.id}`, { assigneeId: eve.userId }),
  );
  assert.equal(reassigned.task.assignee?.id, eve.userId);
});

await test("the assignee forwards a task and keeps tracking it", async () => {
  const made = await makeTask(ann.client, {
    title: "Forward me",
    assigneeId: bob.userId,
  });
  const forwarded = ok<TaskDetailResponse>(
    await bob.client.post(`/v1/tasks/${made.task.id}/forward`, {
      assigneeId: eve.userId,
      note: "Eve knows this one",
    }),
  );
  assert.equal(forwarded.task.id, made.task.id, "keeps its number");
  assert.equal(forwarded.task.assignee?.id, eve.userId);
  assert.equal(forwarded.task.forwardedBy?.id, bob.userId);
  assert.ok(forwarded.events.some((event) => event.kind === "forwarded"));
  assert.equal(forwarded.comments[0]?.content, "Eve knows this one");

  const bobMine = ok<TaskListResponse>(await bob.client.get("/v1/tasks"));
  assert.ok(!bobMine.items.some((task) => task.id === made.task.id));
  const bobGiven = ok<TaskListResponse>(
    await bob.client.get("/v1/tasks?scope=given"),
  );
  assert.ok(bobGiven.items.some((task) => task.id === made.task.id));
  // The previous assignee can still open it.
  assert.equal((await bob.client.get(`/v1/tasks/${made.task.id}`)).status, 200);
  const eveMine = ok<TaskListResponse>(await eve.client.get("/v1/tasks"));
  assert.ok(eveMine.items.some((task) => task.id === made.task.id));

  const same = await bob.client.post(`/v1/tasks/${made.task.id}/forward`, {
    assigneeId: eve.userId,
  });
  assert.equal(same.status, 403, "no longer bob's to forward");
  const toSame = await eve.client.post(`/v1/tasks/${made.task.id}/forward`, {
    assigneeId: eve.userId,
  });
  assert.equal(toSame.status, 400);
  assert.equal(errorCode(toSame), "TASK_FORWARD_SAME");
  const toLearner = await eve.client.post(`/v1/tasks/${made.task.id}/forward`, {
    assigneeId: learner.userId,
  });
  assert.equal(toLearner.status, 400);
});

await test("an undo takes back one exact change, and is refused once there is a newer one", async () => {
  const made = await makeTask(ann.client, {
    title: "undo me",
    assigneeId: bob.userId,
  });
  const url = `/v1/tasks/${made.task.id}`;
  const read = async () => ok<TaskDetailResponse>(await admin.get(url)).task;
  const change = async (client: typeof ann.client, body: object) =>
    ok<TaskDetailResponse>(await client.patch(url, body)).change!;

  // To do, Doing, Done, and Doing again: the first Doing is not the newest.
  const first = await change(bob.client, { status: "doing" });
  assert.deepEqual(first.before, { status: "todo" });
  await change(admin, { status: "done" });
  const again = await change(admin, { status: "doing" });
  const late = await bob.client.patch(url, {
    ...first.before,
    undoes: first.id,
  });
  assert.equal(late.status, 409);
  assert.equal((await read()).status, "doing");
  // Another field changed meanwhile does not stand in the way.
  await change(admin, { priority: "urgent" });
  await change(admin, { ...again.before, undoes: again.id });
  assert.equal((await read()).status, "done");

  // The answer says who really had it, whatever the browser last saw.
  await change(admin, { assigneeId: eve.userId });
  const forwarded = ok<TaskDetailResponse>(
    await admin.post(`${url}/forward`, { assigneeId: ann.userId }),
  ).change!;
  assert.deepEqual(forwarded.before, { assigneeId: eve.userId });
  // Given on and back again: the same person, but no longer that hand over.
  await change(admin, { assigneeId: bob.userId });
  await change(admin, { assigneeId: ann.userId });
  const changed = await admin.patch(url, {
    ...forwarded.before,
    undoes: forwarded.id,
  });
  assert.equal(changed.status, 409);
  const back = await admin.post(`${url}/forward`, {
    ...forwarded.before,
    undoes: forwarded.id,
  });
  assert.equal(back.status, 409);
  assert.equal((await read()).assignee?.id, ann.userId);
});

await test("an undo of a hand over puts its giver and forwarder back, also after earlier undos", async () => {
  // Admin makes it and Ann gets it from them; Bob only ever gives it.
  const made = await makeTask(admin, {
    title: "hand me back",
    assigneeId: bob.userId,
  });
  const url = `/v1/tasks/${made.task.id}`;
  const read = async () => ok<TaskDetailResponse>(await admin.get(url)).task;
  const parties = async () => {
    const task = await read();
    return [
      task.assignee?.id ?? null,
      task.assignedBy?.id ?? null,
      task.forwardedBy?.id ?? null,
    ];
  };
  const given = async () =>
    ok<TaskListResponse>(
      await bob.client.get("/v1/tasks?scope=given&search=hand me back"),
    ).items.map((task) => task.id);
  const forward = async (who: typeof ann.client, body: object) => {
    const answer = ok<TaskDetailResponse>(
      await who.post(`${url}/forward`, body),
    );
    assert.doesNotMatch(JSON.stringify(answer), /"was"/);
    return answer.change!;
  };
  await forward(bob.client, { assigneeId: eve.userId });
  const before = [eve.userId, bob.userId, bob.userId];
  assert.deepEqual(await parties(), before);
  assert.deepEqual(await given(), [made.task.id]);

  // Twice over: a manager forwards it from Eve and then undoes that.
  for (let turn = 0; turn < 2; turn++) {
    const moved = await forward(admin, { assigneeId: ann.userId });
    assert.deepEqual(await given(), []);
    ok(await admin.patch(url, { ...moved.before, undoes: moved.id }));
    assert.deepEqual(await parties(), before);
    assert.deepEqual(await given(), [made.task.id]);
  }

  // Eve forwards it on and undoes that herself, twice: Eve made none of the
  // earlier hand overs, so must not show as who forwarded it.
  const kept = await makeTask(eve.client, { title: "eve's own" });
  const own = `/v1/tasks/${kept.task.id}`;
  for (let turn = 0; turn < 2; turn++) {
    const sent = ok<TaskDetailResponse>(
      await eve.client.post(`${own}/forward`, { assigneeId: ann.userId }),
    ).change!;
    const back = ok<TaskDetailResponse>(
      await eve.client.post(`${own}/forward`, {
        ...sent.before,
        undoes: sent.id,
      }),
    ).task;
    assert.equal(back.assignee?.id, eve.userId);
    assert.equal(back.assignedBy?.id, eve.userId);
    assert.equal(back.forwardedBy, null);
  }

  // An event from before this was kept: the undo writes as it used to.
  const old = await forward(admin, { assigneeId: ann.userId });
  await flow.database
    .updateTable("task_events")
    .set({ was: null })
    .where("id", "=", old.id)
    .execute();
  ok(await admin.patch(url, { ...old.before, undoes: old.id }));
  const [who, by, forwardedBy] = await parties();
  assert.equal(who, eve.userId);
  assert.notEqual(by, bob.userId);
  assert.notEqual(forwardedBy, bob.userId);
});

await test("an undo of a status change keeps since when it stood so", async () => {
  const made = await makeTask(ann.client, { title: "Long at it" });
  const url = `/v1/tasks/${made.task.id}`;
  ok(await ann.client.patch(url, { status: "doing" }));
  await flow.database
    .updateTable("tasks")
    .set({ status_changed_at: new Date("2020-01-01T00:00:00Z") })
    .where("id", "=", made.task.id)
    .execute();

  const done = ok<TaskDetailResponse>(
    await ann.client.patch(url, { status: "done" }),
  );
  const back = ok<TaskDetailResponse>(
    await ann.client.patch(url, {
      ...done.change!.before,
      undoes: done.change!.id,
    }),
  );
  assert.equal(back.task.status, "doing");
  assert.equal(back.task.statusChangedAt, "2020-01-01T00:00:00.000Z");
  assert.equal(back.task.stuck, true);
});

await test("only one's own hand over is undone, and never out of one's own sight", async () => {
  const forward = async (who: typeof ann.client, url: string, body: object) =>
    ok<TaskDetailResponse>(await who.post(`${url}/forward`, body));

  // Ann gives it to Bob, Bob to Eve. Eve names Bob's hand over to send it
  // back: an ordinary forward by Eve, so Ann does not get it again.
  const made = await makeTask(admin, {
    title: "not yours to undo",
    assigneeId: ann.userId,
  });
  const url = `/v1/tasks/${made.task.id}`;
  await forward(ann.client, url, { assigneeId: bob.userId });
  const bobs = (await forward(bob.client, url, { assigneeId: eve.userId }))
    .change!;
  const sent = (
    await forward(eve.client, url, { ...bobs.before, undoes: bobs.id })
  ).task;
  assert.equal(sent.assignee?.id, bob.userId);
  assert.equal(sent.assignedBy?.id, eve.userId);
  assert.equal(sent.forwardedBy?.id, eve.userId);
  assert.equal((await ann.client.get(url)).status, 404);

  // A manager takes it, loses the role and undoes: putting Ann back would
  // hide the task from them, so they stay as who forwarded it.
  const max = await signedUpLearner(flow, "tmmax");
  for (const role of [SYSTEM_ROLES.instructor, SYSTEM_ROLES.admin]) {
    await grantPlatformRole(flow.database, {
      userId: max.userId,
      roleId: role.id,
    });
  }
  const other = await makeTask(admin, {
    title: "taken and given back",
    assigneeId: ann.userId,
  });
  const own = `/v1/tasks/${other.task.id}`;
  await forward(ann.client, own, { assigneeId: bob.userId });
  const taken = ok<TaskDetailResponse>(
    await admin.post(`${own}/forward`, { assigneeId: max.userId }),
  );
  assert.equal(taken.task.assignee?.id, max.userId);
  await admin.patch(own, { assigneeId: bob.userId });
  const mine = (await forward(max.client, own, { assigneeId: max.userId }))
    .change!;
  await revokePlatformRole(flow.database, {
    userId: max.userId,
    roleId: SYSTEM_ROLES.admin.id,
  });
  // As the app does when a role is taken away.
  invalidateCache([cacheTags.rbac]);
  const cards = async () =>
    (
      await flow.database
        .selectFrom("task_forward_cards")
        .select("room_id")
        .where("task_id", "=", other.task.id)
        .execute()
    ).length;
  const before = await cards();
  const back = await forward(max.client, own, {
    ...mine.before,
    undoes: mine.id,
  });
  assert.equal(back.task.assignee?.id, bob.userId);
  assert.equal(back.task.assignedBy?.id, max.userId);
  assert.equal(back.task.forwardedBy?.id, max.userId);
  assert.equal((await max.client.get(own)).status, 200);
  assert.equal(await cards(), before + 1, "announced in chat");
});

await test("comments: add, edit your own, others cannot, a manager can delete", async () => {
  const made = await makeTask(ann.client, {
    title: "Discuss me",
    assigneeId: bob.userId,
  });
  const withComment = ok<TaskDetailResponse>(
    await bob.client.post(`/v1/tasks/${made.task.id}/comments`, {
      content: "Started on it",
    }),
    201,
  );
  assert.equal(withComment.task.commentCount, 1);
  const commentId = withComment.comments[0]!.id;
  assert.equal(withComment.comments[0]!.canChange, true);

  const edited = ok<TaskDetailResponse>(
    await bob.client.patch(`/v1/tasks/${made.task.id}/comments/${commentId}`, {
      content: "Started, half done",
    }),
  );
  assert.equal(edited.comments[0]!.content, "Started, half done");
  assert.ok(edited.comments[0]!.editedAt);

  const other = await ann.client.patch(
    `/v1/tasks/${made.task.id}/comments/${commentId}`,
    { content: "Mine now" },
  );
  assert.equal(other.status, 403);
  assert.equal(
    (
      await eve.client.post(`/v1/tasks/${made.task.id}/comments`, {
        content: "Hello",
      })
    ).status,
    404,
  );

  const removed = ok<TaskDetailResponse>(
    await admin.delete(`/v1/tasks/${made.task.id}/comments/${commentId}`),
  );
  assert.equal(removed.comments.length, 0);
  assert.equal(removed.task.commentCount, 0);
});

await test("lists filter, search by number or words, and count", async () => {
  const late = await makeTask(ann.client, {
    title: "Zebra crossing audit",
    assigneeId: eve.userId,
    dueOn: "2020-01-01",
  });
  const overdue = ok<TaskListResponse>(
    await eve.client.get("/v1/tasks?overdue=1"),
  );
  assert.ok(overdue.items.some((task) => task.id === late.task.id));
  assert.ok(overdue.items.every((task) => task.overdue));

  const byWords = ok<TaskListResponse>(
    await eve.client.get("/v1/tasks?search=zebra"),
  );
  assert.deepEqual(
    byWords.items.map((task) => task.id),
    [late.task.id],
  );
  const byNumber = ok<TaskListResponse>(
    await eve.client.get(`/v1/tasks?search=%23${late.task.id}`),
  );
  assert.ok(byNumber.items.some((task) => task.id === late.task.id));

  const stats = ok<{
    todo: number;
    overdue: number;
    people?: unknown[];
  }>(await eve.client.get("/v1/tasks/stats"));
  assert.ok(stats.todo >= 1);
  assert.ok(stats.overdue >= 1);
  assert.equal(stats.people, undefined);
  const teamStats = ok<{ people?: { person: { id: string } }[] }>(
    await admin.get("/v1/tasks/stats?scope=team"),
  );
  assert.ok(teamStats.people?.some((row) => row.person.id === eve.userId));

  const page = ok<TaskListResponse>(await eve.client.get("/v1/tasks?limit=1"));
  assert.equal(page.items.length, 1);
});

await test("the people a task can go to are the team, and learners are not", async () => {
  const team = ok<{ people: { id: string }[] }>(
    await ann.client.get("/v1/tasks/team"),
  );
  const ids = team.people.map((person) => person.id);
  assert.ok(ids.includes(bob.userId));
  assert.ok(!ids.includes(learner.userId));
  assert.equal((await learner.client.get("/v1/tasks/team")).status, 403);
});

/** A file opens as the bytes (disk) or a redirect to a signed link (object storage). */
function opened(response: { status: number }) {
  return response.status === 200 || response.status === 302;
}

function multipart(name: string, type: string, bytes: Buffer) {
  const boundary = "----taskflow";
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    payload: Buffer.concat([head, bytes, tail]),
    headers: { "content-type": `multipart/form-data; boundary=${boundary}` },
  };
}

async function upload(
  who: typeof ann.client,
  name = "shot.jpg",
  type = "image/jpeg",
) {
  const { payload, headers } = multipart(
    name,
    type,
    Buffer.from("fake-image-bytes"),
  );
  return await who.request<{
    id: string;
    name: string;
    url: string;
    kind: string;
  }>("POST", "/v1/tasks/attachments", payload, headers);
}

await test("files: upload, send with a task, open by those who may see it", async () => {
  const sent = ok<{ id: string; kind: string; url: string }>(
    await upload(ann.client),
    201,
  );
  assert.equal(sent.kind, "image");
  // Unsent: only the uploader opens it.
  assert.ok(opened(await ann.client.get(`/v1${sent.url}`)));
  assert.equal((await bob.client.get(`/v1${sent.url}`)).status, 404);

  const made = await makeTask(ann.client, {
    title: "With a screenshot",
    assigneeId: bob.userId,
    attachmentIds: [sent.id],
  });
  assert.equal(made.attachments.length, 1);
  assert.equal(made.task.attachmentCount, 1);
  assert.ok(opened(await bob.client.get(`/v1${sent.url}`)));
  assert.equal((await eve.client.get(`/v1${sent.url}`)).status, 404);
  assert.ok(opened(await admin.get(`/v1${sent.url}`)));

  // A sent file cannot be claimed again, nor someone else's.
  const again = await ann.client.post(`/v1/tasks/${made.task.id}/comments`, {
    content: "again",
    attachmentIds: [sent.id],
  });
  assert.equal(again.status, 400);
  assert.equal(errorCode(again), "TASK_ATTACHMENT_INVALID");
  const theirs = ok<{ id: string }>(await upload(bob.client), 201);
  const stolen = await ann.client.post("/v1/tasks", {
    title: "Stolen file",
    attachmentIds: [theirs.id],
  });
  assert.equal(stolen.status, 400);

  // A comment carries files too.
  const more = ok<{ id: string }>(
    await upload(bob.client, "notes.pdf", "application/pdf"),
    201,
  );
  const commented = ok<TaskDetailResponse>(
    await bob.client.post(`/v1/tasks/${made.task.id}/comments`, {
      content: "Notes attached",
      attachmentIds: [more.id],
    }),
    201,
  );
  assert.equal(commented.comments[0]?.attachments[0]?.name, "notes.pdf");

  assert.equal(
    (await upload(ann.client, "tool.exe", "application/x-msdownload")).status,
    415,
  );
  assert.equal((await upload(learner.client)).status, 403);
});

await test("a chat message becomes a task; its files come by reference; asking again answers the same task", async () => {
  const room = ok<{ room: { id: string } }>(
    await admin.post("/v1/chat/team-rooms", {
      title: "Tasks from chat",
      memberIds: [ann.userId, bob.userId],
    }),
    201,
  ).room.id;
  const said = ok<{ message: { seq: number } }>(
    await ann.client.post(`/v1/chat/rooms/${room}/messages`, {
      clientId: crypto.randomUUID(),
      body: "Please fix the broken checkout page",
    }),
    201,
  ).message;
  const storageKey = `protected/chat/${crypto.randomUUID()}.jpg`;
  await flow.database
    .insertInto("chat_uploads")
    .values({
      id: crypto.randomUUID(),
      owner_id: ann.userId,
      room_id: room,
      kind: "image",
      mime_type: "image/jpeg",
      file_name: "checkout.jpg",
      size_bytes: 16,
      width: null,
      height: null,
      duration_ms: null,
      waveform: null,
      storage_key: storageKey,
      status: "attached",
      message_seq: said.seq,
    })
    .execute();
  const dir = `${process.cwd()}/.data/chat-uploads`;
  await mkdir(dir, { recursive: true });
  const diskFile = `${dir}/${storageKey.split("/").pop()}`;
  await writeFile(diskFile, "fake-image-bytes");
  try {
    const made = ok<TaskDetailResponse>(
      await ann.client.post("/v1/tasks/from-message", {
        roomId: room,
        seq: said.seq,
        assigneeId: bob.userId,
      }),
      201,
    );
    assert.equal(made.task.title, "Please fix the broken checkout page");
    assert.equal(made.description, "Please fix the broken checkout page");
    assert.equal(made.task.source.kind, "chat");
    assert.equal(made.task.source.roomId, room);
    assert.equal(made.task.source.seq, said.seq);
    assert.equal(made.task.source.roomTitle, "Tasks from chat");
    assert.equal(made.attachments.length, 1);

    // Bob, not in the chat's membership for ann's view, still opens the file.
    assert.ok(opened(await bob.client.get(`/v1${made.attachments[0]!.url}`)));
    assert.equal(
      (await eve.client.get(`/v1${made.attachments[0]!.url}`)).status,
      404,
    );

    const again = ok<TaskDetailResponse>(
      await bob.client.post("/v1/tasks/from-message", {
        roomId: room,
        seq: said.seq,
      }),
    );
    assert.equal(again.task.id, made.task.id, "one task per message");

    // Not in the chat: no such message.
    const outsider = await eve.client.post("/v1/tasks/from-message", {
      roomId: room,
      seq: said.seq,
    });
    assert.equal(outsider.status, 404);

    // Chat clearing out its file rows must not delete a file a task uses.
    const uploadId = (
      await flow.database
        .selectFrom("chat_uploads")
        .select("id")
        .where("storage_key", "=", storageKey)
        .executeTakeFirstOrThrow()
    ).id;
    const unused = await flow.database
      .transaction()
      .execute((trx) =>
        createChatRepository().deleteUploadsKeepingShared(trx, [uploadId]),
      );
    assert.deepEqual(unused, [], "the task still uses the stored file");
    const after = ok<TaskDetailResponse>(
      await bob.client.get(`/v1/tasks/${made.task.id}`),
    );
    assert.equal(after.attachments.length, 1);
  } finally {
    await rm(diskFile, { force: true });
  }
});

async function notes(type: string, recipientId: string, title: string) {
  const rows = await flow.database
    .selectFrom("outbox_events")
    .select("payload")
    .where("event_type", "=", type)
    .execute();
  return rows
    .map((row) => row.payload as Record<string, unknown>)
    .filter(
      (payload) =>
        payload.recipientUserId === recipientId && payload.taskTitle === title,
    );
}

await test("people are told when a task is given, forwarded, discussed or finished (never about their own action)", async () => {
  const title = "Notify me about this";
  const made = await makeTask(ann.client, { title, assigneeId: bob.userId });
  assert.equal((await notes("task.assigned", bob.userId, title)).length, 1);
  assert.equal((await notes("task.assigned", ann.userId, title)).length, 0);
  assert.equal(
    (await notes("task.assigned", bob.userId, title))[0]!.deepLink,
    `/tasks/${made.task.id}`,
  );

  ok(
    await bob.client.post(`/v1/tasks/${made.task.id}/comments`, {
      content: "On it",
    }),
    201,
  );
  assert.equal((await notes("task.commented", ann.userId, title)).length, 1);
  assert.equal((await notes("task.commented", bob.userId, title)).length, 0);

  ok(
    await bob.client.post(`/v1/tasks/${made.task.id}/forward`, {
      assigneeId: eve.userId,
    }),
  );
  const forwarded = await notes("task.assigned", eve.userId, title);
  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0]!.forwarded, true);

  ok(await eve.client.patch(`/v1/tasks/${made.task.id}`, { status: "done" }));
  assert.equal((await notes("task.done", ann.userId, title)).length, 1);
  assert.equal((await notes("task.done", bob.userId, title)).length, 1);
  assert.equal((await notes("task.done", eve.userId, title)).length, 0);
});

await test("the daily reminder tells each assignee their open tasks, once a day", async () => {
  const reminders = createTaskReminders();
  const sent = async (day: string) =>
    (
      await flow.database
        .selectFrom("outbox_events")
        .select(["dedupe_key", "payload"])
        .where("event_type", "=", "task.reminder")
        .where("dedupe_key", "like", `%:${day}`)
        .execute()
    ).map((row) => row);

  // 07:30 in India: too early, and the day is not used up.
  assert.equal(
    await reminders.run(flow.database, new Date("2031-01-10T02:00:00Z")),
    0,
  );
  assert.deepEqual(await sent("2031-01-10"), []);

  // 11:30 in India.
  const at = new Date("2031-01-10T06:00:00Z");
  const queued = await reminders.run(flow.database, at);
  assert.ok(queued >= 1);
  const rows = await sent("2031-01-10");
  assert.equal(rows.length, queued);
  const evePayload = rows.find(
    (row) =>
      (row.payload as { recipientUserId: string }).recipientUserId ===
      eve.userId,
  )?.payload as
    { openCount: number; overdueCount: number; deepLink: string } | undefined;
  assert.ok(evePayload, "eve has open tasks");
  assert.ok(evePayload.overdueCount >= 1, "the audit task is late");
  assert.equal(evePayload.deepLink, "/tasks");

  assert.equal(await reminders.run(flow.database, at), 0, "once a day");
});

await test("the list says which rows may be changed, and counts all that match, with the rights of opening a task", async () => {
  const made = await makeTask(ann.client, {
    title: "rights-row for Bob",
    assigneeId: eve.userId,
  });
  await ok(
    await admin.post(`/v1/tasks/${made.task.id}/forward`, {
      assigneeId: bob.userId,
    }),
  );
  const row = async (who: typeof ann.client, query = "") =>
    ok<TaskListResponse>(await who.get(`/v1/tasks?search=rights-row${query}`));
  // Its maker and its assignee change it; who only had it does not.
  assert.equal((await row(bob.client)).items[0]?.canChange, true);
  assert.equal(
    (await row(ann.client, "&scope=given")).items[0]?.canChange,
    true,
  );
  assert.equal((await row(admin, "&scope=team")).items[0]?.canChange, true);
  // Eve had it and passed it on by the manager's hand: no part now.
  assert.equal((await row(eve.client)).total, 0);
  assert.equal((await row(eve.client, "&scope=given")).total, 0);
  const paged = await row(admin, "&scope=team&limit=1");
  assert.equal(paged.total, 1);
});

await test("status and priority take several choices and all but them; the counts narrow to a person", async () => {
  const mk = (title: string, body: Record<string, unknown> = {}) =>
    makeTask(admin, {
      title: `pick-${title}`,
      assigneeId: eve.userId,
      ...body,
    });
  await mk("low", { priority: "low" });
  await mk("late", { priority: "urgent", dueOn: "2020-01-01" });
  const doing = await mk("doing");
  await ok(
    await admin.patch(`/v1/tasks/${doing.task.id}`, { status: "doing" }),
  );
  const titles = async (query: string) =>
    ok<TaskListResponse>(
      await eve.client.get(`/v1/tasks?search=pick-&${query}`),
    )
      .items.map((task) => task.title)
      .sort();
  assert.deepEqual(await titles("status=overdue,doing"), [
    "pick-doing",
    "pick-late",
  ]);
  // A task without a day is not overdue, so it stays when overdue is left out.
  assert.deepEqual(await titles("status=overdue&exceptStatus=1"), [
    "pick-doing",
    "pick-low",
  ]);
  assert.deepEqual(await titles("priority=low,urgent"), [
    "pick-late",
    "pick-low",
  ]);
  assert.deepEqual(await titles("priority=low&exceptPriority=1"), [
    "pick-doing",
    "pick-late",
  ]);
  // The words the page sent before still work.
  assert.deepEqual(await titles("status=open"), [
    "pick-doing",
    "pick-late",
    "pick-low",
  ]);
  assert.equal((await eve.client.get("/v1/tasks?status=nonsense")).status, 400);

  // Somebody else's and nobody's, to tell Eve's numbers from the team's.
  await makeTask(ann.client, { title: "pick-other", assigneeId: bob.userId });
  await makeTask(ann.client, { title: "pick-nobody", assigneeId: null });
  const counts = ok<{ todo: number; doing: number; nobody: number }>(
    await admin.get(`/v1/tasks/stats?scope=team&assignee=${eve.userId}`),
  );
  const all = ok<{ todo: number; doing: number }>(
    await admin.get("/v1/tasks/stats?scope=team"),
  );
  assert.ok(counts.todo >= 2 && counts.todo < all.todo);
  assert.ok(counts.doing >= 1);
  assert.ok(counts.nobody >= 1);
});

await test("Manual review is open, never stuck, and only Done tells the giver", async () => {
  const title = "Test me by hand";
  const made = await makeTask(ann.client, {
    title,
    assigneeId: bob.userId,
    dueOn: "2020-01-01",
  });
  const move = async (status: string) =>
    ok<TaskDetailResponse>(
      await bob.client.patch(`/v1/tasks/${made.task.id}`, { status }),
    );
  const listed = async (query: string) =>
    ok<TaskListResponse>(
      await bob.client.get(`/v1/tasks?search=%23${made.task.id}&${query}`),
    ).items.some((task) => task.id === made.task.id);
  const stats = async () =>
    ok<TaskStatsResponse>(await bob.client.get("/v1/tasks/stats"));
  const team = async () =>
    ok<TaskStatsResponse>(await admin.get("/v1/tasks/stats?scope=team"));
  const bobRow = async () =>
    (await team()).people!.find((row) => row.person.id === bob.userId)!;

  await move("doing");
  const before = await stats();
  const rowBefore = await bobRow();
  const review = await move("review");
  assert.equal(review.task.status, "review");
  assert.ok(review.events.some((event) => event.to === "Manual review"));
  assert.equal(review.change?.before.status, "doing", "Undo can take it back");
  const after = await stats();
  assert.equal(after.review, before.review + 1);
  assert.equal(after.doing, before.doing - 1);
  assert.equal(after.done, before.done);
  assert.equal(after.overdue, before.overdue, "still overdue");
  const rowAfter = await bobRow();
  assert.equal(rowAfter.review, rowBefore.review + 1);
  assert.equal(rowAfter.doing, rowBefore.doing - 1);
  assert.equal(rowAfter.overdue, rowBefore.overdue);

  // Sat there for long: only Doing gets stuck.
  await flow.database
    .updateTable("tasks")
    .set({ status_changed_at: new Date("2020-01-01T00:00:00Z") })
    .where("id", "=", made.task.id)
    .execute();
  assert.equal(await listed("status=open"), true);
  assert.equal(await listed("status=review"), true);
  assert.equal(await listed("status=todo,review"), true);
  assert.equal(await listed("status=todo,doing"), false);
  assert.equal(await listed("status=review&exceptStatus=1"), false);
  assert.equal(await listed("overdue=1"), true);
  assert.equal(await listed("stuck=1"), false);
  assert.equal(await listed("status=stuck"), false);
  assert.equal((await stats()).stuck, after.stuck);
  assert.equal(
    ok<TaskDetailResponse>(await bob.client.get(`/v1/tasks/${made.task.id}`))
      .task.stuck,
    false,
  );
  assert.equal((await notes("task.done", ann.userId, title)).length, 0);

  // Not right yet: back to Doing, then tested and closed.
  assert.equal((await move("doing")).task.status, "doing");
  await move("review");
  assert.equal((await notes("task.done", ann.userId, title)).length, 0);
  assert.equal((await move("done")).task.status, "done");
  assert.equal((await notes("task.done", ann.userId, title)).length, 1);
  assert.equal(await listed("status=open"), false);

  // Open tasks nobody has count the ones in Manual review too.
  const nobody = (await team()).nobody!;
  const unowned = await makeTask(ann.client, {
    title: "Review me, nobody",
    assigneeId: null,
  });
  ok(
    await ann.client.patch(`/v1/tasks/${unowned.task.id}`, {
      status: "review",
    }),
  );
  assert.equal((await team()).nobody, nobody + 1);
});

await test("someone who left the team is kept out of every task, file and note", async () => {
  const hal = await signedUpLearner(flow, "tmhal");
  await grantPlatformRole(flow.database, {
    userId: hal.userId,
    roleId: SYSTEM_ROLES.instructor.id,
  });
  // Staff who may only look at tasks.
  const sid = await signedUpLearner(flow, "tmsid");
  const looker = ok<{ id: string }>(
    await admin.post("/v1/team/roles", {
      name: `Task looker ${Date.now()}`,
      permissions: ["tasks.read"],
    }),
    200,
  );
  await grantPlatformRole(flow.database, {
    userId: sid.userId,
    roleId: looker.id,
  });

  const given = await makeTask(admin, {
    title: "Hal has it",
    assigneeId: hal.userId,
    dueOn: "2020-01-01",
  });
  ok(await hal.client.patch(`/v1/tasks/${given.task.id}`, { status: "doing" }));
  await flow.database
    .updateTable("tasks")
    .set({ status_changed_at: new Date("2020-01-01T00:00:00Z") })
    .where("id", "=", given.task.id)
    .execute();
  const file = ok<{ id: string; url: string }>(await upload(hal.client), 201);
  const made = await makeTask(hal.client, {
    title: "Hal made it",
    assigneeId: bob.userId,
    attachmentIds: [file.id],
  });
  const commented = ok<TaskDetailResponse>(
    await hal.client.post(`/v1/tasks/${made.task.id}/comments`, {
      content: "Mine",
    }),
    201,
  );
  const comment = `/v1/tasks/${made.task.id}/comments/${commented.comments[0]!.id}`;
  const passed = await makeTask(hal.client, {
    title: "Hal passed it on",
    assigneeId: hal.userId,
  });
  ok(
    await hal.client.post(`/v1/tasks/${passed.task.id}/forward`, {
      assigneeId: ann.userId,
    }),
  );
  const unsent = ok<{ url: string }>(await upload(hal.client), 201);

  ok(await admin.put(`/v1/team/members/${hal.userId}/roles`, { roleIds: [] }));

  for (const { task } of [given, made, passed]) {
    const url = `/v1/tasks/${task.id}`;
    const answers = {
      open: await hal.client.get(url),
      change: await hal.client.patch(url, { status: "doing" }),
      comment: await hal.client.post(`${url}/comments`, { content: "Still" }),
      forward: await hal.client.post(`${url}/forward`, {
        assigneeId: eve.userId,
      }),
      remove: await hal.client.delete(url),
    };
    for (const [what, answer] of Object.entries(answers)) {
      assert.equal(answer.status, 404, `${what}: ${task.title}`);
    }
  }
  assert.equal(
    (await hal.client.patch(comment, { content: "Changed" })).status,
    404,
  );
  assert.equal((await hal.client.delete(comment)).status, 404);
  assert.equal((await hal.client.get(`/v1${file.url}`)).status, 404);
  assert.equal((await hal.client.get(`/v1${unsent.url}`)).status, 404);
  for (const query of ["", "?scope=given"]) {
    const list = ok<TaskListResponse>(
      await hal.client.get(`/v1/tasks${query}`),
    );
    assert.deepEqual([list.items, list.total], [[], 0]);
  }
  const counts = ok<Record<string, number>>(
    await hal.client.get("/v1/tasks/stats"),
  );
  assert.deepEqual(
    [counts.todo, counts.doing, counts.done, counts.overdue, counts.stuck],
    [0, 0, 0, 0, 0],
  );

  // No bell notice and no daily reminder reaches them any more.
  ok(
    await admin.post(`/v1/tasks/${given.task.id}/comments`, { content: "?" }),
    201,
  );
  ok(
    await bob.client.post(`/v1/tasks/${made.task.id}/comments`, {
      content: "Done soon",
    }),
    201,
  );
  ok(await bob.client.patch(`/v1/tasks/${made.task.id}`, { status: "done" }));
  for (const [type, title] of [
    ["task.commented", "Hal has it"],
    ["task.commented", "Hal made it"],
    ["task.done", "Hal made it"],
  ] as const) {
    assert.equal((await notes(type, hal.userId, title)).length, 0, title);
  }
  await createTaskReminders().run(
    flow.database,
    new Date("2032-01-10T06:00:00Z"),
  );
  const reminded = await flow.database
    .selectFrom("outbox_events")
    .select("dedupe_key")
    .where("dedupe_key", "=", `task.reminder:${hal.userId}:2032-01-10`)
    .execute();
  assert.equal(reminded.length, 0);

  // Their tasks are not lost: a manager finds them, late and stuck, and can
  // give them to somebody else.
  const theirs = `scope=team&assignee=${hal.userId}`;
  for (const query of ["", "&overdue=1", "&stuck=1"]) {
    const found = ok<TaskListResponse>(
      await admin.get(`/v1/tasks?${theirs}${query}`),
    );
    assert.deepEqual(
      found.items.map((task) => task.id),
      [given.task.id],
      query,
    );
  }
  const team = ok<{
    overdue: number;
    stuck: number;
    people: { person: { id: string } }[];
  }>(await admin.get(`/v1/tasks/stats?${theirs}`));
  assert.deepEqual([team.overdue, team.stuck], [1, 1]);
  assert.ok(team.people.some((row) => row.person.id === hal.userId));

  // The others keep what they had: the maker, the holder, and a looker.
  ok(await admin.get(`/v1/tasks/${given.task.id}`));
  ok(await bob.client.get(`/v1/tasks/${made.task.id}`));
  assert.ok(opened(await bob.client.get(`/v1${file.url}`)));
  ok(await ann.client.get(`/v1/tasks/${passed.task.id}`));
  ok(await sid.client.get(`/v1/tasks/${given.task.id}`));
  assert.ok(opened(await sid.client.get(`/v1${file.url}`)));
  ok(await sid.client.get("/v1/tasks?scope=team"));
  assert.equal(
    (await sid.client.patch(`/v1/tasks/${given.task.id}`, { status: "done" }))
      .status,
    403,
  );
  const moved = ok<TaskDetailResponse>(
    await admin.patch(`/v1/tasks/${given.task.id}`, {
      assigneeId: bob.userId,
    }),
  );
  assert.equal(moved.task.assignee?.id, bob.userId);
});

await test("a deleted comment's words and files are not sent or opened any more", async () => {
  const made = await makeTask(ann.client, {
    title: "Said too much",
    assigneeId: bob.userId,
  });
  const file = ok<{ id: string; url: string }>(await upload(bob.client), 201);
  const commented = ok<TaskDetailResponse>(
    await bob.client.post(`/v1/tasks/${made.task.id}/comments`, {
      content: "The secret is pineapple",
      attachmentIds: [file.id],
    }),
    201,
  );
  assert.ok(opened(await ann.client.get(`/v1${file.url}`)));

  ok(
    await bob.client.delete(
      `/v1/tasks/${made.task.id}/comments/${commented.comments[0]!.id}`,
    ),
  );
  const seen = ok<TaskDetailResponse>(
    await ann.client.get(`/v1/tasks/${made.task.id}`),
  );
  assert.doesNotMatch(JSON.stringify(seen), /pineapple/);
  assert.equal((await ann.client.get(`/v1${file.url}`)).status, 404);
  assert.equal((await admin.get(`/v1${file.url}`)).status, 404);
});

await flow.close();
