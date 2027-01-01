import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { test } from "node:test";
import {
  createMasterManifestCache,
  isInlinableMasterManifest,
} from "./master-manifest-cache.ts";
import { createMediaService } from "./media.service.ts";
import { createPlaybackFileLog } from "./playback-file-log.ts";

const MASTER =
  "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=896000,RESOLUTION=640x360\n360p/360p.m3u8\n";

await test("a read master playlist is cached and served without storage", async () => {
  const cache = createMasterManifestCache();
  let reads = 0;
  const read = async () => {
    reads += 1;
    return MASTER;
  };

  assert.equal(
    await cache.resolve("protected/transcoded/a/master.m3u8", read),
    MASTER,
  );
  assert.equal(
    await cache.resolve("protected/transcoded/a/master.m3u8", read),
    MASTER,
  );
  assert.equal(reads, 1);
});

await test("a slow storage read gives up at the timeout and fills the cache later", async () => {
  const cache = createMasterManifestCache({ timeoutMs: 20 });
  let finish!: (text: string) => void;
  const slowRead = () =>
    new Promise<string>((settle) => {
      finish = settle;
    });

  const started = Date.now();
  assert.equal(await cache.resolve("k", slowRead), undefined);
  assert.ok(Date.now() - started < 1_000);

  finish(MASTER);
  await new Promise((settle) => setImmediate(settle));
  assert.equal(cache.get("k"), MASTER);
});

await test("a storage failure, a missing object or a non-playlist is not inlined", async () => {
  const cache = createMasterManifestCache();
  assert.equal(
    await cache.resolve("fails", async () => {
      throw new Error("S3 down");
    }),
    undefined,
  );
  assert.equal(await cache.resolve("missing", async () => null), undefined);
  assert.equal(
    await cache.resolve("html", async () => "<html>error</html>"),
    undefined,
  );
  assert.equal(cache.size(), 0);
});

await test("concurrent bootstraps share one storage read", async () => {
  const cache = createMasterManifestCache();
  let reads = 0;
  const read = async () => {
    reads += 1;
    await new Promise((settle) => setTimeout(settle, 5));
    return MASTER;
  };
  const results = await Promise.all([
    cache.resolve("k", read),
    cache.resolve("k", read),
    cache.resolve("k", read),
  ]);
  assert.deepEqual(results, [MASTER, MASTER, MASTER]);
  assert.equal(reads, 1);
});

await test("entries expire after the TTL and the oldest is evicted when full", async () => {
  let now = 1_000;
  const cache = createMasterManifestCache({
    maxEntries: 2,
    ttlMs: 100,
    now: () => now,
  });
  cache.set("a", MASTER);
  cache.set("b", MASTER);
  cache.set("c", MASTER);
  assert.equal(cache.get("a"), undefined);
  assert.equal(cache.get("b"), MASTER);
  assert.equal(cache.size(), 2);

  now += 101;
  assert.equal(cache.get("b"), undefined);
});

await test("by default an entry never expires", () => {
  let now = 1_000;
  const cache = createMasterManifestCache({ now: () => now });
  cache.set("a", MASTER);
  now += 365 * 24 * 60 * 60 * 1000;
  assert.equal(cache.get("a"), MASTER);
});

await test("a manifest that is read is not the one evicted", () => {
  const cache = createMasterManifestCache({ maxEntries: 2 });
  cache.set("a", MASTER);
  cache.set("b", MASTER);
  assert.equal(cache.get("a"), MASTER);
  cache.set("c", MASTER);
  assert.equal(cache.get("a"), MASTER);
  assert.equal(cache.get("b"), undefined);
});

await test("only an #EXTM3U playlist of a sane size is inlinable", () => {
  assert.equal(isInlinableMasterManifest(MASTER), true);
  assert.equal(isInlinableMasterManifest("  #EXTM3U\n"), true);
  assert.equal(isInlinableMasterManifest("#EXTINF"), false);
  assert.equal(
    isInlinableMasterManifest(`#EXTM3U\n${"x".repeat(70_000)}`),
    false,
  );
  assert.equal(isInlinableMasterManifest(undefined), false);
});

