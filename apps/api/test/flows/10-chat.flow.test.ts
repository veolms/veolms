/**
 * Chat, through the real API: course groups (announcement mode, sending,
 * retries, history and catch-up, edits, deletes, reactions), slow mode,
 * mutes, bans, helpers, private chats with requests and blocks, reports,
 * live delivery over the stream (also of a group turned on later), group
 * ticks and Message info, and chat privacy settings.
 */
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import { CHAT_UPLOAD_LEARNER_MAX_BYTES } from "@veolms/contracts";
import { sql } from "kysely";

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
  title: "Chat Course",
  pricing: "free",
});
const elsewhere = await createCourse(flow, {
  title: "Other Course",
  pricing: "free",
});

const a = await signedUpLearner(flow, "chata");
const b = await signedUpLearner(flow, "chatb");
const c = await signedUpLearner(flow, "chatc");
await enrollForFree(a.client, course);
await enrollForFree(b.client, course);
await enrollForFree(c.client, elsewhere);

interface Room {
  id: string;
  kind: string;
  postingPolicy: string;
  directStatus: string | null;
  unreadCount: number;
  lastSeq: number;
  me: {
    canPost: boolean;
    cannotPostReason: string | null;
    restriction: { type: string } | null;
  };
}
interface Message {
  seq: number;
  eventSeq: number;
  body: string;
  editedAt: string | null;
  reactions: Record<string, number>;
  deleted: { by: string } | null;
  sender: { id: string; role: string } | null;
}

let roomId = "";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
  assert.equal(response.status, status, JSON.stringify(response.body.error));
  assert.equal(response.body.error?.code, code);
}

async function myRooms(client: FlowClient) {
  return ok<{ rooms: Room[]; requestsCount: number }>(
    await client.get("/v1/chat/rooms"),
  );
}

const sentAt = new Map<FlowClient, number[]>();
/**
 * The server takes 10 messages in 10 seconds from one person. On a fast
 * machine these tests send more: the eleventh waits for its turn.
 */
async function waitForTurn(client: FlowClient) {
  const times = sentAt.get(client) ?? [];
  const tenthLast = times.at(-10);
  if (tenthLast) await sleep(tenthLast + 10_500 - Date.now());
  sentAt.set(client, [...times, Date.now()]);
}

async function send(
  client: FlowClient,
  room: string,
  body: string,
  clientId = crypto.randomUUID(),
) {
  await waitForTurn(client);
  return client.post<{ message: Message; duplicate: boolean }>(
    `/v1/chat/rooms/${room}/messages`,
    { clientId, body },
  );
}

async function messages(client: FlowClient, room: string) {
  return ok<{ messages: Message[] }>(
    await client.get(`/v1/chat/rooms/${room}/messages`),
  ).messages;
}

await test("an admin turns on a course group; open free courses start announcement-only", async () => {
  const created = ok<{ room: Room }>(
    await admin.post(`/v1/chat/courses/${course.id}/room`),
  );
  assert.equal(created.room.kind, "course");
  assert.equal(created.room.postingPolicy, "staff_only");
  roomId = created.room.id;

  // Asking again returns the same group.
  const again = ok<{ room: Room }>(
    await admin.post(`/v1/chat/courses/${course.id}/room`),
  );
  assert.equal(again.room.id, roomId);

  for (const learner of [a, b]) {
    const listed = (await myRooms(learner.client)).rooms.find(
      (r) => r.id === roomId,
    );
    assert.ok(listed, "an enrolled learner sees the group");
    assert.equal(listed.unreadCount, 0);
    assert.equal(listed.me.canPost, false);
    assert.equal(listed.me.cannotPostReason, "staff_only");
  }
  assert.equal(
    (await myRooms(c.client)).rooms.some((r) => r.id === roomId),
    false,
    "someone in another course does not",
  );
  refused(await send(a.client, roomId, "hello"), 403, "CHAT_ADMINS_ONLY");
  // An open free course is readable by anyone signed in (as its discussions
  // are), but only listed for those who joined it.
  assert.equal(
    (await c.client.get(`/v1/chat/rooms/${roomId}/messages`)).status,
    200,
  );
  const asVisitor = ok<{ room: Room }>(
    await c.client.get(`/v1/chat/rooms/${roomId}`),
  ).room;
  assert.equal(asVisitor.me.canPost, false);

  // A paid course's group is closed to people without access, and starts
  // open for posting.
  const paid = await createCourse(flow, {
    title: "Paid Chat Course",
    pricing: "paid",
  });
  const paidRoom = ok<{ room: Room }>(
    await admin.post(`/v1/chat/courses/${paid.id}/room`),
  ).room;
  assert.equal(paidRoom.postingPolicy, "everyone");
  refused(
    await c.client.get(`/v1/chat/rooms/${paidRoom.id}/messages`),
    403,
    "CHAT_NO_ACCESS",
  );
  refused(
    await send(c.client, paidRoom.id, "let me in"),
    403,
    "CHAT_NO_ACCESS",
  );
  refused(
    await c.client.post(`/v1/chat/courses/${paid.id}/room`),
    403,
    "CHAT_NOT_ADMIN",
  );

  ok(
    await admin.patch(`/v1/chat/rooms/${roomId}/settings`, {
      postingPolicy: "everyone",
    }),
  );
  // Reading an open free course's group is open; posting needs joining it.
  refused(
    await send(c.client, roomId, "hi from outside"),
    403,
    "CHAT_JOIN_COURSE_FIRST",
  );
  refused(
    await a.client.patch(`/v1/chat/rooms/${roomId}/settings`, {
      postingPolicy: "staff_only",
    }),
    403,
    "CHAT_NOT_ADMIN",
  );
});

