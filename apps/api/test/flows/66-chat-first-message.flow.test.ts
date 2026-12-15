/**
 * Opening a private chat with its first message in one request
 * (POST /chat/direct with `message`): the chat is made once and the message
 * sent into it; a double click sends it once; an existing chat is reused;
 * a block refuses it and leaves no chat behind; the clean-up after a
 * refused first message never removes a chat someone has written in; the
 * other person's open stream is told of the chat before its first message
 * (also when another request opened it and has not announced it yet); a
 * person's card shows when they were online only where you may message them.
 */
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createChatRepository } from "../../src/modules/chat/shared/chat.repository.ts";
import { getChatRuntime } from "../../src/modules/chat/shared/chat.runtime.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const course = await createCourse(flow, {
  title: "First Message Course",
  pricing: "free",
});
const a = await signedUpLearner(flow, "firsta");
const b = await signedUpLearner(flow, "firstb");
const c = await signedUpLearner(flow, "firstc");
const f = await signedUpLearner(flow, "firstf");
for (const learner of [a, b, c, f]) await enrollForFree(learner.client, course);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Started {
  room: { id: string; directStatus: string | null };
  created: boolean;
  message?: { seq: number; body: string; sender: { id: string } | null };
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

function start(
  client: FlowClient,
  userId: string,
  body: string,
  clientId = crypto.randomUUID(),
) {
  return client.post<Started>("/v1/chat/direct", {
    userId,
    message: { clientId, body },
  });
}

async function bodies(client: FlowClient, roomId: string) {
  return ok<{ messages: Array<{ body: string }> }>(
    await client.get(`/v1/chat/rooms/${roomId}/messages`),
  ).messages.map((m) => m.body);
}

async function directRoomsBetween(one: string, other: string) {
  return flow.database
    .selectFrom("chat_rooms")
    .select("id")
    .where("kind", "=", "direct")
    .where("direct_key", "=", [one, other].sort().join(":"))
    .execute();
}

const group = ok<{ room: { id: string } }>(
  await admin.post(`/v1/chat/courses/${course.id}/room`),
);
ok(
  await admin.patch(`/v1/chat/rooms/${group.room.id}/settings`, {
    directMessagesAllowed: true,
  }),
);

let dm = "";

await test("a first message opens the chat as a request and is sent in it", async () => {
  const clientId = crypto.randomUUID();
  const started = ok<Started>(
    await start(
      a.client,
      b.userId,
      "Hi, could you share your notes?",
      clientId,
    ),
    201,
  );
  assert.equal(started.created, true);
  assert.equal(started.room.directStatus, "requested");
  assert.equal(started.message?.body, "Hi, could you share your notes?");
  assert.equal(started.message?.sender?.id, a.userId);
  dm = started.room.id;
  assert.deepEqual(await bodies(a.client, dm), [
    "Hi, could you share your notes?",
  ]);

  // A double click: the same id again is the same chat and message.
  const again = ok<Started>(
    await start(
      a.client,
      b.userId,
      "Hi, could you share your notes?",
      clientId,
    ),
  );
  assert.equal(again.created, false);
  assert.equal(again.room.id, dm);
  assert.equal(again.message?.seq, started.message?.seq);
  assert.deepEqual(await bodies(a.client, dm), [
    "Hi, could you share your notes?",
  ]);
  assert.equal((await directRoomsBetween(a.userId, b.userId)).length, 1);
});

await test("the other person's first message reuses the chat and accepts it", async () => {
  const answered = ok<Started>(
    await start(b.client, a.userId, "Sure, here they are"),
  );
  assert.equal(answered.created, false);
  assert.equal(answered.room.id, dm);
  assert.equal(answered.room.directStatus, "accepted");
  assert.equal(answered.message?.body, "Sure, here they are");
  assert.deepEqual(await bodies(a.client, dm), [
    "Hi, could you share your notes?",
    "Sure, here they are",
  ]);
});

await test("without a message, opening a chat answers as before", async () => {
  const opened = ok<Started>(
    await a.client.post<Started>("/v1/chat/direct", { userId: b.userId }),
  );
  assert.equal(opened.room.id, dm);
  assert.equal(opened.message, undefined);
});

await test("a blocked person's first message is refused and leaves no chat", async () => {
  ok(await c.client.put(`/v1/chat/blocks/${a.userId}`));
  const refused = await start(a.client, c.userId, "hello?");
  assert.equal(refused.status, 403);
  assert.equal(
    (refused.body as { error?: { code?: string } }).error?.code,
    "CHAT_BLOCKED",
  );
  assert.equal((await directRoomsBetween(a.userId, c.userId)).length, 0);
});

await test("the clean-up after a refused first message keeps a chat with messages", async () => {
  const repository = createChatRepository();
  // `dm` has messages (another request may have written in it meanwhile).
  assert.equal(await repository.deleteRoomIfEmpty(flow.database, dm), false);
  assert.equal((await directRoomsBetween(a.userId, b.userId)).length, 1);
  assert.deepEqual(await bodies(a.client, dm), [
    "Hi, could you share your notes?",
    "Sure, here they are",
  ]);

  // A chat still empty is removed.
  const { room } = await repository.insertRoom(flow.database, {
    id: crypto.randomUUID(),
    kind: "team",
    created_by: a.userId,
  });
  assert.ok(room);
  assert.equal(
    await repository.deleteRoomIfEmpty(flow.database, room.id),
    true,
  );
  assert.equal(
    await flow.database
      .selectFrom("chat_rooms")
      .select("id")
      .where("id", "=", room.id)
      .executeTakeFirst(),
    undefined,
  );
});

await test("a person's card shows when they were online only where you may message them", async () => {
  interface Card {
    messageBlocked: string | null;
    directRoomId: string | null;
    peerPresence: { online: boolean; lastSeenAt: string | null } | null;
  }
  // A course whose group does not allow private chats.
  const closed = await createCourse(flow, {
    title: "No Private Chats Course",
    pricing: "free",
  });
  const d = await signedUpLearner(flow, "firstd");
  const e = await signedUpLearner(flow, "firste");
  for (const learner of [d, e]) await enrollForFree(learner.client, closed);
  const closedGroup = ok<{ room: { id: string } }>(
    await admin.post(`/v1/chat/courses/${closed.id}/room`),
  );
  ok(
    await admin.patch(`/v1/chat/rooms/${closedGroup.room.id}/settings`, {
      directMessagesAllowed: false,
    }),
  );
  const notAllowed = ok<Card>(
    await d.client.get(`/v1/chat/people/${e.userId}`),
  );
  assert.equal(notAllowed.messageBlocked, "notAllowed");
  assert.equal(notAllowed.peerPresence, null);

  // Blocked: no presence either.
  const blocked = ok<Card>(await a.client.get(`/v1/chat/people/${c.userId}`));
  assert.equal(blocked.messageBlocked, "blocked");
  assert.equal(blocked.peerPresence, null);

  // A classmate you may message, and one you already chat with: shown.
  const allowed = ok<Card>(await b.client.get(`/v1/chat/people/${c.userId}`));
  assert.equal(allowed.messageBlocked, null);
  assert.ok(allowed.peerPresence, "presence of a classmate you may message");
  const chatting = ok<Card>(await a.client.get(`/v1/chat/people/${b.userId}`));
  assert.equal(chatting.directRoomId, dm);
  assert.ok(chatting.peerPresence, "presence of someone you chat with");
});

await flow.app.listen({ port: 0, host: "127.0.0.1" });

/** Opens a chat stream as this person; everything it receives, as text. */
async function openStream(client: FlowClient) {
  const { port } = flow.app.server.address() as AddressInfo;
  const cookie = [...client.cookies]
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  const received: string[] = [];
  const request = http.get({
    host: "127.0.0.1",
    port,
    path: "/v1/chat/stream",
    headers: { cookie },
  });
  const response = await new Promise<http.IncomingMessage>(
    (resolve, reject) => {
      request.on("response", resolve);
      request.on("error", reject);
    },
  );
  assert.equal(response.statusCode, 200);
  response.setEncoding("utf8");
  response.on("data", (chunk: string) => received.push(chunk));
  const text = () => received.join("");
  async function waitFor(needle: string, what: string) {
    for (let i = 0; i < 80 && !text().includes(needle); i += 1)
      await sleep(100);
    assert.ok(text().includes(needle), what);
  }
  await waitFor("event: ready", "the stream says ready");
  // The LISTEN connection opens with the first stream: give it a moment.
  await sleep(1_000);
  return { text, waitFor, close: () => request.destroy() };
}

/** The other person's stream joined the chat before its first message. */
function assertAddedFirst(text: string, roomId: string, body: string) {
  const added = text.indexOf(
    `event: chat.room_added\ndata: {"roomId":"${roomId}"}`,
  );
  const message = text.indexOf(body);
  assert.ok(added >= 0, "the chat was announced");
  assert.ok(message >= 0, "the first message arrived");
  assert.ok(added < message, "announced before its first message");
}

await test("the other person's stream hears of a new chat before its first message", async (t) => {
  const stream = await openStream(c.client);
  t.after(() => stream.close());
  const started = ok<Started>(
    await start(b.client, c.userId, "Hello from b, first time"),
    201,
  );
  assert.equal(started.created, true);
  await stream.waitFor("Hello from b, first time", "the message arrived live");
  assertAddedFirst(stream.text(), started.room.id, "Hello from b, first time");
});

await test("a chat another request opened but has not announced is announced before the first message", async (t) => {
  // Request A made the chat (f → c) and has not sent or announced yet.
  const repository = createChatRepository();
  const stream = await openStream(c.client);
  t.after(() => stream.close());
  const { room } = await repository.insertRoom(flow.database, {
    id: crypto.randomUUID(),
    kind: "direct",
    direct_key: [f.userId, c.userId].sort().join(":"),
    direct_status: "requested",
    requested_by: f.userId,
    created_by: f.userId,
  });
  assert.ok(room);
  await repository.ensureMembers(flow.database, [
    { roomId: room.id, userId: f.userId },
    { roomId: room.id, userId: c.userId, state: "pending" },
  ]);

  // Request B reuses it and sends first.
  const reused = ok<Started>(
    await start(f.client, c.userId, "Hello from f, reused chat"),
  );
  assert.equal(reused.created, false);
  assert.equal(reused.room.id, room.id);
  await stream.waitFor("Hello from f, reused chat", "the message arrived live");
  assertAddedFirst(stream.text(), room.id, "Hello from f, reused chat");

  // Request A's own send is then refused: its clean-up keeps the chat
  // (it has B's message), which B has already announced.
  assert.equal(
    await repository.deleteRoomIfEmpty(flow.database, room.id),
    false,
  );
  assert.deepEqual(await bodies(f.client, room.id), [
    "Hello from f, reused chat",
  ]);
  assert.deepEqual(await bodies(c.client, room.id), [
    "Hello from f, reused chat",
  ]);
});

await test("a request that loses the insert race announces the chat before its first message", async (t) => {
  const g = await signedUpLearner(flow, "firstg");
  const h = await signedUpLearner(flow, "firsth");
  for (const learner of [g, h]) await enrollForFree(learner.client, course);
  const key = [g.userId, h.userId].sort().join(":");
  const repository = createChatRepository();
  const stream = await openStream(h.client);
  t.after(() => stream.close());

  // Request A made the chat (g → h) and has not sent or announced yet.
  const { room } = await repository.insertRoom(flow.database, {
    id: crypto.randomUUID(),
    kind: "direct",
    direct_key: key,
    direct_status: "requested",
    requested_by: g.userId,
    created_by: g.userId,
  });
  assert.ok(room);
  await repository.ensureMembers(flow.database, [
    { roomId: room.id, userId: g.userId },
    { roomId: room.id, userId: h.userId, state: "pending" },
  ]);

  // Request B's first look finds no chat (A's insert was not visible yet),
  // so its insert hits the unique key and loses: created is false.
  const live = getChatRuntime(flow.app, flow.database).repository;
  const realFind = live.findDirectRoom;
  let blinded = true;
  live.findDirectRoom = async (...args) =>
    blinded ? ((blinded = false), undefined) : realFind.apply(live, args);
  t.after(() => {
    live.findDirectRoom = realFind;
  });
  const lost = ok<Started>(
    await start(g.client, h.userId, "Hello from g, lost the race"),
  );
  assert.equal(blinded, false, "the first look was blinded");
  assert.equal(lost.created, false);
  assert.equal(lost.room.id, room.id);
  await stream.waitFor(
    "Hello from g, lost the race",
    "the message arrived live",
  );
  assertAddedFirst(stream.text(), room.id, "Hello from g, lost the race");

  // Request A's own send is then refused: its clean-up keeps the chat.
  assert.equal(
    await repository.deleteRoomIfEmpty(flow.database, room.id),
    false,
  );
  assert.equal((await directRoomsBetween(g.userId, h.userId)).length, 1);
  assert.deepEqual(await bodies(h.client, room.id), [
    "Hello from g, lost the race",
  ]);
});

await flow.close();
