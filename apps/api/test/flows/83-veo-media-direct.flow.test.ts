/**
 * Lesson videos kept by Veo Media directly (VEO_MEDIA_API_URL and the rest
 * set): staff upload to Veo Media, its signed webhook marks the video ready,
 * learners play from its delivery server with a token signed here, the lock
 * is the same as for any lesson, a deleted course's videos are deleted
 * there, and nothing changes while it is not set up. Veo Media is a small
 * local server answering what VeoLMS asks of it.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";

import type { VideoJobEvent } from "@veolms/contracts";

import {
  signedInAdmin,
  signedUpLearner,
  startFlowApp,
  type FlowClient,
} from "./setup/flow-app.ts";
import { createCourse, play } from "./setup/flow-courses.ts";
import { FLOW_ADMIN } from "./setup/flow-fixtures.ts";
// After the setup: it reads the API's config, which the setup points at
// the test database first.
import { learnerCode } from "../../src/modules/media/learner-code.ts";

const API_KEY = "flow-veo-media-key";
const WEBHOOK_SECRET = "flow-veo-media-webhook-secret";
const KEY_ID = "flowkid";
const KEY_SECRET = "flow-veo-media-playback-secret";
const DELIVERY = "https://media.flow.test";
const ORG = "org_flow";

interface FakeCall {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  authorization: string | undefined;
}

/** Veo Media: the calls VeoLMS makes, answered as Veo Media answers them. */
async function fakeVeoMedia() {
  const calls: FakeCall[] = [];
  /** The percentage each video's progress answers with. */
  const progress = new Map<string, number>();
  /** What GET /videos/:id says of a video; "processing" when not listed. */
  const videos = new Map<string, Record<string, unknown>>();
  const state = {
    failDeletes: 0,
    created: 0,
    /** Runs before upload-complete is answered (an event sent at once). */
    onComplete: null as ((videoId: string) => Promise<unknown>) | null,
    /** Runs before GET /videos/:id is answered. */
    onGet: null as ((videoId: string) => Promise<unknown>) | null,
  };
  const server = http.createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString();
    const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    const path = new URL(request.url ?? "/", "http://x").pathname;
    const method = request.method ?? "GET";
    calls.push({
      method,
      path,
      body,
      authorization: request.headers.authorization,
    });
    const send = (status: number, json: unknown) => {
      response.statusCode = status;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(json));
    };
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const match = /^\/v1\/videos(?:\/([^/]+))?(?:\/([a-z-]+))?$/u.exec(path);
    const [, id, action] = match ?? [];
    if (!match) return send(404, { error: { code: "not_found" } });
    if (method === "POST" && !id) {
      state.created += 1;
      const videoId = `vid_flow_${process.pid}_${state.created}`;
      const size = Number(body?.size);
      const partSize = 8 * 1024 * 1024;
      return send(201, {
        video: { id: videoId, status: "waiting_upload" },
        upload:
          body?.upload_mode === "parts"
            ? {
                method: "parts",
                part_size: partSize,
                part_count: Math.ceil(size / partSize),
              }
            : { method: "PUT", url: `${base}/upload/${videoId}`, headers: {} },
      });
    }
    if (method === "POST" && action === "upload-parts") {
      const numbers = (body?.part_numbers ?? []) as number[];
      return send(200, {
        parts: numbers.map((n) => ({
          part_number: n,
          url: `${base}/upload/${id}/${n}`,
        })),
      });
    }
    if (method === "POST" && action === "upload-complete") {
      await state.onComplete?.(id!);
      return send(200, { video: { id, status: "queued" } });
    }
    if (method === "GET" && action === "progress") {
      return send(200, { percent: progress.get(id!) ?? 0 });
    }
    if (method === "GET" && !action) {
      await state.onGet?.(id!);
      return send(200, {
        video: videos.get(id!) ?? { id, status: "processing" },
      });
    }
    if (method === "POST" && action === "playback") {
      const token = `${id}-token`;
      return send(200, {
        hls: `https://media.flow.test/t/${token}/r1/hls/master.m3u8`,
        dash: `https://media.flow.test/t/${token}/r1/dash/manifest.mpd`,
        expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        final: true,
      });
    }
    if (method === "DELETE" && !action) {
      if (state.failDeletes > 0) {
        state.failDeletes -= 1;
        return send(503, { error: { code: "unavailable" } });
      }
      return send(200, { video: { id, status: "deleted" } });
    }
    return send(404, { error: { code: "not_found" } });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return {
    server,
    url: `http://127.0.0.1:${port}`,
    calls,
    progress,
    videos,
    state,
  };
}