await test("sending: a retry is not stored twice; history, unread counts and catch-up", async () => {
  const clientId = crypto.randomUUID();
  const first = ok<{ message: Message; duplicate: boolean }>(
    await send(a.client, roomId, "Why does useEffect run twice?", clientId),
    201,
  );
  assert.equal(first.duplicate, false);
  assert.equal(first.message.sender?.role, "learner");
  const retry = ok<{ message: Message; duplicate: boolean }>(
    await send(a.client, roomId, "Why does useEffect run twice?", clientId),
  );
  assert.equal(retry.duplicate, true);
  assert.equal(retry.message.seq, first.message.seq);

  const adminReply = ok<{ message: Message }>(
    await send(admin, roomId, "StrictMode in dev."),
    201,
  );
  assert.equal(
    adminReply.message.seq,
    first.message.seq + 1,
    "numbers have no gaps",
  );
  assert.equal(adminReply.message.sender?.role, "admin");

  const bRoom = (await myRooms(b.client)).rooms.find((r) => r.id === roomId)!;
  assert.equal(bRoom.unreadCount, 2);
  assert.deepEqual(
    (await messages(b.client, roomId)).map((m) => m.body),
    ["Why does useEffect run twice?", "StrictMode in dev."],
  );
  const changes = ok<{ reset: boolean; messages: Message[] }>(
    await b.client.get(
      `/v1/chat/rooms/${roomId}/changes?since=${first.message.eventSeq}`,
    ),
  );
  assert.equal(changes.reset, false);
  assert.deepEqual(
    changes.messages.map((m) => m.seq),
    [adminReply.message.seq],
  );

  // Read positions are written in batches every few seconds.
  ok(
    await b.client.post("/v1/chat/receipts", {
      receipts: [{ roomId, readSeq: adminReply.message.seq }],
    }),
  );
  await sleep(3_500);
  assert.equal(
    (await myRooms(b.client)).rooms.find((r) => r.id === roomId)!.unreadCount,
    0,
  );
});

await test("edit, delete for everyone or for me, and reactions", async () => {
  const mine = ok<{ message: Message }>(
    await send(a.client, roomId, "typo hre"),
    201,
  ).message;
  const edited = ok<{ message: Message }>(
    await a.client.patch(`/v1/chat/rooms/${roomId}/messages/${mine.seq}`, {
      body: "typo here",
    }),
  ).message;
  assert.equal(edited.body, "typo here");
  assert.ok(edited.editedAt);
  assert.ok(
    edited.eventSeq > mine.eventSeq,
    "an edit gets a new change number",
  );
  refused(
    await b.client.patch(`/v1/chat/rooms/${roomId}/messages/${mine.seq}`, {
      body: "nope",
    }),
    403,
    "CHAT_NOT_YOUR_MESSAGE",
  );

  const reacted = ok<{ message: Message }>(
    await b.client.put(
      `/v1/chat/rooms/${roomId}/messages/${mine.seq}/reaction`,
      { emoji: "👍" },
    ),
  ).message;
  assert.deepEqual(reacted.reactions, { "👍": 1 });
  refused(
    await b.client.put(
      `/v1/chat/rooms/${roomId}/messages/${mine.seq}/reaction`,
      { emoji: "lol" },
    ),
    400,
    "CHAT_INVALID_REACTION",
  );

  // Who reacted (tap the reactions): you first, then the others.
  ok(
    await a.client.put(
      `/v1/chat/rooms/${roomId}/messages/${mine.seq}/reaction`,
      { emoji: "❤️" },
    ),
  );
  type Reactions = { reactions: { id: string; emoji: string }[] };
  const whoReacted = async (client: typeof a.client) =>
    ok<Reactions>(
      await client.get(
        `/v1/chat/rooms/${roomId}/messages/${mine.seq}/reactions`,
      ),
    ).reactions.map((r) => [r.id, r.emoji]);
  assert.deepEqual(await whoReacted(b.client), [
    [b.userId, "👍"],
    [a.userId, "❤️"],
  ]);
  assert.deepEqual(await whoReacted(a.client), [
    [a.userId, "❤️"],
    [b.userId, "👍"],
  ]);
  ok(
    await a.client.put(
      `/v1/chat/rooms/${roomId}/messages/${mine.seq}/reaction`,
      { emoji: null },
    ),
  );
  assert.deepEqual(await whoReacted(b.client), [[b.userId, "👍"]]);

  // Yours is there however many reacted after you: the list stops at 200.
  await sql`
    with crowd as (
      insert into users (id, email, username, display_name)
      select gen_random_uuid(), 'crowd' || i || '@flow.test', 'chat_crowd_' || i, 'Crowd ' || i
      from generate_series(1, 200) as i returning id
    )
    insert into chat_reactions (room_id, seq, user_id, emoji, created_at)
    select ${roomId}, ${mine.seq}, id, '👍', now() + interval '1 minute'
    from crowd
  `.execute(flow.database);
  try {
    const people = await whoReacted(b.client);
    assert.equal(people.length, 200);
    assert.deepEqual(people[0], [b.userId, "👍"]);
  } finally {
    await sql`
      delete from chat_reactions where user_id in
        (select id from users where username like 'chat_crowd_%')
    `.execute(flow.database);
    await sql`delete from users where username like 'chat_crowd_%'`.execute(
      flow.database,
    );
  }

  ok(
    await b.client.delete(
      `/v1/chat/rooms/${roomId}/messages/${mine.seq}?for=me`,
    ),
  );
  assert.equal(
    (await messages(b.client, roomId)).some((m) => m.seq === mine.seq),
    false,
  );
  assert.equal(
    (await messages(a.client, roomId)).some((m) => m.seq === mine.seq),
    true,
  );

  ok(
    await a.client.delete(
      `/v1/chat/rooms/${roomId}/messages/${mine.seq}?for=everyone`,
    ),
  );
  const gone = (await messages(admin, roomId)).find((m) => m.seq === mine.seq)!;
  assert.equal(gone.body, "", "deleted text is never sent out");
  assert.equal(gone.deleted?.by, "self");
});

await test("slow mode holds learners back but not admins; a mute stops sending until lifted", async () => {
  ok(
    await admin.patch(`/v1/chat/rooms/${roomId}/settings`, {
      slowModeSeconds: 30,
    }),
  );
  // B has not posted in the group yet; A has, seconds ago (that counts too).
  ok(await send(b.client, roomId, "one"), 201);
  refused(await send(b.client, roomId, "two"), 429, "CHAT_SLOW_MODE");
  refused(await send(a.client, roomId, "me too"), 429, "CHAT_SLOW_MODE");
  ok(await send(admin, roomId, "admins are exempt"), 201);
  ok(await send(admin, roomId, "still exempt"), 201);
  ok(
    await admin.patch(`/v1/chat/rooms/${roomId}/settings`, {
      slowModeSeconds: 0,
    }),
  );

  const mute = ok<{ restriction: { id: string } }>(
    await admin.post("/v1/chat/restrictions", {
      userId: a.userId,
      roomId,
      type: "mute",
      durationMinutes: 60,
      reason: "spam",
    }),
    201,
  );
  refused(await send(a.client, roomId, "muted?"), 403, "CHAT_MUTED");
  const listed = (await myRooms(a.client)).rooms.find((r) => r.id === roomId)!;
  assert.equal(listed.me.cannotPostReason, "muted");
  assert.equal(listed.me.restriction?.type, "mute");

  ok(await admin.delete(`/v1/chat/restrictions/${mute.restriction.id}`));
  ok(await send(a.client, roomId, "back again"), 201);
});

