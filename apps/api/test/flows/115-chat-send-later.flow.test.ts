/**
 * Chat messages sent later (`/schedule`), through the real API: a message
 * goes out once at its time, however many servers look and whatever happens
 * around it; only its sender can see or change it; only the team may use it;
 * the number that may wait holds; and its files are still there days later.
 */
// The flow tests' own database and settings, before the API's config is read.
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import type { ChatMessage, ChatScheduledMessage } from "@veolms/contracts";
import { sql } from "kysely";

import {
  createChatRetention,
  createScheduledMessages,
} from "../../src/modules/chat/index.ts";
import {
  createMessagesService,
  type MessagesService,
} from "../../src/modules/chat/messages/messages.service.ts";
import { createScheduledService } from "../../src/modules/chat/scheduled/scheduled.service.ts";
import { getChatRuntime } from "../../src/modules/chat/shared/chat.runtime.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
// A second API server on the same database, with a timed job of its own.
const second = await startFlowApp();
const admin = await signedInAdmin(flow);
const HOUR = 60 * 60 * 1000;

/**
 * One look by this server. Its own timed job runs in the test too and may
 * have taken the message: done only when no server is in the middle of one.
 */
async function worker(server: FlowApp) {
  await servers.get(server)!.sendDue();
  for (let look = 0; look < 100; look += 1) {
    const busy = await flow.database
      .selectFrom("chat_scheduled_messages")
      .select("id")
      .where("claimed_until", ">", new Date())
      .executeTakeFirst();
    if (!busy) return;
    await sleep(50);
  }
}
/** The service of this server, with `send` as it is on a bad day. */
function withSend(
  badDay: (send: MessagesService["send"]) => MessagesService["send"],
) {
  const runtime = getChatRuntime(flow.app, flow.database);
  const messages = createMessagesService(runtime);
  return createScheduledService(runtime, {
    ...messages,
    send: badDay(messages.send),
  });
}
const servers = new Map(
  [flow, second].map((server) => [server, createScheduledMessagesOf(server)]),
);
function createScheduledMessagesOf(server: FlowApp) {
  // The server is already listening: hooks can no longer be added, and the
  // chat's shared pieces exist since it started.
  return createScheduledMessages(server.app, server.database);
}

