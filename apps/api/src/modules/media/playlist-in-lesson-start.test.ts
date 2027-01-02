/**
 * When a lesson's start answer (the playback bootstrap) carries the video's
 * playlist, over the life of its transcode job and in both storages. These
 * say how it is today. What the read itself does is in
 * master-manifest-cache.test.ts; a file of its own, because a cause is
 * logged once per process.
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mock, test } from "node:test";
import { S3StorageService } from "@veolms/storage";
import { MASTER_MANIFEST_READ_TIMEOUT_MS } from "./master-manifest-cache.ts";
import { createMediaService } from "./media.service.ts";
import { STORYBOARD_READ_TIMEOUT_MS } from "./storyboard-presence-cache.ts";

const JOB_ID = "550e8400-e29b-41d4-a716-446655440000";
const VIDEO_ID = "550e8400-e29b-41d4-a716-446655440001";
const PLAYLIST = '<MPD type="static"></MPD>';

// The start gives up a read after some 300 ms. That limit is not tested here,
// and on a busy machine the first read over a real connection takes longer.
const READ_LIMITS = [
  MASTER_MANIFEST_READ_TIMEOUT_MS,
  STORYBOARD_READ_TIMEOUT_MS,
];
const realSetTimeout = globalThis.setTimeout;
mock.method(globalThis, "setTimeout", ((
  run: () => void,
  ms = 0,
  ...values: []
) =>
  realSetTimeout(
    run,
    READ_LIMITS.includes(ms) ? 30_000 : ms,
    ...values,
  )) as typeof setTimeout);

type Row = Record<string, unknown>;

/** What an update sets; the one computed status is worked out here. */
function valuesFor(row: Row, values: Row): Row {
  const { status } = values;
  if (typeof status !== "object" || status === null) return values;
  const { sqlFragments } = (
    status as { toOperationNode(): { sqlFragments: string[] } }
  ).toOperationNode();
  const [, when, then, otherwise] =
    /case when status = '(\w+)' then '(\w+)' else '(\w+)' end/u.exec(
      sqlFragments.join("?"),
    )!;
  return { ...values, status: row.status === when ? then : otherwise };
}

/** One lesson with one video, its transcode job and what that has made. */
function lessonWith(options: {
  jobStatus: string;
  folder: string;
  playlist?: string;
  storage: object;
}) {
  const { folder, playlist } = options;
  const job: Row = {
    id: JOB_ID,
    video_id: VIDEO_ID,
    status: options.jobStatus,
    output_prefix: folder,
  };
  const asset: Row = {
    id: VIDEO_ID,
    owner_id: "owner",
    type: "video",
    status: playlist ? "ready" : "processing",
    storage_key: folder,
  };
  const outputs: Row[] = playlist
    ? [{ id: `output-${folder}`, master_playlist_path: playlist }]
    : [];
  const rowOf = (table: string): Row | undefined => {
    if (table === "video_jobs") return job;
    if (table === "media_assets") return asset;
    if (table === "video_outputs") return outputs.at(-1);
    if (table === "courses")
      return {
        id: "c1",
        slug: "course",
        status: "published",
        creator_id: "owner",
      };
    if (table !== "course_lessons") return undefined;
    return {
      course_id: "c1",
      course_slug: "course",
      course_status: "published",
      course_creator_id: "owner",
      lesson_id: "l1",
      lesson_title: "Lesson",
      section_id: "s1",
      content_media_id: VIDEO_ID,
      content_type: "video",
      is_published: true,
      media_type: "video",
      media_status: asset.status,
      media_storage_key: folder,
    };
  };
  /** A query on `table`; `run` is what executing it does. */
  const query = (table: string, run: (values: Row) => void): unknown => {
    let values: Row = {};
    const chain: unknown = new Proxy(
      {},
      {
        get: (_target, name) => {
          if (name === "executeTakeFirst")
            return async () => {
              const row = rowOf(table);
              return row && { ...row };
            };
          if (name === "execute")
            return async () => {
              run(values);
              return [];
            };
          return (given: Row) => {
            if (name === "set" || name === "values") values = given;
            return chain;
          };
        },
      },
    );
    return chain;
  };
  const database = {
    selectFrom: (table: string) => query(table, () => undefined),
    updateTable: (table: string) =>
      query(table, (values) => {
        const row = rowOf(table);
        if (row) Object.assign(row, valuesFor(row, values));
      }),
    insertInto: (table: string) =>
      query(table, (values) => {
        if (table === "video_outputs") outputs.push(values);
      }),
    transaction: () => ({
      execute: (work: (trx: unknown) => Promise<unknown>) => work(database),
    }),
  };
  const dispatched: unknown[] = [];
  const service = createMediaService({
    database: database as never,
    services: {
      config: { MEDIACONVERT_WEBHOOK_SECRET: "secret" },
      storage: options.storage,
      videoDispatch: {
        dispatch: async (sent: unknown) => dispatched.push(sent),
      },
    } as never,
  });
  const lines: Array<{ level: string; reason?: string; storage?: string }> = [];
  const raw: string[] = [];
  const write =
    (level: string) =>
    (details: { reason?: string; storage?: string }, message: string) => {
      const { reason, storage } = details;
      lines.push({ level, reason, storage });
      raw.push(JSON.stringify({ ...details, message }));
    };
  const logger = {
    debug: () => undefined,
    info: write("info"),
    warn: write("warn"),
  };
  return {
    service,
    job,
    dispatched,
    lines,
    raw,
    start: (storyboard = false) =>
      service.getPlaybackBootstrap(
        "course",
        1,
        { id: "owner", roles: ["instructor"] },
        { inlineManifest: true, storyboard, logger: logger as never },
      ),
    async deliver(status: string) {
      const body = {
        detail: {
          status,
          jobId: JOB_ID,
          videoId: VIDEO_ID,
          masterPlaylistPath: `s3://bucket/${folder}/manifest.mpd`,
          jobPercentComplete: 40,
        },
      };
      const rawBody = JSON.stringify(body);
      const signature = createHmac("sha256", "secret").update(rawBody);
      return await service.handleMediaConvertWebhook({
        headers: { "x-fleet-signature": `sha256=${signature.digest("hex")}` },
        rawBody,
        body,
      });
    },
  };
}