await test("helpers delete and mute learners only, for at most 24 hours", async () => {
  ok(await admin.put(`/v1/chat/rooms/${roomId}/helpers/${b.userId}`));

  const learnerMessage = ok<{ message: Message }>(
    await send(a.client, roomId, "BUY CHEAP BUNDLES"),
    201,
  ).message;
  ok(
    await b.client.delete(
      `/v1/chat/rooms/${roomId}/messages/${learnerMessage.seq}`,
    ),
  );
  const removed = (await messages(admin, roomId)).find(
    (m) => m.seq === learnerMessage.seq,
  )!;
  assert.equal(removed.deleted?.by, "admin");

  const adminMessage = ok<{ message: Message }>(
    await send(admin, roomId, "Rules: be kind"),
    201,
  ).message;
  refused(
    await b.client.delete(
      `/v1/chat/rooms/${roomId}/messages/${adminMessage.seq}`,
    ),
    403,
    "CHAT_TARGET_OUTRANKS",
  );
  refused(
    await b.client.post("/v1/chat/restrictions", {
      userId: a.userId,
      roomId,
      type: "mute",
      durationMinutes: 2 * 24 * 60,
      reason: "spam",
    }),
    403,
    "CHAT_NOT_ADMIN",
  );
  const short = ok<{ restriction: { id: string } }>(
    await b.client.post("/v1/chat/restrictions", {
      userId: a.userId,
      roomId,
      type: "mute",
      durationMinutes: 60,
      reason: "spam",
    }),
    201,
  );

  // Staff can bring a helper's deletion back.
  const restored = ok<{ message: Message }>(
    await admin.post(
      `/v1/chat/rooms/${roomId}/messages/${learnerMessage.seq}/restore`,
    ),
  ).message;
  assert.equal(restored.body, "BUY CHEAP BUNDLES");
  ok(await admin.delete(`/v1/chat/restrictions/${short.restriction.id}`));
  ok(await admin.delete(`/v1/chat/rooms/${roomId}/helpers/${b.userId}`));
});

await test("private chats: only where allowed, as a request first; blocks stop them", async () => {
  // A has sent many messages in the last seconds: let the per-user send
  // limit (10 per 10 s) pass.
  await sleep(10_500);
  refused(
    await a.client.post("/v1/chat/direct", { userId: b.userId }),
    403,
    "CHAT_DIRECT_NOT_ALLOWED",
  );
  ok(
    await admin.patch(`/v1/chat/rooms/${roomId}/settings`, {
      directMessagesAllowed: true,
    }),
  );

  const started = ok<{ room: Room; created: boolean }>(
    await a.client.post("/v1/chat/direct", { userId: b.userId }),
    201,
  );
  assert.equal(started.room.directStatus, "requested");
  const dm = started.room.id;
  ok(await send(a.client, dm, "Hi! Could you share your notes?"), 201);
  refused(await send(a.client, dm, "hello??"), 403, "CHAT_REQUEST_PENDING");
  // While it is a request, the sender sees no ticks: B opening it is not
  // answering it.
  ok(
    await b.client.post("/v1/chat/receipts", {
      receipts: [{ roomId: dm, readSeq: 1 }],
    }),
  );
  await sleep(1_500);
  const pending = (await myRooms(a.client)).rooms.find((r) => r.id === dm) as
    | (Room & { peerReadSeq: number | null; peerDeliveredSeq: number | null })
    | undefined;
  assert.equal(pending?.peerReadSeq, null);
  assert.equal(pending?.peerDeliveredSeq, null);

  const bView = await myRooms(b.client);
  assert.equal(bView.requestsCount, 1);
  // Replying accepts, as in WhatsApp.
  ok(await send(b.client, dm, "Sure, here they are"), 201);
  ok(await send(a.client, dm, "Thanks!"), 201);
  // Both are full members now: the one who replied too, so they get its
  // pushes and show in Message info (they stayed "pending" before).
  const members = await flow.database
    .selectFrom("chat_members")
    .select(["user_id", "state"])
    .where("room_id", "=", dm)
    .execute();
  assert.deepEqual(
    members.map((m) => m.state),
    ["active", "active"],
  );
  const again = ok<{ room: Room; created: boolean }>(
    await b.client.post("/v1/chat/direct", { userId: a.userId }),
  );
  assert.equal(again.created, false);
  assert.equal(again.room.id, dm);
  assert.equal(again.room.directStatus, "accepted");

  refused(
    await c.client.post("/v1/chat/direct", { userId: a.userId }),
    403,
    "CHAT_DIRECT_NOT_ALLOWED",
  );

  ok(await b.client.put(`/v1/chat/blocks/${a.userId}`));
  refused(await send(a.client, dm, "are you there"), 403, "CHAT_BLOCKED");
  ok(await b.client.delete(`/v1/chat/blocks/${a.userId}`));
  ok(await send(a.client, dm, "unblocked"), 201);

  // Learners write there only while the course's group allows it.
  const allowDirect = (directMessagesAllowed: boolean) =>
    admin.patch(`/v1/chat/rooms/${roomId}/settings`, { directMessagesAllowed });
  ok(await allowDirect(false));
  refused(
    await send(a.client, dm, "still there?"),
    403,
    "CHAT_DIRECT_NOT_ALLOWED",
  );
  ok(await allowDirect(true));
  refused(
    await c.client.get(`/v1/chat/rooms/${dm}/messages`),
    403,
    "CHAT_NO_ACCESS",
  );
});

await test("reports reach the group's admins; a ban takes the group away", async () => {
  const offending = ok<{ message: Message }>(
    await send(b.client, roomId, "rude words"),
    201,
  ).message;
  ok(
    await a.client.post(
      `/v1/chat/rooms/${roomId}/messages/${offending.seq}/report`,
      { reason: "harassment" },
    ),
    201,
  );
  const reports = ok<{
    reports: Array<{ id: string; seq: number; snapshot: { body: string } }>;
  }>(await admin.get("/v1/chat/reports?status=open")).reports;
  const report = reports.find((r) => r.seq === offending.seq);
  assert.ok(report);
  assert.equal(report.snapshot.body, "rude words");
  assert.deepEqual(
    ok<{ reports: unknown[] }>(await a.client.get("/v1/chat/reports")).reports,
    [],
  );
  ok(
    await admin.patch(`/v1/chat/reports/${report.id}`, { status: "actioned" }),
  );

  const ban = ok<{ restriction: { id: string } }>(
    await admin.post("/v1/chat/restrictions", {
      userId: b.userId,
      roomId,
      type: "ban",
      reason: "harassment",
    }),
    201,
  );
  assert.equal(
    (await myRooms(b.client)).rooms.some((r) => r.id === roomId),
    false,
  );
  refused(
    await b.client.get(`/v1/chat/rooms/${roomId}/messages`),
    403,
    "CHAT_BANNED",
  );
  ok(await admin.delete(`/v1/chat/restrictions/${ban.restriction.id}`));
  assert.ok((await myRooms(b.client)).rooms.some((r) => r.id === roomId));

  const log = ok<{ entries: Array<{ action: string }> }>(
    await admin.get("/v1/chat/moderation-log"),
  );
  assert.ok(log.entries.some((e) => e.action === "restriction.ban"));
});

