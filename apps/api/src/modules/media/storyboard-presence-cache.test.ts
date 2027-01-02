import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, describe, it, test } from "node:test";
import { loadServerConfig } from "@veolms/config";
import { S3StorageService } from "@veolms/storage";
import { createMediaService } from "./media.service.ts";
import {
  createStoryboardPresenceCache,
  storyboardIndexKeyFor,
  storyboardIndexPathFor,
} from "./storyboard-presence-cache.ts";

function fakeDbForOutputs(
  outputsByVideoId: Map<string, { id: string; master_playlist_path: string }>,
) {
  return {
    selectFrom(table: string) {
      let videoId = "";
      const query = {
        select: () => query,
        where(column: string, _op: string, value: string) {
          if (table === "video_outputs" && column === "video_id") {
            videoId = value;
          }
          return query;
        },
        orderBy: () => query,
        limit: () => query,
        async executeTakeFirst() {
          if (table === "video_outputs") {
            return outputsByVideoId.get(videoId);
          }
          return undefined;
        },
      };
      return query;
    },
  };
}

await describe("storyboard-presence-cache", async () => {
  await it("computes the index key and validates outputId + run index path", () => {
    assert.equal(
      storyboardIndexKeyFor("transcoded/jsv2e-abc/manifest-oa-av1-ll.mpd"),
      "transcoded/jsv2e-abc/storyboard/index.json",
    );
    assert.equal(
      storyboardIndexPathFor(
        JSON.stringify({
          version: 1,
          outputId: "out-1",
          path: "g1-4b3279ee-mvqoeh2a/index.json",
        }),
        "out-1",
      ),
      "g1-4b3279ee-mvqoeh2a/index.json",
    );
    assert.equal(
      storyboardIndexPathFor(
        JSON.stringify({
          version: 1,
          outputId: "out-old",
          path: "g1-4b3279ee-mvqoeh2a/index.json",
        }),
        "out-new",
      ),
      false,
    );
    assert.equal(storyboardIndexPathFor(null, "out-1"), false);
  });

  await it("falls back to root index when storage read times out", async () => {
    const cache = createStoryboardPresenceCache({ timeoutMs: 10 });
    const result = await cache.resolve(
      "transcoded/a/storyboard/index.json",
      "out-1",
      () => new Promise(() => undefined),
    );
    assert.equal(result, null);
  });
});

