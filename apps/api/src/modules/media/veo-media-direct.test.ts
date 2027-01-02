import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  createMediaService,
  isNewerVeoMediaPlayback,
  veoMediaJobStatus,
} from "./media.service.ts";
import {
  insertVideoJob,
  markVideoJobProcessing,
  updateVideoJobStatus,
} from "./media.repository.ts";
import { signVeoMediaPlaybackToken } from "../../services/veo-media.ts";
import { learnerCode } from "./learner-code.ts";

const MEDIA_ID = "550e8400-e29b-41d4-a716-446655440001";
const VEO_ID = "vid_abc";
const SECRET = "whsec";

/** A database that holds one asset, its job and one lesson playing it. */
function fakeDatabase(state: {
  asset: Record<string, unknown>;
  job: Record<string, unknown>;
  lesson?: Record<string, unknown>;
}) {
  const db = {
    selectFrom(table: string) {
      const query = {
        select: () => query,
        selectAll: () => query,
        innerJoin: () => query,
        leftJoin: () => query,
        where: () => query,
        orderBy: () => query,
        offset: () => query,
        limit: () => query,
        forUpdate: () => query,
        async executeTakeFirst() {
          if (table === "media_assets") return { ...state.asset };
          if (table === "video_jobs") return { ...state.job };
          if (table === "courses")
            return {
              id: "c1",
              slug: "course",
              status: "published",
              creator_id: "someone",
            };
          if (table === "course_lessons") return state.lesson;
          return undefined;
        },
        async execute() {
          return [];
        },
      };
      return query;
    },
    updateTable(table: string) {
      let values: Record<string, unknown> = {};
      const query = {
        set(value: Record<string, unknown>) {
          values = value;
          return query;
        },
        where: () => query,
        async execute() {
          if (table === "video_jobs") Object.assign(state.job, values);
          if (table === "media_assets") Object.assign(state.asset, values);
        },
      };
      return query;
    },
  };
  Object.assign(db, {
    transaction: () => ({
      execute: async (fn: (trx: typeof db) => Promise<unknown>) => fn(db),
    }),
  });
  return db;
}

function serviceFor(db: unknown, config: Record<string, unknown> = {}) {
  return createMediaService({
    database: db as never,
    services: {
      config: { VEO_MEDIA_WEBHOOK_SECRET: SECRET, ...config },
      storage: { getCdnHlsTokenTtlSeconds: () => 3600 },
    } as never,
  });
}

function signed(type: string, video: Record<string, unknown>) {
  const rawBody = JSON.stringify({ id: "evt_1", type, data: { video } });
  const t = Math.floor(Date.now() / 1000);
  const mac = createHmac("sha256", SECRET)
    .update(`${t}.${rawBody}`)
    .digest("hex");
  return {
    headers: { "veolms-signature": `t=${t},v1=${mac}` },
    rawBody: Buffer.from(rawBody),
    body: JSON.parse(rawBody) as never,
  };
}

void test("events only move a job forward, whatever order they come in", () => {
  assert.equal(veoMediaJobStatus("processing", "video.processing"), null);
  assert.equal(veoMediaJobStatus("queued", "video.processing"), "processing");
  assert.equal(
    veoMediaJobStatus("processing", "video.partially_ready"),
    "ready",
  );
  assert.equal(veoMediaJobStatus("ready", "video.processing"), null);
  assert.equal(veoMediaJobStatus("ready", "video.partially_ready"), null);
  assert.equal(veoMediaJobStatus("ready", "video.ready"), "completed");
  assert.equal(veoMediaJobStatus("completed", "video.ready"), null);
  assert.equal(veoMediaJobStatus("completed", "video.partially_ready"), null);
  assert.equal(veoMediaJobStatus("completed", "video.processing"), null);
  assert.equal(veoMediaJobStatus("processing", "video.errored"), "failed");
  assert.equal(veoMediaJobStatus("failed", "video.ready"), "completed");
  assert.equal(veoMediaJobStatus("cancelled", "video.deleted"), null);
  assert.equal(veoMediaJobStatus("completed", "video.deleted"), "cancelled");
  assert.equal(veoMediaJobStatus("processing", "video.something"), null);
});