interface List {
  messages: ChatScheduledMessage[];
  limit: number;
}
interface Message {
  seq: number;
  body: string;
  attachments: Array<{ id: string }>;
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

function refused(
  response: { status: number; body: { error?: { code?: string } } },
  status: number,
  code: string,
) {
  assert.deepEqual(
    [response.status, response.body.error?.code],
    [status, code],
  );
}

/** Someone on the team (any role but student), signed in again with it. */
async function teamMember(label: string) {
  const account = await signedUpLearner(flow, label);
  const role = await flow.database
    .selectFrom("roles")
    .select("id")
    .where("name", "=", "reviewer")
    .executeTakeFirst();
  const roleId = role?.id ?? crypto.randomUUID();
  if (!role) {
    await flow.database
      .insertInto("roles")
      .values({ id: roleId, name: "reviewer" })
      .execute();
  }
  await flow.database
    .insertInto("user_roles")
    .values({ user_id: account.userId, role_id: roleId })
    .execute();
  const client = flow.visitor();
  await client.signIn(account.learner.email);
  return { ...account, client };
}

const later = (ms = HOUR) => new Date(Date.now() + ms).toISOString();
let words = 0;
/** Each its own words: the chat refuses the same message sent again. */
const text = (about: string) => `${about} ${(words += 1)}`;

const schedule = (
  client: FlowClient,
  roomId: string,
  body: string,
  more: Record<string, unknown> = {},
) =>
  client.post<{ scheduled: ChatScheduledMessage }>("/v1/chat/scheduled", {
    clientId: crypto.randomUUID(),
    roomId,
    body,
    sendAt: later(),
    ...more,
  });

const waitingOf = async (client: FlowClient) =>
  ok<List>(await client.get("/v1/chat/scheduled"));

const find = async (client: FlowClient, id: string) =>
  (await waitingOf(client)).messages.find((message) => message.id === id);

/** How often these words are in the chat. */
async function timesIn(client: FlowClient, roomId: string, body: string) {
  const { messages } = ok<{ messages: Message[] }>(
    await client.get(`/v1/chat/rooms/${roomId}/messages`),
  );
  return messages.filter((message) => message.body === body).length;
}

/** Its time has come (a minute ago). */
async function makeDue(id: string, database = flow.database) {
  await database
    .updateTable("chat_scheduled_messages")
    .set({
      send_at: new Date(Date.now() - 60_000),
      next_try_at: new Date(Date.now() - 60_000),
    })
    .where("id", "=", id)
    .execute();
}

const clear = (userId: string) =>
  flow.database
    .deleteFrom("chat_scheduled_messages")
    .where("sender_id", "=", userId)
    .execute();

async function uploadPhoto(client: FlowClient, roomId: string, name: string) {
  const started = ok<{ uploadId: string; uploadUrl: string }>(
    await client.post(`/v1/chat/rooms/${roomId}/uploads`, {
      kind: "image",
      name,
      mimeType: "image/png",
      size: 2_000,
      width: 10,
      height: 10,
    }),
  );
  flow.storage.upload(started.uploadUrl);
  ok(await client.post(`/v1/chat/uploads/${started.uploadId}/complete`));
  return started.uploadId;
}

const ana = await teamMember("latera");
const ben = await teamMember("laterb");
const learner = await signedUpLearner(flow, "laterl");
const course = await createCourse(flow, {
  title: "Send later",
  pricing: "free",
});
await enrollForFree(learner.client, course);
const team = ok<{ room: { id: string } }>(
  await admin.post("/v1/chat/team-rooms", {
    title: "Later team",
    memberIds: [ana.userId, ben.userId],
  }),
  201,
).room.id;
const group = ok<{ room: { id: string } }>(
  await admin.post(`/v1/chat/courses/${course.id}/room`),
).room.id;

await test("two servers looking at the same moment send it once", async () => {
  const bodies = Array.from({ length: 12 }, () => text("Once"));
  await clear(ana.userId);
  ok(await admin.patch("/v1/chat/settings", { maxScheduledPerPerson: 100 }));
  for (const body of bodies) {
    const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
      await schedule(ana.client, team, body),
      201,
    );
    assert.equal(await timesIn(ben.client, team, body), 0, "not before");
    await makeDue(scheduled.id);
  }
  await Promise.all([
    worker(flow),
    worker(second),
    worker(flow),
    worker(second),
  ]);
  for (const body of bodies) {
    assert.equal(await timesIn(ben.client, team, body), 1, body);
  }
  assert.deepEqual((await waitingOf(ana.client)).messages, []);
});

await test("changing, deleting or sending it now while it goes out never sends twice and never lies", async () => {
  await clear(ana.userId);
  const ended = new Map<string, number>();
  for (let round = 0; round < 12; round += 1) {
    const body = text("Race");
    const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
      await schedule(ana.client, team, body),
      201,
    );
    await makeDue(scheduled.id);
    const path = `/v1/chat/scheduled/${scheduled.id}`;
    const edited = `${body} changed`;
    const act = [
      () => ana.client.delete(path),
      () => ana.client.patch(path, { body: edited, sendAt: later() }),
      () => ana.client.post(`${path}/send`),
    ][round % 3]!;
    const [answer] = await Promise.all([act(), worker(flow), worker(second)]);
    assert.ok([200, 404, 409].includes(answer.status), String(answer.status));
    const goesOut = answer.status !== 200 || round % 3 === 2;
    if (goesOut) {
      const sent = await timesIn(ben.client, team, body);
      assert.equal(sent, 1, "refused, or sent now: it is in the chat once");
      assert.equal(await find(ana.client, scheduled.id), undefined);
    } else {
      const sent = await timesIn(ben.client, team, body);
      assert.equal(sent, 0, "it said done, so it was not sent");
      const still = await find(ana.client, scheduled.id);
      assert.equal(still?.body, round % 3 === 1 ? edited : undefined);
    }
    ended.set(body, goesOut ? 1 : 0);
  }
  // Looked at once more when all is over: no second one came late.
  await Promise.all([worker(flow), worker(second)]);
  for (const [body, times] of ended) {
    assert.equal(await timesIn(ben.client, team, body), times, body);
  }
});