const veoMedia = await fakeVeoMedia();

// --- Not set up: the API as it was before ------------------------------

const plain = await startFlowApp();
const plainAdmin = await signedInAdmin(plain);

await test("with Veo Media not set up, a lesson video uploads to storage and plays from the CDN as before", async () => {
  const dispatched: VideoJobEvent[] = [];
  const dispatch = plain.services.videoDispatch.dispatch;
  plain.services.videoDispatch.dispatch = async (payload) => {
    dispatched.push(payload);
  };
  try {
    const course = await createCourse(plain, {
      lessons: [{ video: "none" }],
    });
    const bytes = Buffer.from("....ftypisom-not-really-a-video");
    const presigned = await plainAdmin.post<{
      uploadUrl: string;
      mediaAssetId: string;
    }>("/v1/media/presign", {
      filename: "lesson.mp4",
      contentType: "video/mp4",
      fileSize: bytes.length,
      type: "video",
      visibility: "protected",
      courseId: course.id,
    });
    assert.equal(presigned.status, 200, JSON.stringify(presigned.body));
    const id = presigned.body.data!.mediaAssetId;
    assert.ok(!presigned.body.data!.uploadUrl.startsWith(veoMedia.url));
    // Known dimensions, so no probe runs against the fake storage.
    const row = await plain.database
      .updateTable("media_assets")
      .set({ width: 1280, height: 720, duration_seconds: 60 })
      .where("id", "=", id)
      .returning(["storage_key", "storage_provider", "veo_media_video_id"])
      .executeTakeFirstOrThrow();
    assert.equal(row.storage_provider, "s3");
    assert.equal(row.veo_media_video_id, null);
    plain.storage.put(row.storage_key, bytes, "video/mp4");
    const confirmed = await plainAdmin.post(`/v1/media/${id}/upload-complete`);
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.deepEqual(
      dispatched.map((d) => d.videoId),
      [id],
    );

    // The lesson plays this upload, once our transcoder has made it ready.
    await plain.database
      .updateTable("course_lessons")
      .set({ content_type: "video", content_media_id: id })
      .where("id", "=", course.lessons[0]!.id)
      .execute();
    await plain.database
      .updateTable("media_assets")
      .set({ status: "ready" })
      .where("id", "=", id)
      .execute();
    const played = await play(plainAdmin, course, 1, "?pathToken=1");
    assert.equal(played.status, 200, JSON.stringify(played.body));
    assert.ok(
      played.body.data!.manifestUrl.startsWith("https://cdn.flow.test/"),
    );
    assert.ok(played.body.data!.manifestUrl.includes(id), "this upload");
    assert.ok(played.body.data!.segmentToken);
    assert.equal(
      (played.body.data as { pathToken?: boolean }).pathToken,
      undefined,
    );
  } finally {
    plain.services.videoDispatch.dispatch = dispatch;
  }
  assert.deepEqual(veoMedia.calls, [], "Veo Media is never asked");
});

await plain.close();

// --- Set up ------------------------------------------------------------

// The API reads these when it starts, so they are set before it does.
Object.assign(plain.services.config, {
  VEO_MEDIA_API_URL: veoMedia.url,
  VEO_MEDIA_API_KEY: API_KEY,
  VEO_MEDIA_WEBHOOK_SECRET: WEBHOOK_SECRET,
  VEO_MEDIA_PLAYBACK_KEY_ID: KEY_ID,
  VEO_MEDIA_PLAYBACK_KEY_SECRET: KEY_SECRET,
  VEO_MEDIA_DELIVERY_URL: DELIVERY,
});
const flow = await startFlowApp();
const admin = await signedInAdmin(flow);

