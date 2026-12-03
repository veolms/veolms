/**
 * Voice messages (and any chat file) forwarded on, through the real API:
 * a forward of a forward keeps playing after the person who first sent it
 * deletes the file and the message and the clean-up has run; a stored
 * file goes only when no message shows it any more; a file its sender
 * deleted is never copied on; one upload is never sent in two messages.
 */
// The flow tests' own database and settings, before the API's config is read.
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { sql } from "kysely";

import { createChatRetention } from "../../src/modules/chat/index.ts";
import { createChatRepository } from "../../src/modules/chat/shared/chat.repository.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);
const DAY_MS = 24 * 60 * 60 * 1000;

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

interface Message {
  seq: number;
  forwarded?: boolean;
  attachments: Array<{ id: string; name: string; kind: string }>;
}

/** A course group everyone may post in, with these learners in it. */
async function group(title: string, members: FlowClient[]) {
  const course = await createCourse(flow, { title, pricing: "free" });
  for (const member of members) await enrollForFree(member, course);
  const roomId = ok<{ room: { id: string } }>(
    await admin.post(`/v1/chat/courses/${course.id}/room`),
  ).room.id;
  ok(
    await admin.patch(`/v1/chat/rooms/${roomId}/settings`, {
      postingPolicy: "everyone",
    }),
  );
  return roomId;
}

/** Records nothing, but uploads and finishes a voice file as the app does. */
async function uploadVoice(client: FlowClient, roomId: string, name: string) {
  const started = ok<{ uploadId: string; uploadUrl: string }>(
    await client.post(`/v1/chat/rooms/${roomId}/uploads`, {
      kind: "audio",
      name,
      mimeType: "audio/webm",
      size: 3_000,
      durationMs: 2_000,
    }),
  );
  flow.storage.upload(started.uploadUrl);
  ok(await client.post(`/v1/chat/uploads/${started.uploadId}/complete`));
  return started.uploadId;
}

function sendWith(client: FlowClient, roomId: string, uploadIds: string[]) {
  return client.post<{ message: Message }>(
    `/v1/chat/rooms/${roomId}/messages`,
    {
      clientId: crypto.randomUUID(),
      // Each its own words: the chat refuses the same message sent again.
      body: `Voice ${crypto.randomUUID().slice(0, 8)}`,
      attachmentIds: uploadIds,
    },
  );
}

async function lastMessage(client: FlowClient, roomId: string) {
  const page = ok<{ messages: Message[] }>(
    await client.get(`/v1/chat/rooms/${roomId}/messages`),
  );
  return page.messages.at(-1)!;
}

async function storageKeyOf(uploadId: string) {
  const row = await flow.database
    .selectFrom("chat_uploads")
    .select("storage_key")
    .where("id", "=", uploadId)
    .executeTakeFirstOrThrow();
  return row.storage_key;
}

/** Deletes a message for everyone, as long ago as the restore window. */
async function deleteLongAgo(client: FlowClient, roomId: string, seq: number) {
  ok(
    await client.delete(
      `/v1/chat/rooms/${roomId}/messages/${seq}?for=everyone`,
    ),
  );
  await flow.database
    .updateTable("chat_messages")
    .set({ deleted_at: new Date(Date.now() - 60 * DAY_MS) })
    .where("room_id", "=", roomId)
    .where("seq", "=", String(seq))
    .execute();
}

const cleanUp = () =>
  createChatRetention(flow.services.storage).run(flow.database);

const ana = await signedUpLearner(flow, "voicea");
const ben = await signedUpLearner(flow, "voiceb");
const cara = await signedUpLearner(flow, "voicec");
const anaBen = await group("Voice One", [ana.client, ben.client]);
const benCara = await group("Voice Two", [ben.client, cara.client]);
const caraOnly = await group("Voice Three", [cara.client]);

await test("a forward of a forward keeps playing after the first sender deletes the file and the message, and the clean-up runs", async () => {
  const original = await uploadVoice(ana.client, anaBen, "Voice 1.weba");
  const sent = ok<{ message: Message }>(
    await sendWith(ana.client, anaBen, [original]),
    201,
  ).message;
  const key = await storageKeyOf(original);

  // Ben forwards it to Cara; Cara forwards Ben's forward on.
  ok(
    await ben.client.post("/v1/chat/forward", {
      fromRoomId: anaBen,
      seqs: [sent.seq],
      toRoomIds: [benCara],
    }),
  );
  const forward = await lastMessage(cara.client, benCara);
  assert.equal(forward.forwarded, true);
  ok(
    await cara.client.post("/v1/chat/forward", {
      fromRoomId: benCara,
      seqs: [forward.seq],
      toRoomIds: [caraOnly],
    }),
  );
  const again = await lastMessage(cara.client, caraOnly);
  assert.equal(again.forwarded, true);
  assert.equal(again.attachments[0]!.kind, "audio");

  // Ana frees the space and deletes her message; Ben deletes his forward.
  ok(
    await ana.client.post("/v1/storage/me/files/delete", {
      files: [{ source: "chat", id: original }],
    }),
  );
  await deleteLongAgo(ana.client, anaBen, sent.seq);
  await deleteLongAgo(ben.client, benCara, forward.seq);
  await cleanUp();

  assert.equal(
    (await ana.client.get(`/v1/chat/uploads/${original}`)).status,
    404,
  );
  // Cara's forward of the forward still opens, and its file is stored.
  const opened = await cara.client.get(
    `/v1/chat/uploads/${again.attachments[0]!.id}`,
  );
  assert.equal(opened.status, 302, "the forwarded voice message opens");
  assert.equal(flow.storage.has(key), true, "the stored file is kept");

  // Once no message shows it any more, the stored file goes too.
  await deleteLongAgo(cara.client, caraOnly, again.seq);
  await cleanUp();
  assert.equal(
    flow.storage.has(key),
    false,
    "a file nothing shows any more is deleted from storage",
  );
});