void test("a lesson video becomes playable on partially_ready, and a late or repeated event keeps it so", async () => {
  const state = {
    asset: {
      id: MEDIA_ID,
      status: "uploaded",
      storage_key: "protected/media/o/x.mp4",
      duration_seconds: null,
    },
    job: { id: "job-1", video_id: MEDIA_ID, status: "processing" },
  };
  const service = serviceFor(fakeDatabase(state));
  const deliver = (type: string, video: Record<string, unknown> = {}) =>
    service.handleVeoMediaWebhook(
      signed(type, { id: VEO_ID, status: type.slice(6), ...video }),
    );

  assert.equal(
    (await deliver("video.partially_ready", { duration: 61.4 })).status,
    "ready",
  );
  assert.equal(state.job.status, "ready");
  assert.equal(state.asset.status, "ready");
  assert.equal(state.asset.duration_seconds, 61);

  assert.equal((await deliver("video.partially_ready")).status, "ready");
  assert.equal((await deliver("video.processing")).status, "ready");
  assert.equal(state.job.status, "ready");

  assert.equal(
    (await deliver("video.ready", { duration: 61.4 })).status,
    "completed",
  );
  assert.equal(state.job.status, "completed");
  assert.equal((state.job as Record<string, unknown>).progress_percent, 100);

  await deliver("video.processing");
  await deliver("video.partially_ready");
  assert.equal(state.job.status, "completed");
  assert.equal(state.asset.status, "ready");
});

void test("an errored video fails with its reason kept server-side", async () => {
  const state = {
    asset: {
      id: MEDIA_ID,
      status: "uploaded",
      storage_key: "k",
      duration_seconds: null,
    },
    job: { id: "job-1", video_id: MEDIA_ID, status: "processing" },
  };
  const service = serviceFor(fakeDatabase(state));
  await service.handleVeoMediaWebhook(
    signed("video.errored", {
      id: VEO_ID,
      status: "errored",
      error: { code: "probe_failed", message: "Not a video." },
    }),
  );
  assert.equal(state.job.status, "failed");
  assert.equal(state.asset.status, "failed");
  assert.match(
    String((state.job as Record<string, unknown>).error_message),
    /probe_failed/u,
  );
});

void test("a failed video that Veo Media encodes again becomes playable on ready only", async () => {
  const state = {
    asset: {
      id: MEDIA_ID,
      status: "uploaded",
      storage_key: "k",
      duration_seconds: null,
    },
    job: {
      id: "job-1",
      video_id: MEDIA_ID,
      status: "processing",
    } as Record<string, unknown>,
  };
  const service = serviceFor(fakeDatabase(state));
  const deliver = (type: string) =>
    service.handleVeoMediaWebhook(
      signed(type, { id: VEO_ID, status: type.slice(6) }),
    );

  await deliver("video.errored");
  assert.ok(state.job.failed_at);
  await deliver("video.partially_ready");
  assert.equal(state.job.status, "failed");

  await deliver("video.ready");
  assert.equal(state.job.status, "completed");
  assert.equal(state.asset.status, "ready");
  assert.equal(state.job.error_message, null);
  assert.equal(state.job.failed_at, null);
});

void test("an unsigned or tampered event is refused, and an unknown video is answered 200", async () => {
  const state = {
    asset: {
      id: MEDIA_ID,
      status: "uploaded",
      storage_key: "k",
      duration_seconds: null,
    },
    job: { id: "job-1", video_id: MEDIA_ID, status: "processing" },
  };
  const service = serviceFor(fakeDatabase(state));
  const event = signed("video.ready", { id: VEO_ID, status: "ready" });
  await assert.rejects(
    service.handleVeoMediaWebhook({ ...event, headers: {} }),
    /authentication failed/iu,
  );
  await assert.rejects(
    service.handleVeoMediaWebhook({
      ...event,
      rawBody: Buffer.from(
        event.rawBody.toString().replace("ready", "errored"),
      ),
    }),
    /authentication failed/iu,
  );
  assert.equal(state.job.status, "processing");

  const noVideo = {
    ...fakeDatabase(state),
    selectFrom: () => {
      const query = {
        select: () => query,
        where: () => query,
        executeTakeFirst: async () => undefined,
      };
      return query;
    },
  };
  // `pnpm connect:media` reads which video and storage keys are in use from
  // this, also when only one service is connected.
  for (const [config, keys] of [
    [{ VEO_MEDIA_API_KEY: "key", STORAGE_ACCESS_KEY_ID: "id" }, "key:id"],
    [{ VEO_MEDIA_API_KEY: "key" }, "key:"],
    [{ STORAGE_ACCESS_KEY_ID: "id" }, ":id"],
    [{}, ":"],
  ] as const)
    assert.deepEqual(
      await serviceFor(noVideo, config).handleVeoMediaWebhook(event),
      {
        success: true,
        status: "ignored",
        keyCheck: createHmac("sha256", SECRET).update(keys).digest("hex"),
      },
    );
});

