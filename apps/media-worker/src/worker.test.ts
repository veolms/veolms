import assert from "node:assert/strict";
import { describe, it } from "node:test";
import path from "node:path";
import type { PlannedRendition } from "@veolms/contracts/media-processing";
import { parseWorkerConfig } from "./config.ts";
import {
  classifyError,
  encodeTimeoutMs,
  failureStatus,
  fenceHeld,
  JobError,
  LeaseLostError,
  releasedAttempts,
  retryDelaySeconds,
  shouldFailMedia,
} from "./fencing.ts";
import {
  attemptOutputPrefix,
  contentTypeFor,
  imageFullKey,
  imageVariantKey,
  storageKeyFor,
  variantWidthsFor,
  versionedManifestPath,
  videoPosterKey,
} from "./keys.ts";
import {
  abandonedScratchDirs,
  effectiveHwaccel,
  encodeRuns,
  parseEncoders,
  parseFfmpegVersion,
  runWeights,
  scratchReservationBytes,
  unreservedBytes,
  usableEncoders,
  validateVideoSource,
} from "./plan.ts";
import {
  afterRunPercent,
  createProgressParser,
  overallPercent,
} from "./progress.ts";

const DB = "postgres://user:pass@localhost:5432/veolms";

describe("parseWorkerConfig", () => {
  it("applies the defaults", () => {
    const config = parseWorkerConfig({ DATABASE_URL: DB });
    assert.equal(config.concurrency, 1);
    assert.equal(config.threads, 0);
    assert.equal(config.nice, 10);
    assert.equal(config.hwaccel, "none");
    assert.deepEqual(config.tags, []);
    assert.equal(config.pollSeconds, 5);
    assert.equal(config.drainSeconds, 60);
    assert.equal(config.allowRawArgs, false);
    assert.equal(config.storage.bucket, "veolms");
    assert.equal(config.storage.forcePathStyle, false);
    assert.ok(config.name.length > 0);
  });

  it("reads every MEDIA_WORKER_* value", () => {
    const config = parseWorkerConfig({
      DATABASE_URL: DB,
      STORAGE_BUCKET: "media",
      STORAGE_FORCE_PATH_STYLE: "true",
      MEDIA_WORKER_CONCURRENCY: "3",
      MEDIA_WORKER_THREADS: "8",
      MEDIA_WORKER_NICE: "0",
      MEDIA_WORKER_HWACCEL: "nvenc",
      MEDIA_WORKER_TAGS: " GPU, big ,gpu",
      MEDIA_WORKER_TMP_DIR: "/scratch",
      MEDIA_WORKER_NAME: "encoder-1",
      MEDIA_WORKER_POLL_SECONDS: "2",
      MEDIA_WORKER_DRAIN_SECONDS: "120",
      MEDIA_WORKER_ALLOW_RAW_ARGS: "yes",
    });
    assert.equal(config.concurrency, 3);
    assert.equal(config.threads, 8);
    assert.equal(config.nice, 0);
    assert.equal(config.hwaccel, "nvenc");
    assert.deepEqual(config.tags, ["gpu", "big"]);
    assert.equal(config.tmpDir, "/scratch");
    assert.equal(config.name, "encoder-1");
    assert.equal(config.pollSeconds, 2);
    assert.equal(config.drainSeconds, 120);
    assert.equal(config.allowRawArgs, true);
    assert.equal(config.storage.bucket, "media");
    assert.equal(config.storage.forcePathStyle, true);
  });

  it("treats empty values as unset", () => {
    const config = parseWorkerConfig({
      DATABASE_URL: DB,
      MEDIA_WORKER_CONCURRENCY: "",
      MEDIA_WORKER_HWACCEL: "",
    });
    assert.equal(config.concurrency, 1);
    assert.equal(config.hwaccel, "none");
  });

  it("rejects bad values with one readable error", () => {
    assert.throws(() => parseWorkerConfig({}), /DATABASE_URL/);
    assert.throws(
      () =>
        parseWorkerConfig({ DATABASE_URL: DB, MEDIA_WORKER_HWACCEL: "cuda" }),
      /MEDIA_WORKER_HWACCEL/,
    );
    assert.throws(
      () =>
        parseWorkerConfig({ DATABASE_URL: DB, MEDIA_WORKER_CONCURRENCY: "0" }),
      /MEDIA_WORKER_CONCURRENCY/,
    );
    assert.throws(
      () => parseWorkerConfig({ DATABASE_URL: DB, MEDIA_WORKER_TAGS: "a b" }),
      /MEDIA_WORKER_TAGS/,
    );
  });
});