await describe("media service multi-bucket storyboard lookup", async () => {
  const bucketObjects = new Map<string, Map<string, string>>();
  let serverUrl = "";
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const [, bucket = "", ...rest] = url.pathname.split("/");
    const key = decodeURIComponent(rest.join("/"));
    const body = bucketObjects.get(bucket)?.get(key);
    if (body === undefined) {
      res.statusCode = 404;
      res.end(
        "<Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>",
      );
      return;
    }
    res.statusCode = 200;
    res.setHeader("content-type", "application/json");
    res.setHeader("content-length", Buffer.byteLength(body));
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    res.end(body);
  });

  before(
    () =>
      new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", () => {
          const address = server.address();
          assert.ok(address && typeof address === "object");
          serverUrl = `http://127.0.0.1:${address.port}`;
          resolve();
        });
      }),
  );

  after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  );

  await it("reads v2 storyboard/index.json from STORAGE_BUCKET_V2 and v1 from STORAGE_BUCKET", async () => {
    const v1OutId = "11111111-1111-4111-8111-111111111111";
    const v2OutId = "22222222-2222-4222-8222-222222222222";
    const v1VideoId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const v2VideoId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    bucketObjects.set(
      "procodrr-media",
      new Map([
        [
          "transcoded/eac4fc09-test/storyboard/index.json",
          JSON.stringify({
            version: 1,
            outputId: v1OutId,
            path: "g1-v1run/index.json",
          }),
        ],
      ]),
    );
    bucketObjects.set(
      "procodrr-media-v2",
      new Map([
        [
          "transcoded/jsv2e-test-with-v2/storyboard/index.json",
          JSON.stringify({
            version: 1,
            outputId: v2OutId,
            path: "g1-v2run/index.json",
          }),
        ],
        [
          "transcoded/jsv2e-test-no-v2/storyboard/index.json",
          JSON.stringify({
            version: 1,
            outputId: v2OutId,
            path: "g1-v2run/index.json",
          }),
        ],
      ]),
    );

    const db = fakeDbForOutputs(
      new Map([
        [
          v1VideoId,
          {
            id: v1OutId,
            master_playlist_path: "transcoded/eac4fc09-test/master.m3u8",
          },
        ],
        [
          v2VideoId,
          {
            id: v2OutId,
            master_playlist_path:
              "transcoded/jsv2e-test-with-v2/manifest-oa-av1-ll.mpd",
          },
        ],
      ]),
    );

    const parsedConfig = loadServerConfig({
      NODE_ENV: "test",
      STORAGE_BUCKET: "procodrr-media",
      STORAGE_BUCKET_V2: "procodrr-media-v2",
      CDN_V2_PREFIXES: "transcoded/jsv2e-,transcoded/ndv2e-",
      CDN_URL: "https://cdn.example",
    });

    const dualBucketStorage = new S3StorageService({
      endpoint: serverUrl,
      forcePathStyle: true,
      region: "us-east-1",
      accessKeyId: "test",
      secretAccessKey: "test",
      publicBaseUrl: parsedConfig.CDN_URL,
      cdnSigningSecret: parsedConfig.CDN_SIGNING_SECRET,
      cdnPublicFolders: parsedConfig.CDN_PUBLIC_FOLDERS,
      bucket: parsedConfig.STORAGE_BUCKET,
      secondaryBucket: parsedConfig.STORAGE_BUCKET_V2,
      secondaryBucketPrefixes: parsedConfig.CDN_V2_PREFIXES,
    });

    // The first call starts the storage client, which can outlast the lookup's
    // 300 ms limit when the whole suite runs at once.
    await dualBucketStorage.headObject(
      "transcoded/eac4fc09-test/storyboard/index.json",
    );

    const serviceWithV2 = createMediaService({
      database: db as never,
      services: { config: parsedConfig, storage: dualBucketStorage } as never,
    });

    const v1Playback = await serviceWithV2.getVideoAssetPlayback(
      {
        id: v1VideoId,
        type: "video",
        status: "ready",
        storageKey: "transcoded/eac4fc09-test",
        durationSeconds: 300,
      },
      { mediaKey: "v1-lesson" },
    );
    assert.equal(
      v1Playback.storyboardUrl,
      "https://cdn.example/transcoded/eac4fc09-test/storyboard/g1-v1run/index.json",
    );

    const v2Playback = await serviceWithV2.getVideoAssetPlayback(
      {
        id: v2VideoId,
        type: "video",
        status: "ready",
        storageKey: "transcoded/jsv2e-test-with-v2",
        durationSeconds: 455,
      },
      { mediaKey: "v2-lesson" },
    );
    assert.equal(
      v2Playback.storyboardUrl,
      "https://cdn.example/transcoded/jsv2e-test-with-v2/storyboard/g1-v2run/index.json",
    );

    // Without secondary bucket configured, v2 key hits primary bucket and omits storyboardUrl.
    const singleBucketStorage = new S3StorageService({
      endpoint: serverUrl,
      forcePathStyle: true,
      region: "us-east-1",
      accessKeyId: "test",
      secretAccessKey: "test",
      publicBaseUrl: parsedConfig.CDN_URL,
      cdnSigningSecret: parsedConfig.CDN_SIGNING_SECRET,
      cdnPublicFolders: parsedConfig.CDN_PUBLIC_FOLDERS,
      bucket: parsedConfig.STORAGE_BUCKET,
    });
    const serviceWithoutV2 = createMediaService({
      database: fakeDbForOutputs(
        new Map([
          [
            v2VideoId,
            {
              id: v2OutId,
              master_playlist_path:
                "transcoded/jsv2e-test-no-v2/manifest-oa-av1-ll.mpd",
            },
          ],
        ]),
      ) as never,
      services: {
        config: parsedConfig,
        storage: singleBucketStorage,
      } as never,
    });
    const missingStoryboardPlayback =
      await serviceWithoutV2.getVideoAssetPlayback(
        {
          id: v2VideoId,
          type: "video",
          status: "ready",
          storageKey: "transcoded/jsv2e-test-no-v2",
          durationSeconds: 455,
        },
        { mediaKey: "v2-lesson-missing" },
      );
    assert.equal(missingStoryboardPlayback.storyboardUrl, undefined);
  });
});

const FILE_FOLDER = "transcoded/new-layout-test";