await test("a DASH MPD is inlinable too", () => {
  assert.equal(
    isInlinableMasterManifest(
      '<?xml version="1.0" encoding="UTF-8"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static">\n<Period/></MPD>',
    ),
    true,
  );
  assert.equal(isInlinableMasterManifest("<MPD>"), true);
  assert.equal(isInlinableMasterManifest("<html><MPD>"), false);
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
        { inlineManifest: true, logger: logger as never },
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

await test("a refused playlist read is logged once, without secrets, and the lesson starts", async () => {
  const { lines, start } = lessonStart("video-refused", async () => {
    throw storageError("AccessDenied", 403);
  });
  const first = await start();
  const second = await start();

  assert.equal(
    first.manifestUrl,
    `https://cdn.example/${FILE_FOLDER}/video-refused/manifest.mpd`,
  );
  assert.equal(first.inlinedMasterManifest, undefined);
  assert.deepEqual(second, first);
  assert.equal(lines.length, 1);
  assert.equal(lines[0]!.level, "warn");
  const { details, message } = JSON.parse(lines[0]!.text);
  assert.deepEqual(details, {
    file: "playlist",
    storage: "second",
    errorName: "AccessDenied",
    statusCode: 403,
    mediaId: "video-refused",
  });
  assert.match(message, /not allowed/u);
  assert.doesNotMatch(lines[0]!.text, /secret|https|transcoded|bucket-/u);
});

await test("a storage that cannot be reached is told apart from a refusal", async () => {
  const { lines, start } = lessonStart("video-offline", async () => {
    throw storageError("TimeoutError");
  });
  await start();
  assert.deepEqual(
    lines.map((line) => line.level),
    ["warn"],
  );
  assert.match(lines[0]!.text, /could not be reached/u);
});

await test("a playlist left out for another reason says which, once, and is no warning", async () => {
  const cases = [
    { reason: "not there", answer: async () => null },
    {
      reason: "too large",
      answer: async () => ({
        contentLength: 1_000_000,
        body: { destroy: () => undefined },
      }),
    },
    {
      reason: "not a playlist",
      answer: async () => ({ body: [Buffer.from("<html>")] }),
    },
    { reason: "slow storage", answer: () => new Promise(() => undefined) },
    {
      reason: "sizes still being made",
      answer: async () => null,
      job: "ready",
    },
  ];
  for (const { reason, answer, job } of cases) {
    const { lines, start } = lessonStart(`video-${reason}`, answer, job);
    assert.equal((await start()).inlinedMasterManifest, undefined);
    await start();
    assert.deepEqual(
      lines.map((line) => [line.level, JSON.parse(line.text).details.reason]),
      [["info", reason]],
    );
  }
});

await test("a playlist that is read comes along and logs nothing", async () => {
  const { lines, start } = lessonStart("video-fine", async () => ({
    body: [Buffer.from(MASTER)],
  }));
  assert.equal((await start()).inlinedMasterManifest, MASTER);
  assert.deepEqual(lines, []);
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
      if (signals.length > 1) return { body: [Buffer.from(MASTER)] };
      return await new Promise((settle) => {
        answerLate = settle;
      });
    },
  );
  /** A start that goes out after the short wait it always had. */
  const startWithoutFile = async () => {
    const pending = start();
    await flush();
    t.mock.timers.tick(350);
    return (await pending).inlinedMasterManifest;
  };

  assert.equal(await startWithoutFile(), undefined);
  assert.equal(await startWithoutFile(), undefined);
  assert.equal(signals.length, 1, "one read under way per file");

  t.mock.timers.tick(5_000);
  await flush();
  assert.equal(signals[0]?.aborted, true);
  const warnings = lines.filter((line) => line.level === "warn");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]!.text, /playlist.*did not answer/u);

  // An answer after that is closed unread.
  let closed = false;
  answerLate({ body: { destroy: () => (closed = true) } });
  await flush();
  assert.equal(closed, true);

  assert.equal((await start()).inlinedMasterManifest, MASTER);
  assert.equal(signals.length, 2);
});

await test("a file that stops half way is closed at the same limit", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await new Promise(setImmediate);
  };
  const body = new Readable({ read: () => undefined });
  body.push(MASTER);
  const { start } = lessonStart("video-half", async () => ({ body }));
  const pending = start();
  await flush();
  t.mock.timers.tick(350);
  assert.equal((await pending).inlinedMasterManifest, undefined);
  assert.equal(body.destroyed, false);
  t.mock.timers.tick(5_000);
  await flush();
  assert.equal(body.destroyed, true);
});

const PLAYLIST_FILE = { file: "playlist", storage: "second" } as const;

await test("an error name that is an address, or no text at all, is logged as unknown", () => {
  for (const error of [
    { name: "https://signed.example/a.mpd?token=secret" },
    { name: "Error", code: { address: "https://signed.example" } },
    { name: "x".repeat(65) },
  ]) {
    const names: unknown[] = [];
    const logger = {
      warn: (details: { errorName: unknown }) => names.push(details.errorName),
    };
    createPlaybackFileLog().readFailed(
      logger as never,
      PLAYLIST_FILE,
      "video",
      error,
    );
    assert.deepEqual(names, ["unknown"]);
  }
});

await test("a logger that throws does not reach the lesson start", () => {
  let calls = 0;
  const fail = () => {
    calls += 1;
    throw new Error("log is closed");
  };
  const logger = { warn: fail, info: fail } as never;
  const log = createPlaybackFileLog();
  log.readFailed(logger, PLAYLIST_FILE, "video", new Error("down"));
  log.leftOut(logger, PLAYLIST_FILE, "video", "slow storage");
  assert.equal(calls, 2);
});

await test("a good read that comes too late for one start serves the next from the cache", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const flush = async () => {
    for (let i = 0; i < 20; i += 1) await new Promise(setImmediate);
  };
  let reads = 0;
  const { start } = lessonStart("video-late", async () => {
    reads += 1;
    await new Promise((settle) => setTimeout(settle, 4_000));
    return { body: [Buffer.from(MASTER)] };
  });
  const first = start();
  await flush();
  t.mock.timers.tick(350);
  assert.equal((await first).inlinedMasterManifest, undefined);

  t.mock.timers.tick(3_650);
  await flush();
  assert.equal((await start()).inlinedMasterManifest, MASTER);
  assert.equal(reads, 1);
});
