/**
 * The built-in media worker (VIDEO_DISPATCH_STRATEGY=worker), through the
 * real API: a lesson's video or audio is queued with the site profile as it
 * was then; admins choose the site profile and staff see or change profiles
 * as their role allows; jobs whose worker vanished are given back or failed;
 * a published job is announced once and plays; re-processing keeps the old
 * video playing; an audio lesson plays the worker's HLS once published,
 * only for who may open it; a picture stays ready and gets its sizes queued;
 * chapter timestamps queue chapter frames, which the API records once the
 * worker wrote them, also when chapters change meanwhile. The worker itself
 * is not run: its writes to the database are made here.
 */
import "./setup/worker-dispatch-env.ts";

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { test } from "node:test";

import { clearAllCaches } from "@veolms/api-core";
import { grantPlatformRole } from "@veolms/database";
import {
  BUILTIN_TRANSCODING_PROFILE_IDS,
  type MediaProcessingSettingsResponse,
  type TranscodingProfile,
  type TranscodingProfileListResponse,
} from "@veolms/contracts";

import { createMediaJobSweeper } from "../../src/modules/media/media-processing/media-job-sweeper.service.ts";
import type { FlowClient } from "./setup/flow-app.ts";
import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
} from "./setup/flow-app.ts";
import { createCourse, enrollForFree, play } from "./setup/flow-courses.ts";
import type { FlowCourse } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";

const flow = await startFlowApp();
// Files run before this one asked for codes from the same visitor addresses
// a moment ago, and an address is allowed only so many in ten minutes.
await flow.database.deleteFrom("otp_codes").execute();
const admin = await signedInAdmin(flow);

const CODING = BUILTIN_TRANSCODING_PROFILE_IDS.coding;
const SLIDES = BUILTIN_TRANSCODING_PROFILE_IDS.slides;
const CAMERA = BUILTIN_TRANSCODING_PROFILE_IDS.camera;

/** Someone whose only academy role holds exactly these permissions. */
async function teamMemberWith(permissionKeys: string[], label: string) {
  await flow.database.deleteFrom("otp_codes").execute();
  const account = await signedUpLearner(flow, label);
  const roleId = crypto.randomUUID();
  await flow.database
    .insertInto("roles")
    .values({ id: roleId, name: `${label}_${Date.now()}` })
    .execute();
  for (const key of permissionKeys) {
    const permission = await flow.database
      .selectFrom("permissions")
      .select("id")
      .where("permission_key", "=", key)
      .executeTakeFirstOrThrow();
    await flow.database
      .insertInto("role_permissions")
      .values({
        role_id: roleId,
        permission_id: permission.id,
        effect: "allow",
      })
      .execute();
  }
  await grantPlatformRole(flow.database, { userId: account.userId, roleId });
  clearAllCaches();
  const client: FlowClient = flow.visitor();
  const answer = await client.signIn(account.learner.email);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  return { ...account, client };
}

/** What the admin sets in "Video processing": the site profile. */
async function setSiteProfile(
  id: string,
  playableWhen: "all_ready" | "first_ready" = "all_ready",
) {
  const saved = await admin.put<MediaProcessingSettingsResponse>(
    "/v1/admin/media-processing/settings",
    { video: { transcodingProfileId: id, playableWhen } },
  );
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  return saved.body.data!.settings;
}

async function profiles() {
  const listed = await admin.get<TranscodingProfileListResponse>(
    "/v1/admin/transcoding-profiles",
  );
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  return listed.body.data!;
}

async function profile(id: string): Promise<TranscodingProfile> {
  return (await profiles()).profiles.find((entry) => entry.id === id)!;
}

/** A file in the admin's library, as an upload leaves it. */
async function mediaAsset(options: {
  type: "video" | "audio";
  status?: "uploaded" | "ready" | "failed";
  height?: number | null;
}) {
  const id = crypto.randomUUID();
  const height = options.height === undefined ? 1080 : options.height;
  await flow.database
    .insertInto("media_assets")
    .values({
      id,
      owner_id: FLOW_ADMIN.id,
      type: options.type,
      storage_provider: "s3",
      storage_key: `protected/media/${FLOW_ADMIN.id}/${id}`,
      original_filename: options.type === "video" ? "lesson.mp4" : "talk.mp3",
      mime_type: options.type === "video" ? "video/mp4" : "audio/mpeg",
      size_bytes: 1_048_576,
      width: height === null ? null : Math.round((height * 16) / 9),
      height,
      duration_seconds: 600,
      metadata: JSON.stringify({}),
      status: options.status ?? "uploaded",
      upload_id: null,
      upload_part_size: null,
    })
    .execute();
  return id;
}

const mediaStatus = async (id: string) =>
  (
    await flow.database
      .selectFrom("media_assets")
      .select("status")
      .where("id", "=", id)
      .executeTakeFirstOrThrow()
  ).status;

const jobsOf = (mediaId: string) =>
  flow.database
    .selectFrom("video_jobs")
    .selectAll()
    .where("video_id", "=", mediaId)
    .orderBy("created_at", "asc")
    .execute();

const renditionsOf = async (jobId: string) =>
  Object.fromEntries(
    (
      await flow.database
        .selectFrom("video_renditions")
        .select(["quality", "status"])
        .where("job_id", "=", jobId)
        .execute()
    ).map((row) => [row.quality, row.status]),
  );

/** A course with one lesson that has no video yet. */
async function emptyLessonCourse(): Promise<FlowCourse> {
  return await createCourse(flow, {
    pricing: "free",
    lessons: [{ video: "none" }],
  });
}

/** Staff attach a file to a lesson, as the lesson editor does. */
function attach(
  course: FlowCourse,
  mediaId: string,
  contentType: "video" | "audio" = "video",
) {
  return admin.patch(
    `/v1/courses/${course.id}/lessons/${course.lessons[0]!.id}`,
    { contentType, contentMediaId: mediaId },
  );
}

/** A video attached to a lesson: its media id and queued job. */
async function attachedVideo(height: number | null = 1080) {
  const course = await emptyLessonCourse();
  const mediaId = await mediaAsset({ type: "video", height });
  const attached = await attach(course, mediaId);
  // 202: the video is accepted for processing.
  assert.equal(attached.status, 202, JSON.stringify(attached.body));
  const [job] = await jobsOf(mediaId);
  assert.ok(job, "attaching the video queued a job");
  return { course, mediaId, job };
}