await test("two copies of one file removed by the same clean-up free the stored file", async () => {
  const upload = await uploadVoice(ben.client, benCara, "Voice 2.weba");
  const sent = ok<{ message: Message }>(
    await sendWith(ben.client, benCara, [upload]),
    201,
  ).message;
  const key = await storageKeyOf(upload);
  ok(
    await cara.client.post("/v1/chat/forward", {
      fromRoomId: benCara,
      seqs: [sent.seq],
      toRoomIds: [caraOnly],
    }),
  );
  const copy = await lastMessage(cara.client, caraOnly);
  await deleteLongAgo(ben.client, benCara, sent.seq);
  await deleteLongAgo(cara.client, caraOnly, copy.seq);
  await cleanUp();
  assert.equal(
    flow.storage.has(key),
    false,
    "each copy used to keep the file for the other, for ever",
  );
});

await test("a file its sender deleted is never copied on by a forward", async () => {
  const upload = await uploadVoice(ben.client, benCara, "Voice 3.weba");
  ok(await sendWith(ben.client, benCara, [upload]), 201);
  ok(
    await ben.client.post("/v1/storage/me/files/delete", {
      files: [{ source: "chat", id: upload }],
    }),
  );
  // As a forward that read the message just before the file was deleted.
  await assert.rejects(
    createChatRepository().copyUploadsForForward(flow.database, {
      sourceRoomId: benCara,
      sourceIds: [upload],
      ownerId: cara.userId,
      roomId: caraOnly,
    }),
  );
  const copies = await flow.database
    .selectFrom("chat_uploads")
    .select("id")
    .where("storage_key", "=", await storageKeyOf(upload))
    .execute();
  assert.equal(copies.length, 1, "no copy points at the deleted file");
});

await test("one uploaded file is never sent in two messages, even at the same moment", async () => {
  const upload = await uploadVoice(ana.client, anaBen, "Voice 4.weba");
  const answers = await Promise.all([
    sendWith(ana.client, anaBen, [upload]),
    sendWith(ana.client, anaBen, [upload]),
  ]);
  assert.deepEqual(
    answers.map((answer) => answer.status).sort(),
    [201, 400],
    JSON.stringify(answers.map((answer) => answer.body)),
  );
  const shown = await sql<{ seq: string }>`
    select seq from chat_messages
    where room_id = ${anaBen}::uuid
      and attachments @> ${JSON.stringify([{ id: upload }])}::jsonb
  `.execute(flow.database);
  assert.equal(shown.rows.length, 1, "the file is in exactly one message");
});

await test("a broken voice recording is refused before it is sent; a whole one goes", async () => {
  // As a browser tab opened before the 3 Dec 2026 fix sent them: a stray
  // recorder's piece ahead of the file's own start (procodrr.com, seq 466-470).
  const start = (bytes: Buffer) =>
    ana.client.post<{ uploadId: string; uploadUrl: string }>(
      `/v1/chat/rooms/${anaBen}/uploads`,
      {
        kind: "audio",
        name: "Voice 5.weba",
        mimeType: "audio/webm",
        size: bytes.length,
        durationMs: 2_000,
      },
    );
  const cluster = Buffer.from([0x43, 0xb6, 0x75, 0x01, 0xff, 0xff]);
  const header = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42]);
  const rest = Buffer.alloc(3_000, 7);

  const broken = Buffer.concat([cluster, header, rest]);
  const bad = ok<{ uploadId: string; uploadUrl: string }>(await start(broken));
  flow.storage.upload(bad.uploadUrl, broken);
  const refused = await ana.client.post(
    `/v1/chat/uploads/${bad.uploadId}/complete`,
  );
  assert.equal(refused.status, 400);
  assert.equal(
    (refused.body.error as { code: string }).code,
    "CHAT_VOICE_BROKEN",
  );
  const unsent = await sendWith(ana.client, anaBen, [bad.uploadId]);
  assert.notEqual(unsent.status, 201, "a broken file is never in a message");

  const whole = Buffer.concat([header, cluster, rest]);
  const good = ok<{ uploadId: string; uploadUrl: string }>(await start(whole));
  flow.storage.upload(good.uploadUrl, whole);
  ok(await ana.client.post(`/v1/chat/uploads/${good.uploadId}/complete`));
  ok(await sendWith(ana.client, anaBen, [good.uploadId]), 201);
});

await flow.close();