await test("while a server is sending it, a change is refused with plain words", async () => {
  await clear(ana.userId);
  const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(ana.client, team, text("Held")),
    201,
  );
  const token = crypto.randomUUID();
  const claim = (until: Date) =>
    flow.database
      .updateTable("chat_scheduled_messages")
      .set({ claim_token: token, claimed_until: until })
      .where("id", "=", scheduled.id)
      .execute();
  await claim(new Date(Date.now() + 60_000));
  const path = `/v1/chat/scheduled/${scheduled.id}`;
  refused(await ana.client.delete(path), 409, "CHAT_SCHEDULED_SENDING");
  refused(
    await ana.client.patch(path, { body: "Other" }),
    409,
    "CHAT_SCHEDULED_SENDING",
  );
  refused(await ana.client.post(`${path}/send`), 409, "CHAT_SCHEDULED_SENDING");
  // That server died: the message is the sender's again, and the dead one's
  // claim is worth nothing even if it wakes up.
  await claim(new Date(Date.now() - 1_000));
  ok(await ana.client.patch(path, { body: text("After") }));
  const row = await flow.database
    .selectFrom("chat_scheduled_messages")
    .select("claim_token")
    .where("id", "=", scheduled.id)
    .executeTakeFirstOrThrow();
  assert.equal(row.claim_token, null);
});

await test("a server that lost its claim in the middle of a send sends nothing", async () => {
  await clear(ben.userId);
  const photo = await uploadPhoto(ben.client, team, "claim.png");
  const body = text("Lost claim");
  const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(ben.client, team, body, { attachmentIds: [photo] }),
    201,
  );
  // Another server took it over right before this one saves the message.
  const slow = withSend((send) => async (...args) => {
    await flow.database
      .updateTable("chat_scheduled_messages")
      .set({ claim_token: crypto.randomUUID() })
      .where("id", "=", scheduled.id)
      .execute();
    return send(...args);
  });
  await assert.rejects(slow.sendNow(ben.userId, scheduled.id));
  assert.equal(await timesIn(ana.client, team, body), 0);
  const file = await flow.database
    .selectFrom("chat_uploads")
    .select("status")
    .where("id", "=", photo)
    .executeTakeFirstOrThrow();
  assert.equal(file.status, "waiting");

  // The other one died too: the next one sends it, with its file.
  await flow.database
    .updateTable("chat_scheduled_messages")
    .set({ claimed_until: new Date(Date.now() - 1_000) })
    .where("id", "=", scheduled.id)
    .execute();
  await makeDue(scheduled.id);
  await worker(second);
  assert.equal(await timesIn(ana.client, team, body), 1);
});

await test("Send now never says it failed when the message was sent", async () => {
  await clear(ben.userId);
  const body = text("Sent, then a fault");
  const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(ben.client, team, body),
    201,
  );
  const faulty = withSend((send) => async (...args) => {
    await send(...args);
    throw new Error("The connection dropped");
  });
  assert.deepEqual(await faulty.sendNow(ben.userId, scheduled.id), {
    ok: true,
  });
  assert.equal(await timesIn(ana.client, team, body), 1);
});

await test("Send now never says it was sent when its claim was taken back and it was not", async () => {
  await clear(ben.userId);
  const body = text("Taken back, then a fault");
  const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(ben.client, team, body),
    201,
  );
  // As when someone's account is deleted, right before the database fails.
  const faulty = withSend(() => async () => {
    await flow.database
      .updateTable("chat_scheduled_messages")
      .set({ claim_token: null, claimed_until: null })
      .where("id", "=", scheduled.id)
      .execute();
    throw new Error("The connection dropped");
  });
  await assert.rejects(
    faulty.sendNow(ben.userId, scheduled.id),
    /connection dropped/,
  );
  assert.equal(await timesIn(ana.client, team, body), 0);
});

await test("who was mentioned comes back with the text on Undo", async () => {
  await clear(ben.userId);
  const { display_name: name } = await flow.database
    .selectFrom("users")
    .select("display_name")
    .where("id", "=", ana.userId)
    .executeTakeFirstOrThrow();
  const body = `Hello @${name} and @everyone`;
  const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(ben.client, team, body, {
      mentions: [ana.userId],
      mentionAll: true,
    }),
    201,
  );
  const { mentions, mentionAll } = scheduled;
  assert.deepEqual(
    { mentions, mentionAll },
    {
      mentions: [ana.userId],
      mentionAll: true,
    },
  );
  const path = `/v1/chat/scheduled/${scheduled.id}`;
  const change = async (patch: object) =>
    ok<{ scheduled: ChatScheduledMessage }>(await ben.client.patch(path, patch))
      .scheduled;

  const without = await change({ body: "Hello" });
  assert.deepEqual(without.mentions, []);
  assert.equal(without.mentionAll, false);
  const undone = await change({ body, mentions, mentionAll });
  assert.deepEqual(undone.mentions, [ana.userId]);
  assert.equal(undone.mentionAll, true);
});