/** A storage that holds the playlist, and which keys it was asked to read. */
function storageWithPlaylist() {
  const reads: string[] = [];
  return {
    reads,
    storage: {
      getBucket: () => "one",
      headObject: async () => ({}),
      getObject: async (key: string) => {
        reads.push(key);
        return { body: [Buffer.from(PLAYLIST)] };
      },
      getCdnObjectUrl: (key: string) => `https://cdn.example/${key}`,
      isCdnPublicKey: () => true,
    },
  };
}

await test('while the newest job is "ready" the start leaves the playlist out unread, and brings it once the job is "completed"', async () => {
  const { reads, storage } = storageWithPlaylist();
  const { job, lines, start } = lessonWith({
    jobStatus: "ready",
    folder: "transcoded/one",
    playlist: "transcoded/one/manifest.mpd",
    storage,
  });

  const early = await start();
  await start();
  assert.equal(
    early.manifestUrl,
    "https://cdn.example/transcoded/one/manifest.mpd",
  );
  assert.equal(early.inlinedMasterManifest, undefined);
  assert.deepEqual(reads, []);
  assert.deepEqual(lines, [
    { level: "info", reason: "sizes still being made", storage: "first" },
  ]);

  job.status = "completed";
  assert.equal((await start()).inlinedMasterManifest, PLAYLIST);
  assert.deepEqual(reads, ["transcoded/one/manifest.mpd"]);
});

await test('after READY a job stays "ready", and the start without its playlist, until COMPLETE comes', async () => {
  const { reads, storage } = storageWithPlaylist();
  const lesson = lessonWith({
    jobStatus: "processing",
    folder: "transcoded/two",
    storage,
  });
  const { service, job, dispatched, start, deliver } = lesson;
  const staysReady = async (after: string) => {
    assert.equal(job.status, "ready", after);
    assert.equal((await start()).inlinedMasterManifest, undefined, after);
    assert.deepEqual(reads, [], after);
  };

  await deliver("READY");
  await staysReady("READY");
  await deliver("PROGRESSING");
  await staysReady("a progress event");
  await deliver("READY");
  await staysReady("READY once more");
  assert.deepEqual(await service.queueTranscodeJob(VIDEO_ID, "owner"), {
    should202: true,
    jobId: JOB_ID,
  });
  await staysReady("the encode was asked for again");
  await assert.rejects(service.retryTranscodeJob(VIDEO_ID, "owner"), {
    code: "MEDIA_NOT_RETRYABLE",
  });
  await staysReady("a retry was asked for");
  assert.deepEqual(dispatched, []);

  await deliver("COMPLETE");
  assert.equal(job.status, "completed");
  assert.equal((await start()).inlinedMasterManifest, PLAYLIST);
});