await test("attaching a video queues a job with the site profile as it is now, and later changes leave it alone", async () => {
  await setSiteProfile(CODING, "first_ready");
  const camera = await profile(CAMERA);
  const coding = await profile(CODING);

  const { mediaId, job } = await attachedVideo(1080);
  assert.equal(job.kind, "video");
  assert.equal(job.status, "queued");
  assert.equal(job.profile_id, CODING);
  assert.equal(job.required_tag, coding.encoder.requiredTag);
  const snapshot = job.profile_snapshot as unknown as {
    kind: string;
    profileId: string;
    ladder: TranscodingProfile["ladder"];
    encoder: TranscodingProfile["encoder"];
    playableWhen: string;
  };
  assert.equal(snapshot.kind, "video");
  assert.equal(snapshot.profileId, CODING);
  assert.deepEqual(snapshot.ladder, coding.ladder);
  assert.deepEqual(snapshot.encoder, coding.encoder);
  assert.equal(snapshot.playableWhen, "first_ready");
  // The qualities asked of the worker are the profile's ticked rungs.
  assert.deepEqual(
    [...job.qualities].sort(),
    coding.ladder
      .filter((rung) => rung.enabled)
      .map((rung) => rung.quality)
      .sort(),
  );
  // A 1080p source: no ticked rung is taller, so none is left out.
  const renditions = await renditionsOf(job.id);
  assert.deepEqual(Object.keys(renditions).sort(), [...job.qualities].sort());
  assert.ok(Object.values(renditions).every((status) => status === "pending"));

  // The admin changes the site profile and edits the old one's ticks: the
  // job already queued is encoded as it was promised.
  await setSiteProfile(CAMERA, "all_ready");
  const edited = await admin.patch(`/v1/admin/transcoding-profiles/${CODING}`, {
    ladder: coding.ladder.map((rung) =>
      rung.quality === "1080p" ? { ...rung, enabled: false } : rung,
    ),
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.body));
  const [after] = await jobsOf(mediaId);
  assert.equal(after!.profile_id, CODING);
  assert.deepEqual(
    (after!.profile_snapshot as unknown as { ladder: unknown }).ladder,
    coding.ladder,
  );
  assert.deepEqual(
    (after!.profile_snapshot as unknown as { playableWhen: string })
      .playableWhen,
    "first_ready",
  );

  // The next video follows the new site profile.
  const next = await attachedVideo(1080);
  assert.equal(next.job.profile_id, CAMERA);
  assert.equal(
    (next.job.profile_snapshot as unknown as { playableWhen: string })
      .playableWhen,
    "all_ready",
  );
  assert.deepEqual(
    [...next.job.qualities].sort(),
    camera.ladder
      .filter((rung) => rung.enabled)
      .map((rung) => rung.quality)
      .sort(),
  );

  // Put the ticks back for the tests after this one.
  await admin.patch(`/v1/admin/transcoding-profiles/${CODING}`, {
    ladder: coding.ladder,
  });
});

await test("a rung taller than the source is not made (never upscaled)", async () => {
  await setSiteProfile(CAMERA);
  const small = await attachedVideo(480);
  const renditions = await renditionsOf(small.job.id);
  assert.equal(renditions["1080p"], "not_applicable");
  assert.equal(renditions["720p"], "not_applicable");
  for (const quality of ["480p", "360p", "240p"]) {
    assert.equal(renditions[quality], "pending", quality);
  }
});

await test("admins choose the site profile; a hidden or unknown one is refused", async () => {
  await setSiteProfile(CAMERA);
  const saved = await setSiteProfile(SLIDES, "first_ready");
  assert.equal(saved.video.transcodingProfileId, SLIDES);
  assert.equal(saved.video.playableWhen, "first_ready");
  const read = await admin.get<MediaProcessingSettingsResponse>(
    "/v1/admin/media-processing/settings",
  );
  assert.equal(read.body.data?.settings.video.transcodingProfileId, SLIDES);
  assert.equal(read.body.data?.settings.video.playableWhen, "first_ready");
  assert.equal((await profiles()).siteProfileId, SLIDES);

  // A change of only the playing rule keeps the profile.
  const rule = await admin.put<MediaProcessingSettingsResponse>(
    "/v1/admin/media-processing/settings",
    { video: { playableWhen: "all_ready" } },
  );
  assert.equal(rule.status, 200);
  assert.equal(rule.body.data?.settings.video.transcodingProfileId, SLIDES);

  const unknown = await admin.put("/v1/admin/media-processing/settings", {
    video: { transcodingProfileId: crypto.randomUUID() },
  });
  assert.equal(unknown.status, 400, JSON.stringify(unknown.body));

  const hide = await admin.patch(`/v1/admin/transcoding-profiles/${CODING}`, {
    isHidden: true,
  });
  assert.equal(hide.status, 200, JSON.stringify(hide.body));
  const hidden = await admin.put("/v1/admin/media-processing/settings", {
    video: { transcodingProfileId: CODING },
  });
  assert.equal(hidden.status, 400, JSON.stringify(hidden.body));
  // The site profile itself cannot be hidden from under the site.
  const hideSite = await admin.patch(
    `/v1/admin/transcoding-profiles/${SLIDES}`,
    { isHidden: true },
  );
  assert.equal(hideSite.status, 400, JSON.stringify(hideSite.body));
  assert.equal((await profile(SLIDES)).isHidden, false);

  assert.equal(
    (
      await admin.patch(`/v1/admin/transcoding-profiles/${CODING}`, {
        isHidden: false,
      })
    ).status,
    200,
  );
  await setSiteProfile(CAMERA);
});