await test("the same request twice at once is one message, and both hear so", async () => {
  await clear(ben.userId);
  const photo = await uploadPhoto(ben.client, team, "twice.png");
  const same = { clientId: crypto.randomUUID(), attachmentIds: [photo] };
  const body = text("Twice at once");
  const answers = await Promise.all(
    [1, 2, 3].map(() => schedule(ben.client, team, body, same)),
  );
  const ids = answers.map(
    (answer) =>
      ok<{ scheduled: ChatScheduledMessage }>(answer, 201).scheduled.id,
  );
  assert.equal(new Set(ids).size, 1);
  assert.equal((await waitingOf(ben.client)).messages.length, 1);
});

await test("the most that may wait holds with two requests at once, and a lower number deletes nothing", async () => {
  await clear(ana.userId);
  ok(await admin.patch("/v1/chat/settings", { maxScheduledPerPerson: 10 }));
  const answers = await Promise.all(
    Array.from({ length: 13 }, () => schedule(ana.client, team, text("Limit"))),
  );
  assert.equal(answers.filter((a) => a.status === 201).length, 10);
  for (const answer of answers.filter((a) => a.status !== 201)) {
    refused(answer, 409, "CHAT_SCHEDULE_LIMIT");
    assert.equal(answer.body.error?.message, "All 10 are waiting already");
  }

  ok(await admin.patch("/v1/chat/settings", { maxScheduledPerPerson: 5 }));
  const list = await waitingOf(ana.client);
  assert.deepEqual([list.messages.length, list.limit], [10, 5]);
  const over = await schedule(ana.client, team, text("Over"));
  assert.equal(over.body.error?.message, "Only 5 can wait, you have 10");

  // Undo needs a place too: another message may have taken it.
  ok(await admin.patch("/v1/chat/settings", { maxScheduledPerPerson: 10 }));
  const [first] = list.messages;
  ok(await ana.client.delete(`/v1/chat/scheduled/${first!.id}`));
  ok(await schedule(ana.client, team, text("Took the place")), 201);
  refused(
    await ana.client.post(`/v1/chat/scheduled/${first!.id}/restore`),
    409,
    "CHAT_SCHEDULE_LIMIT",
  );

  for (const wrong of [0, 101, 2.5]) {
    assert.equal(
      (await admin.patch("/v1/chat/settings", { maxScheduledPerPerson: wrong }))
        .status,
      400,
    );
  }
  assert.equal(
    (await ana.client.patch("/v1/chat/settings", { maxScheduledPerPerson: 9 }))
      .status,
    403,
    "only chat managers change it",
  );
});

await test("nobody else can see, change, delete or send it, an admin included", async () => {
  await clear(ana.userId);
  const body = text("Private");
  const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(ana.client, team, body),
    201,
  );
  const path = `/v1/chat/scheduled/${scheduled.id}`;
  for (const stranger of [ben.client, admin]) {
    assert.equal(await find(stranger, scheduled.id), undefined);
    for (const answer of [
      await stranger.patch(path, { body: "Mine now" }),
      await stranger.delete(path),
      await stranger.post(`${path}/restore`),
      await stranger.post(`${path}/send`),
    ]) {
      refused(answer, 404, "CHAT_SCHEDULED_GONE");
    }
  }
  assert.equal((await flow.visitor().get("/v1/chat/scheduled")).status, 401);
  assert.equal((await find(ana.client, scheduled.id))?.body, body);
});

await test("a learner is refused and is not told it exists", async () => {
  type Rooms = { rooms: Array<{ id: string; me: { canSchedule?: boolean } }> };
  const canSchedule = async (client: FlowClient, roomId: string) =>
    ok<Rooms>(await client.get("/v1/chat/rooms")).rooms.find(
      (room) => room.id === roomId,
    )?.me.canSchedule;
  assert.equal(await canSchedule(learner.client, group), false);
  assert.equal(await canSchedule(ana.client, team), true);

  const refusal = [403, "CHAT_SCHEDULE_NOT_ALLOWED"] as const;
  refused(await schedule(learner.client, group, "Later"), ...refusal);
  refused(await learner.client.get("/v1/chat/scheduled"), ...refusal);
});