const FOLDER = "o/org_1/v/vid_abc/";
const API_TOKEN = signVeoMediaPlaybackToken("pk_1", "s", FOLDER, 1800000000);

function veoMediaLesson(extra: Record<string, unknown> = {}) {
  return {
    course_id: "c1",
    course_slug: "course",
    course_status: "published",
    course_creator_id: "someone",
    forensic_watermark: false,
    lesson_id: "l1",
    lesson_title: "Lesson",
    section_id: "s1",
    content_media_id: MEDIA_ID,
    content_type: "video",
    is_preview: false,
    is_published: true,
    media_type: "video",
    media_status: "ready",
    media_storage_key: "protected/media/o/x.mp4",
    duration_seconds: 61,
    veo_media_video_id: VEO_ID,
    ...extra,
  };
}

async function withFetch<T>(
  answer: () => Response,
  run: (
    calls: Array<{ url: string; init: RequestInit | undefined }>,
  ) => Promise<T>,
) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (
    url: string | URL | Request,
    init?: RequestInit,
  ) => {
    calls.push({ url: String(url), init });
    return answer();
  }) as typeof fetch;
  try {
    return await run(calls);
  } finally {
    globalThis.fetch = realFetch;
  }
}

const learner = { id: "learner-1", roles: ["admin"] };

void test("without a playback key, Veo Media signs each play and the page renews its path token", async () => {
  const state = {
    asset: {} as Record<string, unknown>,
    job: { id: "job-1", video_id: MEDIA_ID, status: "completed" },
    // Watermarked, so the viewer is named (without it, none is sent).
    lesson: veoMediaLesson({ forensic_watermark: true }),
  };
  await withFetch(
    () =>
      Response.json({
        hls: `https://delivery.test/t/${API_TOKEN}/r1/master.m3u8`,
        dash: `https://delivery.test/t/${API_TOKEN}/r1/manifest-oa-ll.mpd`,
        expires_at: "2027-01-01T00:00:00Z",
        final: true,
      }),
    async (calls) => {
      const service = serviceFor(fakeDatabase(state), {
        VEO_MEDIA_API_URL: "https://media-api.test/",
        VEO_MEDIA_API_KEY: "key",
      });
      const old = await service.getPlaybackBootstrap("course", 1, learner, {
        inlineManifest: true,
        storyboard: true,
        subtitles: true,
      });
      assert.equal(
        old.manifestUrl,
        `https://delivery.test/t/${API_TOKEN}/r1/master.m3u8`,
      );
      // A page that cannot swap a path token is given none, as before.
      assert.equal(old.segmentToken, undefined);
      assert.equal(old.pathToken, undefined);
      assert.equal(old.inlinedMasterManifest, undefined);
      assert.equal(old.storyboardUrl, undefined);
      assert.equal(old.duration, 61);
      assert.equal(
        calls[0]?.url,
        `https://media-api.test/v1/videos/${VEO_ID}/playback`,
      );
      assert.equal(
        (calls[0]?.init?.headers as Record<string, string>).authorization,
        "Bearer key",
      );
      assert.deepEqual(JSON.parse(String(calls[0]?.init?.body)), {
        ttl_seconds: 7200,
        viewer_id: learnerCode("learner-1"),
      });
      assert.equal(state.asset.veo_media_playback, undefined);

      const current = await service.getPlaybackBootstrap("course", 1, learner, {
        pathToken: true,
      });
      assert.equal(current.segmentToken, API_TOKEN);
      assert.equal(current.segmentTokenExpiresAt, 1798761600);
      assert.equal(current.pathToken, true);

      assert.deepEqual(await service.getPlaybackToken("course", 1, learner), {
        token: API_TOKEN,
        expiresAt: 1798761600,
        pathToken: true,
      });
    },
  );
});