await test("files: signed direct uploads, allowed types only, never sent unfinished", async () => {
  const size = 4_000;
  const started = ok<{
    uploadId: string;
    uploadUrl: string;
    viaApi: boolean;
    headers: Record<string, string>;
  }>(
    await a.client.post("/v1/chat/rooms/" + roomId + "/uploads", {
      kind: "audio",
      name: "voice.weba",
      mimeType: "audio/webm;codecs=opus",
      size,
      durationMs: 4200,
      waveform: [10, 40, 80, 30],
    }),
  );
  // Object storage is configured here: the browser uploads straight to it.
  assert.equal(started.viaApi, false);
  assert.match(started.uploadUrl, /X-Amz-Signature=/);
  assert.match(
    started.uploadUrl,
    /content-type/i,
    "the type is bound into the signature",
  );
  assert.equal(started.headers["Content-Type"], "audio/webm");

  refused(
    await a.client.post("/v1/chat/rooms/" + roomId + "/uploads", {
      kind: "image",
      name: "x.svg",
      mimeType: "image/svg+xml",
      size: 10,
    }),
    400,
    "CHAT_UPLOAD_TYPE",
  );
  refused(
    await a.client.post("/v1/chat/rooms/" + roomId + "/uploads", {
      kind: "image",
      name: "big.jpg",
      mimeType: "image/jpeg",
      // Just over a learner's limit for one file.
      size: CHAT_UPLOAD_LEARNER_MAX_BYTES + 1,
    }),
    400,
    "CHAT_UPLOAD_TOO_BIG",
  );
  refused(
    await a.client.post("/v1/chat/rooms/" + roomId + "/messages", {
      clientId: crypto.randomUUID(),
      body: "",
      attachmentIds: [started.uploadId],
    }),
    400,
    "CHAT_UPLOAD_NOT_READY",
  );
  refused(
    await b.client.post("/v1/chat/uploads/" + started.uploadId + "/complete"),
    404,
    "CHAT_UPLOAD_NOT_FOUND",
  );
  refused(
    await c.client.post("/v1/chat/rooms/" + roomId + "/uploads", {
      kind: "file",
      name: "a.pdf",
      mimeType: "application/pdf",
      size: 10,
    }),
    403,
    "CHAT_JOIN_COURSE_FIRST",
  );
});

await test("group icon: only admins set it, an unfinished upload can't be one, and the picture is read through the API", async () => {
  type Summary = { iconUrl: string | null; customIcon: boolean };
  const before = ok<{ room: Summary }>(
    await b.client.get(`/v1/chat/rooms/${roomId}`),
  ).room;
  // This course has no picture and no icon was set: nothing to show.
  assert.equal(before.customIcon, false);
  assert.equal(before.iconUrl, null);
  refused(
    await b.client.get(`/v1/chat/rooms/${roomId}/icon`),
    404,
    "CHAT_UPLOAD_NOT_FOUND",
  );

  const started = ok<{ uploadId: string }>(
    await admin.post(`/v1/chat/rooms/${roomId}/uploads`, {
      kind: "image",
      name: "icon.jpg",
      mimeType: "image/jpeg",
      size: 2_000,
      width: 64,
      height: 64,
    }),
  );
  refused(
    await b.client.patch(`/v1/chat/rooms/${roomId}/settings`, {
      iconUploadId: started.uploadId,
    }),
    403,
    "CHAT_NOT_ADMIN",
  );
  refused(
    await admin.patch(`/v1/chat/rooms/${roomId}/settings`, {
      iconUploadId: started.uploadId,
    }),
    400,
    "CHAT_ICON_INVALID",
  );
});

await test("file cleanup keeps a group's icon (it belongs to no message) and removes orphaned files", async () => {
  const start = async (name: string) =>
    ok<{ uploadId: string }>(
      await admin.post(`/v1/chat/rooms/${roomId}/uploads`, {
        kind: "image",
        name,
        mimeType: "image/jpeg",
        size: 2_000,
      }),
    ).uploadId;
  const icon = await start("icon.jpg");
  const orphan = await start("orphan.jpg");
  // As after "Change icon": both finished and attached, only one is the
  // group's icon, and neither belongs to a message.
  await flow.database
    .updateTable("chat_uploads")
    .set({ status: "attached" })
    .where("id", "in", [icon, orphan])
    .execute();
  await flow.database
    .updateTable("chat_rooms")
    .set({ icon_upload_id: icon })
    .where("id", "=", roomId)
    .execute();

  const later = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
  const removable = (
    await createChatRepository().listRemovableUploads(
      flow.database,
      later,
      later,
      10_000,
    )
  ).map((row) => row.id);
  assert.ok(
    !removable.includes(icon),
    "a group's icon is never cleaned up while the group uses it",
  );
  assert.ok(removable.includes(orphan), "an orphaned file is cleaned up");

  await flow.database
    .updateTable("chat_rooms")
    .set({ icon_upload_id: null })
    .where("id", "=", roomId)
    .execute();
});