describe("FFmpeg progress", () => {
  it("parses blocks split across chunks", () => {
    const updates: Array<{ fraction: number | null; done: boolean }> = [];
    const feed = createProgressParser(100, (p) => updates.push(p));
    feed("frame=10\nout_time_us=25000");
    feed("000\nspeed=2.5x\nprogress=continue\nout_time_ms=50000000\n");
    feed("progress=continue\nout_time=00:01:15.000000\nprogress=end\n");
    assert.equal(updates.length, 3);
    assert.equal(updates[0]!.fraction, 0.25);
    assert.equal(updates[1]!.fraction, 0.5);
    assert.equal(updates[2]!.fraction, 1);
    assert.equal(updates[2]!.done, true);
  });

  it("never goes backwards and handles N/A", () => {
    const fractions: Array<number | null> = [];
    const feed = createProgressParser(10, (p) => fractions.push(p.fraction));
    feed("out_time_us=5000000\nprogress=continue\n");
    feed("out_time_us=N/A\nprogress=continue\n");
    feed("out_time_us=-1\nprogress=continue\n");
    assert.deepEqual(fractions, [0.5, 0.5, 0.5]);
  });

  it("reports no fraction without a duration", () => {
    const fractions: Array<number | null> = [];
    const feed = createProgressParser(0, (p) => fractions.push(p.fraction));
    feed("out_time_us=5000000\nprogress=continue\nprogress=end\n");
    assert.deepEqual(fractions, [null, 1]);
  });

  it("maps stages to overall percent", () => {
    assert.equal(overallPercent("probing"), 2);
    assert.equal(overallPercent("encoding", 0), 5);
    assert.equal(overallPercent("encoding", 1), 90);
    assert.equal(overallPercent("encoding", 0.5), 47);
    assert.equal(overallPercent("uploading"), 92);
    assert.equal(overallPercent("completed"), 100);
  });

  it("keeps an earlier first_ready run at its share of encoding", () => {
    // The lowest quality (a fifth of the work) is published first: the
    // job must not read 98% while the other qualities still encode.
    assert.equal(afterRunPercent("uploading", 0.2, false), 22);
    assert.equal(afterRunPercent("verifying", 0.2, false), 22);
    assert.equal(afterRunPercent("uploading", 1, true), 92);
    assert.equal(afterRunPercent("verifying", 1, true), 98);
  });
});

describe("fencing decisions", () => {
  it("knows when the fence held", () => {
    assert.equal(fenceHeld(1n), true);
    assert.equal(fenceHeld(0n), false);
    assert.equal(fenceHeld(undefined), false);
  });

  it("retries while attempts remain", () => {
    assert.equal(
      failureStatus({ code: "ffmpeg_failed", attempts: 1, maxAttempts: 3 }),
      "queued",
    );
    assert.equal(
      failureStatus({ code: "ffmpeg_failed", attempts: 3, maxAttempts: 3 }),
      "failed",
    );
    assert.equal(
      failureStatus({ code: "no_video_stream", attempts: 1, maxAttempts: 3 }),
      "failed",
    );
    assert.equal(
      failureStatus({ code: "source_too_long", attempts: 1, maxAttempts: 3 }),
      "failed",
    );
  });

  it("keeps a ready media ready", () => {
    assert.equal(shouldFailMedia("failed", "ready"), false);
    assert.equal(shouldFailMedia("failed", "processing"), true);
    assert.equal(shouldFailMedia("queued", "processing"), false);
  });

  it("waits longer before each retry", () => {
    assert.equal(retryDelaySeconds(1), 30);
    assert.equal(retryDelaySeconds(2), 120);
    assert.equal(retryDelaySeconds(3), 480);
    assert.equal(retryDelaySeconds(10), 900);
    assert.equal(retryDelaySeconds(0), 30);
  });

  it("does not count a released attempt", () => {
    assert.equal(releasedAttempts(2), 1);
    assert.equal(releasedAttempts(0), 0);
  });

  it("leaves a slow but healthy encode alone: 100x duration, at least a day", () => {
    const day = 24 * 3600_000;
    assert.equal(encodeTimeoutMs(60), day);
    assert.equal(encodeTimeoutMs(3600), 100 * 3600_000);
    assert.equal(encodeTimeoutMs(Number.NaN), day);
    // setTimeout fires at once above this.
    assert.equal(encodeTimeoutMs(10_000_000), 2 ** 31 - 1);
  });

  it("writes every claim of a job to a folder of its own", () => {
    // A released or retried job is claimed with the same attempt number.
    const first = attemptOutputPrefix("public/t/m/j-1", 1, new Date(1000));
    const again = attemptOutputPrefix("public/t/m/j-1", 1, new Date(2000));
    assert.notEqual(first, again);
    // The API's cleanup recognises `a<digits>`.
    assert.match(first, /\/j-1\/a\d+$/u);
  });

  it("classifies errors", () => {
    assert.equal(classifyError(new LeaseLostError()).code, "lease_lost");
    assert.equal(
      classifyError(new JobError("timeout", "slow")).code,
      "timeout",
    );
    assert.equal(
      classifyError(new Error("ENOSPC: no space left on device")).code,
      "disk_full",
    );
    assert.equal(classifyError("weird").code, "unknown");
  });
});