/** A lesson start whose storage answers `getObject` with `answer`. */
function lessonStart(
  mediaId: string,
  answer: (key?: string, options?: { signal: AbortSignal }) => Promise<unknown>,
  jobStatus = "completed",
) {
  const rows: Record<string, unknown> = {
    courses: {
      id: "c1",
      slug: "course",
      status: "published",
      creator_id: "owner",
    },
    course_lessons: {
      course_id: "c1",
      course_slug: "course",
      course_status: "published",
      course_creator_id: "owner",
      lesson_id: "l1",
      lesson_title: "Lesson",
      section_id: "s1",
      content_media_id: mediaId,
      content_type: "video",
      is_published: true,
      media_type: "video",
      media_status: "ready",
      media_storage_key: `${FILE_FOLDER}/${mediaId}`,
    },
    video_outputs: {
      id: `output-${mediaId}`,
      master_playlist_path: `${FILE_FOLDER}/${mediaId}/manifest.mpd`,
    },
    video_jobs: { status: jobStatus },
  };
  const database = {
    selectFrom(table: string) {
      const query: unknown = new Proxy(
        {},
        {
          get: (_target, name) =>
            name === "executeTakeFirst"
              ? async () => rows[table]
              : name === "execute"
                ? async () => []
                : () => query,
        },
      );
      return query;
    },
  };
  const service = createMediaService({
    database: database as never,
    services: {
      config: {},
      storage: {
        getBucket: (key?: string) => (key ? "bucket-two" : "bucket-one"),
        getObject: answer,
        getCdnObjectUrl: (key: string) => `https://cdn.example/${key}`,
        isCdnPublicKey: () => true,
      },
    } as never,
  });
  const lines: Array<{ level: string; text: string }> = [];
  const write = (level: string) => (details: unknown, message: string) =>
    lines.push({ level, text: JSON.stringify({ details, message }) });
  const logger = {
    debug: () => undefined,
    info: write("info"),
    warn: write("warn"),
  };
  return {
    lines,
    start: () =>
      service.getPlaybackBootstrap(
        "course",
        1,
        { id: "owner", roles: ["instructor"] },
        { storyboard: true, logger: logger as never },
      ),
  };
}

/** What the storage client throws, with a secret in its message. */
function storageError(name: string, httpStatusCode?: number) {
  return Object.assign(new Error("secret-token at https://signed.example"), {
    name,
    $metadata: { httpStatusCode },
  });
}

await describe("a storyboard index that cannot be read", async () => {
  await it("is logged once, without secrets, and the answer still names the folder's index", async () => {
    const { lines, start } = lessonStart("video-refused", async () => {
      throw storageError("AccessDenied", 403);
    });
    const first = await start();
    const second = await start();

    assert.equal(
      first.storyboardUrl,
      `https://cdn.example/${FILE_FOLDER}/video-refused/storyboard/index.json`,
    );
    assert.deepEqual(second, first);
    assert.equal(lines.length, 1);
    assert.equal(lines[0]!.level, "warn");
    assert.deepEqual(JSON.parse(lines[0]!.text).details, {
      file: "storyboard index",
      storage: "second",
      errorName: "AccessDenied",
      statusCode: 403,
      mediaId: "video-refused",
    });
    assert.doesNotMatch(lines[0]!.text, /secret|https|transcoded|bucket-/u);
  });

  await it("is no warning when the video has none", async () => {
    const { lines, start } = lessonStart("video-without", async () => null);
    assert.equal((await start()).storyboardUrl, undefined);
    assert.deepEqual(
      lines.map((line) => line.level),
      ["info"],
    );
  });
});

await test("a read that never gets an answer is let go, and a later start asks again", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await new Promise(setImmediate);
  };
  const signals: Array<AbortSignal | undefined> = [];
  let answerLate!: (file: unknown) => void;
  const { lines, start } = lessonStart(
    "video-silent",
    async (_key?: string, options?: { signal: AbortSignal }) => {
      signals.push(options?.signal);
      if (signals.length > 1)
        return {
          body: [
            Buffer.from(
              JSON.stringify({
                version: 1,
                outputId: "output-video-silent",
                path: "run/index.json",
              }),
            ),
          ],
        };
      return await new Promise((settle) => {
        answerLate = settle;
      });
    },
  );
  /** A start that goes out after the short wait it always had. */
  const startWithoutFile = async () => {
    const pending = start();
    await flush();
    t.mock.timers.tick(300);
    return (await pending).storyboardUrl;
  };

  assert.equal(
    await startWithoutFile(),
    `https://cdn.example/${FILE_FOLDER}/video-silent/storyboard/index.json`,
  );
  assert.equal(
    await startWithoutFile(),
    `https://cdn.example/${FILE_FOLDER}/video-silent/storyboard/index.json`,
  );
  assert.equal(signals.length, 1, "one read under way per file");

  t.mock.timers.tick(5_000);
  await flush();
  assert.equal(signals[0]?.aborted, true);
  const warnings = lines.filter((line) => line.level === "warn");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!.text, /storyboard index.*did not answer/u);

  // An answer after that is closed unread.
  let closed = false;
  answerLate({ body: { destroy: () => (closed = true) } });
  await flush();
  assert.equal(closed, true);

  assert.equal(
    (await start()).storyboardUrl,
    `https://cdn.example/${FILE_FOLDER}/video-silent/storyboard/run/index.json`,
  );
  assert.equal(signals.length, 2);
});
