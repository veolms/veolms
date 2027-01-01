/**
 * The chat's "same message several times" rule, through the real API: it is
 * for repeated words. Voice messages, photos and documents sent without a
 * caption have no words to repeat, so several in a row all arrive; the same
 * typed message (or caption) a third time within a minute is still refused,
 * and slow mode still holds files back.
 */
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
const course = await createCourse(flow, {
  title: "Voice Notes Course",
  pricing: "free",
});

type Learner = Awaited<ReturnType<typeof signedUpLearner>>;

/** A learner of their own per test: each has their own "last minute". */
async function learner(name: string): Promise<Learner> {
  const person = await signedUpLearner(flow, name);
  await enrollForFree(person.client, course);
  return person;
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
  assert.equal(response.status, status, JSON.stringify(response.body.error));
  assert.equal(response.body.error?.code, code);
}

const roomId = ok<{ room: { id: string } }>(
  await admin.post(`/v1/chat/courses/${course.id}/room`),
).room.id;
ok(
  await admin.patch(`/v1/chat/rooms/${roomId}/settings`, {
    postingPolicy: "everyone",
  }),
);

const FILES = {
  audio: { name: "Voice.weba", mimeType: "audio/webm", durationMs: 2_000 },
  image: { name: "photo.jpg", mimeType: "image/jpeg", width: 64, height: 64 },
  file: { name: "notes.pdf", mimeType: "application/pdf" },
} as const;

/** Uploads a new file and sends it, as the web app does. */
async function sendFile(
  client: FlowClient,
  kind: keyof typeof FILES,
  body = "",
) {
  const started = ok<{ uploadId: string; uploadUrl: string }>(
    await client.post(`/v1/chat/rooms/${roomId}/uploads`, {
      kind,
      size: 3_000,
      ...FILES[kind],
    }),
  );
  flow.storage.upload(started.uploadUrl);
  ok(await client.post(`/v1/chat/uploads/${started.uploadId}/complete`));
  return client.post<{ message: { seq: number } }>(
    `/v1/chat/rooms/${roomId}/messages`,
    {
      clientId: crypto.randomUUID(),
      body,
      attachmentIds: [started.uploadId],
    },
  );
}

function sendText(client: FlowClient, body: string) {
  return client.post(`/v1/chat/rooms/${roomId}/messages`, {
    clientId: crypto.randomUUID(),
    body,
  });
}

await test("four voice messages within a minute all arrive", async () => {
  const { client } = await learner("voicerow");
  const seqs: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    seqs.push(
      ok<{ message: { seq: number } }>(await sendFile(client, "audio"), 201)
        .message.seq,
    );
  }
  const shown = ok<{
    messages: Array<{ seq: number; attachments: Array<{ kind: string }> }>;
  }>(await client.get(`/v1/chat/rooms/${roomId}/messages`)).messages;
  assert.deepEqual(
    shown
      .filter((message) => seqs.includes(message.seq))
      .map((message) => message.attachments.map((file) => file.kind)),
    [["audio"], ["audio"], ["audio"], ["audio"]],
  );
});

await test("photos and documents without a caption are not repeats either", async () => {
  const { client } = await learner("filerow");
  for (const kind of ["image", "image", "file", "image"] as const) {
    ok(await sendFile(client, kind), 201);
  }
});

await test("the same typed message a third time within a minute is still refused", async () => {
  const { client } = await learner("typedrow");
  ok(await sendText(client, "Please reply"), 201);
  ok(await sendText(client, "Please reply"), 201);
  refused(await sendText(client, "Please reply"), 429, "CHAT_REPEATED");
  // A voice message is sent all the same, and does not lift the rule.
  ok(await sendFile(client, "audio"), 201);
  refused(await sendText(client, "Please reply"), 429, "CHAT_REPEATED");
  ok(await sendText(client, "Something else"), 201);
});

await test("the same caption a third time within a minute is still refused", async () => {
  const { client } = await learner("captionrow");
  ok(await sendFile(client, "image", "Look at this"), 201);
  ok(await sendFile(client, "image", "Look at this"), 201);
  refused(
    await sendFile(client, "image", "Look at this"),
    429,
    "CHAT_REPEATED",
  );
});

await test("slow mode still holds voice messages back", async () => {
  const { client } = await learner("slowrow");
  ok(
    await admin.patch(`/v1/chat/rooms/${roomId}/settings`, {
      slowModeSeconds: 30,
    }),
  );
  ok(await sendFile(client, "audio"), 201);
  refused(await sendFile(client, "audio"), 429, "CHAT_SLOW_MODE");
  ok(
    await admin.patch(`/v1/chat/rooms/${roomId}/settings`, {
      slowModeSeconds: 0,
    }),
  );
});

await flow.close();
