/**
 * Opening a private chat with its first message in one request
 * (POST /chat/direct with `message`): the chat is made once and the message
 * sent into it; a double click sends it once; an existing chat is reused;
 * a block refuses it and leaves no chat behind; the clean-up after a
 * refused first message never removes a chat someone has written in.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createChatRepository } from "../../src/modules/chat/shared/chat.repository.ts";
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
for (const learner of [a, b, c]) await enrollForFree(learner.client, course);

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

await flow.close();