void test("with a playback key, a lesson whose place is known is signed here, with no call to Veo Media", async () => {
  const state = {
    asset: {},
    job: { id: "job-1", video_id: MEDIA_ID, status: "completed" },
    // Watermarked, so the token names the viewer.
    lesson: veoMediaLesson({
      forensic_watermark: true,
      veo_media_playback: {
        folder: FOLDER,
        revision: 2,
        hls: "master.m3u8",
        dash: "manifest.mpd",
        final: true,
      },
    }),
  };
  await withFetch(
    () => new Response(null, { status: 500 }),
    async (calls) => {
      const service = serviceFor(fakeDatabase(state), {
        VEO_MEDIA_API_URL: "https://media-api.test",
        VEO_MEDIA_API_KEY: "key",
        VEO_MEDIA_PLAYBACK_KEY_ID: "pk_1",
        VEO_MEDIA_PLAYBACK_KEY_SECRET: "project-secret",
        VEO_MEDIA_DELIVERY_URL: "https://delivery.test/",
      });
      const before = Math.floor(Date.now() / 1000);
      const bootstrap = await service.getPlaybackBootstrap(
        "course",
        1,
        learner,
        { pathToken: true },
      );
      const expiresAt = bootstrap.segmentTokenExpiresAt!;
      assert.ok(expiresAt >= before + 7200 && expiresAt <= before + 7201);
      const token = signVeoMediaPlaybackToken(
        "pk_1",
        "project-secret",
        FOLDER,
        expiresAt,
        learnerCode("learner-1"),
      );
      assert.equal(
        bootstrap.manifestUrl,
        `https://delivery.test/t/${token}/r2/master.m3u8`,
      );
      assert.equal(bootstrap.segmentToken, token);
      assert.equal(bootstrap.pathToken, true);

      const renewed = await service.getPlaybackToken("course", 1, learner);
      assert.equal(renewed.pathToken, true);
      assert.equal(renewed.token.split(".")[2], token.split(".")[2]);
      assert.equal(calls.length, 0);
    },
  );
});

void test("with a playback key, a video no webhook placed is looked up once (GET), kept and signed here", async () => {
  const state = {
    asset: {} as Record<string, unknown>,
    job: { id: "job-1", video_id: MEDIA_ID, status: "completed" },
    lesson: veoMediaLesson(),
  };
  await withFetch(
    () =>
      Response.json({
        video: {
          id: VEO_ID,
          status: "ready",
          revision: 3,
          folder: FOLDER,
          outputs: { hls: "master.m3u8", dash: "m.mpd", final: true },
        },
      }),
    async (calls) => {
      const service = serviceFor(fakeDatabase(state), {
        VEO_MEDIA_API_URL: "https://media-api.test",
        VEO_MEDIA_API_KEY: "key",
        VEO_MEDIA_PLAYBACK_KEY_ID: "pk_1",
        VEO_MEDIA_PLAYBACK_KEY_SECRET: "project-secret",
        VEO_MEDIA_DELIVERY_URL: "https://delivery.test",
      });
      const bootstrap = await service.getPlaybackBootstrap(
        "course",
        1,
        learner,
        { pathToken: true },
      );
      assert.equal(calls.length, 1);
      assert.equal(calls[0]?.url, `https://media-api.test/v1/videos/${VEO_ID}`);
      assert.equal(calls[0]?.init?.method, "GET");
      assert.match(
        bootstrap.manifestUrl,
        /^https:\/\/delivery\.test\/t\/pk_1\.[^/]+\/r3\/master\.m3u8$/u,
      );
      assert.deepEqual(state.asset.veo_media_playback, {
        folder: FOLDER,
        revision: 3,
        hls: "master.m3u8",
        dash: "m.mpd",
        final: true,
      });
    },
  );
});

void test("an event with folder and outputs keeps the whole place, and an older one never replaces it", async () => {
  const state = {
    asset: {
      id: MEDIA_ID,
      status: "ready",
      storage_key: "k",
      duration_seconds: 61,
    } as Record<string, unknown>,
    job: { id: "job-1", video_id: MEDIA_ID, status: "completed" },
  };
  const service = serviceFor(fakeDatabase(state));
  const deliver = (type: string, revision: number, final: boolean) =>
    service.handleVeoMediaWebhook(
      signed(type, {
        id: VEO_ID,
        status: type.slice(6),
        revision,
        folder: FOLDER,
        outputs: { hls: "master.m3u8", dash: "m.mpd", final },
      }),
    );

  await deliver("video.partially_ready", 2, false);
  assert.deepEqual(state.asset.veo_media_playback, {
    folder: FOLDER,
    revision: 2,
    hls: "master.m3u8",
    dash: "m.mpd",
    final: false,
  });
  await deliver("video.ready", 2, true);
  await deliver("video.ready", 1, true);
  await deliver("video.partially_ready", 2, false);
  assert.deepEqual(state.asset.veo_media_playback, {
    folder: FOLDER,
    revision: 2,
    hls: "master.m3u8",
    dash: "m.mpd",
    final: true,
  });
});