describe("key layout", () => {
  it("writes each attempt into its own folder", () => {
    assert.equal(
      attemptOutputPrefix("protected/transcoded/m1/j-j1/", 2),
      "protected/transcoded/m1/j-j1/a2",
    );
    assert.throws(() => attemptOutputPrefix("transcoded/m1", 1));
  });

  it("maps local files to keys", () => {
    const root = path.join("/tmp", "out0");
    assert.equal(
      storageKeyFor("public/x/a1", root, path.join(root, "720p", "init.mp4")),
      "public/x/a1/720p/init.mp4",
    );
    assert.throws(() => storageKeyFor("public/x", root, "/etc/passwd"));
  });

  it("versions the stored manifest path", () => {
    assert.equal(
      versionedManifestPath("public/x/a1/master.m3u8", "job", 2),
      "public/x/a1/master.m3u8?v=job-2",
    );
  });

  it("uses the API's image and poster keys", () => {
    assert.equal(videoPosterKey("m1"), "public/thumbnails/m1/original.webp");
    assert.equal(
      imageVariantKey("protected/thumbnails/m1/original.png", "m1", 640),
      "protected/thumbnails/m1/640.webp",
    );
    assert.equal(
      imageFullKey("public/thumbnails/m1/original.jpg", "m1"),
      "public/thumbnails/m1/full.webp",
    );
    assert.deepEqual(variantWidthsFor([1920, 320, 640, 320], 1000), [320, 640]);
  });

  it("sets content types", () => {
    assert.equal(
      contentTypeFor("master.m3u8"),
      "application/vnd.apple.mpegurl",
    );
    assert.equal(contentTypeFor("segment_00001.m4s"), "video/iso.segment");
    assert.equal(contentTypeFor("init.mp4"), "video/mp4");
    assert.equal(contentTypeFor("segment_00001.ts"), "video/mp2t");
    assert.equal(contentTypeFor("x.webp"), "image/webp");
  });
});