await test("a playlist its storage does not have is left out, and the log names the storage that was asked", async () => {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    asked.push(`${request.method} ${request.url?.split("?")[0]}`);
    response.statusCode = 404;
    response.end("<Error><Code>NoSuchKey</Code></Error>");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const { port } = server.address() as AddressInfo;
    const storage = new S3StorageService({
      endpoint: `http://127.0.0.1:${port}`,
      forcePathStyle: true,
      accessKeyId: "test",
      secretAccessKey: "test",
      publicBaseUrl: "https://cdn.example",
      cdnPublicFolders: ["transcoded"],
      bucket: "bucket-one",
      secondaryBucket: "bucket-two",
      secondaryBucketPrefixes: ["transcoded/new-"],
    });
    // The first call starts the client, which can outlast the start's wait.
    await storage.headObject("warm-up");
    asked.length = 0;
    for (const [folder, bucket, name] of [
      ["transcoded/new-video", "bucket-two", "second"],
      ["transcoded/old-video", "bucket-one", "first"],
    ] as const) {
      const { lines, start } = lessonWith({
        jobStatus: "completed",
        folder,
        playlist: `${folder}/manifest.mpd`,
        storage,
      });
      const answer = await start();
      assert.equal(
        answer.manifestUrl,
        `https://cdn.example/${folder}/manifest.mpd`,
      );
      assert.equal(answer.inlinedMasterManifest, undefined);
      assert.deepEqual(asked.splice(0), [
        `GET /${bucket}/${folder}/manifest.mpd`,
      ]);
      assert.deepEqual(lines, [
        { level: "info", reason: "not there", storage: name },
      ]);
    }
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

await test("a video kept in the second storage brings its playlist and its current storyboard with the two settings of that storage, and neither without them", async (t) => {
  // Two hours on: the causes the tests above logged are due again.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * 3_600_000 });
  const server = createServer((request, response) => {
    const [, folder, file] =
      /^\/bucket-two\/(transcoded\/new-\w+)\/(.+?)(?:\?|$)/u.exec(
        request.url ?? "",
      ) ?? [];
    if (file === "manifest.mpd") {
      response.end(PLAYLIST);
    } else if (file === "storyboard/index.json") {
      response.end(
        JSON.stringify({
          version: 1,
          outputId: `output-${folder}`,
          path: "run-2/index.json",
        }),
      );
    } else {
      response.statusCode = 404;
      response.end("<Error><Code>NoSuchKey</Code></Error>");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const { port } = server.address() as AddressInfo;
    const startWith = async (folder: string, settings: object) => {
      const storage = new S3StorageService({
        endpoint: `http://127.0.0.1:${port}`,
        forcePathStyle: true,
        accessKeyId: "test",
        secretAccessKey: "test",
        publicBaseUrl: "https://cdn.example",
        cdnPublicFolders: ["transcoded"],
        bucket: "bucket-one",
        ...settings,
      });
      // The first call starts the client, which can outlast the start's wait.
      await storage.headObject("warm-up");
      const { lines, start } = lessonWith({
        jobStatus: "completed",
        folder,
        playlist: `${folder}/manifest.mpd`,
        storage,
      });
      const { inlinedMasterManifest, storyboardUrl } = await start(true);
      return { inlinedMasterManifest, storyboardUrl, lines };
    };

    assert.deepEqual(
      await startWith("transcoded/new-set", {
        secondaryBucket: "bucket-two",
        secondaryBucketPrefixes: ["transcoded/new-"],
      }),
      {
        inlinedMasterManifest: PLAYLIST,
        storyboardUrl:
          "https://cdn.example/transcoded/new-set/storyboard/run-2/index.json",
        lines: [],
      },
    );
    const notThere = { level: "info", reason: "not there", storage: "first" };
    assert.deepEqual(await startWith("transcoded/new-unset", {}), {
      inlinedMasterManifest: undefined,
      storyboardUrl: undefined,
      lines: [notThere, notThere],
    });
  } finally {
    server.closeAllConnections();
    server.close();
  }
});

/**
 * A real storage client for two made-up buckets on a local server. `answer`
 * is the second one's: it has every playlist, or refuses. The first has none.
 */
async function twoBuckets(answer: "playlist" | "refused", settings: boolean) {
  const asked: string[] = [];
  const server = createServer((request, response) => {
    const [, bucket] = (request.url ?? "").split("/");
    asked.push(`${request.method} ${bucket}`);
    if (bucket !== "bucket-two") {
      response.statusCode = 404;
      response.end("<Error><Code>NoSuchKey</Code></Error>");
    } else if (answer === "refused") {
      response.statusCode = 403;
      response.end(
        "<Error><Code>AccessDenied</Code><Message>secret-key-id</Message></Error>",
      );
    } else {
      response.end(PLAYLIST);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const storage = new S3StorageService({
    endpoint: `http://127.0.0.1:${port}`,
    forcePathStyle: true,
    accessKeyId: "test",
    secretAccessKey: "test",
    publicBaseUrl: "https://cdn.example",
    cdnPublicFolders: ["transcoded"],
    bucket: "bucket-one",
    ...(settings
      ? {
          secondaryBucket: "bucket-two",
          secondaryBucketPrefixes: ["transcoded/new-"],
        }
      : {}),
  });
  // The first call starts the client, which can outlast the start's wait.
  await storage.headObject("warm-up");
  asked.length = 0;
  return {
    storage,
    asked,
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

await test("a second storage that refuses the API leaves the start playable, without its playlist, with the folder's own storyboard address and one line for each file", async () => {
  const { storage, asked, close } = await twoBuckets("refused", true);
  try {
    const folder = "transcoded/new-refused";
    const { raw, start } = lessonWith({
      jobStatus: "completed",
      folder,
      playlist: `${folder}/manifest.mpd`,
      storage,
    });
    const answer = await start(true);
    await start(true);

    assert.equal(
      answer.manifestUrl,
      `https://cdn.example/${folder}/manifest.mpd`,
    );
    assert.equal(answer.inlinedMasterManifest, undefined);
    assert.equal(
      answer.storyboardUrl,
      `https://cdn.example/${folder}/storyboard/index.json`,
    );
    // Two files, two starts: a refusal is not remembered.
    assert.deepEqual(asked, Array(4).fill("GET bucket-two"));
    assert.deepEqual(
      raw
        .map((line) => JSON.parse(line))
        .sort((a, b) => (a.file < b.file ? -1 : 1)),
      ["playlist", "storyboard index"].map((file) => ({
        file,
        storage: "second",
        errorName: "AccessDenied",
        statusCode: 403,
        mediaId: VIDEO_ID,
        message: "Lesson start file not read: not allowed by the storage.",
      })),
    );
  } finally {
    close();
  }
});

await test("READY for a playlist in the second storage is turned away as not ready without that storage's settings, taken with them, and fails when it refuses", async () => {
  const readyWith = async (
    answer: "playlist" | "refused",
    settings: boolean,
    check: (
      delivered: Promise<{ status: string }>,
      job: Row,
      asked: string[],
    ) => Promise<void>,
  ) => {
    const { storage, asked, close } = await twoBuckets(answer, settings);
    try {
      const { job, deliver } = lessonWith({
        jobStatus: "processing",
        folder: "transcoded/new-webhook",
        storage,
      });
      await check(deliver("READY"), job, asked);
    } finally {
      close();
    }
  };

  await readyWith("playlist", false, async (delivered, job, asked) => {
    await assert.rejects(delivered, { code: "MEDIA_NOT_READY" });
    assert.equal(job.status, "processing");
    assert.deepEqual(asked, ["HEAD bucket-one"]);
  });
  await readyWith("playlist", true, async (delivered, job, asked) => {
    assert.equal((await delivered).status, "ready");
    assert.equal(job.status, "ready");
    assert.deepEqual(asked, ["HEAD bucket-two"]);
  });
  await readyWith("refused", true, async (delivered, job, asked) => {
    await assert.rejects(
      delivered,
      (error: { code?: string; $metadata?: { httpStatusCode?: number } }) =>
        error.code === undefined && error.$metadata?.httpStatusCode === 403,
    );
    assert.equal(job.status, "processing");
    assert.deepEqual(asked, ["HEAD bucket-two"]);
  });
});
