/**
 * Chat bubble pictures through the real API: a sending browser announces a
 * small preview, uploads it next to the file, and `complete` marks it ready.
 * Sent messages then name the preview, members read it through the API, and
 * a preview that could not be made or stored leaves the chat showing the
 * kind's icon (the URL answers 404) instead of downloading the whole file.
 * Files from before previews keep reading the file itself. A stored preview
 * counts against the owner's space, and a failed one gives that space back.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { CHAT_PREVIEW_MAX_BYTES } from "@veolms/contracts";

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
  title: "Preview Course",
  pricing: "free",
});
const a = await signedUpLearner(flow, "previewa");
const b = await signedUpLearner(flow, "previewb");
await enrollForFree(a.client, course);
await enrollForFree(b.client, course);

const roomId = await openRoom("everyone");

interface Attachment {
  id: string;
  kind: string;
  mimeType: string;
  size: number;
  url: string;
  previewUrl?: string;
}

interface Started {
  uploadId: string;
  uploadUrl: string;
  viaApi: boolean;
  headers: Record<string, string>;
  preview?: {
    uploadUrl: string;
    viaApi: boolean;
    headers: Record<string, string>;
  };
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
  assert.equal(
    response.status,
    status,
    `answered ${response.status}: ${JSON.stringify(response.body.error)}`,
  );
  assert.equal(response.body.error?.code, code);
}

/** A course group, open for everyone to post in. */
async function openRoom(postingPolicy: string): Promise<string> {
  const created = ok<{ room: { id: string } }>(
    await admin.post(`/v1/chat/courses/${course.id}/room`),
  );
  ok(
    await admin.patch(`/v1/chat/rooms/${created.room.id}/settings`, {
      postingPolicy,
    }),
  );
  return created.room.id;
}

/** Starts a file's upload; the caller puts its bytes (and preview) in place. */
function startUpload(client: FlowClient, input: Record<string, unknown>) {
  return client.post<Started>(`/v1/chat/rooms/${roomId}/uploads`, input);
}

async function prepare(
  client: FlowClient,
  input: Record<string, unknown>,
  bytes: number,
  preview?: number,
): Promise<{ attachment: Attachment; started: Started }> {
  const started = ok<Started>(await startUpload(client, input));
  flow.storage.upload(started.uploadUrl, Buffer.alloc(bytes, 7));
  if (preview !== undefined && started.preview) {
    flow.storage.upload(started.preview.uploadUrl, Buffer.alloc(preview, 8));
  }
  const completed = ok<{ attachment: Attachment }>(
    await client.post(`/v1/chat/uploads/${started.uploadId}/complete`),
  );
  return { attachment: completed.attachment, started };
}

async function send(client: FlowClient, uploadId: string): Promise<Attachment> {
  const sent = ok<{ message: { attachments: Attachment[] } }>(
    await client.post(`/v1/chat/rooms/${roomId}/messages`, {
      clientId: crypto.randomUUID(),
      body: "",
      attachmentIds: [uploadId],
    }),
    201,
  );
  return sent.message.attachments[0]!;
}

async function previewRead(client: FlowClient, uploadId: string) {
  return client.get(`/v1/chat/uploads/${uploadId}/preview`);
}

/** The owner's stored bytes, as the storage triggers keep them. */
async function usedBytes(userId: string): Promise<number> {
  const row = await flow.database
    .selectFrom("user_storage")
    .select("used_bytes")
    .where("user_id", "=", userId)
    .executeTakeFirst();
  return Number(row?.used_bytes ?? 0);
}

await test("a sent photo names its preview; members read it, others cannot", async () => {
  const size = 4_096;
  const previewSize = 512;
  const { started } = await prepare(
    a.client,
    {
      kind: "image",
      name: "preview.png",
      mimeType: "image/png",
      size,
      width: 640,
      height: 480,
      preview: { mimeType: "image/webp", size: previewSize },
    },
    size,
    previewSize,
  );

  assert.equal(started.viaApi, false, "the bytes go straight to storage");
  assert.ok(started.preview, "a preview target is answered");
  assert.equal(started.preview!.viaApi, false);
  assert.match(started.preview!.uploadUrl, /X-Amz-Signature=/);
  assert.equal(started.preview!.headers["Content-Type"], "image/webp");

  const sent = await send(a.client, started.uploadId);
  assert.equal(sent.previewUrl, `/v1/chat/uploads/${started.uploadId}/preview`);

  const read = await previewRead(a.client, started.uploadId);
  assert.equal(read.status, 302, "the preview redirects to storage");
  const location = String(read.headers.location);
  assert.match(location, new RegExp(`${started.uploadId}-preview\\.webp`));

  const member = await previewRead(b.client, started.uploadId);
  assert.equal(member.status, 302, "another member can read it");

  const stranger = await flow
    .visitor()
    .get(`/v1/chat/uploads/${started.uploadId}/preview`);
  assert.equal(stranger.status, 401, "signed out, there is no preview");
});