await test("a time that is over, an empty message and a chat you are not in are refused", async () => {
  await clear(ana.userId);
  refused(
    await schedule(ana.client, team, "Late", { sendAt: later(-1_000) }),
    400,
    "CHAT_SCHEDULE_TIME_OVER",
  );
  refused(
    await schedule(ana.client, team, "Far", { sendAt: later(800 * 24 * HOUR) }),
    400,
    "CHAT_SCHEDULE_TOO_FAR",
  );
  assert.equal((await schedule(ana.client, team, "   ")).status, 400);
  const other = ok<{ room: { id: string } }>(
    await admin.post("/v1/chat/team-rooms", {
      title: "Without Ana",
      memberIds: [ben.userId],
    }),
    201,
  ).room.id;
  refused(await schedule(ana.client, other, "Hello"), 403, "CHAT_NO_ACCESS");
  assert.equal((await waitingOf(ana.client)).messages.length, 0);

  // An answer that was lost: asking again is the same message, not another.
  const again = { clientId: crypto.randomUUID() };
  const body = text("Asked twice");
  ok(await schedule(ana.client, team, body, again), 201);
  ok(await schedule(ana.client, team, body, again), 201);
  assert.equal((await waitingOf(ana.client)).messages.length, 1);
});

await test("removed, blocked or gone before the time: it is not sent and the list says why", async () => {
  // Removed from the chat.
  const leaving = await teamMember("laterx");
  const room = ok<{ room: { id: string } }>(
    await admin.post("/v1/chat/team-rooms", {
      title: "Soon without them",
      memberIds: [leaving.userId, ben.userId],
    }),
    201,
  ).room.id;
  const body = text("Too late");
  const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(leaving.client, room, body),
    201,
  );
  await flow.database
    .updateTable("chat_members")
    .set({ state: "left" })
    .where("room_id", "=", room)
    .where("user_id", "=", leaving.userId)
    .execute();
  await makeDue(scheduled.id);
  await worker(flow);
  assert.equal(await timesIn(ben.client, room, body), 0);
  assert.equal(
    (await find(leaving.client, scheduled.id))?.problem,
    "You are not in this chat any more.",
  );

  // Back in the chat: a new time makes it wait again, Send now sends it.
  await flow.database
    .updateTable("chat_members")
    .set({ state: "active" })
    .where("room_id", "=", room)
    .where("user_id", "=", leaving.userId)
    .execute();
  const path = `/v1/chat/scheduled/${scheduled.id}`;
  ok(await leaving.client.patch(path, { sendAt: later() }));
  assert.equal((await find(leaving.client, scheduled.id))?.problem, null);
  ok(await leaving.client.post(`${path}/send`));
  assert.equal(await timesIn(ben.client, room, body), 1);

  // Blocked by the other person of a private chat.
  const dm = ok<{ room: { id: string } }>(
    await admin.post("/v1/chat/direct", { userId: leaving.userId }),
    201,
  ).room.id;
  const toPeer = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(leaving.client, dm, text("Hi there")),
    201,
  ).scheduled;
  ok(await admin.put(`/v1/chat/blocks/${leaving.userId}`));
  await makeDue(toPeer.id);
  await worker(second);
  assert.equal(
    (await find(leaving.client, toPeer.id))?.problem,
    "You can't send messages to this person.",
  );
  refused(
    await leaving.client.post(`/v1/chat/scheduled/${toPeer.id}/send`),
    403,
    "CHAT_BLOCKED",
  );
  assert.ok(await find(leaving.client, toPeer.id), "it stays in the list");
  ok(await leaving.client.delete(`/v1/chat/scheduled/${toPeer.id}`));

  // The account is gone.
  const orphan = text("From nobody");
  const last = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(leaving.client, room, orphan),
    201,
  ).scheduled;
  await flow.database
    .updateTable("users")
    .set({ is_deleted: true })
    .where("id", "=", leaving.userId)
    .execute();
  await makeDue(last.id);
  await worker(flow);
  assert.equal(await timesIn(ben.client, room, orphan), 0);
});

await test("a short fault or slow mode only makes it later", async () => {
  await clear(ana.userId);
  // In a course group Ana is a member like any other: slow mode counts.
  await enrollForFree(ana.client, course);
  ok(
    await admin.patch(`/v1/chat/rooms/${group}/settings`, {
      postingPolicy: "everyone",
    }),
  );
  const body = text("Slow");
  const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(ana.client, group, body),
    201,
  );
  await flow.database
    .updateTable("chat_rooms")
    .set({ slow_mode_seconds: 3_600 })
    .where("id", "=", group)
    .execute();
  // Ana wrote a moment ago, so slow mode makes her wait.
  await ana.client.post(`/v1/chat/rooms/${group}/messages`, {
    clientId: crypto.randomUUID(),
    body: text("Just now"),
  });
  await makeDue(scheduled.id);
  await worker(flow);
  assert.equal(await timesIn(learner.client, group, body), 0);
  assert.equal((await find(ana.client, scheduled.id))?.problem, null);

  await flow.database
    .updateTable("chat_rooms")
    .set({ slow_mode_seconds: 0 })
    .where("id", "=", group)
    .execute();
  await makeDue(scheduled.id);
  await worker(second);
  assert.equal(await timesIn(learner.client, group, body), 1);
});

