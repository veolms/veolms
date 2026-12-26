/**
 * Media: a transcode callback only publishes its own job's output and is
 * ignored when it is history; a protected upload is refused when it is not
 * what it was declared as; signed links answer with the declared type; a
 * file too large for one request (any type) is sent in parts; a cancelled
 * upload leaves no file behind.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { signedInAdmin, startFlowApp } from "./setup/flow-app.ts";
import { createCourse } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

const WEBHOOK_SECRET = "flow-webhook-secret";

const flow = await startFlowApp();
Object.assign(flow.services.config!, {
  MEDIACONVERT_WEBHOOK_SECRET: WEBHOOK_SECRET,
});
const admin = await signedInAdmin(flow);

test.after(() => flow.close());

/** A video waiting for its transcode job, as after an upload. */
async function transcodingVideo() {
  const videoId = crypto.randomUUID();
  const jobId = crypto.randomUUID();
  await flow.database
    .insertInto("media_assets")
    .values({
      id: videoId,
      owner_id: FLOW_ADMIN.id,
      type: "video",
      storage_provider: "s3",
      storage_key: `protected/media/${FLOW_ADMIN.id}/${videoId}.mp4`,
      original_filename: "lesson.mp4",
      mime_type: "video/mp4",
      size_bytes: 1_048_576,
      width: 1920,
      height: 1080,
      duration_seconds: 600,
      metadata: JSON.stringify({}),
      status: "uploaded",
    })
    .execute();
  await flow.database
    .insertInto("video_jobs")
    .values({
      id: jobId,
      video_id: videoId,
      status: "processing",
      video_key: `protected/media/${FLOW_ADMIN.id}/${videoId}.mp4`,
      output_prefix: `protected/transcoded/${videoId}`,
      video_size: 1_048_576,
      qualities: ["360p"],
      worker_id: null,
      error_message: null,
      original_file_key: null,
      video_metadata: null,
      provider_job_id: null,
      started_at: null,
      completed_at: null,
      failed_at: null,
    })
    .execute();
  return { videoId, jobId };
}

/** A completion, in the shape the fleet sends it. */
function completion(
  video: { videoId: string; jobId: string },
  overrides: {
    path?: string;
    metadata?: Record<string, string>;
    at?: Date;
  } = {},
) {
  const at = overrides.at ?? new Date();
  return {
    version: "0",
    id: crypto.randomUUID(),
    "detail-type": "MediaConvert Job State Change",
    source: "aws.mediaconvert",
    time: at.toISOString(),
    jobId: video.jobId,
    videoId: video.videoId,
    detail: {
      timestamp: at.getTime(),
      jobId: video.jobId,
      videoId: video.videoId,
      status: "COMPLETE",
      masterPlaylistPath:
        overrides.path ?? `protected/transcoded/${video.videoId}/master.m3u8`,
      userMetadata: overrides.metadata ?? {
        jobId: video.jobId,
        videoId: video.videoId,
      },
    },
  };
}

function deliver(body: unknown) {
  const raw = JSON.stringify(body);
  const signature = `sha256=${crypto
    .createHmac("sha256", WEBHOOK_SECRET)
    .update(raw)
    .digest("hex")}`;
  return flow
    .visitor()
    .request<{ success: boolean; status: string }>(
      "POST",
      "/v1/webhooks/mediaconvert",
      raw,
      { "x-fleet-signature": signature },
    );
}

const outputsOf = async (videoId: string) =>
  (
    await flow.database
      .selectFrom("video_outputs")
      .select("master_playlist_path")
      .where("video_id", "=", videoId)
      .execute()
  ).map((row) => row.master_playlist_path.split("?")[0]);

test("a completion publishes its own job's output, with or without the bucket", async () => {
  for (const form of [
    (id: string) => `protected/transcoded/${id}/master.m3u8`,
    (id: string) => `s3://bucket/protected/transcoded/${id}/dash/manifest.mpd`,
    // A template that names the folders itself.
    (id: string) => `s3://bucket/v2/${id}/manifest-ll.mpd`,
  ]) {
    const video = await transcodingVideo();
    const path = form(video.videoId);
    const done = await deliver(completion(video, { path }));
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual(await outputsOf(video.videoId), [
      path.replace("s3://bucket/", ""),
    ]);
  }
});

test("a completion cannot point a video at another video's files, or at a shared folder", async () => {
  const victim = await transcodingVideo();
  for (const path of [
    `protected/transcoded/${victim.videoId}/master.m3u8`,
    "protected/x.m3u8",
    "protected/transcoded/master.m3u8",
  ]) {
    const video = await transcodingVideo();
    const refused = await deliver(completion(video, { path }));
    assert.equal(
      refused.status,
      400,
      `${path} ${JSON.stringify(refused.body)}`,
    );
    assert.deepEqual(await outputsOf(video.videoId), []);
  }
  const video = await transcodingVideo();
  const climbing = await deliver(
    completion(video, {
      path: `protected/transcoded/${video.videoId}/../${victim.videoId}/master.m3u8`,
    }),
  );
  assert.equal(climbing.status, 400);
});