describe("job planning", () => {
  const rung = (quality: PlannedRendition["quality"], height: number) =>
    ({
      quality,
      status: "pending",
      width: Math.round((height * 16) / 9 / 2) * 2,
      height,
      fps: 30,
      videoBitrateKbps: 1000,
      maxBitrateKbps: 1150,
      bufferSizeKbps: 2000,
      audioBitrateKbps: 128,
    }) satisfies PlannedRendition;

  it("encodes the lowest rung first for first_ready", () => {
    const pending = [rung("360p", 360), rung("1080p", 1080), rung("720p", 720)];
    const runs = encodeRuns(pending, "first_ready");
    assert.deepEqual(
      runs.map((run) => run.map((r) => r.quality)),
      [["360p"], ["1080p", "720p"]],
    );
    assert.equal(encodeRuns(pending, "all_ready").length, 1);
    assert.equal(encodeRuns([rung("360p", 360)], "first_ready").length, 1);
    const weights = runWeights(runs);
    assert.ok(Math.abs(weights[0]! + weights[1]! - 1) < 1e-9);
    assert.ok(weights[0]! < weights[1]!);
  });

  it("falls back to software when the worker lacks the hardware", () => {
    assert.deepEqual(effectiveHwaccel("nvenc", "nvenc"), {
      hwaccel: "nvenc",
      fellBack: false,
    });
    assert.deepEqual(effectiveHwaccel("nvenc", "none"), {
      hwaccel: "none",
      fellBack: true,
    });
    assert.deepEqual(effectiveHwaccel("none", "qsv"), {
      hwaccel: "none",
      fellBack: false,
    });
  });

  it("validates the source", () => {
    const limits = { maxDurationMinutes: 10, maxSourceHeight: 1080 };
    const ok = {
      width: 1920,
      height: 1080,
      fps: 30,
      durationSeconds: 60,
      hasVideo: true,
      hasAudio: true,
    };
    validateVideoSource(ok, limits);
    assert.throws(
      () => validateVideoSource({ ...ok, hasVideo: false }, limits),
      (e: unknown) => e instanceof JobError && e.code === "no_video_stream",
    );
    assert.throws(
      () => validateVideoSource({ ...ok, durationSeconds: 601 }, limits),
      (e: unknown) => e instanceof JobError && e.code === "source_too_long",
    );
    assert.throws(
      () => validateVideoSource({ ...ok, height: 1440 }, limits),
      (e: unknown) => e instanceof JobError && e.code === "source_too_large",
    );
  });

  it("reads ffmpeg's version and encoders", () => {
    assert.equal(
      parseFfmpegVersion("ffmpeg version 7.1.1-1 Copyright (c) 2000-2025"),
      "7.1.1-1",
    );
    const encoders = parseEncoders(
      " V....D libx264              libx264 H.264\n V....D libx265  x\n A....D aac   AAC\n V..... mpeg4  MPEG-4\n",
      ["libx264", "libx265", "aac", "h264_nvenc"],
    );
    assert.deepEqual(encoders, ["aac", "libx264", "libx265"]);
  });

  it("reports hardware encoders only of the hardware that works", () => {
    const all = [
      "aac",
      "h264_nvenc",
      "h264_vaapi",
      "hevc_qsv",
      "hevc_vaapi",
      "libx264",
    ];
    assert.deepEqual(usableEncoders(all, "none"), ["aac", "libx264"]);
    assert.deepEqual(usableEncoders(all, "vaapi"), [
      "aac",
      "h264_vaapi",
      "hevc_vaapi",
      "libx264",
    ]);
  });
});

describe("abandoned scratch folders", () => {
  it("removes only old folders of workers no longer seen", () => {
    const now = 1_000_000_000;
    const old = now - 11 * 60 * 1000;
    const dirs = abandonedScratchDirs(
      [
        { name: "me-1", modifiedMs: old },
        { name: "live-2", modifiedMs: old },
        { name: "dead-3", modifiedMs: old },
        { name: "dead-4", modifiedMs: now - 60 * 1000 },
      ],
      {
        selfId: "me-1",
        liveIds: new Set(["live-2"]),
        nowMs: now,
        minAgeMs: 10 * 60 * 1000,
      },
    );
    assert.deepEqual(dirs, ["dead-3"]);
  });
});

describe("scratch space reservations", () => {
  const GiB = 1024 ** 3;

  it("holds three times the source plus 512 MiB", () => {
    assert.equal(scratchReservationBytes(10 * GiB), 30.5 * GiB);
    assert.equal(scratchReservationBytes(null), 0.5 * GiB);
  });

  it("does not offer a second job the space the first still needs", () => {
    const first = scratchReservationBytes(10 * GiB);
    // Nothing held: a single job that fits is taken.
    assert.equal(unreservedBytes(40 * GiB, []), 40 * GiB);
    const left = unreservedBytes(40 * GiB, [first])!;
    assert.equal(left, 9.5 * GiB);
    assert.ok(scratchReservationBytes(10 * GiB) > left);
    assert.equal(unreservedBytes(GiB, [first]), 0);
    assert.equal(unreservedBytes(null, [first]), null);
  });
});