await test("a real fault is tried again, and told to the sender after a day", async () => {
  await clear(ben.userId);
  const broken = withSend(() => () => Promise.reject(new Error("Broken")));
  // This server's own timed job may be quicker now and then: once more.
  const fail = async (sendAt: Date) => {
    for (;;) {
      const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
        await schedule(ben.client, team, text("Fault")),
        201,
      );
      await flow.database
        .updateTable("chat_scheduled_messages")
        .set({ send_at: sendAt, next_try_at: sendAt })
        .where("id", "=", scheduled.id)
        .execute();
      await broken.sendDue();
      const row = await find(ben.client, scheduled.id);
      if (row) return row;
    }
  };
  const once = await fail(new Date(Date.now() - 60_000));
  assert.equal(once.problem, null);
  await makeDue(once.id);
  await worker(flow);
  assert.equal(await timesIn(ana.client, team, once.body), 1);

  const old = await fail(new Date(Date.now() - 25 * HOUR));
  assert.equal(old.problem, "It could not be sent.");
});

await test("a private reply whose quoted message is gone is sent without the quote", async () => {
  const quoted = ok<{ message: Message }>(
    await ben.client.post(`/v1/chat/rooms/${team}/messages`, {
      clientId: crypto.randomUUID(),
      body: text("Quoted"),
    }),
    201,
  ).message;
  const direct = ok<{ room: { id: string } }>(
    await admin.post("/v1/chat/direct", { userId: ben.userId }),
    201,
  ).room.id;
  const body = text("Private reply");
  const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(admin, direct, body, {
      replyToSeq: quoted.seq,
      replyToRoomId: team,
    }),
    201,
  );
  ok(await ben.client.delete(`/v1/chat/rooms/${team}/messages/${quoted.seq}`));
  await makeDue(scheduled.id);
  await worker(flow);
  const { messages } = ok<{ messages: ChatMessage[] }>(
    await admin.get(`/v1/chat/rooms/${direct}/messages`),
  );
  assert.deepEqual(
    messages.filter((one) => one.body === body).map((one) => one.replyTo),
    [null],
  );
});

await test("a message that goes out by itself does not mark what others wrote as read", async () => {
  await clear(ben.userId);
  const say = async (client: FlowClient, about: string) =>
    ok<{ message: Message }>(
      await client.post(`/v1/chat/rooms/${team}/messages`, {
        clientId: crypto.randomUUID(),
        body: text(about),
      }),
      201,
    ).message.seq;
  const readUpTo = async () => {
    await getChatRuntime(flow.app, flow.database).receipts.flush();
    const { room } = ok<{ room: { me: { lastReadSeq: number } } }>(
      await ben.client.get(`/v1/chat/rooms/${team}`),
    );
    return room.me.lastReadSeq;
  };
  const sendLater = async () => {
    const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
      await schedule(ben.client, team, text("By itself")),
      201,
    );
    await makeDue(scheduled.id);
    await worker(flow);
  };
  // Everything read: his own message leaves nothing unread.
  const own = await say(ben.client, "All read");
  await sendLater();
  assert.equal(await readUpTo(), own + 1);
  // The admin wrote while he was away.
  await say(admin, "Not seen yet");
  await sendLater();
  assert.equal(await readUpTo(), own + 1);
});