/** Staff upload a lesson video in parts, as the course editor does. */
async function uploadLessonVideo(courseId: string) {
  const fileSize = 20 * 1024 * 1024;
  const started = await admin.post<{
    mediaAssetId: string;
    partSize: number;
    totalParts: number;
  }>("/v1/media/multipart/start", {
    filename: "lesson.mp4",
    contentType: "video/mp4",
    fileSize,
    type: "video",
    visibility: "protected",
    courseId,
  });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const { mediaAssetId: id, totalParts } = started.body.data!;
  const partNumbers = Array.from({ length: totalParts }, (_, i) => i + 1);
  const signed = await admin.post<{
    parts: { partNumber: number; url: string }[];
  }>(`/v1/media/${id}/multipart/parts`, { partNumbers });
  assert.equal(signed.status, 200, JSON.stringify(signed.body));
  // The browser sends each part straight to Veo Media.
  for (const part of signed.body.data!.parts) {
    assert.ok(part.url.startsWith(`${veoMedia.url}/upload/`));
  }
  const done = await admin.post(`/v1/media/${id}/multipart/complete`, {});
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const row = await flow.database
    .selectFrom("media_assets")
    .select(["veo_media_video_id", "status"])
    .where("id", "=", id)
    .executeTakeFirstOrThrow();
  return {
    mediaId: id,
    videoId: row.veo_media_video_id!,
    row,
    totalParts,
    completed: (done.body as { data?: { status?: string } }).data,
  };
}

/** The lesson plays `mediaId`, as the course editor leaves it. */
async function playInLesson(lessonId: string, mediaId: string) {
  await flow.database
    .updateTable("course_lessons")
    .set({ content_type: "video", content_media_id: mediaId })
    .where("id", "=", lessonId)
    .execute();
}

/** A Veo Media event, sent with `secret` as Veo Media signs it. */
function deliver(
  type: string,
  video: Record<string, unknown>,
  secret = WEBHOOK_SECRET,
) {
  const raw = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
    type,
    created_at: new Date().toISOString(),
    data: { video },
  });
  const t = Math.floor(Date.now() / 1000);
  const v1 = crypto
    .createHmac("sha256", secret)
    .update(`${t}.${raw}`)
    .digest("hex");
  return flow
    .visitor()
    .request<{ success: boolean; status: string }>(
      "POST",
      "/v1/webhooks/veo-media",
      raw,
      { "veolms-signature": `t=${t},v1=${v1}` },
    );
}

const folderOf = (videoId: string) => `o/${ORG}/v/${videoId}/`;

function readyVideo(videoId: string, revision = 1, final = true) {
  return {
    id: videoId,
    status: final ? "ready" : "partially_ready",
    duration: 61.4,
    revision,
    folder: folderOf(videoId),
    outputs: { hls: "hls/master.m3u8", dash: "dash/manifest.mpd", final },
  };
}

/**
 * Checks a path token as Veo Media's delivery server would
 * (`<kid>.<exp>.<b64url folder>[.<b64url viewer>].<hex HMAC>`), and returns
 * what it names.
 */
function verifyPathToken(token: string) {
  const parts = token.split(".");
  assert.ok(parts.length === 4 || parts.length === 5, token);
  const [kid, exp, folder64] = parts;
  const sig = parts.at(-1);
  assert.equal(kid, KEY_ID);
  const folder = Buffer.from(folder64!, "base64url").toString();
  const viewer =
    parts.length === 5
      ? Buffer.from(parts[3]!, "base64url").toString()
      : undefined;
  const expected = crypto
    .createHmac("sha256", KEY_SECRET)
    .update(
      viewer === undefined
        ? `${kid}.${exp}.${folder}`
        : `${kid}.${exp}.${folder}.${viewer}`,
    )
    .digest("hex");
  assert.equal(sig, expected, "signed with the playback secret");
  assert.ok(Number(exp) > Date.now() / 1000, "not expired");
  return { folder, viewer, expiresAt: Number(exp) };
}

const callsTo = (videoId: string, method?: string) =>
  veoMedia.calls.filter(
    (call) =>
      call.path.startsWith(`/v1/videos/${videoId}`) &&
      (!method || call.method === method),
  );