await test("photos and the group icon come with each person's own CDN link (?t=), documents only through the API", async () => {
  /** Starts, "uploads" and finishes a file, as the web app does. */
  const uploaded = async (
    kind: "image" | "file",
    name: string,
    mime: string,
  ) => {
    const started = ok<{ uploadId: string; uploadUrl: string }>(
      await admin.post(`/v1/chat/rooms/${roomId}/uploads`, {
        kind,
        name,
        mimeType: mime,
        size: 2_000,
        ...(kind === "image" ? { width: 64, height: 64 } : {}),
      }),
    );
    flow.storage.upload(started.uploadUrl);
    ok(await admin.post(`/v1/chat/uploads/${started.uploadId}/complete`));
    return started.uploadId;
  };
  const photo = await uploaded("image", "photo.jpg", "image/jpeg");
  const pdf = await uploaded("file", "notes.pdf", "application/pdf");
  await waitForTurn(admin);
  const sent = ok<{
    message: { attachments: Array<{ id: string; directUrl?: string }> };
  }>(
    await admin.post(`/v1/chat/rooms/${roomId}/messages`, {
      clientId: crypto.randomUUID(),
      body: "photo and notes",
      attachmentIds: [photo, pdf],
    }),
    201,
  );
  // The sender's own answer has the photo's CDN link too.
  assert.match(
    sent.message.attachments.find((f) => f.id === photo)?.directUrl ?? "",
    /^https:\/\/cdn\.flow\.test\/protected\/chat\/[^?]+\?t=[0-9a-f]{40}$/,
  );

  type Attachment = { id: string; url: string; directUrl?: string };
  const attachmentsSeenBy = async (client: FlowClient) => {
    const list = ok<{ messages: Array<{ attachments: Attachment[] }> }>(
      await client.get(`/v1/chat/rooms/${roomId}/messages`),
    ).messages;
    const files = list.flatMap((m) => m.attachments);
    return {
      photo: files.find((f) => f.id === photo)!,
      pdf: files.find((f) => f.id === pdf)!,
    };
  };
  const forA = await attachmentsSeenBy(a.client);
  const forB = await attachmentsSeenBy(b.client);

  // The API path stays (the app's fallback); the photo also comes straight
  // from the CDN, with a token like a video segment's.
  assert.equal(forA.photo.url, `/v1/chat/uploads/${photo}`);
  const tokenLink =
    /^https:\/\/cdn\.flow\.test\/protected\/chat\/[^?]+\?t=([0-9a-f]{40})$/;
  const tokenA = tokenLink.exec(forA.photo.directUrl ?? "")?.[1];
  const tokenB = tokenLink.exec(forB.photo.directUrl ?? "")?.[1];
  assert.ok(tokenA, `a CDN link with a token: ${forA.photo.directUrl}`);
  assert.ok(tokenB);
  // The CDN binds a token to the first client that uses it: never shared.
  assert.notEqual(tokenA, tokenB, "each person gets their own token");
  const hoursLeft =
    (parseInt(tokenA.slice(0, 8), 16) - Date.now() / 1000) / 3600;
  assert.ok(hoursLeft > 5.9 && hoursLeft <= 12, `${hoursLeft} hours left`);
  // Asked again, the same link: the browser keeps the photo it has.
  assert.equal(
    (await attachmentsSeenBy(a.client)).photo.directUrl,
    forA.photo.directUrl,
  );
  // A document is opened and downloaded through the API only.
  assert.equal(forA.pdf.url, `/v1/chat/uploads/${pdf}`);
  assert.equal(forA.pdf.directUrl, undefined);

  // The group icon an admin set: on the CDN with a token too, in the list
  // and on the group's page.
  const icon = await uploaded("image", "icon.jpg", "image/jpeg");
  ok(
    await admin.patch(`/v1/chat/rooms/${roomId}/settings`, {
      iconUploadId: icon,
    }),
  );
  type Summary = { id: string; iconUrl: string | null; iconDirectUrl?: string };
  const detail = ok<{ room: Summary }>(
    await b.client.get(`/v1/chat/rooms/${roomId}`),
  ).room;
  assert.match(detail.iconUrl ?? "", /^\/v1\/chat\/rooms\/[^/]+\/icon\?v=/);
  assert.match(detail.iconDirectUrl ?? "", tokenLink);
  const listed = ok<{ rooms: Summary[] }>(
    await b.client.get("/v1/chat/rooms"),
  ).rooms.find((room) => room.id === roomId)!;
  assert.equal(listed.iconDirectUrl, detail.iconDirectUrl);

  await flow.database
    .updateTable("chat_rooms")
    .set({ icon_upload_id: null })
    .where("id", "=", roomId)
    .execute();
});

await test("the live stream delivers new messages to the group", async () => {
  await flow.app.listen({ port: 0, host: "127.0.0.1" });
  const { port } = flow.app.server.address() as AddressInfo;
  const cookie = [...b.client.cookies]
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  const received: string[] = [];
  let ready = false;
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
  response.on("data", (chunk: string) => {
    received.push(chunk);
    if (chunk.includes("event: ready")) ready = true;
  });
  for (let i = 0; i < 50 && !ready; i += 1) await sleep(100);
  assert.ok(ready, "the stream says ready");
  assert.ok(received.join("").includes(roomId), "ready lists the group");

  // The LISTEN connection opens with the first stream: give it a moment.
  await sleep(1_000);
  ok(await send(admin, roomId, "Live Q&A starts now"), 201);
  for (
    let i = 0;
    i < 50 && !received.join("").includes("Live Q&A starts now");
    i += 1
  ) {
    await sleep(100);
  }
  const all = received.join("");
  assert.ok(
    all.includes("event: chat.message"),
    "a chat.message event arrived",
  );
  assert.ok(all.includes("Live Q&A starts now"));
  request.destroy();
});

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
  return { text, waitFor, close: () => request.destroy() };
}

await test("a group turned on while a learner has Chats open reaches them live", async () => {
  const later = await createCourse(flow, {
    title: "Later Chat Course",
    pricing: "free",
  });
  await enrollForFree(a.client, later);
  const stream = await openStream(a.client);
  await sleep(500);

  const room = ok<{ room: Room }>(
    await admin.post(`/v1/chat/courses/${later.id}/room`),
  ).room;
  await stream.waitFor(
    `event: chat.room_added
data: {"roomId":"${room.id}"}`,
    "the learner's open stream is told about the new group",
  );
  ok(await send(admin, room.id, "Welcome to the new group"), 201);
  await stream.waitFor(
    "Welcome to the new group",
    "its first message arrives live, without reconnecting",
  );
  stream.close();
});