await test("a preview that cannot be made or stored shows the icon, not the file", async () => {
  // The browser could not draw one.
  const unavailable = await prepare(
    a.client,
    {
      kind: "image",
      name: "unavailable.png",
      mimeType: "image/png",
      size: 64,
      previewUnavailable: true,
    },
    64,
  );
  assert.equal(unavailable.started.preview, undefined);
  assert.equal(
    unavailable.attachment.previewUrl,
    `/v1/chat/uploads/${unavailable.started.uploadId}/preview`,
  );
  const sentUnavailable = await send(a.client, unavailable.started.uploadId);
  assert.ok(sentUnavailable.previewUrl);
  assert.equal(
    (await previewRead(a.client, unavailable.started.uploadId)).status,
    404,
  );

  // Announced, but never reached storage: the message still sends.
  const failed = await prepare(
    a.client,
    {
      kind: "image",
      name: "failed.png",
      mimeType: "image/png",
      size: 64,
      preview: { mimeType: "image/jpeg", size: 32 },
    },
    64,
  );
  assert.ok(failed.started.preview);
  assert.ok(failed.attachment.previewUrl);
  assert.equal(
    (await previewRead(a.client, failed.started.uploadId)).status,
    404,
  );

  // From before previews: no preview is named, so the file is read as before.
  const legacy = await prepare(
    a.client,
    {
      kind: "image",
      name: "legacy.png",
      mimeType: "image/png",
      size: 64,
    },
    64,
  );
  assert.equal(legacy.attachment.previewUrl, undefined);
  assert.equal(
    (await previewRead(a.client, legacy.started.uploadId)).status,
    404,
  );

  refused(
    await startUpload(a.client, {
      kind: "image",
      name: "too-big.png",
      mimeType: "image/png",
      size: 64,
      preview: { mimeType: "image/webp", size: CHAT_PREVIEW_MAX_BYTES + 1 },
    }),
    400,
    "REQUEST_VALIDATION_FAILED",
  );
  refused(
    await startUpload(a.client, {
      kind: "audio",
      name: "voice.weba",
      mimeType: "audio/webm",
      size: 64,
      durationMs: 1_000,
      waveform: [10, 40, 80],
      preview: { mimeType: "image/webp", size: 32 },
    }),
    400,
    "CHAT_UPLOAD_TYPE",
  );
});

await test("a preview counts against the owner's space, and a failed one gives it back", async () => {
  const owner = await signedUpLearner(flow, "previewowner");
  await enrollForFree(owner.client, course);

  const size = 1_000;
  const previewSize = 200;
  const started = ok<Started>(
    await startUpload(owner.client, {
      kind: "image",
      name: "space.png",
      mimeType: "image/png",
      size,
      preview: { mimeType: "image/webp", size: previewSize },
    }),
  );
  assert.equal(
    await usedBytes(owner.userId),
    size + previewSize,
    "the file and its preview take space as soon as the upload starts",
  );

  flow.storage.upload(started.uploadUrl, Buffer.alloc(size, 7));
  flow.storage.upload(started.preview!.uploadUrl, Buffer.alloc(previewSize, 8));
  ok(await owner.client.post(`/v1/chat/uploads/${started.uploadId}/complete`));
  assert.equal(await usedBytes(owner.userId), size + previewSize);

  // A preview that never reached storage frees its share again.
  await prepare(
    owner.client,
    {
      kind: "image",
      name: "failed-space.png",
      mimeType: "image/png",
      size: 300,
      preview: { mimeType: "image/webp", size: 100 },
    },
    300,
  );
  assert.equal(await usedBytes(owner.userId), size + previewSize + 300);

  // No preview: only the file counts.
  const plain = await prepare(
    owner.client,
    {
      kind: "image",
      name: "plain.png",
      mimeType: "image/png",
      size: 50,
      previewUnavailable: true,
    },
    50,
  );
  assert.equal(plain.attachment.previewUrl !== undefined, true);
  assert.equal(await usedBytes(owner.userId), size + previewSize + 300 + 50);
});

await flow.close();