/** A ready event is answered before the poster is asked for: waits for that call. */
async function posterAsked(videoId: string) {
  for (let i = 0; i < 100 && !callsTo(videoId, "POST").some(isPlayback); i++) {
    await sleep(20);
  }
  assert.ok(callsTo(videoId, "POST").some(isPlayback), "the poster is asked");
}
const isPlayback = (call: FakeCall) => call.path.endsWith("/playback");

/**
 * A paid course whose lesson 2 (locked) is a Veo Media video Veo Media has
 * made ready; lesson 1 is a free preview and lesson 3 an ordinary video.
 */
async function courseWithReadyVeoMediaLesson() {
  const course = await createCourse(flow, {
    pricing: "paid",
    lessons: [{ preview: true }, { video: "none" }, {}],
  });
  const upload = await uploadLessonVideo(course.id);
  await playInLesson(course.lessons[1]!.id, upload.mediaId);
  const ready = await deliver("video.ready", readyVideo(upload.videoId));
  assert.equal(ready.status, 200, JSON.stringify(ready.body));
  await posterAsked(upload.videoId);
  return { course, ...upload };
}

const jobOf = (mediaId: string) =>
  flow.database
    .selectFrom("video_jobs")
    .innerJoin("media_assets", "media_assets.id", "video_jobs.video_id")
    .select([
      "video_jobs.status as job",
      "media_assets.status as media",
      "media_assets.veo_media_playback as playback",
    ])
    .where("video_jobs.video_id", "=", mediaId)
    .executeTakeFirstOrThrow();

await test("staff upload a lesson video: it goes to Veo Media, in parts, and waits for it", async () => {
  const course = await createCourse(flow, { lessons: [{ video: "none" }] });
  const before = veoMedia.calls.length;
  const { mediaId, videoId, row, totalParts } = await uploadLessonVideo(
    course.id,
  );
  assert.match(videoId, /^vid_flow_/u);
  assert.equal(row.status, "uploaded");
  const made = veoMedia.calls.slice(before);
  assert.deepEqual(
    made.map((call) => `${call.method} ${call.path}`),
    [
      "POST /v1/videos",
      `POST /v1/videos/${videoId}/upload-parts`,
      `POST /v1/videos/${videoId}/upload-complete`,
    ],
  );
  assert.ok(made.every((call) => call.authorization === `Bearer ${API_KEY}`));
  assert.equal(made[0]!.body?.external_id, mediaId);
  assert.equal(made[0]!.body?.upload_mode, "parts");
  assert.match(
    String((made[0]!.body?.settings as { webhook_url?: string }).webhook_url),
    /\/v1\/webhooks\/veo-media$/u,
  );
  assert.deepEqual(
    made[1]!.body?.part_numbers,
    Array.from({ length: totalParts }, (_, i) => i + 1),
  );
  assert.equal((await jobOf(mediaId)).job, "processing");
});

await test("an event Veo Media sends before it answers upload-complete is kept", async () => {
  const course = await createCourse(flow, { lessons: [{ video: "none" }] });
  const answers: Awaited<ReturnType<typeof deliver>>[] = [];
  veoMedia.state.onComplete = async (videoId) =>
    answers.push(await deliver("video.ready", readyVideo(videoId)));
  try {
    const { mediaId, completed } = await uploadLessonVideo(course.id);
    assert.equal(answers.length, 1);
    assert.equal(
      completed?.status,
      "ready",
      "the reply says what it really is",
    );
    assert.equal(answers[0]!.status, 200, JSON.stringify(answers[0]!.body));
    assert.equal(answers[0]!.body.data?.status, "completed");
    const after = await jobOf(mediaId);
    assert.equal(after.job, "completed");
    assert.equal(after.media, "ready", "not taken back to uploaded");
  } finally {
    veoMedia.state.onComplete = null;
  }
});