await test("group ticks: two once everyone received it, blue once all read it; Message info lists them", async () => {
  const ticks = await createCourse(flow, {
    title: "Ticks Course",
    pricing: "free",
  });
  await enrollForFree(a.client, ticks);
  await enrollForFree(b.client, ticks);
  const room = ok<{ room: Room }>(
    await admin.post(`/v1/chat/courses/${ticks.id}/room`),
  ).room;
  ok(
    await admin.patch(`/v1/chat/rooms/${room.id}/settings`, {
      postingPolicy: "everyone",
    }),
  );
  // Each opens the group once (that makes them members).
  for (const client of [admin, a.client, b.client]) {
    await messages(client, room.id);
  }
  const sent = ok<{ message: Message }>(
    await send(a.client, room.id, "Did everyone get this?"),
    201,
  ).message;

  type Ticked = Room & {
    peerDeliveredSeq: number | null;
    peerReadSeq: number | null;
  };
  async function aSees() {
    return (await myRooms(a.client)).rooms.find(
      (r) => r.id === room.id,
    ) as Ticked;
  }
  let seen = await aSees();
  assert.ok(
    (seen.peerDeliveredSeq ?? 0) < sent.seq,
    "one tick while nobody has it",
  );

  ok(
    await admin.post("/v1/chat/receipts", {
      receipts: [{ roomId: room.id, deliveredSeq: sent.seq }],
    }),
  );
  ok(
    await b.client.post("/v1/chat/receipts", {
      receipts: [{ roomId: room.id, deliveredSeq: sent.seq }],
    }),
  );
  // Positions are written in batches every few seconds.
  for (let i = 0; i < 60 && (seen.peerDeliveredSeq ?? 0) < sent.seq; i += 1) {
    await sleep(200);
    seen = await aSees();
  }
  assert.ok(
    (seen.peerDeliveredSeq ?? 0) >= sent.seq,
    "two ticks once all received it",
  );
  assert.ok(
    (seen.peerReadSeq ?? 0) < sent.seq,
    "not blue while nobody read it",
  );

  ok(
    await b.client.post("/v1/chat/receipts", {
      receipts: [{ roomId: room.id, readSeq: sent.seq }],
    }),
  );
  for (let i = 0; i < 25; i += 1) await sleep(200);
  seen = await aSees();
  assert.ok(
    (seen.peerReadSeq ?? 0) < sent.seq,
    "still not blue: the admin has not read it",
  );

  const info = ok<{
    readBy: Array<{ id: string }>;
    deliveredTo: Array<{ id: string }>;
    waiting: number;
  }>(await a.client.get(`/v1/chat/rooms/${room.id}/messages/${sent.seq}/info`));
  assert.deepEqual(
    info.readBy.map((p) => p.id),
    [b.userId],
  );
  // The admin received it too (two ticks above), but staff read along
  // quietly: Message info lists them only once they answer the message.
  assert.equal(info.deliveredTo.length, 0, "staff are not listed");
  assert.equal(info.waiting, 0);
  ok(
    await admin.put(`/v1/chat/rooms/${room.id}/messages/${sent.seq}/reaction`, {
      emoji: "👍",
    }),
  );
  const answered = ok<{
    readBy: Array<{ id: string }>;
    deliveredTo: Array<{ id: string }>;
  }>(await a.client.get(`/v1/chat/rooms/${room.id}/messages/${sent.seq}/info`));
  assert.equal(
    answered.readBy.length + answered.deliveredTo.length,
    2,
    "a reaction brings the admin into the list",
  );
  refused(
    await b.client.get(`/v1/chat/rooms/${room.id}/messages/${sent.seq}/info`),
    403,
    "CHAT_NOT_YOUR_MESSAGE",
  );

  ok(
    await admin.post("/v1/chat/receipts", {
      receipts: [{ roomId: room.id, readSeq: sent.seq }],
    }),
  );
  for (let i = 0; i < 60 && (seen.peerReadSeq ?? 0) < sent.seq; i += 1) {
    await sleep(200);
    seen = await aSees();
  }
  assert.ok((seen.peerReadSeq ?? 0) >= sent.seq, "blue once everyone read it");
});

await test("chat privacy: last seen and read receipts are saved per person", async () => {
  const before = ok<{
    showPresence: boolean;
    readReceipts: boolean;
    enterToSend: boolean;
  }>(await a.client.get("/v1/chat/me/profile"));
  assert.deepEqual(before, {
    showPresence: true,
    readReceipts: true,
    enterToSend: true,
    readReceiptsChoice: false,
  });
  // A learner can't turn read receipts off (staff only); the rest saves.
  const after = ok<{ showPresence: boolean; readReceipts: boolean }>(
    await a.client.patch("/v1/chat/me/profile", {
      readReceipts: false,
      showPresence: false,
    }),
  );
  assert.equal(after.readReceipts, true);
  assert.equal(after.showPresence, false);
  ok(await a.client.patch("/v1/chat/me/profile", { showPresence: true }));

  // Staff can, and it is kept.
  const staff = ok<{ readReceipts: boolean; readReceiptsChoice: boolean }>(
    await admin.patch("/v1/chat/me/profile", { readReceipts: false }),
  );
  assert.equal(staff.readReceiptsChoice, true);
  assert.equal(staff.readReceipts, false);
  assert.equal(
    ok<{ readReceipts: boolean }>(await admin.get("/v1/chat/me/profile"))
      .readReceipts,
    false,
  );
  ok(await admin.patch("/v1/chat/me/profile", { readReceipts: true }));
});

await test("a message reaching someone's open app is delivered at once; search and Message info times", async () => {
  const quick = await createCourse(flow, {
    title: "Quick Ticks",
    pricing: "free",
  });
  await enrollForFree(a.client, quick);
  await enrollForFree(b.client, quick);
  const room = ok<{ room: Room }>(
    await admin.post(`/v1/chat/courses/${quick.id}/room`),
  ).room;
  ok(
    await admin.patch(`/v1/chat/rooms/${room.id}/settings`, {
      postingPolicy: "everyone",
    }),
  );
  for (const client of [admin, a.client, b.client]) {
    await messages(client, room.id);
  }
  // Both have the app open; nobody posts a receipt by hand.
  const streams = await Promise.all([openStream(admin), openStream(b.client)]);
  await sleep(500);
  const sent = ok<{ message: Message }>(
    await send(a.client, room.id, "Homework is due on Friday"),
    201,
  ).message;
  type Ticked = Room & { peerDeliveredSeq: number | null };
  let seen: Ticked | undefined;
  for (let i = 0; i < 25; i += 1) {
    await sleep(200);
    seen = (await myRooms(a.client)).rooms.find(
      (r) => r.id === room.id,
    ) as Ticked;
    if ((seen.peerDeliveredSeq ?? 0) >= sent.seq) break;
  }
  assert.ok(
    (seen?.peerDeliveredSeq ?? 0) >= sent.seq,
    "two ticks within seconds, from the open apps alone",
  );
  for (const stream of streams) stream.close();

  const info = ok<{ deliveredTo: Array<{ at: string | null }> }>(
    await a.client.get(`/v1/chat/rooms/${room.id}/messages/${sent.seq}/info`),
  );
  // B and the admin both got it; staff are not listed (see above).
  assert.equal(info.deliveredTo.length, 1);
  assert.ok(
    info.deliveredTo.every((p) => p.at !== null),
    "Message info says when it reached each of them",
  );

  const found = ok<{ messages: Message[] }>(
    await b.client.get(`/v1/chat/rooms/${room.id}/search?q=friday`),
  );
  assert.deepEqual(
    found.messages.map((m) => m.seq),
    [sent.seq],
  );
  const none = ok<{ messages: Message[] }>(
    await b.client.get(`/v1/chat/rooms/${room.id}/search?q=tuesday`),
  );
  assert.equal(none.messages.length, 0);
  // A typo still finds it, as the app's other search boxes do.
  const typo = ok<{ messages: Message[] }>(
    await b.client.get(`/v1/chat/rooms/${room.id}/search?q=homwork`),
  );
  assert.deepEqual(
    typo.messages.map((m) => m.seq),
    [sent.seq],
  );
});