await test("its files wait with it: still there after the clean-up, and only its own", async () => {
  await clear(ana.userId);
  const photo = await uploadPhoto(ana.client, team, "wait.png");
  const swap = await uploadPhoto(ana.client, team, "swap.png");
  const body = text("With a photo");
  const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(ana.client, team, body, { attachmentIds: [photo] }),
    201,
  );
  assert.deepEqual(
    scheduled.attachments.map((file) => file.name),
    ["wait.png"],
  );
  // Held: neither another waiting message nor a normal one can take it.
  for (const answer of [
    await schedule(ana.client, team, "Same", { attachmentIds: [photo] }),
    await schedule(ben.client, team, "Theirs", { attachmentIds: [swap] }),
    await ana.client.post(`/v1/chat/rooms/${team}/messages`, {
      clientId: crypto.randomUUID(),
      body: "Same file",
      attachmentIds: [photo],
    }),
  ]) {
    refused(answer, 400, "CHAT_UPLOAD_NOT_READY");
  }

  // Uploaded days ago: the clean-up of unsent files leaves it alone.
  const old = sql<Date>`now() - interval '3 days'`;
  const age = () =>
    flow.database
      .updateTable("chat_uploads")
      .set({ created_at: old })
      .where("id", "in", [photo, swap])
      .execute();
  const exists = async (id: string) =>
    Boolean(
      await flow.database
        .selectFrom("chat_uploads")
        .select("id")
        .where("id", "=", id)
        .executeTakeFirst(),
    );
  const cleanUp = async () => {
    await createChatRetention(flow.services.storage).run(flow.database);
    const { createUploadsService } =
      await import("../../src/modules/chat/uploads/uploads.service.ts");
    const { getChatRuntime } =
      await import("../../src/modules/chat/shared/chat.runtime.ts");
    const { createMessagesService } =
      await import("../../src/modules/chat/messages/messages.service.ts");
    const runtime = getChatRuntime(flow.app, flow.database);
    await createUploadsService(
      runtime,
      createMessagesService(runtime),
      flow.services.storage,
    ).purge();
  };

  // Another file in its place, then back: the one taken out is let go.
  const path = `/v1/chat/scheduled/${scheduled.id}`;
  ok(await ana.client.patch(path, { attachmentIds: [photo, swap] }));
  ok(await ana.client.patch(path, { attachmentIds: [photo] }));
  await age();
  await cleanUp();
  assert.equal(await exists(photo), true, "the waiting file is kept");
  assert.equal(await exists(swap), false, "the one taken out is cleaned up");

  await makeDue(scheduled.id);
  await worker(flow);
  const { messages } = ok<{ messages: Message[] }>(
    await ben.client.get(`/v1/chat/rooms/${team}/messages`),
  );
  assert.deepEqual(
    messages.find((m) => m.body === body)?.attachments.map((f) => f.id),
    [photo],
  );

  // Deleted: Undo brings it back whole; later its file is let go.
  const unwanted = await uploadPhoto(ana.client, team, "gone.png");
  const gone = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(ana.client, team, "", { attachmentIds: [unwanted] }),
    201,
  ).scheduled;
  const goneByPath = `/v1/chat/scheduled/${gone.id}`;
  ok(await ana.client.delete(goneByPath));
  assert.equal(await find(ana.client, gone.id), undefined);
  ok(await ana.client.post(`${goneByPath}/restore`));
  assert.equal((await find(ana.client, gone.id))?.attachments.length, 1);
  ok(await ana.client.delete(goneByPath));
  await flow.database
    .updateTable("chat_scheduled_messages")
    .set({ deleted_at: sql<Date>`now() - interval '1 hour'` })
    .where("id", "=", gone.id)
    .execute();
  await worker(flow);
  await flow.database
    .updateTable("chat_uploads")
    .set({ created_at: old })
    .where("id", "=", unwanted)
    .execute();
  await cleanUp();
  assert.equal(await exists(unwanted), false);

  // Its words are gone, but a device that was closed since then and asks for
  // the same message once more does not bring it back.
  const left = await flow.database
    .selectFrom("chat_scheduled_messages")
    .select(["client_id", "body", "attachment_ids"])
    .where("id", "=", gone.id)
    .executeTakeFirstOrThrow();
  assert.deepEqual([left.body, left.attachment_ids], ["", []]);
  refused(
    await schedule(ana.client, team, "Again", { clientId: left.client_id }),
    404,
    "CHAT_SCHEDULED_GONE",
  );
  refused(
    await ana.client.post(`${goneByPath}/restore`),
    404,
    "CHAT_SCHEDULED_GONE",
  );
  await flow.database
    .updateTable("chat_scheduled_messages")
    .set({ deleted_at: sql<Date>`now() - interval '31 days'` })
    .where("id", "=", gone.id)
    .execute();
  await worker(flow);
  const kept = await flow.database
    .selectFrom("chat_scheduled_messages")
    .select("id")
    .where("id", "=", gone.id)
    .execute();
  assert.deepEqual(kept, []);
});