void test("partially_ready and ready keep the revision playing, and an older event never replaces a newer one", async () => {
  const state = {
    asset: {
      id: MEDIA_ID,
      status: "ready",
      storage_key: "k",
      duration_seconds: 61,
    } as Record<string, unknown>,
    job: { id: "job-1", video_id: MEDIA_ID, status: "completed" },
  };
  const service = serviceFor(fakeDatabase(state));
  const deliver = (type: string, revision: number) =>
    service.handleVeoMediaWebhook(
      signed(type, { id: VEO_ID, status: type.slice(6), revision }),
    );

  await deliver("video.partially_ready", 2);
  assert.deepEqual(state.asset.veo_media_playback, {
    revision: 2,
    final: false,
  });
  await deliver("video.ready", 2);
  assert.deepEqual(state.asset.veo_media_playback, {
    revision: 2,
    final: true,
  });
  await deliver("video.partially_ready", 2);
  await deliver("video.ready", 1);
  assert.deepEqual(state.asset.veo_media_playback, {
    revision: 2,
    final: true,
  });
  await deliver("video.partially_ready", 3);
  assert.deepEqual(state.asset.veo_media_playback, {
    revision: 3,
    final: false,
  });
});

void test("a place learned from Veo Media fills in a revision, and is replaced only by a newer one", () => {
  const known = {
    folder: FOLDER,
    revision: 2,
    hls: "master.m3u8",
    dash: "m.mpd",
    final: true,
  };
  assert.equal(isNewerVeoMediaPlayback(null, known), true);
  assert.equal(
    isNewerVeoMediaPlayback({ revision: 2, final: true }, known),
    true,
  );
  assert.equal(
    isNewerVeoMediaPlayback(known, { revision: 2, final: true }),
    false,
  );
  assert.equal(
    isNewerVeoMediaPlayback(known, { ...known, revision: 1 }),
    false,
  );
  assert.equal(
    isNewerVeoMediaPlayback(known, { ...known, final: false }),
    false,
  );
  assert.equal(
    isNewerVeoMediaPlayback({ revision: 3, final: false }, known),
    false,
  );
});

const apiConfig = {
  VEO_MEDIA_API_URL: "https://media-api.test",
  VEO_MEDIA_API_KEY: "key",
};

void test("an encoding Veo Media video reports Veo Media's percent, only upward and below 100 until ready", async () => {
  const state = {
    asset: {
      media_status: "processing",
      job_id: "job-1",
      job_status: "processing",
      progress_percent: 0,
      veo_media_video_id: VEO_ID,
    },
    job: { id: "job-1", video_id: MEDIA_ID, status: "processing" } as Record<
      string,
      unknown
    >,
  };
  let answer = () => Response.json({ percent: 42.7 });
  await withFetch(
    () => answer(),
    async (calls) => {
      const read = (service = serviceFor(fakeDatabase(state), apiConfig)) =>
        service.getVideoJobProgress(MEDIA_ID, "u1", ["admin"]);
      const service = serviceFor(fakeDatabase(state), apiConfig);
      assert.equal((await read(service)).progressPercent, 42);
      assert.equal(state.job.progress_percent, 42);
      assert.equal(
        calls[0]?.url,
        `https://media-api.test/v1/videos/${VEO_ID}/progress`,
      );
      // Asked again only after 3 s.
      await read(service);
      assert.equal(calls.length, 1);

      state.asset.progress_percent = 42;
      answer = () => Response.json({ percent: 10 });
      assert.equal((await read()).progressPercent, 42);
      assert.equal(state.job.progress_percent, 42);

      answer = () => Response.json({ percent: 100 });
      assert.equal((await read()).progressPercent, 99);

      state.asset.progress_percent = 99;
      answer = () =>
        Response.json({ error: { code: "boom" } }, { status: 500 });
      const failed = await read();
      assert.equal(failed.progressPercent, 99);
      assert.equal(failed.status, "processing");
    },
  );
});

void test("a video not at Veo Media, or finished there, is not asked about", async () => {
  const state = {
    asset: {
      media_status: "processing",
      job_id: "job-1",
      job_status: "processing",
      progress_percent: 30,
      veo_media_video_id: null as string | null,
    },
    job: { id: "job-1", video_id: MEDIA_ID, status: "processing" } as Record<
      string,
      unknown
    >,
  };
  await withFetch(
    () => Response.json({ percent: 80 }),
    async (calls) => {
      const read = () =>
        serviceFor(fakeDatabase(state), apiConfig).getVideoJobProgress(
          MEDIA_ID,
          "u1",
          ["admin"],
        );
      assert.equal((await read()).progressPercent, 30);
      Object.assign(state.asset, {
        veo_media_video_id: VEO_ID,
        job_status: "completed",
        media_status: "ready",
        progress_percent: 100,
      });
      assert.equal((await read()).progressPercent, 100);
      assert.equal(calls.length, 0);
      assert.equal(state.job.progress_percent, undefined);
    },
  );
});

