/**
 * Media: with VIDEO_DISPATCH_STRATEGY=usa an upload waits in video_jobs; the USA agent claims it over a
 * signed call, gets a source link and upload links, reports READY (playable) then COMPLETE through the
 * existing webhook, and the uploaded original is deleted only after completion.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { startFlowApp } from "./setup/flow-app.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

const SECRET = "flow-usa-secret";
const flow = await startFlowApp();
Object.assign(flow.services.config!, {
  MEDIACONVERT_WEBHOOK_SECRET: SECRET,
  VIDEO_DISPATCH_STRATEGY: "usa",
});
test.after(() => flow.close());

function call<T = Record<string, unknown>>(
  route: string,
  payload: Record<string, unknown>,
  { secret = SECRET, ts = Date.now() } = {},
) {
  const raw = JSON.stringify({ ...payload, ts });
  const signature = `sha256=${crypto.createHmac("sha256", secret).update(raw).digest("hex")}`;
  return flow
    .visitor()
    .request<{ data: T }>("POST", `/v1${route}`, raw, {
      "x-fleet-signature": signature,
    })
    .then((r) => ({
      status: r.status,
      body: ((r.body as { data?: T })?.data ?? r.body) as T,
    }));
}

async function queuedVideo() {
  const videoId = crypto.randomUUID();
  const jobId = crypto.randomUUID();
  const key = `protected/media/${FLOW_ADMIN.id}/${videoId}.mp4`;
  await flow.database
    .insertInto("media_assets")
    .values({
      id: videoId,
      owner_id: FLOW_ADMIN.id,
      type: "video",
      storage_provider: "s3",
      storage_key: key,
      original_filename: "lesson.mp4",
      mime_type: "video/mp4",
      size_bytes: 1_048_576,
      width: 1920,
      height: 1080,
      duration_seconds: 120,
      metadata: JSON.stringify({}),
      status: "uploaded",
    })
    .execute();
  await flow.database
    .insertInto("video_jobs")
    .values({
      id: jobId,
      video_id: videoId,
      status: "queued",
      video_key: key,
      output_prefix: `protected/transcoded/${videoId}`,
      video_size: 1_048_576,
      qualities: ["1080p", "720p", "480p", "360p"],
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
  flow.storage.put(key, Buffer.from("source"), "video/mp4");
  return { videoId, jobId, key };
}

const jobStatus = async (jobId: string) =>
  await flow.database
    .selectFrom("video_jobs")
    .select(["status", "worker_id"])
    .where("id", "=", jobId)
    .executeTakeFirstOrThrow();

test("only a correctly signed, fresh call is answered", async () => {
  assert.equal(
    (
      await call(
        "/internal/usa-encode/claim",
        { workerId: "usa" },
        { secret: "wrong" },
      )
    ).status,
    401,
  );
  assert.equal(
    (
      await call(
        "/internal/usa-encode/claim",
        { workerId: "usa" },
        { ts: Date.now() - 3_600_000 },
      )
    ).status,
    401,
  );
});

test("claim, upload links, READY, COMPLETE, then the original is deleted", async () => {
  const video = await queuedVideo();
  // Older queued jobs of other tests may be claimed first; keep claiming until it is ours.
  let claimed:
    | { job: { id: string; sourceUrl: string; outputPrefix: string } | null }
    | undefined;
  for (let i = 0; i < 20; i += 1) {
    const r = await call<NonNullable<typeof claimed>>(
      "/internal/usa-encode/claim",
      { workerId: "usa-test" },
    );
    assert.equal(r.status, 200, JSON.stringify(r.body));
    if (r.body.job?.id === video.jobId) {
      claimed = r.body;
      break;
    }
    if (!r.body.job) break;
  }
  assert.ok(claimed?.job, "the job is claimed");
  assert.match(claimed.job.sourceUrl, /^https?:\/\//u);
  assert.deepEqual(await jobStatus(video.jobId), {
    status: "processing",
    worker_id: "usa-test",
  });
  assert.equal(
    (await call("/internal/usa-encode/claim", { workerId: "usa-2" })).status,
    200,
  );

  const bad = await call("/internal/usa-encode/upload-urls", {
    jobId: video.jobId,
    paths: ["../x.m4s"],
  });
  assert.equal(bad.status, 400);
  const links = await call<{ urls: { path: string; url: string }[] }>(
    "/internal/usa-encode/upload-urls",
    {
      jobId: video.jobId,
      paths: ["h264/e01/720/init.m4s", "manifest-oa-ll.a.mpd"],
    },
  );
  assert.equal(links.status, 200, JSON.stringify(links.body));
  assert.equal(links.body.urls.length, 2);
  for (const u of links.body.urls) flow.storage.upload(u.url, Buffer.from("x"));

  const manifest = `${claimed.job.outputPrefix}/manifest-oa-ll.a.mpd`;
  const ready = await call("/webhooks/mediaconvert", {
    status: "READY",
    jobId: video.jobId,
    videoId: video.videoId,
    masterPlaylistPath: manifest,
    durationSeconds: 120,
  });
  assert.equal(ready.status, 200, JSON.stringify(ready.body));
  assert.equal((await jobStatus(video.jobId)).status, "ready");
  assert.equal(
    (await call("/internal/usa-encode/done", { jobId: video.jobId })).status,
    409,
    "the original stays until the job is completed",
  );

  flow.storage.put(
    `${claimed.job.outputPrefix}/manifest-oa-ll.mpd`,
    Buffer.from("x"),
    "application/dash+xml",
  );
  const complete = await call("/webhooks/mediaconvert", {
    status: "COMPLETE",
    jobId: video.jobId,
    videoId: video.videoId,
    masterPlaylistPath: `${claimed.job.outputPrefix}/manifest-oa-ll.mpd`,
    durationSeconds: 120,
  });
  assert.equal(complete.status, 200, JSON.stringify(complete.body));
  assert.equal((await jobStatus(video.jobId)).status, "completed");
  assert.equal(
    (await call("/internal/usa-encode/done", { jobId: video.jobId })).status,
    200,
  );
  assert.equal(
    flow.storage.has(video.key),
    false,
    "the uploaded original is deleted",
  );
});