await test("a forged webhook is refused; Veo Media's own ready event makes the lesson play from its delivery server", async () => {
  const course = await createCourse(flow, {
    pricing: "paid",
    lessons: [{ preview: true }, { video: "none" }],
  });
  const { mediaId, videoId } = await uploadLessonVideo(course.id);
  await playInLesson(course.lessons[1]!.id, mediaId);

  const forged = await deliver(
    "video.ready",
    readyVideo(videoId),
    "not-the-secret",
  );
  assert.equal(forged.status, 401);
  assert.equal((await jobOf(mediaId)).media, "uploaded");
  assert.equal((await play(admin, course, 2)).status, 409, "not ready yet");

  const ready = await deliver("video.ready", readyVideo(videoId));
  assert.equal(ready.status, 200, JSON.stringify(ready.body));
  assert.equal(ready.body.data?.status, "completed");
  assert.equal((await jobOf(mediaId)).media, "ready");

  await posterAsked(videoId);
  const asked = veoMedia.calls.length;
  const played = await play(admin, course, 2, "?pathToken=1");
  assert.equal(played.status, 200, JSON.stringify(played.body));
  const { manifestUrl, segmentToken } = played.body.data!;
  assert.ok(manifestUrl.startsWith(`${DELIVERY}/t/`), manifestUrl);
  const [, token, rest] =
    /^https:\/\/media\.flow\.test\/t\/([^/]+)\/(.*)$/u.exec(manifestUrl) ?? [];
  assert.match(rest!, /^r1\/hls\/master\.m3u8/u);
  assert.equal(segmentToken, token, "the player is given it to renew");
  assert.equal((played.body.data as { pathToken?: boolean }).pathToken, true);
  const signed = verifyPathToken(token!);
  assert.equal(signed.folder, folderOf(videoId));
  assert.equal(signed.viewer, undefined, "no account id: watermark is off");
  assert.equal(veoMedia.calls.length, asked, "signed here, not at Veo Media");

  // Renewed a moment later: a new token, for the same video.
  await sleep(1_100);
  const renewed = await admin.get<{
    token: string;
    expiresAt: number;
    pathToken?: boolean;
  }>(`/v1/courses/${course.slug}/lessons/2/playback-token`);
  assert.equal(renewed.status, 200, JSON.stringify(renewed.body));
  assert.equal(renewed.body.data!.pathToken, true);
  assert.notEqual(renewed.body.data!.token, token);
  const again = verifyPathToken(renewed.body.data!.token);
  assert.equal(again.folder, folderOf(videoId));
  assert.equal(again.viewer, undefined);
  assert.equal(again.expiresAt, renewed.body.data!.expiresAt);
  assert.ok(again.expiresAt > signed.expiresAt);

  // With the course's forensic watermark on, the token carries the viewer's
  // code, which says nothing of the account.
  // (The switch locks once a course has a video, so it is set here.)
  await flow.database
    .updateTable("courses")
    .set({ forensic_watermark: true })
    .where("id", "=", course.id)
    .execute();
  const marked = await play(admin, course, 2, "?pathToken=1");
  assert.equal(marked.status, 200, JSON.stringify(marked.body));
  const markedToken = /\/t\/([^/]+)\//u.exec(
    marked.body.data!.manifestUrl,
  )?.[1];
  assert.equal(
    verifyPathToken(markedToken!).viewer,
    learnerCode(FLOW_ADMIN.id),
  );
});

await test("cancelling an upload while Veo Media is down keeps it, so cancelling again removes it there too", async () => {
  const course = await createCourse(flow, { lessons: [{ video: "none" }] });
  const started = await admin.post<{ mediaAssetId: string }>(
    "/v1/media/multipart/start",
    {
      filename: "lesson.mp4",
      contentType: "video/mp4",
      fileSize: 20 * 1024 * 1024,
      type: "video",
      visibility: "protected",
      courseId: course.id,
    },
  );
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const id = started.body.data!.mediaAssetId;
  const row = () =>
    flow.database
      .selectFrom("media_assets")
      .select(["veo_media_video_id"])
      .where("id", "=", id)
      .executeTakeFirst();
  const videoId = (await row())!.veo_media_video_id!;

  veoMedia.state.failDeletes = 1;
  const failed = await admin.post(`/v1/media/${id}/multipart/abort`, {});
  assert.ok(failed.status >= 500, JSON.stringify(failed.body));
  assert.ok(await row(), "kept: it is the only way to find the video again");

  const aborted = await admin.post(`/v1/media/${id}/multipart/abort`, {});
  assert.equal(aborted.status, 200, JSON.stringify(aborted.body));
  assert.equal(await row(), undefined);
  assert.equal(callsTo(videoId, "DELETE").length, 2);
});