await test("a file its sender deleted in Storage: the list says so, and it is not sent without it", async () => {
  await clear(ana.userId);
  const photo = await uploadPhoto(ana.client, team, "freed.png");
  const body = text("Freed");
  const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(ana.client, team, body, { attachmentIds: [photo] }),
    201,
  );
  ok(
    await ana.client.post("/v1/storage/me/files/delete", {
      files: [{ source: "chat", id: photo }],
    }),
  );
  assert.equal(
    (await find(ana.client, scheduled.id))?.problem,
    "A file of this message was deleted.",
  );
  await makeDue(scheduled.id);
  await worker(flow);
  assert.equal(await timesIn(ben.client, team, body), 0);
});

await test("new files still going up hold it for a moment, never for ever", async () => {
  await clear(ana.userId);
  const body = text("Hold");
  const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(ana.client, team, body),
    201,
  );
  ok(
    await ana.client.patch(`/v1/chat/scheduled/${scheduled.id}`, {
      uploading: true,
    }),
  );
  // Another time meanwhile, also from another device, lets nothing go early.
  ok(
    await ana.client.patch(`/v1/chat/scheduled/${scheduled.id}`, {
      sendAt: later(),
    }),
  );
  await makeDue(scheduled.id);
  await worker(flow);
  assert.equal(await timesIn(ben.client, team, body), 0);
  await flow.database
    .updateTable("chat_scheduled_messages")
    .set({ held_until: new Date(Date.now() - 1_000) })
    .where("id", "=", scheduled.id)
    .execute();
  await worker(flow);
  assert.equal(await timesIn(ben.client, team, body), 1);
});

await test("its files are there: it is not held any more", async () => {
  await clear(ana.userId);
  const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(ana.client, team, text("Not held")),
    201,
  );
  const path = `/v1/chat/scheduled/${scheduled.id}`;
  ok(await ana.client.patch(path, { uploading: true }));
  ok(await ana.client.patch(path, { uploading: false }));
  const { held_until: held } = await flow.database
    .selectFrom("chat_scheduled_messages")
    .select("held_until")
    .where("id", "=", scheduled.id)
    .executeTakeFirstOrThrow();
  assert.equal(held, null);
});

await test("a file taken for later while the clean-up runs is kept", async () => {
  await clear(ana.userId);
  const photo = await uploadPhoto(ana.client, team, "just-in-time.png");
  await flow.database
    .updateTable("chat_uploads")
    .set({ created_at: sql<Date>`now() - interval '3 days'` })
    .where("id", "=", photo)
    .execute();
  const { createUploadsService } =
    await import("../../src/modules/chat/uploads/uploads.service.ts");
  const runtime = getChatRuntime(flow.app, flow.database);
  // The message is scheduled between the first look and the delete.
  let looks = 0;
  const repository: typeof runtime.repository = {
    ...runtime.repository,
    async listRemovableUploads(...args) {
      const rows = await runtime.repository.listRemovableUploads(...args);
      looks += 1;
      if (looks > 1) return rows;
      assert.ok(rows.some((row) => row.id === photo));
      ok(
        await schedule(ana.client, team, text("Just in time"), {
          attachmentIds: [photo],
        }),
        201,
      );
      return rows;
    },
  };
  await createUploadsService(
    { ...runtime, repository },
    createMessagesService(runtime),
    flow.services.storage,
  ).purge();
  const [waits] = (await waitingOf(ana.client)).messages;
  assert.deepEqual(
    [waits?.problem, waits?.attachments.map((file) => file.id)],
    [null, [photo]],
  );
});

// Last: it stops the servers of this file.
await test("a server that died while sending: the next one sends what became due", async () => {
  await clear(ben.userId);
  const body = text("After a restart");
  const { scheduled } = ok<{ scheduled: ChatScheduledMessage }>(
    await schedule(ben.client, team, body),
    201,
  );
  await second.close();
  await flow.database
    .updateTable("chat_scheduled_messages")
    .set({
      send_at: new Date(Date.now() - HOUR),
      next_try_at: new Date(Date.now() - HOUR),
      claim_token: crypto.randomUUID(),
      claimed_until: new Date(Date.now() - 1_000),
    })
    .where("id", "=", scheduled.id)
    .execute();
  await flow.close();

  const restarted = await startFlowApp();
  try {
    const count = async () =>
      Number(
        (
          await restarted.database
            .selectFrom("chat_messages")
            .select(sql<string>`count(*)`.as("n"))
            .where("room_id", "=", team)
            .where("body", "=", body)
            .executeTakeFirstOrThrow()
        ).n,
      );
    // By its own timed job, which looks as soon as the server is up.
    for (let i = 0; i < 50 && (await count()) === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(await count(), 1);
  } finally {
    await restarted.close();
  }
});