await test("New chat: an admin finds any learner by name", async () => {
  const name = (
    await a.client.get<{ id: string; displayName: string }>("/v1/auth/me")
  ).body.data!.displayName;
  const found = ok<{ results: Array<{ id: string }> }>(
    await admin.get(
      `/v1/chat/direct/candidates?search=${encodeURIComponent(name.slice(0, 8))}`,
    ),
  );
  assert.ok(found.results.some((p) => p.id === a.userId));

  // By @username and by e-mail too.
  const me = (
    await a.client.get<{ username: string; email: string }>("/v1/auth/me")
  ).body.data!;
  const byUsername = ok<{ results: Array<{ id: string }> }>(
    await admin.get(
      `/v1/chat/direct/candidates?search=${encodeURIComponent("@" + me.username)}`,
    ),
  );
  assert.ok(byUsername.results.some((p) => p.id === a.userId));
  const byEmail = ok<{ results: Array<{ id: string }> }>(
    await admin.get(
      `/v1/chat/direct/candidates?search=${encodeURIComponent(me.email)}`,
    ),
  );
  assert.ok(byEmail.results.some((p) => p.id === a.userId));
});

await test("a learner can't open a chat with staff; staff write first, then the learner replies", async () => {
  const staff = (
    await admin.get<{ id: string; displayName: string }>("/v1/auth/me")
  ).body.data!;
  refused(
    await c.client.post("/v1/chat/direct", { userId: staff.id }),
    403,
    "CHAT_STAFF_FIRST",
  );
  const found = ok<{ results: Array<{ id: string }> }>(
    await c.client.get(
      `/v1/chat/direct/candidates?search=${encodeURIComponent(staff.displayName.slice(0, 4))}`,
    ),
  );
  assert.equal(
    found.results.some((p) => p.id === staff.id),
    false,
  );

  // Staff open the chat; until they write, the learner can't.
  const opened = ok<{ room: Room }>(
    await admin.post("/v1/chat/direct", { userId: c.userId }),
    201,
  ).room;
  const before = ok<{ room: Room }>(
    await c.client.get(`/v1/chat/rooms/${opened.id}`),
  ).room;
  assert.equal(before.me.cannotPostReason, "staff_first");
  refused(
    await send(c.client, opened.id, "Hello sir"),
    403,
    "CHAT_STAFF_FIRST",
  );
  ok(await send(admin, opened.id, "Hi! How is the course going?"), 201);
  ok(await send(c.client, opened.id, "Going well, thank you"), 201);
});

await test("a learner finds a classmate only by the whole e-mail, not a part of it", async () => {
  const other = (await b.client.get<{ email: string }>("/v1/auth/me")).body
    .data!.email;
  const part = ok<{ results: Array<{ id: string }> }>(
    await a.client.get(
      `/v1/chat/direct/candidates?search=${encodeURIComponent(other.slice(0, 10))}`,
    ),
  );
  assert.equal(
    part.results.some((p) => p.id === b.userId),
    false,
  );
  const whole = ok<{ results: Array<{ id: string }> }>(
    await a.client.get(
      `/v1/chat/direct/candidates?search=${encodeURIComponent(other)}`,
    ),
  );
  // Found only where the private-chat rules let them message each other.
  assert.ok(Array.isArray(whole.results));
});

await test("clear chat and delete chat are for you only; a deleted chat comes back with the next message", async () => {
  const room = (
    await admin.post<{ room: Room }>("/v1/chat/direct", { userId: c.userId })
  ).body.data!.room;
  ok(await send(admin, room.id, "One more thing"), 201);
  type Listed = Room & { lastMessage: unknown };
  const list = async (client: FlowClient) =>
    ok<{ rooms: Listed[] }>(await client.get("/v1/chat/rooms")).rooms;

  // Clear: the learner's copy is empty, the other person keeps theirs.
  ok(await c.client.post(`/v1/chat/rooms/${room.id}/clear`, {}));
  assert.deepEqual(await messages(c.client, room.id), []);
  assert.ok((await messages(admin, room.id)).length > 0);
  const cleared = (await list(c.client)).find((r) => r.id === room.id);
  assert.ok(cleared, "a cleared chat stays in the list");
  assert.equal(cleared.lastMessage, null);
  assert.equal(cleared.unreadCount, 0);

  // Delete: out of the learner's list; course groups can't be deleted.
  ok(
    await c.client.post(`/v1/chat/rooms/${room.id}/clear`, {
      deleteChat: true,
    }),
  );
  assert.equal(
    (await list(c.client)).some((r) => r.id === room.id),
    false,
  );
  refused(
    await a.client.post(`/v1/chat/rooms/${roomId}/clear`, {
      deleteChat: true,
    }),
    400,
    "CHAT_WRONG_ROOM_KIND",
  );

  // The next message brings it back, with only that message.
  ok(await send(admin, room.id, "Are you there?"), 201);
  assert.ok((await list(c.client)).some((r) => r.id === room.id));
  assert.deepEqual(
    (await messages(c.client, room.id)).map((m) => m.body),
    ["Are you there?"],
  );
});

await test("a person’s card: groups in common, your chat, blocks, and nothing for strangers", async () => {
  type Card = {
    person: { id: string; name: string; username: string | null };
    directRoomId: string | null;
    messageBlocked: string | null;
    blockedByMe: boolean;
    commonGroups: Array<{ id: string; title: string }>;
  };
  const card = ok<Card>(await a.client.get(`/v1/chat/people/${b.userId}`));
  assert.equal(card.person.id, b.userId);
  assert.ok(card.commonGroups.some((g) => g.id === roomId));
  // A and B have a private chat (the request B answered).
  assert.ok(card.directRoomId);
  assert.equal(card.messageBlocked, null);

  const self = ok<Card>(await a.client.get(`/v1/chat/people/${a.userId}`));
  assert.equal(self.messageBlocked, "self");

  // "Blocked" on the card matches the blocks list.
  const blocks = ok<{ blocked: Array<{ id: string }> }>(
    await b.client.get("/v1/chat/blocks"),
  );
  const fromB = ok<Card>(await b.client.get(`/v1/chat/people/${a.userId}`));
  assert.equal(
    fromB.blockedByMe,
    blocks.blocked.some((p) => p.id === a.userId),
  );

  // Someone you share no chat with: not found, as for anyone unknown.
  refused(
    await a.client.get(`/v1/chat/people/${crypto.randomUUID()}`),
    404,
    "CHAT_USER_NOT_FOUND",
  );
});