await test("a video whose events never arrived is asked about, and becomes ready or failed", async () => {
  const { createMediaService } =
    await import("../../src/modules/media/media.service.ts");
  const service = createMediaService({
    database: flow.database,
    services: flow.services,
  });
  const course = await createCourse(flow, { lessons: [{ video: "none" }] });
  const done = await uploadLessonVideo(course.id);
  const broken = await uploadLessonVideo(course.id);
  const encoding = await uploadLessonVideo(course.id);
  veoMedia.videos.set(done.videoId, readyVideo(done.videoId));
  veoMedia.videos.set(broken.videoId, {
    id: broken.videoId,
    status: "errored",
    error: { code: "bad_input", message: null },
  });

  // Just uploaded: its events may still be on their way.
  await service.checkWaitingVeoMediaVideos();
  assert.equal((await jobOf(done.mediaId)).job, "processing");
  assert.deepEqual(callsTo(done.videoId, "GET"), []);

  const later = new Date(Date.now() + 5 * 60_000);
  assert.equal(await service.checkWaitingVeoMediaVideos({ now: later }), 2);
  const ready = await jobOf(done.mediaId);
  assert.equal(ready.job, "completed");
  assert.equal(ready.media, "ready");
  assert.equal(
    (ready.playback as { folder?: string }).folder,
    folderOf(done.videoId),
  );
  assert.equal((await jobOf(broken.mediaId)).media, "failed");
  assert.equal((await jobOf(encoding.mediaId)).job, "processing");
  await posterAsked(done.videoId);

  // Finished videos are not asked about again.
  const asked = callsTo(done.videoId, "GET").length;
  assert.equal(await service.checkWaitingVeoMediaVideos({ now: later }), 0);
  assert.equal(callsTo(done.videoId, "GET").length, asked);

  // Its event arrives while it is asked about: not counted as moved here.
  veoMedia.videos.set(encoding.videoId, readyVideo(encoding.videoId));
  veoMedia.state.onGet = async (id) => {
    if (id === encoding.videoId) await deliver("video.ready", readyVideo(id));
  };
  try {
    assert.equal(await service.checkWaitingVeoMediaVideos({ now: later }), 0);
    assert.equal((await jobOf(encoding.mediaId)).job, "completed");

    // Stopping the API does not wait for an answer.
    await uploadLessonVideo(course.id);
    const stopping = new AbortController();
    veoMedia.state.onGet = async () => {
      stopping.abort();
      await sleep(3_000);
    };
    const started = Date.now();
    await service.checkWaitingVeoMediaVideos({
      now: later,
      signal: stopping.signal,
    });
    assert.ok(Date.now() - started < 2_000, "stopped at once");
  } finally {
    veoMedia.state.onGet = null;
  }
});

await test("an older or first-sizes event arriving after ready does not take the video back", async () => {
  const { course, mediaId, videoId } = await courseWithReadyVeoMediaLesson();
  const before = await jobOf(mediaId);
  assert.equal(before.job, "completed");

  for (const [type, video] of [
    ["video.partially_ready", readyVideo(videoId, 1, false)],
    ["video.ready", readyVideo(videoId, 0)],
    ["video.processing", { id: videoId, status: "processing" }],
  ] as const) {
    const late = await deliver(type, video);
    assert.equal(late.status, 200, `${type}: ${JSON.stringify(late.body)}`);
    assert.deepEqual(await jobOf(mediaId), before, type);
  }
  const played = await play(admin, course, 2);
  assert.equal(played.status, 200);
  assert.match(played.body.data!.manifestUrl, /\/r1\/hls\/master\.m3u8/u);
});