void test("a learner who opens an encoding Veo Media video is told its real percent and the time left", async () => {
  const state = {
    asset: {
      media_status: "uploaded",
      job_id: "job-1",
      job_status: "processing",
      progress_percent: 0,
      started_at: new Date(Date.now() - 60_000),
      veo_media_video_id: VEO_ID,
    },
    job: { id: "job-1", video_id: MEDIA_ID, status: "processing" } as Record<
      string,
      unknown
    >,
    lesson: veoMediaLesson({ media_status: "uploaded" }),
  };
  const processing = async () => {
    const service = serviceFor(fakeDatabase(state), apiConfig);
    const error = await service.getPlaybackBootstrap("course", 1, learner).then(
      () => assert.fail("not ready yet"),
      (reason: { code: string; details: unknown }) => reason,
    );
    assert.equal(error.code, "MEDIA_NOT_READY");
    return (
      error.details as {
        processing: { percent: number; secondsLeft: number | null };
      }
    ).processing;
  };

  await withFetch(
    () => Response.json({ percent: 25 }),
    async () => {
      const { percent, secondsLeft } = await processing();
      assert.equal(percent, 25);
      // A quarter in a minute: three more minutes.
      assert.ok(secondsLeft && Math.abs(secondsLeft - 180) <= 2);
      assert.equal(state.job.progress_percent, 25);
    },
  );

  // Veo Media failing leaves what was last known.
  state.asset.progress_percent = 25;
  await withFetch(
    () => Response.json({ error: { code: "boom" } }, { status: 500 }),
    async () => assert.equal((await processing()).percent, 25),
  );
});

void test("a learner is not kept waiting for a slow answer about the percent", async () => {
  const state = {
    asset: {
      media_status: "uploaded",
      job_id: "job-1",
      job_status: "processing",
      progress_percent: 10,
      started_at: new Date(Date.now() - 60_000),
      veo_media_video_id: VEO_ID,
    },
    job: { id: "job-1", video_id: MEDIA_ID, status: "processing" },
    lesson: veoMediaLesson({ media_status: "uploaded" }),
  };
  await withFetch(
    () => new Promise<Response>(() => undefined) as unknown as Response,
    async () => {
      const asked = Date.now();
      await assert.rejects(
        serviceFor(fakeDatabase(state), apiConfig).getPlaybackBootstrap(
          "course",
          1,
          learner,
        ),
        (error: { details: { processing: { percent: number } } }) =>
          error.details.processing.percent === 10,
      );
      assert.ok(Date.now() - asked < 4_000);
    },
  );
});

void test("a job's start is saved when it starts processing, and cleared when it is queued again", async () => {
  const written: Array<Record<string, unknown>> = [];
  const db = {
    insertInto: () => ({
      values: (values: Record<string, unknown>) => {
        written.push(values);
        return { execute: async () => undefined };
      },
    }),
    updateTable: () => {
      const query = {
        set: (values: Record<string, unknown>) => {
          written.push(values);
          return query;
        },
        where: () => query,
        execute: async () => undefined,
      };
      return query;
    },
  } as never;
  const job = {
    id: "job-1",
    video_id: MEDIA_ID,
    video_key: "x.mp4",
    output_prefix: "x",
    video_size: 1,
    qualities: [],
  };

  await insertVideoJob(db, { ...job, status: "processing" });
  assert.ok(written.at(-1)!.started_at instanceof Date);
  await insertVideoJob(db, { ...job, status: "queued" });
  assert.equal(written.at(-1)!.started_at, undefined);
  await markVideoJobProcessing(db, "job-1", 5);
  assert.ok(written.at(-1)!.started_at);
  await updateVideoJobStatus(db, "job-1", { status: "processing" });
  assert.ok(written.at(-1)!.started_at);
  await updateVideoJobStatus(db, "job-1", { status: "queued" });
  assert.equal(written.at(-1)!.started_at, null);
  await updateVideoJobStatus(db, "job-1", { status: "completed" });
  assert.ok(!("started_at" in written.at(-1)!), "the start is left alone");
});