test("a completion naming another video than its job's is ignored", async () => {
  const job = await transcodingVideo();
  const other = await transcodingVideo();

  await deliver(
    completion(job, {
      metadata: { jobId: job.jobId, videoId: other.videoId },
    }),
  );

  assert.deepEqual(await outputsOf(job.videoId), []);
  assert.deepEqual(await outputsOf(other.videoId), []);
});

test("an event of a job that is gone does not complete the video's newer job", async () => {
  const video = await transcodingVideo();

  const answer = await deliver(
    completion(video, {
      metadata: { jobId: crypto.randomUUID(), videoId: video.videoId },
    }),
  );

  assert.equal(answer.body.data?.success, false);
  assert.deepEqual(await outputsOf(video.videoId), []);
});

test("an event older than the job's state, kept and sent again, changes nothing", async () => {
  const video = await transcodingVideo();

  const replayed = await deliver(
    completion(video, { at: new Date(Date.now() - 60 * 60_000) }),
  );

  assert.equal(replayed.status, 200);
  assert.deepEqual(await outputsOf(video.videoId), []);
  // The job's real completion still lands, and its duplicate adds nothing.
  const done = completion(video);
  assert.equal((await deliver(done)).body.data?.status, "completed");
  assert.equal((await deliver(done)).body.data?.status, "completed");
  assert.equal((await outputsOf(video.videoId)).length, 1);
});

/** Declares an upload, then stores `bytes` there as `storedType`. */
async function upload(
  file: { name: string; type: string; declared: string },
  bytes: Buffer,
  storedType: string,
) {
  const presigned = await admin.post<{ mediaAssetId: string }>(
    "/v1/media/presign",
    {
      filename: file.name,
      contentType: file.declared,
      fileSize: bytes.length,
      type: file.type,
      visibility: "protected",
    },
  );
  assert.equal(presigned.status, 200, JSON.stringify(presigned.body));
  const id = presigned.body.data!.mediaAssetId;
  const { storage_key: key } = await flow.database
    .selectFrom("media_assets")
    .select("storage_key")
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  flow.storage.put(key, bytes, storedType);
  const confirmed = await admin.post<{ status: string }>(
    `/v1/media/${id}/upload-complete`,
  );
  return { id, key, confirmed };
}

const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const PAGE = Buffer.from("\n <html><script>alert(1)</script></html>");
const PDF = Buffer.from("%PDF-1.7\n%âãÏÓ\n");

test("a protected upload stored as something else is refused and removed", async () => {
  const picture = { name: "cover.png", type: "image", declared: "image/png" };
  const pdf = {
    name: "notes.pdf",
    type: "document",
    declared: "application/pdf",
  };
  for (const [file, bytes, storedType] of [
    [picture, PNG, "text/html"],
    [picture, PNG, "image/svg+xml"],
    [picture, PAGE, "image/png"],
    [picture, PNG, "application/pdf"],
    [pdf, PAGE, "application/pdf"],
    [pdf, PDF, "text/html; charset=utf-8"],
    [
      { name: "x.svg", type: "image", declared: "image/svg+xml" },
      PAGE,
      "image/svg+xml",
    ],
  ] as const) {
    const { key, confirmed } = await upload(file, bytes, storedType);
    assert.equal(
      confirmed.status,
      400,
      `${file.declared} as ${storedType}: ${JSON.stringify(confirmed.body)}`,
    );
    assert.equal(confirmed.body.error?.code, "FILE_TYPE_MISMATCH");
    assert.equal(flow.storage.has(key), false);
  }
});

test("uploads that are what they were declared as are kept", async () => {
  for (const [file, bytes, storedType] of [
    [{ name: "a.png", type: "image", declared: "image/png" }, PNG, "image/png"],
    // The browser named no type, or another name for the same kind.
    [
      { name: "b.png", type: "image", declared: "image/png" },
      PNG,
      "application/octet-stream",
    ],
    [
      { name: "c.mp3", type: "audio", declared: "audio/mpeg" },
      Buffer.from("ID3\x03\x00"),
      "audio/mp3",
    ],
    [
      { name: "d.pdf", type: "document", declared: "application/pdf" },
      PDF,
      "application/pdf",
    ],
    // A lesson's resource: only ever downloaded.
    [
      { name: "index.html", type: "document", declared: "text/html" },
      PAGE,
      "text/html",
    ],
  ] as const) {
    const { key, confirmed } = await upload(file, bytes, storedType);
    assert.equal(
      confirmed.status,
      200,
      `${file.name}: ${JSON.stringify(confirmed.body)}`,
    );
    assert.equal(flow.storage.has(key), true);
  }
});