await test("an instructor can read profiles and preview, but not change them or the site settings", async () => {
  const instructor = await teamMemberWith(["lesson.video.update"], "tutor");
  const listed = await instructor.client.get<TranscodingProfileListResponse>(
    "/v1/admin/transcoding-profiles",
  );
  assert.equal(listed.status, 200, JSON.stringify(listed.body));
  assert.ok(listed.body.data!.profiles.length >= 4);

  const preview = await instructor.client.post<{
    renditions: { quality: string; status: string }[];
  }>("/v1/admin/transcoding-profiles/preview", {
    profileId: CAMERA,
    sourceWidth: 1280,
    sourceHeight: 720,
  });
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const made = preview.body
    .data!.renditions.filter((entry) => entry.status !== "not_applicable")
    .map((entry) => entry.quality);
  assert.ok(made.includes("720p"));
  assert.ok(!made.includes("1080p"), "a 720p source is not upscaled");

  const workers = await instructor.client.get("/v1/admin/media-workers");
  assert.equal(workers.status, 200, JSON.stringify(workers.body));

  assert.equal(
    (
      await instructor.client.post("/v1/admin/transcoding-profiles", {
        fromProfileId: CAMERA,
        name: "Mine",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await instructor.client.patch(
        `/v1/admin/transcoding-profiles/${CAMERA}`,
        {
          isHidden: true,
        },
      )
    ).status,
    403,
  );
  assert.equal(
    (await instructor.client.delete(`/v1/admin/transcoding-profiles/${CAMERA}`))
      .status,
    403,
  );
  assert.equal((await profile(CAMERA)).isHidden, false);
  // The site settings are the administrators'.
  assert.equal(
    (await instructor.client.get("/v1/admin/media-processing/settings")).status,
    403,
  );
  assert.equal(
    (
      await instructor.client.put("/v1/admin/media-processing/settings", {
        video: { transcodingProfileId: CODING },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await admin.get<MediaProcessingSettingsResponse>(
        "/v1/admin/media-processing/settings",
      )
    ).body.data?.settings.video.transcodingProfileId,
    CAMERA,
  );
});

await test("someone with only the settings read permission can look at profiles and workers, not change anything", async () => {
  const reader = await teamMemberWith(["platform.settings.read"], "reader");
  assert.equal(
    (await reader.client.get("/v1/admin/transcoding-profiles")).status,
    200,
  );
  assert.equal(
    (await reader.client.get("/v1/admin/media-workers")).status,
    200,
  );
  assert.equal(
    (await reader.client.get("/v1/admin/media-processing/settings")).status,
    200,
  );
  assert.equal(
    (
      await reader.client.put("/v1/admin/media-processing/settings", {
        video: { playableWhen: "first_ready" },
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await reader.client.patch(`/v1/admin/transcoding-profiles/${CAMERA}`, {
        isHidden: true,
      })
    ).status,
    403,
  );
});

await test("a built-in profile only hides or ticks rungs; an Advanced one is deleted unless it is the site's", async () => {
  const camera = await profile(CAMERA);

  // Ticking a rung on and off is allowed.
  const ticked = await admin.patch<TranscodingProfile>(
    `/v1/admin/transcoding-profiles/${CAMERA}`,
    {
      ladder: camera.ladder.map((rung) =>
        rung.quality === "144p" ? { ...rung, enabled: true } : rung,
      ),
    },
  );
  assert.equal(ticked.status, 200, JSON.stringify(ticked.body));
  assert.equal(
    ticked.body.data!.ladder.find((rung) => rung.quality === "144p")?.enabled,
    true,
  );
  await admin.patch(`/v1/admin/transcoding-profiles/${CAMERA}`, {
    ladder: camera.ladder,
  });

  // Nothing else about it can change.
  const locked = [
    { name: "Renamed" },
    { encoder: { ...camera.encoder, crf: camera.encoder.crf + 1 } },
    {
      ladder: camera.ladder.map((rung) =>
        rung.quality === "720p"
          ? { ...rung, videoBitrateKbps: rung.videoBitrateKbps + 100 }
          : rung,
      ),
    },
    { extraArgs: ["-preset", "slow"] },
  ];
  for (const change of locked) {
    const refused = await admin.patch<unknown>(
      `/v1/admin/transcoding-profiles/${CAMERA}`,
      change,
    );
    assert.equal(refused.status, 400, JSON.stringify(change));
    assert.equal(refused.body.error?.code, "BUILTIN_PROFILE_LOCKED");
  }
  assert.deepEqual(
    { ...(await profile(CAMERA)), updatedAt: "" },
    { ...camera, updatedAt: "" },
  );

  // It cannot be deleted either.
  const removed = await admin.delete(
    `/v1/admin/transcoding-profiles/${CAMERA}`,
  );
  assert.equal(removed.status, 400);
  assert.equal(removed.body.error?.code, "BUILTIN_PROFILE_LOCKED");

  // An Advanced profile is made from one, and takes any change.
  const created = await admin.post<TranscodingProfile>(
    "/v1/admin/transcoding-profiles",
    { fromProfileId: CAMERA, name: "Lectures" },
  );
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const advanced = created.body.data!;
  assert.equal(advanced.kind, "advanced");
  const renamed = await admin.patch<TranscodingProfile>(
    `/v1/admin/transcoding-profiles/${advanced.id}`,
    { name: "Lectures 2", encoder: { ...camera.encoder, crf: 26 } },
  );
  assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
  assert.equal(renamed.body.data?.encoder.crf, 26);

  // Extra FFmpeg arguments are the administrators' alone.
  const manager = await teamMemberWith(["platform.settings.update"], "manager");
  const args = await manager.client.patch(
    `/v1/admin/transcoding-profiles/${advanced.id}`,
    { extraArgs: ["-movflags", "+faststart"] },
  );
  assert.equal(args.status, 403, JSON.stringify(args.body));
  assert.deepEqual((await profile(advanced.id)).extraArgs, []);
  const other = await manager.client.patch(
    `/v1/admin/transcoding-profiles/${advanced.id}`,
    { name: "Lectures 3" },
  );
  assert.equal(other.status, 200, JSON.stringify(other.body));
  const adminArgs = await admin.patch<TranscodingProfile>(
    `/v1/admin/transcoding-profiles/${advanced.id}`,
    { extraArgs: ["-movflags", "+faststart"] },
  );
  assert.equal(adminArgs.status, 200, JSON.stringify(adminArgs.body));
  assert.deepEqual(adminArgs.body.data?.extraArgs, ["-movflags", "+faststart"]);

  // As the site profile it cannot be deleted; once another is, it can.
  await setSiteProfile(advanced.id);
  const inUse = await admin.delete(
    `/v1/admin/transcoding-profiles/${advanced.id}`,
  );
  assert.equal(inUse.status, 409, JSON.stringify(inUse.body));
  assert.ok(await profile(advanced.id));
  await setSiteProfile(CAMERA);
  const deleted = await admin.delete(
    `/v1/admin/transcoding-profiles/${advanced.id}`,
  );
  assert.equal(deleted.status, 200, JSON.stringify(deleted.body));
  assert.equal(
    (await profiles()).profiles.some((entry) => entry.id === advanced.id),
    false,
  );
});

const PAST = new Date(Date.now() - 10 * 60_000);

/** A job as a worker leaves it when it stops: running, its lease run out. */
async function lostJob(options: {
  attempts: number;
  mediaStatus?: "uploaded" | "ready";
  kind?: "video" | "audio";
}) {
  const kind = options.kind ?? "video";
  let mediaId: string;
  let jobId: string;
  if (kind === "video") {
    const attachedJob = await attachedVideo(1080);
    mediaId = attachedJob.mediaId;
    jobId = attachedJob.job.id;
  } else {
    const course = await emptyLessonCourse();
    mediaId = await mediaAsset({ type: "audio" });
    const attached = await attach(course, mediaId, "audio");
    assert.equal(attached.status, 200, JSON.stringify(attached.body));
    jobId = (await jobsOf(mediaId))[0]!.id;
  }
  await flow.database
    .updateTable("media_assets")
    .set({ status: options.mediaStatus ?? "uploaded" })
    .where("id", "=", mediaId)
    .execute();
  await flow.database
    .updateTable("video_jobs")
    .set({
      status: "processing",
      worker_id: "worker-gone",
      attempts: options.attempts,
      max_attempts: 3,
      lease_expires_at: PAST,
      heartbeat_at: PAST,
      stage: "encoding",
    })
    .where("id", "=", jobId)
    .execute();
  // One rung done, one under way.
  const rungs = await flow.database
    .selectFrom("video_renditions")
    .select("quality")
    .where("job_id", "=", jobId)
    .orderBy("quality")
    .execute();
  if (rungs.length >= 2) {
    await flow.database
      .updateTable("video_renditions")
      .set({ status: "ready" })
      .where("job_id", "=", jobId)
      .where("quality", "=", rungs[0]!.quality)
      .execute();
    await flow.database
      .updateTable("video_renditions")
      .set({ status: "processing" })
      .where("job_id", "=", jobId)
      .where("quality", "=", rungs[1]!.quality)
      .execute();
  }
  return { mediaId, jobId, rungs: rungs.map((rung) => rung.quality) };
}

const sweeper = createMediaJobSweeper({ database: flow.database });
const jobRow = (id: string) =>
  flow.database
    .selectFrom("video_jobs")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirstOrThrow();

await test("a job whose worker vanished goes back to the queue while it has attempts left", async () => {
  const lost = await lostJob({ attempts: 1 });
  const result = await sweeper.sweep();
  assert.ok(result.videoRequeued >= 1);
  const job = await jobRow(lost.jobId);
  assert.equal(job.status, "queued");
  assert.equal(job.worker_id, null);
  assert.equal(job.lease_expires_at, null);
  assert.equal(job.error_code, null);
  assert.equal(job.attempts, 1);
  const renditions = await renditionsOf(lost.jobId);
  // What was finished is kept; what was under way is to be done again.
  assert.equal(renditions[lost.rungs[0]!], "ready");
  assert.equal(renditions[lost.rungs[1]!], "pending");
  assert.ok(!Object.values(renditions).includes("processing"));
  assert.equal(await mediaStatus(lost.mediaId), "uploaded");

  // A lease still running is left alone.
  const alive = await lostJob({ attempts: 1 });
  await flow.database
    .updateTable("video_jobs")
    .set({ lease_expires_at: new Date(Date.now() + 120_000) })
    .where("id", "=", alive.jobId)
    .execute();
  await sweeper.sweep();
  const still = await jobRow(alive.jobId);
  assert.equal(still.status, "processing");
  assert.equal(still.worker_id, "worker-gone");
});

await test("a job that used all its attempts fails as lease_lost, and the video with it unless it is ready", async () => {
  const lost = await lostJob({ attempts: 3 });
  await sweeper.sweep();
  const job = await jobRow(lost.jobId);
  assert.equal(job.status, "failed");
  assert.equal(job.error_code, "lease_lost");
  assert.equal(job.worker_id, null);
  assert.ok(job.failed_at);
  assert.equal(await mediaStatus(lost.mediaId), "failed");
  const renditions = await renditionsOf(lost.jobId);
  assert.equal(renditions[lost.rungs[1]!], "failed");
  assert.equal(renditions[lost.rungs[0]!], "ready");

  // A ready video whose re-processing is lost keeps playing.
  const ready = await lostJob({ attempts: 3, mediaStatus: "ready" });
  await sweeper.sweep();
  assert.equal((await jobRow(ready.jobId)).status, "failed");
  assert.equal(await mediaStatus(ready.mediaId), "ready");

  // An audio lesson plays its original file whatever happens to its job.
  const audio = await lostJob({ attempts: 3, kind: "audio" });
  await sweeper.sweep();
  const audioJob = await jobRow(audio.jobId);
  assert.equal(audioJob.status, "failed");
  assert.equal(audioJob.error_code, "lease_lost");
  assert.equal(await mediaStatus(audio.mediaId), "uploaded");
});

/** What the worker writes when it finishes and publishes a job. */
async function workerPublishes(mediaId: string, jobId: string, path: string) {
  const now = new Date();
  await flow.database
    .insertInto("video_outputs")
    .values({
      id: crypto.randomUUID(),
      video_id: mediaId,
      master_playlist_path: path,
      created_at: now,
    })
    .execute();
  await flow.database
    .updateTable("video_jobs")
    .set({
      status: "completed",
      completed_at: now,
      worker_id: null,
      lease_expires_at: null,
    })
    .where("id", "=", jobId)
    .execute();
  await flow.database
    .updateTable("media_assets")
    .set({ status: "ready" })
    .where("id", "=", mediaId)
    .execute();
}

await test("a job the worker completed is announced once, and its lesson plays the newest output", async () => {
  const { course, mediaId, job } = await attachedVideo(1080);
  const learner = await signedUpLearner(flow, "watcher");
  await enrollForFree(learner.client, course);

  // Not playable while the worker is still at it.
  const waiting = await play(learner.client, course, 1);
  assert.equal(waiting.status, 409, JSON.stringify(waiting.body));

  const announced: string[] = [];
  const announcing = createMediaJobSweeper({
    database: flow.database,
    afterPublish: async (done) => {
      announced.push(done.id);
    },
  });
  // Nothing is announced before the worker is done.
  await announcing.sweep();
  assert.ok(!announced.includes(job.id));

  const first = `protected/transcoded/${mediaId}/j-${job.id}/master.m3u8`;
  flow.storage.put(first, Buffer.from("#EXTM3U\n"), "application/x-mpegurl");
  await workerPublishes(mediaId, job.id, first);
  assert.equal((await jobRow(job.id)).post_processed_at, null);

  const tick = await announcing.sweep();
  assert.ok(tick.postProcessed >= 1);
  assert.equal(announced.filter((id) => id === job.id).length, 1);
  const marked = (await jobRow(job.id)).post_processed_at;
  assert.ok(marked, "the job is marked as announced");
  // More ticks, even from a second API server, do not announce it again.
  await announcing.sweep();
  await sweeper.sweep();
  assert.equal(announced.filter((id) => id === job.id).length, 1);
  assert.deepEqual(
    (await jobRow(job.id)).post_processed_at?.getTime(),
    marked.getTime(),
  );

  const playing = await play(learner.client, course, 1);
  assert.equal(playing.status, 200, JSON.stringify(playing.body));
  assert.ok(playing.body.data?.manifestUrl.includes(`j-${job.id}`));

  // A re-process publishes a newer output: the lesson moves to it.
  const reprocess = await admin.post(`/v1/media/${mediaId}/transcode`);
  assert.equal(reprocess.status, 200, JSON.stringify(reprocess.body));
  const second = (await jobsOf(mediaId)).find((row) => row.id !== job.id)!;
  const newest = `protected/transcoded/${mediaId}/j-${second.id}/master.m3u8`;
  flow.storage.put(newest, Buffer.from("#EXTM3U\n"), "application/x-mpegurl");
  await new Promise((resolve) => setTimeout(resolve, 5));
  await workerPublishes(mediaId, second.id, newest);
  await announcing.sweep();
  assert.equal(announced.filter((id) => id === second.id).length, 1);
  assert.equal(announced.filter((id) => id === job.id).length, 1);
  const moved = await play(learner.client, course, 1);
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.ok(moved.body.data?.manifestUrl.includes(`j-${second.id}`));
  assert.ok(!moved.body.data?.manifestUrl.includes(`j-${job.id}`));
});

await test("re-processing a ready video queues a job with the current site profile while the old output keeps playing", async () => {
  await setSiteProfile(CAMERA);
  const { course, mediaId, job } = await attachedVideo(1080);
  const learner = await signedUpLearner(flow, "rewatcher");
  await enrollForFree(learner.client, course);
  const oldMaster = `protected/transcoded/${mediaId}/j-${job.id}/master.m3u8`;
  flow.storage.put(
    oldMaster,
    Buffer.from("#EXTM3U\n"),
    "application/x-mpegurl",
  );
  await workerPublishes(mediaId, job.id, oldMaster);

  // The admin moves the site on to another profile first.
  await setSiteProfile(SLIDES, "first_ready");
  const queued = await admin.post<{ queued: boolean }>(
    `/v1/media/${mediaId}/transcode`,
  );
  assert.equal(queued.status, 200, JSON.stringify(queued.body));
  assert.equal(queued.body.data?.queued, true);
  const jobs = await jobsOf(mediaId);
  assert.equal(jobs.length, 2, "the finished job is history; a new one queued");
  const fresh = jobs.find((row) => row.id !== job.id)!;
  assert.equal(fresh.status, "queued");
  assert.equal(fresh.profile_id, SLIDES);
  // The site says `first_ready`, but a re-process never publishes one
  // quality over the full output learners are playing.
  assert.equal(
    (fresh.profile_snapshot as unknown as { playableWhen: string })
      .playableWhen,
    "all_ready",
  );
  assert.ok(
    fresh.output_prefix.endsWith(`j-${fresh.id}`),
    "written beside the old output, never over it",
  );
  assert.ok(Object.keys(await renditionsOf(fresh.id)).length > 0);

  // The video stays ready and plays from its old output meanwhile.
  assert.equal(await mediaStatus(mediaId), "ready");
  const playing = await play(learner.client, course, 1);
  assert.equal(playing.status, 200, JSON.stringify(playing.body));
  assert.ok(playing.body.data?.manifestUrl.includes(`j-${job.id}`));

  // Asking again while it is being processed is refused, and queues nothing.
  const again = await admin.post(`/v1/media/${mediaId}/transcode`);
  assert.equal(again.status, 409, JSON.stringify(again.body));
  assert.equal((await jobsOf(mediaId)).length, 2);

  await setSiteProfile(CAMERA);
});

await test("re-processing is refused without the built-in media worker, and for a video that is not ready", async () => {
  const { mediaId, job } = await attachedVideo(1080);
  // Not ready yet.
  const early = await admin.post(`/v1/media/${mediaId}/transcode`);
  assert.equal(early.status, 409, JSON.stringify(early.body));

  const master = `protected/transcoded/${mediaId}/j-${job.id}/master.m3u8`;
  await workerPublishes(mediaId, job.id, master);
  const config = flow.services.config as { VIDEO_DISPATCH_STRATEGY: string };
  const before = config.VIDEO_DISPATCH_STRATEGY;
  config.VIDEO_DISPATCH_STRATEGY = "mediaconvert";
  try {
    const refused = await admin.post(`/v1/media/${mediaId}/transcode`);
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(refused.body.error?.code, "REPROCESS_UNAVAILABLE");
  } finally {
    config.VIDEO_DISPATCH_STRATEGY = before;
  }
  assert.equal((await jobsOf(mediaId)).length, 1);
  assert.equal(await mediaStatus(mediaId), "ready");
});

await test("an audio lesson queues an audio job and its file's status is left as it was", async () => {
  await setSiteProfile(CAMERA);
  for (const status of ["uploaded", "ready"] as const) {
    const course = await emptyLessonCourse();
    const mediaId = await mediaAsset({ type: "audio", status });
    const attached = await attach(course, mediaId, "audio");
    assert.equal(attached.status, 200, JSON.stringify(attached.body));
    const jobs = await jobsOf(mediaId);
    assert.equal(jobs.length, 1, status);
    const [job] = jobs;
    assert.equal(job!.kind, "audio");
    assert.equal(job!.status, "queued");
    assert.deepEqual(job!.profile_snapshot, {
      kind: "audio",
      bitratesKbps: [64, 128],
      channels: "stereo",
      normalize: true,
      segmentSeconds: 6,
    });
    assert.equal(await mediaStatus(mediaId), status);
    // No picture sizes or video rungs are made for it.
    assert.deepEqual(await renditionsOf(job!.id), {});
    // Attaching the same file again does not queue a second job.
    await attach(course, mediaId, "audio");
    assert.equal((await jobsOf(mediaId)).length, 1);
  }
});

/** What the lesson page asks for to play an audio lesson. */
interface AudioLessonLink {
  url: string;
  mimeType: string;
  expiresAt: string;
  hls?: {
    manifestUrl: string;
    segmentToken?: string;
    segmentTokenExpiresAt?: number;
  };
}

const audioLink = (client: FlowClient, course: FlowCourse) =>
  client.get<AudioLessonLink>(
    `/v1/courses/${course.id}/lessons/${course.lessons[0]!.id}/media-link`,
  );

/** An audio lesson in a course, with the worker's audio job queued. */
async function attachedAudio(pricing: "free" | "paid" = "free") {
  const course = await createCourse(flow, {
    pricing,
    lessons: [{ video: "none" }],
  });
  const mediaId = await mediaAsset({ type: "audio", status: "ready" });
  const attached = await attach(course, mediaId, "audio");
  assert.equal(attached.status, 200, JSON.stringify(attached.body));
  const [job] = await jobsOf(mediaId);
  assert.equal(job?.kind, "audio");
  return { course, mediaId, job: job! };
}

await test("an audio lesson plays its file until the worker's HLS is published, then the newest HLS, with a token only for a protected folder", async () => {
  const { course, mediaId, job } = await attachedAudio();
  const learner = await signedUpLearner(flow, "listener");
  assert.equal((await enrollForFree(learner.client, course)).status, 200);

  // While the audio job is queued there is only the original file.
  const waiting = await audioLink(learner.client, course);
  assert.equal(waiting.status, 200, JSON.stringify(waiting.body));
  const original = waiting.body.data!;
  assert.equal(original.mimeType, "audio/mpeg");
  assert.ok(original.url.includes(mediaId), "the address names the file");
  assert.equal(original.hls, undefined);

  // The worker publishes: the HLS master, versioned as the worker stores it.
  const prefix = `protected/transcoded/${mediaId}`;
  await workerPublishes(
    mediaId,
    job.id,
    `${prefix}/a1/master.m3u8?v=${job.id}-1`,
  );
  const published = await audioLink(learner.client, course);
  assert.equal(published.status, 200, JSON.stringify(published.body));
  const first = published.body.data!;
  // The original file stays the fallback, unchanged in kind.
  assert.equal(first.mimeType, "audio/mpeg");
  assert.ok(first.url.includes(mediaId));
  assert.ok(first.hls, "the audio has HLS now");
  assert.equal(
    first.hls.manifestUrl,
    `https://cdn.flow.test/${prefix}/a1/master.m3u8?v=${job.id}-1`,
  );
  // A protected folder is played with a token for it.
  assert.ok(first.hls.segmentToken);
  assert.ok(first.hls.segmentTokenExpiresAt! * 1000 > Date.now());

  // A newer output replaces it.
  await new Promise((resolve) => setTimeout(resolve, 5));
  const newer = crypto.randomUUID();
  await workerPublishes(
    mediaId,
    job.id,
    `${prefix}/a1/master.m3u8?v=${newer}-2`,
  );
  const moved = await audioLink(learner.client, course);
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(
    moved.body.data!.hls?.manifestUrl,
    `https://cdn.flow.test/${prefix}/a1/master.m3u8?v=${newer}-2`,
  );
  assert.ok(moved.body.data!.hls?.segmentToken);

  // A public folder needs no token.
  const open = await attachedAudio();
  assert.equal((await enrollForFree(learner.client, open.course)).status, 200);
  await workerPublishes(
    open.mediaId,
    open.job.id,
    `public/transcoded/${open.mediaId}/a1/master.m3u8?v=${open.job.id}-1`,
  );
  const publicLink = await audioLink(learner.client, open.course);
  assert.equal(publicLink.status, 200, JSON.stringify(publicLink.body));
  assert.equal(
    publicLink.body.data!.hls?.manifestUrl,
    `https://cdn.flow.test/public/transcoded/${open.mediaId}/a1/master.m3u8?v=${open.job.id}-1`,
  );
  assert.equal(publicLink.body.data!.hls?.segmentToken, undefined);
  assert.equal(publicLink.body.data!.hls?.segmentTokenExpiresAt, undefined);
});

await test("someone who may not open an audio lesson is refused as before, with no HLS", async () => {
  const { course, mediaId, job } = await attachedAudio("paid");
  await workerPublishes(
    mediaId,
    job.id,
    `protected/transcoded/${mediaId}/a1/master.m3u8?v=${job.id}-1`,
  );

  // Signed in without the course.
  const stranger = await signedUpLearner(flow, "stranger");
  const refused = await audioLink(stranger.client, course);
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
  assert.equal(refused.body.error?.code, "COURSE_ACCESS_DENIED");
  assert.ok(!JSON.stringify(refused.body).includes("m3u8"));

  // Not signed in.
  const visitor = await audioLink(flow.visitor(), course);
  assert.equal(visitor.status, 401, JSON.stringify(visitor.body));
  assert.equal(visitor.body.error?.code, "LESSON_LOGIN_REQUIRED");
  assert.ok(!JSON.stringify(visitor.body).includes("m3u8"));
});

await test("a picture is ready as soon as it is uploaded and its sizes are queued for the worker", async () => {
  const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  const presigned = await admin.post<{ mediaAssetId: string }>(
    "/v1/media/presign",
    {
      filename: "cover.png",
      contentType: "image/png",
      fileSize: PNG.length,
      type: "image",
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
  flow.storage.put(key, PNG, "image/png");
  const confirmed = await admin.post<{ status: string }>(
    `/v1/media/${id}/upload-complete`,
  );
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
  assert.equal(confirmed.body.data?.status, "ready");
  assert.equal(await mediaStatus(id), "ready");
  const jobs = await flow.database
    .selectFrom("image_jobs")
    .selectAll()
    .where("media_id", "=", id)
    .execute();
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]!.status, "queued");
  // It is no video: nothing is queued for the video queue.
  assert.equal((await jobsOf(id)).length, 0);

  // A lost lease on the picture's job changes nothing about the picture.
  await flow.database
    .updateTable("image_jobs")
    .set({
      status: "processing",
      worker_id: "worker-gone",
      attempts: 3,
      lease_expires_at: PAST,
    })
    .where("id", "=", jobs[0]!.id)
    .execute();
  await sweeper.sweep();
  const failed = await flow.database
    .selectFrom("image_jobs")
    .select("status")
    .where("id", "=", jobs[0]!.id)
    .executeTakeFirstOrThrow();
  assert.equal(failed.status, "failed");
  assert.equal(await mediaStatus(id), "ready");
});

/** A video that plays the worker's output of its first job. */
async function readyVideo() {
  await setSiteProfile(CAMERA);
  const video = await attachedVideo(1080);
  const master = `protected/transcoded/${video.mediaId}/j-${video.job.id}/master.m3u8`;
  await workerPublishes(video.mediaId, video.job.id, master);
  return video;
}

await test("attaching a ready video whose re-processing was cancelled or failed queues nothing", async () => {
  for (const outcome of ["cancelled", "failed"] as const) {
    const { mediaId, job } = await readyVideo();
    const queued = await admin.post(`/v1/media/${mediaId}/transcode`);
    assert.equal(queued.status, 200, JSON.stringify(queued.body));
    await flow.database
      .updateTable("video_jobs")
      .set({ status: outcome })
      .where("video_id", "=", mediaId)
      .where("id", "!=", job.id)
      .execute();

    const attached = await attach(await emptyLessonCourse(), mediaId);
    assert.equal(attached.status, 200, JSON.stringify(attached.body));
    assert.equal((await jobsOf(mediaId)).length, 2, outcome);
    assert.equal(await mediaStatus(mediaId), "ready");
  }
});

await test("cancelling just as the worker publishes the first quality leaves the video ready", async () => {
  await setSiteProfile(CAMERA, "first_ready");
  const { mediaId, job } = await attachedVideo(1080);
  const dispatcher = flow.services.videoDispatch;
  const dispatch = dispatcher.dispatch.bind(dispatcher);
  // The publish lands between the API's first read and its transaction.
  dispatcher.dispatch = async (request) => {
    const result = await dispatch(request);
    await workerPublishes(
      mediaId,
      job.id,
      `protected/transcoded/${mediaId}/j-${job.id}/master.m3u8`,
    );
    await flow.database
      .updateTable("video_jobs")
      .set({ status: "processing" })
      .where("id", "=", job.id)
      .execute();
    return result;
  };
  try {
    const cancelled = await admin.post(`/v1/media/${mediaId}/transcode/cancel`);
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  } finally {
    dispatcher.dispatch = dispatch;
    await setSiteProfile(CAMERA);
  }
  assert.equal(await mediaStatus(mediaId), "ready");
});

await test("a job that failed after publishing gets its after-publish work, and a re-process is not announced again", async () => {
  const { isFirstPublication } =
    await import("../../src/modules/media/media-processing/media-job-sweeper.repository.ts");
  const handled: { id: string; first: boolean }[] = [];
  const announcing = createMediaJobSweeper({
    database: flow.database,
    afterPublish: async (done) => {
      handled.push({
        id: done.id,
        first: await isFirstPublication(flow.database, done),
      });
    },
  });

  const { mediaId, job } = await readyVideo();
  // Its lowest quality played, then the other qualities failed for good.
  await flow.database
    .updateTable("video_jobs")
    .set({ status: "failed" })
    .where("id", "=", job.id)
    .execute();
  // A job that published nothing is left alone.
  const unpublished = await attachedVideo(1080);
  await flow.database
    .updateTable("video_jobs")
    .set({ status: "failed" })
    .where("id", "=", unpublished.job.id)
    .execute();
  await announcing.sweep();
  assert.deepEqual(
    handled.filter((entry) => entry.id === job.id),
    [{ id: job.id, first: true }],
  );
  assert.ok(!handled.some((entry) => entry.id === unpublished.job.id));

  const queued = await admin.post(`/v1/media/${mediaId}/transcode`);
  assert.equal(queued.status, 200, JSON.stringify(queued.body));
  const second = (await jobsOf(mediaId)).find((row) => row.id !== job.id)!;
  await new Promise((resolve) => setTimeout(resolve, 5));
  await workerPublishes(
    mediaId,
    second.id,
    `protected/transcoded/${mediaId}/j-${second.id}/master.m3u8`,
  );
  await announcing.sweep();
  assert.deepEqual(
    handled.filter((entry) => entry.id === second.id),
    [{ id: second.id, first: false }],
  );
});

await test("deleting media removes audio output and every worker job folder, published or not", async () => {
  const { createMediaRetentionService } =
    await import("../../src/modules/media/media-retention.service.ts");
  const retention = createMediaRetentionService({ database: flow.database });

  const audio = await attachedAudio();
  const output = `protected/transcoded/${audio.mediaId}/j-${audio.job.id}/a1/master.m3u8`;
  await workerPublishes(audio.mediaId, audio.job.id, output);
  // A video whose job never published.
  const video = await attachedVideo(1080);

  const keys = (
    await retention.getStorageObjectsForMedia([audio.mediaId, video.mediaId])
  ).map((object) => `${object.deleteMode}:${object.storageKey}`);
  for (const expected of [
    `prefix:${output.slice(0, output.lastIndexOf("/") + 1)}`,
    `prefix:protected/transcoded/${audio.mediaId}/j-${audio.job.id}/`,
    `prefix:protected/transcoded/${video.mediaId}/j-${video.job.id}/`,
  ]) {
    assert.ok(keys.includes(expected), expected);
  }
});

await test("a worker's writes are fenced on its own claim, and a job too big for its disk is named", async () => {
  const worker = await import("../../../media-worker/src/repository.ts");
  await flow.database
    .updateTable("video_jobs")
    .set({ status: "cancelled" })
    .where("status", "=", "queued")
    .execute();
  await setSiteProfile(CAMERA);
  const { job } = await attachedVideo(1080);

  const skipped = await worker.findVideoJobsSkippedForDisk(flow.database, {
    tags: [],
    freeBytes: 10,
    minFreeBytes: 100,
  });
  assert.deepEqual(
    skipped.map((entry) => entry.id),
    [job.id],
  );

  const workerId = crypto.randomUUID();
  const claimed = await worker.claimVideoJob(flow.database, {
    workerId,
    tags: [],
    freeBytes: null,
  });
  assert.equal(claimed?.id, job.id);
  const own = {
    id: job.id,
    workerId,
    attempts: claimed!.attempts,
    claimedAt: claimed!.started_at!,
  };
  await worker.setRenditionStatus(flow.database, own, ["360p"], "processing");
  // An earlier claim by the same worker, with the same attempt number.
  const stale = {
    ...own,
    claimedAt: new Date(own.claimedAt.getTime() - 1000),
  };
  await assert.rejects(worker.updateJob(flow.database, stale, {}));
  await assert.rejects(
    worker.setRenditionStatus(flow.database, stale, ["360p"], "ready"),
  );
  assert.equal((await renditionsOf(job.id))["360p"], "processing");
});

// --- Chapter frames ------------------------------------------------------------

// As the API runs (app.ts): the worker dispatcher has the database, so a
// chapter-frame request becomes a `chapter_thumbnail_jobs` row.
{
  const { createWorkerDispatcher } = await import("@veolms/services");
  flow.services.videoDispatch = createWorkerDispatcher({
    config: flow.services.config,
    logger: flow.app.log,
    database: flow.database,
  });
}
const { createChapterSyncService } =
  await import("../../src/modules/courses/chapters/chapters.service.ts");
const chapterSync = createChapterSyncService({
  database: flow.database,
  services: flow.services,
});
/** The API's sweeper as background-jobs.ts runs it, for chapter frames. */
const framesSweeper = createMediaJobSweeper({
  database: flow.database,
  recordChapterFrames: (mediaId, seconds) =>
    chapterSync.completeThumbnailCapture(mediaId, seconds),
});
const chapterWorker = await import("../../../media-worker/src/repository.ts");

const CHAPTERS = "0:00 Intro\n1:30 Setting up\n5:00 Wrapping up";

const chapterJobOf = (mediaId: string) =>
  flow.database
    .selectFrom("chapter_thumbnail_jobs")
    .selectAll()
    .where("media_id", "=", mediaId)
    .executeTakeFirst();

const chapterKeys = async (lessonId: string) =>
  Object.fromEntries(
    (
      await flow.database
        .selectFrom("lesson_chapters")
        .select(["start_seconds", "thumbnail_key"])
        .where("lesson_id", "=", lessonId)
        .execute()
    ).map((row) => [row.start_seconds, row.thumbnail_key]),
  );

/** An instructor writes chapter timestamps in the lesson description. */
async function writeChapters(course: FlowCourse, description: string) {
  const saved = await admin.patch(
    `/v1/courses/${course.id}/lessons/${course.lessons[0]!.id}`,
    { description },
  );
  assert.ok(saved.status < 300, JSON.stringify(saved.body));
}

/** A worker claims the (only) queued chapter-frame job of this video. */
async function claimChapters(mediaId: string, workerId = crypto.randomUUID()) {
  // Other files' and tests' queued jobs are not this test's.
  await flow.database
    .updateTable("chapter_thumbnail_jobs")
    .set({ lease_expires_at: new Date(Date.now() + 3_600_000) })
    .where("status", "=", "queued")
    .where("media_id", "!=", mediaId)
    .execute();
  const claimed = await chapterWorker.claimChapterThumbnailJob(flow.database, {
    workerId,
    freeBytes: null,
  });
  assert.equal(claimed?.media_id, mediaId);
  return {
    job: claimed!,
    fence: {
      id: claimed!.id,
      workerId,
      attempts: claimed!.attempts,
      claimedAt: claimed!.started_at!,
    },
  };
}

const frameKey = (mediaId: string, second: number) =>
  `public/chapter-thumbnails/${mediaId}/${second}.webp`;

await test("chapter timestamps on a ready video queue its frames for the worker, and the frames it wrote show on the chapters", async () => {
  const { course, mediaId } = await readyVideo();
  await writeChapters(course, CHAPTERS);
  const lessonId = course.lessons[0]!.id;
  assert.deepEqual(await chapterKeys(lessonId), {
    0: null,
    90: null,
    300: null,
  });

  const queued = await chapterJobOf(mediaId);
  assert.ok(queued, "the frames are queued for the media worker");
  assert.equal(queued.status, "queued");
  assert.deepEqual(queued.times, [0, 90, 300]);
  assert.equal(
    queued.source_key,
    `protected/media/${FLOW_ADMIN.id}/${mediaId}`,
  );
  assert.equal(Number(queued.source_size), 1_048_576);

  // Saving the same chapters again asks for nothing new.
  await writeChapters(course, CHAPTERS);
  assert.deepEqual((await chapterJobOf(mediaId))!.times, [0, 90, 300]);

  const { job, fence } = await claimChapters(mediaId);
  assert.equal(job.status, "processing");
  assert.equal(job.attempts, 1);
  // The worker could not take a picture at 300 s; the rest are written.
  assert.equal(
    await chapterWorker.completeChapterThumbnailJob(flow.database, fence, {
      revision: job.revision,
      captured: [0, 90],
    }),
    "completed",
  );
  // Nothing shows before the API records the frames.
  assert.deepEqual(await chapterKeys(lessonId), {
    0: null,
    90: null,
    300: null,
  });

  const tick = await framesSweeper.sweep();
  assert.ok(tick.chapterFramesRecorded >= 1);
  assert.deepEqual(await chapterKeys(lessonId), {
    0: frameKey(mediaId, 0),
    90: frameKey(mediaId, 90),
    300: null,
  });
  const done = (await chapterJobOf(mediaId))!;
  assert.equal(done.status, "completed");
  assert.deepEqual(done.captured_times, []);
  assert.deepEqual(done.times, [300]);

  // The next save asks again only for the frame still missing.
  await writeChapters(course, `${CHAPTERS}\n7:00 Bonus`);
  const again = (await chapterJobOf(mediaId))!;
  assert.equal(again.status, "queued");
  assert.equal(again.attempts, 0);
  assert.deepEqual(again.times, [300, 420]);
  assert.deepEqual((await chapterKeys(lessonId))[90], frameKey(mediaId, 90));
});

await test("chapters published with a video get their frames requested once the worker's job is done", async () => {
  await setSiteProfile(CAMERA);
  const { course, mediaId, job } = await attachedVideo(1080);
  // Written while the video is still being processed: nothing to capture yet.
  await writeChapters(course, CHAPTERS);
  assert.equal(await chapterJobOf(mediaId), undefined);

  const { runAfterVideoPublished, manifestKeyOf } =
    await import("../../src/modules/media/media-processing/video-published.effects.ts");
  const master = `protected/transcoded/${mediaId}/j-${job.id}/master.m3u8`;
  await workerPublishes(mediaId, job.id, master);
  const publishing = createMediaJobSweeper({
    database: flow.database,
    afterPublish: async (done) => {
      if (done.video_id !== mediaId) return;
      await runAfterVideoPublished({
        database: flow.database,
        services: flow.services,
        chapterSyncService: chapterSync,
        mediaId,
        manifestKey: manifestKeyOf(master),
        outputId: crypto.randomUUID(),
        emitReady: false,
        chapterWarning: "chapters failed",
      });
    },
  });
  await publishing.sweep();
  const queued = await chapterJobOf(mediaId);
  assert.equal(queued?.status, "queued");
  assert.deepEqual(queued?.times, [0, 90, 300]);
});

await test("chapters changed while the worker captures are captured before the job is done, and a stale claim records nothing", async () => {
  const { course, mediaId } = await readyVideo();
  const lessonId = course.lessons[0]!.id;
  await writeChapters(course, CHAPTERS);
  const { job, fence } = await claimChapters(mediaId);

  // The instructor adds a chapter while the worker is at it: the job stays
  // the worker's, with the new second added.
  await writeChapters(course, `${CHAPTERS}\n7:00 Bonus`);
  const running = (await chapterJobOf(mediaId))!;
  assert.equal(running.status, "processing");
  assert.equal(running.worker_id, fence.workerId);
  assert.equal(running.attempts, fence.attempts);
  assert.deepEqual(running.times, [0, 90, 300, 420]);
  assert.ok(running.revision > job.revision);

  // An earlier claim of the same worker with the same attempt is refused.
  const stale = {
    ...fence,
    claimedAt: new Date(fence.claimedAt.getTime() - 1000),
  };
  assert.equal(
    await chapterWorker.completeChapterThumbnailJob(flow.database, stale, {
      revision: job.revision,
      captured: [0],
    }),
    null,
  );
  assert.equal(
    await chapterWorker.renewChapterThumbnailLease(flow.database, stale),
    false,
  );

  // The run that saw three chapters writes them; the job goes round again
  // for the fourth, with fresh attempts.
  assert.equal(
    await chapterWorker.completeChapterThumbnailJob(flow.database, fence, {
      revision: job.revision,
      captured: [0, 90, 300],
    }),
    "queued",
  );
  const requeued = (await chapterJobOf(mediaId))!;
  assert.equal(requeued.status, "queued");
  assert.equal(requeued.worker_id, null);
  assert.equal(requeued.attempts, 0);
  assert.deepEqual(requeued.times, [420]);
  assert.deepEqual(requeued.captured_times, [0, 90, 300]);

  const second = await claimChapters(mediaId);
  assert.deepEqual(second.job.times, [420]);
  assert.equal(
    await chapterWorker.completeChapterThumbnailJob(
      flow.database,
      second.fence,
      {
        revision: second.job.revision,
        captured: [420],
      },
    ),
    "completed",
  );
  await framesSweeper.sweep();
  assert.deepEqual(await chapterKeys(lessonId), {
    0: frameKey(mediaId, 0),
    90: frameKey(mediaId, 90),
    300: frameKey(mediaId, 300),
    420: frameKey(mediaId, 420),
  });
});

await test("a chapter-frame job whose worker vanished is retried, then failed; a failure or shutdown keeps the frames written", async () => {
  const { course, mediaId } = await readyVideo();
  await writeChapters(course, CHAPTERS);
  const lessonId = course.lessons[0]!.id;

  // A shutdown gives it back without counting the attempt.
  const first = await claimChapters(mediaId);
  assert.equal(
    await chapterWorker.releaseChapterThumbnailJob(
      flow.database,
      first.fence,
      [0],
    ),
    true,
  );
  let row = (await chapterJobOf(mediaId))!;
  assert.equal(row.status, "queued");
  assert.equal(row.attempts, 0);
  assert.deepEqual(row.times, [90, 300]);

  // A failure that may pass waits out its delay in the queue.
  const second = await claimChapters(mediaId);
  assert.equal(
    await chapterWorker.failChapterThumbnailJob(flow.database, second.fence, {
      message: "Uploading the frame at 300 s failed",
      permanent: false,
      captured: [90],
    }),
    "queued",
  );
  row = (await chapterJobOf(mediaId))!;
  assert.equal(row.status, "queued");
  assert.ok(row.lease_expires_at && row.lease_expires_at > new Date());
  assert.deepEqual(row.times, [300]);
  await framesSweeper.sweep();
  assert.deepEqual(await chapterKeys(lessonId), {
    0: frameKey(mediaId, 0),
    90: frameKey(mediaId, 90),
    300: null,
  });

  // The worker vanishes with attempts left: back to the queue.
  await flow.database
    .updateTable("chapter_thumbnail_jobs")
    .set({ lease_expires_at: null })
    .where("media_id", "=", mediaId)
    .execute();
  const third = await claimChapters(mediaId);
  await flow.database
    .updateTable("chapter_thumbnail_jobs")
    .set({ lease_expires_at: new Date(Date.now() - 1000) })
    .where("id", "=", third.job.id)
    .execute();
  const swept = await framesSweeper.sweep();
  assert.ok(swept.chapterJobsRequeued >= 1);
  row = (await chapterJobOf(mediaId))!;
  assert.equal(row.status, "queued");
  assert.equal(row.worker_id, null);
  // The lost worker's late writes are refused.
  assert.equal(
    await chapterWorker.completeChapterThumbnailJob(
      flow.database,
      third.fence,
      {
        revision: third.job.revision,
        captured: [300],
      },
    ),
    null,
  );

  // With its attempts used up it fails.
  const fourth = await claimChapters(mediaId);
  assert.equal(fourth.job.attempts, 3);
  await flow.database
    .updateTable("chapter_thumbnail_jobs")
    .set({ lease_expires_at: new Date(Date.now() - 1000) })
    .where("id", "=", fourth.job.id)
    .execute();
  const failed = await framesSweeper.sweep();
  assert.ok(failed.chapterJobsFailed >= 1);
  row = (await chapterJobOf(mediaId))!;
  assert.equal(row.status, "failed");
  assert.equal(row.error_message, "lease_lost");

  // The next save asks again, with fresh attempts.
  await writeChapters(course, `${CHAPTERS}\n7:00 Bonus`);
  row = (await chapterJobOf(mediaId))!;
  assert.equal(row.status, "queued");
  assert.equal(row.attempts, 0);
  assert.deepEqual(row.times, [300, 420]);
});

await test("deleting a video removes its chapter frames and its chapter-frame job", async () => {
  const { createMediaRetentionService } =
    await import("../../src/modules/media/media-retention.service.ts");
  const retention = createMediaRetentionService({ database: flow.database });
  const { course, mediaId } = await readyVideo();
  await writeChapters(course, CHAPTERS);
  const job = (await chapterJobOf(mediaId))!;

  const keys = (await retention.getStorageObjectsForMedia([mediaId])).map(
    (object) => `${object.deleteMode}:${object.storageKey}`,
  );
  assert.ok(
    keys.includes(`prefix:public/chapter-thumbnails/${mediaId}/`),
    JSON.stringify(keys),
  );

  // A worker still capturing finds its job gone (and removes what it wrote).
  await flow.database
    .updateTable("course_lessons")
    .set({ content_media_id: null })
    .where("content_media_id", "=", mediaId)
    .execute();
  await retention.deleteMediaAssets([mediaId]);
  assert.equal(await chapterJobOf(mediaId), undefined);
  assert.equal(
    await chapterWorker.chapterThumbnailJobExists(flow.database, job.id),
    false,
  );
});

await flow.close();
