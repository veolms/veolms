/**
 * Forwarding one picture of a group from the media viewer: only that one
 * goes (with the message's caption), and a forward of the message itself
 * still takes them all.
 */
// The flow tests' own database and settings, before the API's config is read.
import "./setup/flow-env.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree } from "./setup/flow-courses.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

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
  body: string;
  attachments: Array<{ id: string; name: string }>;
}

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

async function uploadPicture(client: FlowClient, roomId: string, name: string) {
  const started = ok<{ uploadId: string; uploadUrl: string }>(
    await client.post(`/v1/chat/rooms/${roomId}/uploads`, {
      kind: "image",
      name,
      mimeType: "image/png",
      size: 3_000,
      width: 40,
      height: 30,
    }),
  );
  flow.storage.upload(started.uploadUrl);
  ok(await client.post(`/v1/chat/uploads/${started.uploadId}/complete`));
  return started.uploadId;
}

async function messages(client: FlowClient, roomId: string) {
  return ok<{ messages: Message[] }>(
    await client.get(`/v1/chat/rooms/${roomId}/messages`),
  ).messages;
}

const ana = await signedUpLearner(flow, "onefilea");
const ben = await signedUpLearner(flow, "onefileb");
const from = await group("One File From", [ana.client, ben.client]);
const to = await group("One File To", [ben.client]);

const uploads = [];
for (const name of ["first.png", "second.png", "third.png"]) {
  uploads.push(await uploadPicture(ana.client, from, name));
}
const sent = ok<{ message: Message }>(
  await ana.client.post(`/v1/chat/rooms/${from}/messages`, {
    clientId: crypto.randomUUID(),
    body: "Three pictures",
    attachmentIds: uploads,
  }),
  201,
).message;

const forward = (extra: Record<string, unknown>) =>
  ben.client.post<{ results: Array<{ sent: number }> }>("/v1/chat/forward", {
    fromRoomId: from,
    seqs: [sent.seq],
    toRoomIds: [to],
    ...extra,
  });

await test("forwarding one picture of a group sends that one only", async () => {
  const answer = ok<{ results: Array<{ sent: number }> }>(
    await forward({ attachmentIds: [sent.attachments[1]!.id] }),
  );
  assert.equal(answer.results[0]!.sent, 1);
  const got = (await messages(ben.client, to)).at(-1)!;
  assert.deepEqual(
    got.attachments.map((file) => file.name),
    ["second.png"],
  );
  assert.equal(got.body, "Three pictures");
});

await test("a file that is not in the message forwards nothing", async () => {
  const before = (await messages(ben.client, to)).length;
  const refused = await forward({ attachmentIds: [crypto.randomUUID()] });
  assert.equal(refused.status, 404);
  assert.equal((await messages(ben.client, to)).length, before);
});

await test("forwarding the message itself still takes every picture", async () => {
  ok(await forward({}));
  const got = (await messages(ben.client, to)).at(-1)!;
  assert.deepEqual(
    got.attachments.map((file) => file.name),
    ["first.png", "second.png", "third.png"],
  );
});

await flow.close();
