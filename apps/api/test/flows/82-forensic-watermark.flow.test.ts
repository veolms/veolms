/**
 * A course's forensic watermark (Extras): off by default, turned on only
 * while VeoLMS is connected to Veo Media, and fixed once the course has its
 * first video. Veo Media is a small local server answering `/healthz`.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";

import type { CourseForensicWatermark, VideoJobEvent } from "@veolms/contracts";

import { signedInAdmin, startFlowApp } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

/** An encoder answering `/healthz` as `service` says it is. */
async function encoder(service: string) {
  const server = http.createServer((_request, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ ok: true, service }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return { server, endpoint: `http://127.0.0.1:${port}/2017-08-29` };
}

const veoMedia = await encoder("veo-media");
const otherEncoder = await encoder("mediaconvert");

// The probe keeps its answer per endpoint, so each switch is seen at once.
function connectTo(endpoint: string | undefined) {
  flow.services.config.VIDEO_DISPATCH_STRATEGY = "mediaconvert";
  flow.services.config.MEDIACONVERT_ENDPOINT = endpoint;
}

const path = (courseId: string) => `/v1/courses/${courseId}/forensic-watermark`;

function read(courseId: string) {
  return admin.request<CourseForensicWatermark>("GET", path(courseId));
}

function save(courseId: string, enabled: boolean) {
  return admin.request<CourseForensicWatermark>("PUT", path(courseId), {
    enabled,
  });
}

await test("a new course has it off, and a connected Veo Media makes it available", async () => {
  connectTo(veoMedia.endpoint);
  const course = await createCourse(flow, { lessons: [] });
  const response = await read(course.id);
  assert.equal(response.status, 200);
  assert.deepEqual(response.body.data, {
    enabled: false,
    locked: false,
    available: true,
  });
});

await test("an editor turns it on with Veo Media connected, and off again before any video", async () => {
  connectTo(veoMedia.endpoint);
  const course = await createCourse(flow, { lessons: [{ video: "none" }] });
  const on = await save(course.id, true);
  assert.equal(on.status, 200);
  assert.equal(on.body.data?.enabled, true);
  const row = await flow.database
    .selectFrom("courses")
    .select("forensic_watermark")
    .where("id", "=", course.id)
    .executeTakeFirstOrThrow();
  assert.equal(row.forensic_watermark, true);

  const off = await save(course.id, false);
  assert.equal(off.status, 200);
  assert.equal(off.body.data?.enabled, false);
});

await test("it cannot be turned on when VeoLMS is not connected to Veo Media", async () => {
  const course = await createCourse(flow, { lessons: [] });
  for (const endpoint of [undefined, otherEncoder.endpoint]) {
    connectTo(endpoint);
    assert.equal((await read(course.id)).body.data?.available, false);
    const response = await save(course.id, true);
    assert.equal(response.status, 409);
    assert.equal(
      response.body.error?.code,
      "FORENSIC_WATERMARK_NEEDS_VEO_MEDIA",
    );
  }
});

await test("it can be turned off while unlocked even when Veo Media is gone", async () => {
  connectTo(veoMedia.endpoint);
  const course = await createCourse(flow, { lessons: [] });
  assert.equal((await save(course.id, true)).status, 200);
  connectTo(undefined);
  const off = await save(course.id, false);
  assert.equal(off.status, 200);
  assert.equal(off.body.data?.enabled, false);
});

await test("once a lesson has a video, even an unpublished one, it is locked", async () => {
  connectTo(veoMedia.endpoint);
  const course = await createCourse(flow, {
    status: "draft",
    lessons: [{ published: false }],
  });
  const state = await read(course.id);
  assert.deepEqual(state.body.data, {
    enabled: false,
    locked: true,
    available: true,
  });
  const response = await save(course.id, true);
  assert.equal(response.status, 409);
  assert.equal(response.body.error?.code, "FORENSIC_WATERMARK_LOCKED");
  assert.match(
    String(response.body.error?.message),
    /set when the course gets its first video/u,
  );
  // Saving what it already is changes nothing and is not refused.
  assert.equal((await save(course.id, false)).status, 200);
});

await test("a video kept as another kind of the lesson locks it too", async () => {
  connectTo(veoMedia.endpoint);
  const course = await createCourse(flow, { lessons: [{ pdf: true }] });
  assert.equal((await read(course.id)).body.data?.locked, false);
  const videoId = crypto.randomUUID();
  await flow.database
    .insertInto("media_assets")
    .values({
      id: videoId,
      owner_id: FLOW_ADMIN.id,
      type: "video",
      storage_provider: "s3",
      storage_key: `videos/${videoId}`,
      original_filename: "kept.mp4",
      mime_type: "video/mp4",
      size_bytes: 1024,
      width: null,
      height: null,
      duration_seconds: null,
      metadata: JSON.stringify({}),
      status: "ready",
      upload_id: null,
      upload_part_size: null,
    })
    .execute();
  await flow.database
    .insertInto("course_lesson_contents")
    .values({
      lesson_id: course.lessons[0]!.id,
      content_type: "video",
      media_id: videoId,
      body: null,
    })
    .execute();
  assert.equal((await read(course.id)).body.data?.locked, true);
  assert.equal((await save(course.id, true)).status, 409);
});

/** Sends a video for `courseId` (or none) and returns what was dispatched for it. */
async function uploadVideo(courseId?: string) {
  const bytes = Buffer.from("....ftypisom-not-really-a-video");
  const presigned = await admin.post<{ mediaAssetId: string }>(
    "/v1/media/presign",
    {
      filename: "lesson.mp4",
      contentType: "video/mp4",
      fileSize: bytes.length,
      type: "video",
      visibility: "protected",
      ...(courseId ? { courseId } : {}),
    },
  );
  assert.equal(presigned.status, 200, JSON.stringify(presigned.body));
  const id = presigned.body.data!.mediaAssetId;
  // Known dimensions, so no probe runs against the fake storage.
  const row = await flow.database
    .updateTable("media_assets")
    .set({ width: 1280, height: 720, duration_seconds: 60 })
    .where("id", "=", id)
    .returning(["storage_key", "metadata"])
    .executeTakeFirstOrThrow();
  assert.deepEqual(row.metadata, courseId ? { courseId } : {});
  flow.storage.put(row.storage_key, bytes, "video/mp4");
  const confirmed = await admin.post(`/v1/media/${id}/upload-complete`);
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  return id;
}

await test("a lesson video is dispatched with its course's switch; any other video without the watermark", async () => {
  connectTo(veoMedia.endpoint);
  const dispatched: VideoJobEvent[] = [];
  const dispatch = flow.services.videoDispatch.dispatch;
  flow.services.videoDispatch.dispatch = async (payload) => {
    dispatched.push(payload);
  };
  try {
    const on = await createCourse(flow, { lessons: [] });
    assert.equal((await save(on.id, true)).status, 200);
    const off = await createCourse(flow, { lessons: [] });

    const marked = await uploadVideo(on.id);
    await uploadVideo(off.id);
    await uploadVideo();
    assert.deepEqual(
      dispatched.map((d) => d.forensicWatermark),
      [true, false, false],
    );

    // A retry asks Veo Media for the same thing.
    await flow.database
      .updateTable("video_jobs")
      .set({ status: "failed" })
      .where("video_id", "=", marked)
      .execute();
    await flow.database
      .updateTable("media_assets")
      .set({ status: "failed" })
      .where("id", "=", marked)
      .execute();
    const retried = await admin.post(`/v1/media/${marked}/transcode/retry`);
    assert.equal(retried.status, 200, JSON.stringify(retried.body));
    assert.equal(dispatched.at(-1)?.videoId, marked);
    assert.equal(dispatched.at(-1)?.forensicWatermark, true);
  } finally {
    flow.services.videoDispatch.dispatch = dispatch;
  }
});

veoMedia.server.close();
otherEncoder.server.close();
await flow.close();