test("a file too large for one request is sent in parts, whatever its type", async () => {
  const recording = {
    filename: "lecture.mp3",
    contentType: "audio/mpeg",
    fileSize: 96_000_000,
    type: "audio",
    visibility: "protected",
  };
  const whole = await admin.post("/v1/media/presign", recording);
  assert.equal(whole.status, 400);
  assert.equal(whole.body.error?.code, "USE_MULTIPART_UPLOAD");

  // Storage opens the upload; nothing else of storage is reached.
  const storage = flow.services.storage;
  const open = storage.createMultipartUpload;
  storage.createMultipartUpload = async () => "flow-upload-id";
  try {
    const started = await admin.post<{
      mediaAssetId: string;
      totalParts: number;
    }>("/v1/media/multipart/start", recording);
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.ok(started.body.data!.totalParts > 1);
    const id = started.body.data!.mediaAssetId;
    const row = await flow.database
      .selectFrom("media_assets")
      .select(["type", "status"])
      .where("id", "=", id)
      .executeTakeFirstOrThrow();
    assert.deepEqual(row, { type: "audio", status: "uploading" });
    const jobs = await flow.database
      .selectFrom("video_jobs")
      .select("id")
      .where("video_id", "=", id)
      .execute();
    assert.deepEqual(jobs, [], "no video job for a recording");
  } finally {
    storage.createMultipartUpload = open;
  }
});

test("cancelling an upload sent in one request removes its file, and a confirmed one is kept", async () => {
  const presign = async () => {
    const presigned = await admin.post<{ mediaAssetId: string }>(
      "/v1/media/presign",
      {
        filename: "lesson.mp4",
        contentType: "video/mp4",
        fileSize: 10,
        type: "video",
        visibility: "protected",
      },
    );
    assert.equal(presigned.status, 200, JSON.stringify(presigned.body));
    return presigned.body.data!.mediaAssetId;
  };
  const row = (id: string) =>
    flow.database
      .selectFrom("media_assets")
      .select(["storage_key", "status"])
      .where("id", "=", id)
      .executeTakeFirst();
  const abort = (id: string) =>
    admin.post(`/v1/media/${id}/multipart/abort`, {});

  // Storage took the file, but the browser never got its answer.
  const id = await presign();
  const key = (await row(id))!.storage_key;
  flow.storage.put(key, Buffer.from("test video"), "video/mp4");

  const storage = flow.services.storage;
  const deleteObject = storage.deleteObject;
  storage.deleteObject = async () => {
    throw new Error("storage is down");
  };
  try {
    const failed = await abort(id);
    assert.equal(failed.status, 503, JSON.stringify(failed.body));
    assert.ok(await row(id), "kept: it is the only way to find the file again");
  } finally {
    storage.deleteObject = deleteObject;
  }

  const aborted = await abort(id);
  assert.equal(aborted.status, 200, JSON.stringify(aborted.body));
  assert.equal(flow.storage.has(key), false);
  assert.equal(await row(id), undefined);

  // Nothing had reached storage yet.
  const unsent = await presign();
  assert.equal((await abort(unsent)).status, 200);
  assert.equal(await row(unsent), undefined);

  const confirmed = await upload(
    { name: "kept.pdf", type: "document", declared: "application/pdf" },
    PDF,
    "application/pdf",
  );
  assert.equal(confirmed.confirmed.status, 200);
  assert.equal((await abort(confirmed.id)).status, 200);
  assert.equal(flow.storage.has(confirmed.key), true);
  assert.equal((await row(confirmed.id))?.status, "uploaded");
});

test("a lesson file's signed link answers with the declared type, and a page only as a download", async () => {
  const course = await createCourse(flow, { pricing: "free" });
  const lesson = course.lessons[0]!;
  const { id } = await upload(
    { name: "s.mp3", type: "audio", declared: "audio/mpeg" },
    Buffer.from("ID3\x03\x00"),
    "audio/mpeg",
  );
  await flow.database
    .updateTable("course_lessons")
    .set({ content_type: "audio", content_media_id: id })
    .where("id", "=", lesson.id)
    .execute();
  const link = async () => {
    const response = await admin.get<{ url: string }>(
      `/v1/courses/${course.id}/lessons/${lesson.id}/contents/audio/link`,
    );
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return new URL(response.body.data!.url).searchParams;
  };

  const sound = await link();
  assert.equal(sound.get("response-content-type"), "audio/mpeg");
  assert.equal(sound.get("response-content-disposition"), "inline");

  // A row from before uploads were checked.
  await flow.database
    .updateTable("media_assets")
    .set({ mime_type: "text/html" })
    .where("id", "=", id)
    .execute();
  const page = await link();
  assert.equal(page.get("response-content-type"), "application/octet-stream");
  assert.equal(page.get("response-content-disposition"), "attachment");
});