await test("a learner without access is refused a Veo Media lesson exactly as an ordinary one", async () => {
  const { course, videoId } = await courseWithReadyVeoMediaLesson();
  const asked = callsTo(videoId).length;
  const { client } = await signedUpLearner(flow);

  // Lesson 2 is kept by Veo Media, lesson 3 by VeoLMS; both are locked.
  const answers = async (who: FlowClient, lesson: number) => {
    const bootstrap = await play(who, course, lesson, "?pathToken=1");
    const token = await who.get(
      `/v1/courses/${course.slug}/lessons/${lesson}/playback-token`,
    );
    assert.equal(bootstrap.body.data, undefined, "no video link is handed out");
    assert.equal(token.body.data, undefined, "nor a token");
    return [
      bootstrap.status,
      bootstrap.body.error?.code,
      token.status,
      token.body.error?.code,
    ];
  };
  const learner = await answers(client, 2);
  assert.deepEqual(learner, await answers(client, 3));
  assert.equal(learner[0], 403);
  assert.equal(learner[1], "COURSE_ACCESS_DENIED");

  const visitor = flow.visitor();
  const guest = await answers(visitor, 2);
  assert.deepEqual(guest, await answers(visitor, 3));
  assert.equal(guest[0], 401);

  assert.equal(callsTo(videoId).length, asked, "Veo Media is not asked");
  // The free preview still plays for them.
  assert.equal((await play(client, course, 1)).status, 200);
});

/** The course deletion job, as the retention worker runs it. */
async function purge(now?: Date) {
  const { createCourseDeletionService } =
    await import("../../src/modules/courses/lifecycle/course-deletion.service.ts");
  return await createCourseDeletionService({
    database: flow.database,
    storage: flow.services.storage,
  }).purgeDueCourses(now ? { now } : {});
}

await test("deleting a course deletes its videos at Veo Media, trying again later when Veo Media is down", async () => {
  const { course, videoId } = await courseWithReadyVeoMediaLesson();
  const deleted = await admin.request("DELETE", `/v1/courses/${course.id}`);
  assert.ok(deleted.status < 300, JSON.stringify(deleted.body));
  assert.deepEqual(callsTo(videoId, "DELETE"), [], "kept while in the bin");

  // Its 30 days in the bin are over.
  await flow.database
    .updateTable("course_deletion_jobs")
    .set({ scheduled_for: new Date(Date.now() - 1_000) })
    .where("course_id", "=", course.id)
    .execute();
  const item = () =>
    flow.database
      .selectFrom("course_deletion_storage_items")
      .select(["status", "delete_mode"])
      .where("course_id", "=", course.id)
      .where("storage_key", "=", videoId)
      .executeTakeFirst();

  veoMedia.state.failDeletes = 1;
  await purge();
  assert.equal(callsTo(videoId, "DELETE").length, 1);
  assert.deepEqual(await item(), {
    status: "failed",
    delete_mode: "veo-media",
  });
  const course_ = await flow.database
    .selectFrom("courses")
    .select("id")
    .where("id", "=", course.id)
    .executeTakeFirst();
  assert.equal(course_, undefined, "the course itself is gone");

  // Not again at once...
  await purge();
  assert.equal(callsTo(videoId, "DELETE").length, 1);
  // ...but once its wait is over.
  await purge(new Date(Date.now() + 5 * 60_000));
  assert.equal(callsTo(videoId, "DELETE").length, 2);
  assert.equal(await item(), undefined, "done, so no longer kept");
});

await test("while Veo Media encodes, the editor sees its percentage, never 100 before ready", async () => {
  const course = await createCourse(flow, { lessons: [{ video: "none" }] });
  const progressOf = async (mediaId: string) => {
    const response = await admin.get<{
      status: string;
      progressPercent: number;
    }>(`/v1/media/${mediaId}/progress`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data!;
  };

  const halfway = await uploadLessonVideo(course.id);
  veoMedia.progress.set(halfway.videoId, 42.7);
  const seen = await progressOf(halfway.mediaId);
  assert.equal(seen.status, "processing");
  assert.equal(seen.progressPercent, 42);

  const allIn = await uploadLessonVideo(course.id);
  veoMedia.progress.set(allIn.videoId, 100);
  assert.equal((await progressOf(allIn.mediaId)).progressPercent, 99);

  // Ready says it is done.
  await deliver("video.ready", readyVideo(allIn.videoId));
  assert.equal((await progressOf(allIn.mediaId)).progressPercent, 100);
});

veoMedia.server.close();
await flow.close();