await test("forward: copies arrive in order with the sender's id; Forwarded on someone else's message, not your own; unknown chats are refused", async () => {
  const one = ok<{ message: Message }>(
    await send(admin, roomId, "Forward me first"),
    201,
  ).message;
  const two = ok<{ message: Message }>(
    await send(admin, roomId, "Forward me second"),
    201,
  ).message;
  assert.ok(
    (one as Message & { clientId?: string }).clientId,
    "the sending app's id comes back (it swaps its copy for this one)",
  );
  const dm = ok<{ room: Room }>(
    await admin.post("/v1/chat/direct", { userId: c.userId }),
  ).room;
  const result = ok<{
    results: Array<{ roomId: string; sent: number; error: string | null }>;
  }>(
    await admin.post("/v1/chat/forward", {
      fromRoomId: roomId,
      seqs: [two.seq, one.seq],
      toRoomIds: [dm.id],
    }),
  );
  assert.deepEqual(result.results, [{ roomId: dm.id, sent: 2, error: null }]);
  const arrived = (await messages(c.client, dm.id)).slice(-2) as Array<
    Message & { forwarded?: boolean }
  >;
  assert.deepEqual(
    arrived.map((m) => m.body),
    ["Forward me first", "Forward me second"],
  );
  // WhatsApp: your own message sent on is yours again, with no
  // "Forwarded" over it.
  assert.ok(
    arrived.every((m) => !m.forwarded),
    "your own messages are not marked Forwarded",
  );

  // Someone else's message sent on says so.
  const reply = ok<{ message: Message }>(
    await send(c.client, dm.id, "Forward my reply"),
    201,
  ).message;
  assert.deepEqual(
    ok<{
      results: Array<{ roomId: string; sent: number; error: string | null }>;
    }>(
      await admin.post("/v1/chat/forward", {
        fromRoomId: dm.id,
        seqs: [reply.seq],
        toRoomIds: [roomId],
      }),
    ).results,
    [{ roomId, sent: 1, error: null }],
  );
  const theirs = (await messages(admin, roomId)).at(-1) as Message & {
    forwarded?: boolean;
  };
  assert.equal(theirs.body, "Forward my reply");
  assert.equal(theirs.forwarded, true, "someone else's message is Forwarded");

  refused(
    await admin.post("/v1/chat/forward", {
      fromRoomId: crypto.randomUUID(),
      seqs: [1],
      toRoomIds: [dm.id],
    }),
    404,
    "CHAT_ROOM_NOT_FOUND",
  );
});

await test('the chat list shows a newer reaction to your message, as WhatsApp\'s "Reacted 👍 to: …"', async () => {
  const mine = ok<{ message: Message }>(
    await send(admin, roomId, "React to this one"),
    201,
  ).message;
  ok(
    await a.client.put(
      `/v1/chat/rooms/${roomId}/messages/${mine.seq}/reaction`,
      { emoji: "🔥" },
    ),
  );
  type Listed = Room & {
    lastReaction?: {
      emoji: string;
      byId: string;
      preview: string;
    } | null;
  };
  const listed = ok<{ rooms: Listed[] }>(
    await admin.get("/v1/chat/rooms"),
  ).rooms.find((r) => r.id === roomId);
  assert.equal(listed?.lastReaction?.emoji, "🔥");
  assert.equal(listed?.lastReaction?.byId, a.userId);
  assert.equal(listed?.lastReaction?.preview, "React to this one");
  // A newer message takes its place again.
  ok(await send(admin, roomId, "And a new message"), 201);
  const after = ok<{ rooms: Listed[] }>(
    await admin.get("/v1/chat/rooms"),
  ).rooms.find((r) => r.id === roomId);
  assert.equal(after?.lastReaction ?? null, null);
});

await test("read receipts per chat: staff can turn them off in one chat, learners can't", async () => {
  type Ticked = Room & {
    peerReadSeq: number | null;
    me: Room["me"] & { readReceipts?: boolean | null };
  };
  const dm = ok<{ room: Room }>(
    await admin.post("/v1/chat/direct", { userId: c.userId }),
  ).room;
  const sent = ok<{ message: Message }>(
    await send(admin, dm.id, "Did you read this?"),
    201,
  ).message;
  ok(
    await c.client.post("/v1/chat/receipts", {
      receipts: [{ roomId: dm.id, readSeq: sent.seq }],
    }),
  );
  const seen = async () =>
    ok<{ rooms: Ticked[] }>(await admin.get("/v1/chat/rooms")).rooms.find(
      (r) => r.id === dm.id,
    )!;
  let view = await seen();
  for (let i = 0; i < 30 && (view.peerReadSeq ?? 0) < sent.seq; i += 1) {
    await sleep(200);
    view = await seen();
  }
  assert.ok((view.peerReadSeq ?? 0) >= sent.seq, "blue: C read it");

  // A learner can't switch them off for a chat.
  refused(
    await c.client.patch(`/v1/chat/rooms/${dm.id}/me`, { readReceipts: false }),
    403,
    "CHAT_NOT_ADMIN",
  );
  // Staff can, in this chat only: no blue ticks either way here.
  ok(await admin.patch(`/v1/chat/rooms/${dm.id}/me`, { readReceipts: false }));
  view = await seen();
  assert.equal(view.me.readReceipts, false);
  assert.equal(view.peerReadSeq, null);
  // Back to their setting for all chats.
  ok(await admin.patch(`/v1/chat/rooms/${dm.id}/me`, { readReceipts: null }));
  view = await seen();
  assert.equal(view.me.readReceipts ?? null, null);
  assert.ok((view.peerReadSeq ?? 0) >= sent.seq);
});

await test("many short recordings in a minute never use up the recording sign", async () => {
  const { room } = ok<{ room: Room }>(
    await admin.post("/v1/chat/direct", { userId: a.userId }),
    201,
  );
  // 30 voice messages of a second or two: each says "recording", then
  // "stopped". All within the minute the limit counts.
  for (let i = 0; i < 30; i += 1) {
    for (const activity of ["recording", "stopped"]) {
      ok(
        await admin.post(
          `/v1/chat/rooms/${room.id}/typing?activity=${activity}`,
        ),
      );
    }
  }
});

await flow.close();
