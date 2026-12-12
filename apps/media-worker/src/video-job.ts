import fsp from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import {
  mediaJobSnapshotSchema,
  type AudioProfileSnapshot,
  type MediaJobStage,
  type VideoProfileSnapshot,
  DASH_MANIFEST_NAME,
} from "@veolms/contracts/media-processing";
import type { VideoQualityLevel } from "@veolms/contracts/media";
import {
  audioRenditionName,
  buildAudioEncodePlan,
  audioTracksFor,
  buildVideoEncodeArgs,
  buildVideoEncodePlan,
  buildStoryboardArgs,
  encodingHwaccel,
  storyboardFrameSize,
  usesTwoPass,
  STORYBOARD_GRID,
  listMasterPlaylistUris,
  mergeMasterPlaylists,
  probeSource,
  MASTER_PLAYLIST_NAME,
  RENDITION_PLAYLIST_NAME,
  buildDashManifest,
  readDashTrack,
  type DashTrack,
  type SourceProbe,
} from "@veolms/media-tools";
import {
  assertFfmpegSucceeded,
  listFiles,
  runFfmpeg,
  uploadTree,
  type JobContext,
} from "./context.ts";
import {
  classifyError,
  ENCODE_STALL_MS,
  encodeTimeoutMs,
  JobError,
  LeaseLostError,
  type JobFence,
} from "./fencing.ts";
import {
  attemptOutputPrefix,
  claimFolderName,
  contentTypeFor,
  versionedManifestPath,
  videoPosterKey,
} from "./keys.ts";
import { frameCaptureArgs, POSTER_MAX_WIDTH } from "./frames.ts";
import {
  effectiveHwaccel,
  encodeRuns,
  runWeights,
  validateAudioSource,
  validateVideoSource,
} from "./plan.ts";
import {
  afterRunPercent,
  createProgressParser,
  overallPercent,
} from "./progress.ts";
import {
  failJob,
  publishOutput,
  releaseJob,
  setRenditionStatus,
  updateJob,
  upsertRenditions,
  type VideoJobRow,
} from "./repository.ts";

const HEARTBEAT_MS = 10_000;

export type JobOutcome =
  "completed" | "requeued" | "failed" | "released" | "lease_lost";

/** Live state the heartbeat writes every 10 s. */
interface Progress {
  stage: MediaJobStage;
  percent: number;
}

/**
 * Runs one claimed video/audio job to the end: completion, a failure
 * recorded on the job, or (on shutdown) the job given back to the queue.
 */
export async function runVideoJob(
  context: JobContext,
  job: VideoJobRow,
): Promise<JobOutcome> {
  const fence: JobFence = {
    id: job.id,
    workerId: context.workerId,
    attempts: job.attempts,
    claimedAt: claimedAtOf(job),
  };
  const logger = context.logger.child({
    jobId: job.id,
    mediaId: job.video_id,
    attempt: job.attempts,
    kind: job.kind,
  });
  const workDir = path.join(
    context.scratchRoot,
    `${job.id}-${claimFolderName(job.attempts, claimedAtOf(job))}`,
  );
  const abort = new AbortController();
  const onShutdown = () => abort.abort(context.shutdown.reason);
  context.shutdown.addEventListener("abort", onShutdown, { once: true });
  let leaseLost = false;
  const progress: Progress = { stage: "probing", percent: 2 };

  const heartbeat = setInterval(() => {
    updateJob(context.db, fence, {
      stage: progress.stage,
      progressPercent: progress.percent,
      renewLease: true,
    }).catch((error: unknown) => {
      if (error instanceof LeaseLostError) {
        leaseLost = true;
        logger.warn("Lease lost; stopping the job");
        abort.abort(error);
      } else {
        logger.warn("Heartbeat failed", { err: error });
      }
    });
  }, HEARTBEAT_MS);

  const startedAt = Date.now();
  try {
    await fsp.mkdir(workDir, { recursive: true });
    logger.info("Job started");
    await run(context, job, fence, workDir, progress, abort.signal, logger);
    logger.info("Job completed", { seconds: (Date.now() - startedAt) / 1000 });
    return "completed";
  } catch (error) {
    if (leaseLost || error instanceof LeaseLostError) {
      logger.warn("Job abandoned: the lease belongs to another attempt");
      return "lease_lost";
    }
    if (context.shutdown.aborted) {
      const released = await releaseJob(context.db, fence).catch(
        (releaseError: unknown) => {
          logger.error("Could not release the job", { err: releaseError });
          return false;
        },
      );
      logger.info(
        released ? "Job released to the queue" : "Job was no longer ours",
      );
      return released ? "released" : "lease_lost";
    }
    const { code, message } = classifyError(error);
    logger.error("Job failed", { code, error: message });
    try {
      const outcome = await failJob(context.db, fence, { code, message });
      if (outcome === null) return "lease_lost";
      logger.info(
        outcome === "queued" ? "Job queued for retry" : "Job failed for good",
      );
      return outcome === "queued" ? "requeued" : "failed";
    } catch (writeError) {
      logger.error("Could not record the failure", { err: writeError });
      return "failed";
    }
  } finally {
    clearInterval(heartbeat);
    context.shutdown.removeEventListener("abort", onShutdown);
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/** When this claim was made (`claimVideoJob` sets `started_at`). */
function claimedAtOf(job: VideoJobRow): Date {
  return job.started_at ?? new Date();
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    throw signal.reason instanceof Error
      ? signal.reason
      : new Error("The job was stopped.");
  }
}

async function run(
  context: JobContext,
  job: VideoJobRow,
  fence: JobFence,
  workDir: string,
  progress: Progress,
  signal: AbortSignal,
  logger: JobContext["logger"],
): Promise<void> {
  const parsed = mediaJobSnapshotSchema.safeParse(job.profile_snapshot);
  if (!parsed.success) {
    throw new JobError(
      "invalid_snapshot",
      `The job's profile snapshot is invalid: ${parsed.error.issues[0]?.message ?? "unknown"}`,
    );
  }
  const snapshot = parsed.data;
  if (snapshot.kind !== job.kind) {
    throw new JobError(
      "invalid_snapshot",
      `The job is a ${job.kind} job but its snapshot is for ${snapshot.kind}.`,
    );
  }

  await updateJob(context.db, fence, {
    stage: "probing",
    progressPercent: 2,
    renewLease: true,
  });

  const source = await context.storage.headObject(job.video_key);
  if (!source) {
    throw new JobError(
      "source_missing",
      `The uploaded file is not in storage (${job.video_key}).`,
    );
  }
  const extension = path.extname(job.video_key).replace(/[^.a-z0-9]/gi, "");
  const sourcePath = path.join(workDir, `source${extension || ".bin"}`);
  try {
    await context.storage.downloadObject(job.video_key, sourcePath, {
      signal,
    });
  } catch (error) {
    throwIfAborted(signal);
    throw error;
  }
  throwIfAborted(signal);

  const probe = await probeSource(context.ffprobePath, sourcePath, { signal });
  throwIfAborted(signal);
  logger.info("Source probed", { ...probe });

  if (snapshot.kind === "video") {
    await runVideo(context, job, fence, {
      snapshot,
      probe,
      sourcePath,
      workDir,
      progress,
      signal,
      logger,
    });
  } else {
    await runAudio(context, job, fence, {
      snapshot,
      probe,
      sourcePath,
      workDir,
      progress,
      signal,
      logger,
    });
  }
}

interface RunInput<S> {
  snapshot: S;
  probe: SourceProbe;
  sourcePath: string;
  workDir: string;
  progress: Progress;
  signal: AbortSignal;
}

async function encode(
  context: JobContext,
  input: {
    args: string[];
    probe: SourceProbe;
    progress: Progress;
    signal: AbortSignal;
    what: string;
    /** Maps this run's 0..1 to the job's 0..1 of encoding. */
    toJobFraction: (fraction: number) => number;
  },
): Promise<void> {
  // A hung FFmpeg still prints progress blocks, so only a frame count or an
  // output time that moves counts as life.
  const stall = new AbortController();
  const stallTimer = setTimeout(() => stall.abort(), ENCODE_STALL_MS);
  let lastFrame = 0;
  let lastTime = 0;
  const parser = createProgressParser(input.probe.durationSeconds, (update) => {
    if (update.frame > lastFrame || update.outTimeSeconds > lastTime) {
      lastFrame = Math.max(lastFrame, update.frame);
      lastTime = update.outTimeSeconds;
      stallTimer.refresh();
    }
    if (update.fraction === null) return;
    input.progress.percent = Math.max(
      input.progress.percent,
      overallPercent("encoding", input.toJobFraction(update.fraction)),
    );
  });
  const result = await runFfmpeg(context, input.args, {
    timeoutMs: encodeTimeoutMs(input.probe.durationSeconds),
    signal: AbortSignal.any([input.signal, stall.signal]),
    onStdout: parser,
  }).finally(() => clearTimeout(stallTimer));
  throwIfAborted(input.signal);
  if (stall.signal.aborted) {
    throw new JobError(
      "timeout",
      `${input.what} made no progress for ${ENCODE_STALL_MS / 60_000} minutes.`,
    );
  }
  assertFfmpegSucceeded(result, input.what);
}

/** Checks every playlist of a master (and the master) is in storage. */
async function verifyPublished(
  context: JobContext,
  prefix: string,
  master: string,
): Promise<void> {
  const keys = [
    `${prefix}/${MASTER_PLAYLIST_NAME}`,
    ...listMasterPlaylistUris(master).map((uri) => `${prefix}/${uri}`),
  ];
  if (keys.length < 2) {
    throw new JobError("verify_failed", "The master playlist lists nothing.");
  }
  for (const key of keys) {
    const head = await context.storage.headObject(key).catch(() => null);
    if (!head) {
      throw new JobError("verify_failed", `${key} is missing from storage.`);
    }
  }
}

async function uploadMaster(
  context: JobContext,
  prefix: string,
  workDir: string,
  master: string,
): Promise<void> {
  const file = path.join(workDir, MASTER_PLAYLIST_NAME);
  await fsp.writeFile(file, master, "utf8");
  try {
    await context.storage.uploadFile(
      `${prefix}/${MASTER_PLAYLIST_NAME}`,
      file,
      contentTypeFor(file),
    );
  } catch (error) {
    throw new JobError(
      "upload_failed",
      `Uploading the master playlist failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * The DASH tracks of one finished run, for every playlist its master lists;
 * null when there can be no MPD: MPEG-TS output, or files the builder cannot
 * read (the output is then HLS only, which still plays).
 */
async function readDashTracks(
  runDir: string,
  master: string,
  logger: JobContext["logger"],
  frameRates: ReadonlyMap<string, number> = new Map(),
): Promise<DashTrack[] | null> {
  try {
    const tracks = await Promise.all(
      listMasterPlaylistUris(master).map((uri) => {
        const folder = path.posix.dirname(uri);
        return readDashTrack({
          root: runDir,
          folder,
          playlist: path.posix.basename(uri),
          frameRate: frameRates.get(folder),
        });
      }),
    );
    return tracks.every((track) => track !== null) ? tracks : null;
  } catch (error) {
    logger.warn("Could not read the output for DASH; publishing HLS only", {
      err: error,
    });
    return null;
  }
}

/**
 * Writes and uploads `<prefix>/manifest.mpd` over the files already there,
 * and checks it arrived. False when no MPD can be made.
 */
async function publishDashManifest(
  context: JobContext,
  prefix: string,
  workDir: string,
  tracks: readonly DashTrack[] | null,
  logger: JobContext["logger"],
): Promise<boolean> {
  if (!tracks) return false;
  let manifest: string;
  try {
    manifest = buildDashManifest(tracks);
  } catch (error) {
    logger.warn("Could not build the MPD; publishing HLS only", { err: error });
    return false;
  }
  const file = path.join(workDir, DASH_MANIFEST_NAME);
  const key = `${prefix}/${DASH_MANIFEST_NAME}`;
  await fsp.writeFile(file, manifest, "utf8");
  try {
    await context.storage.uploadFile(key, file, contentTypeFor(file));
  } catch (error) {
    throw new JobError(
      "upload_failed",
      `Uploading the DASH manifest failed: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!(await context.storage.headObject(key).catch(() => null))) {
    throw new JobError("verify_failed", `${key} is missing from storage.`);
  }
  return true;
}

async function runVideo(
  context: JobContext,
  job: VideoJobRow,
  fence: JobFence,
  input: RunInput<VideoProfileSnapshot> & { logger: JobContext["logger"] },
): Promise<void> {
  const { snapshot, probe, progress, signal } = input;
  validateVideoSource(probe, snapshot.encoder);

  const hw = effectiveHwaccel(snapshot.encoder.hwaccel, context.config.hwaccel);
  if (hw.fellBack) {
    input.logger.warn(
      "The profile asks for a hardware encoder this worker lacks; encoding in software",
      { wanted: snapshot.encoder.hwaccel, worker: context.config.hwaccel },
    );
  }
  if (encodingHwaccel(snapshot.encoder, hw.hwaccel) !== hw.hwaccel) {
    input.logger.warn(
      "The hardware H.264 encoder takes 8-bit only; encoding 10-bit in software",
    );
  }
  const allowExtraArgs =
    context.config.allowRawArgs && snapshot.extraArgs.length > 0;
  if (snapshot.extraArgs.length > 0) {
    input.logger.info(
      allowExtraArgs
        ? "Using the profile's extra FFmpeg arguments"
        : "Ignoring the profile's extra FFmpeg arguments (MEDIA_WORKER_ALLOW_RAW_ARGS is off)",
      { extraArgs: snapshot.extraArgs },
    );
  }
  const common = {
    snapshot,
    probe,
    inputPath: input.sourcePath,
    threads: context.config.threads,
    hwaccel: hw.hwaccel,
    allowExtraArgs,
  };
  const plan = buildVideoEncodePlan({
    ...common,
    outputDir: path.join(input.workDir, "out"),
  });
  const pending = plan.renditions.filter((r) => r.status === "pending");
  if (pending.length === 0) {
    throw new JobError(
      "invalid_snapshot",
      "The profile has no quality to make.",
    );
  }
  await upsertRenditions(context.db, fence, plan.renditions);

  const prefix = attemptOutputPrefix(
    job.output_prefix,
    job.attempts,
    claimedAtOf(job),
  );
  const masterKey = `${prefix}/${MASTER_PLAYLIST_NAME}`;
  const runs = encodeRuns(pending, snapshot.playableWhen);
  const weights = runWeights(runs);
  const masters: string[] = [];
  // Every run's tracks so far, for the MPD; null once one cannot go in it.
  let dashTracks: DashTrack[] | null = [];
  let doneWeight = 0;

  progress.stage = "encoding";
  progress.percent = overallPercent("encoding", 0);
  await updateJob(context.db, fence, {
    status: "processing",
    stage: "encoding",
    progressPercent: progress.percent,
    renewLease: true,
  });

  for (const [index, renditions] of runs.entries()) {
    const qualities = renditions.map((r) => r.quality);
    const runDir = path.join(input.workDir, `out${index}`);
    // A later run's audio tracks get their own names (`first_ready`), so
    // the audio the first run published is never written over.
    const audioNameSuffix = index === 0 ? "" : `-r${index + 1}`;
    await Promise.all(
      [
        ...qualities,
        ...audioTracksFor(renditions, audioNameSuffix).map((t) => t.name),
      ].map((folder) =>
        fsp.mkdir(path.join(runDir, folder), { recursive: true }),
      ),
    );
    const runArgs = {
      ...common,
      outputDir: runDir,
      renditions,
      audioNameSuffix,
    };
    await setRenditionStatus(context.db, fence, qualities, "processing");
    progress.stage = "encoding";
    const weight = weights[index] ?? 1;
    const before = doneWeight;
    // Two-pass measures first (about 40% of the time), then encodes.
    const passes = usesTwoPass(snapshot.encoder, hw.hwaccel)
      ? ([
          { number: 1, from: 0, share: 0.4 },
          { number: 2, from: 0.4, share: 0.6 },
        ] as const)
      : ([{ number: undefined, from: 0, share: 1 }] as const);
    for (const pass of passes) {
      const args = buildVideoEncodeArgs({
        ...runArgs,
        ...(pass.number
          ? {
              pass: {
                number: pass.number,
                logFile: path.join(input.workDir, `pass-${index}`),
              },
            }
          : {}),
      });
      input.logger.info("Encoding", { qualities, pass: pass.number, args });
      await encode(context, {
        args,
        probe,
        progress,
        signal,
        what: `Encoding ${qualities.join(", ")}`,
        toJobFraction: (fraction) =>
          before + (pass.from + fraction * pass.share) * weight,
      });
    }
    doneWeight += weight;
    const final = index === runs.length - 1;

    // Upload the renditions, then the (merged) master last.
    progress.stage = "uploading";
    progress.percent = Math.max(
      progress.percent,
      afterRunPercent("uploading", doneWeight, final),
    );
    await updateJob(context.db, fence, {
      stage: "uploading",
      progressPercent: progress.percent,
      renewLease: true,
    });
    const runMasterPath = path.join(runDir, MASTER_PLAYLIST_NAME);
    const runMaster = await fsp.readFile(runMasterPath, "utf8").catch(() => {
      throw new JobError("ffmpeg_failed", "FFmpeg wrote no master playlist.");
    });
    masters.push(runMaster);
    const files = (await listFiles(runDir)).filter(
      (file) => file !== runMasterPath,
    );
    await uploadTree(context, { localRoot: runDir, prefix, files, signal });
    throwIfAborted(signal);
    const master = mergeMasterPlaylists(masters);
    await uploadMaster(context, prefix, input.workDir, master);
    const runTracks = await readDashTracks(
      runDir,
      runMaster,
      input.logger,
      new Map(renditions.map((r) => [r.quality, r.fps])),
    );
    dashTracks = dashTracks && runTracks ? [...dashTracks, ...runTracks] : null;
    const dash = await publishDashManifest(
      context,
      prefix,
      input.workDir,
      dashTracks,
      input.logger,
    );

    progress.stage = "verifying";
    progress.percent = Math.max(
      progress.percent,
      afterRunPercent("verifying", doneWeight, final),
    );
    await updateJob(context.db, fence, {
      stage: "verifying",
      progressPercent: progress.percent,
      renewLease: true,
    });
    await verifyPublished(context, prefix, master);

    if (index === 0 && snapshot.encoder.thumbnails) {
      await makePoster(context, {
        mediaId: job.video_id,
        sourcePath: input.sourcePath,
        probe,
        workDir: input.workDir,
        signal,
      }).catch((error: unknown) => {
        throwIfAborted(signal);
        input.logger.warn("Could not make the poster", { err: error });
      });
    }

    const outputId = crypto.randomUUID();
    if (final && snapshot.encoder.thumbnails) {
      await makeStoryboard(context, {
        prefix,
        outputId,
        intervalSeconds: snapshot.encoder.storyboardIntervalSeconds,
        sourcePath: input.sourcePath,
        probe,
        workDir: input.workDir,
        signal,
      }).catch((error: unknown) => {
        throwIfAborted(signal);
        input.logger.warn("Could not make the seek previews", { err: error });
      });
    }

    await setRenditionStatus(context.db, fence, qualities, "ready", {
      playlistPaths: Object.fromEntries(
        qualities.map((quality) => [
          quality,
          `${prefix}/${quality}/${RENDITION_PLAYLIST_NAME}`,
        ]),
      ) as Partial<Record<VideoQualityLevel, string>>,
    });
    await publishOutput(context.db, fence, {
      videoId: job.video_id,
      kind: "video",
      manifestPath: versionedManifestPath(masterKey, job.id, index + 1, {
        dash,
      }),
      outputId,
      final,
      durationSeconds: probe.durationSeconds,
      width: probe.width,
      height: probe.height,
    });
    input.logger.info(final ? "Video ready" : "Video playable", {
      master: masterKey,
      qualities: listMasterPlaylistUris(master),
    });
    if (!final) {
      progress.stage = "encoding";
    }
  }
}

async function runAudio(
  context: JobContext,
  job: VideoJobRow,
  fence: JobFence,
  input: RunInput<AudioProfileSnapshot> & { logger: JobContext["logger"] },
): Promise<void> {
  const { snapshot, probe, progress, signal } = input;
  validateAudioSource(probe);
  const outDir = path.join(input.workDir, "out");
  const { args } = buildAudioEncodePlan({
    snapshot,
    probe,
    inputPath: input.sourcePath,
    outputDir: outDir,
    threads: context.config.threads,
  });
  const names = [...new Set(snapshot.bitratesKbps)].map(audioRenditionName);
  await Promise.all(
    names.map((name) =>
      fsp.mkdir(path.join(outDir, name), { recursive: true }),
    ),
  );

  progress.stage = "encoding";
  progress.percent = overallPercent("encoding", 0);
  await updateJob(context.db, fence, {
    status: "processing",
    stage: "encoding",
    progressPercent: progress.percent,
    renewLease: true,
  });
  await encode(context, {
    args,
    probe,
    progress,
    signal,
    what: "Encoding the audio",
    toJobFraction: (fraction) => fraction,
  });

  const prefix = attemptOutputPrefix(
    job.output_prefix,
    job.attempts,
    claimedAtOf(job),
  );
  progress.stage = "uploading";
  progress.percent = overallPercent("uploading");
  await updateJob(context.db, fence, {
    stage: "uploading",
    progressPercent: progress.percent,
    renewLease: true,
  });
  const masterPath = path.join(outDir, MASTER_PLAYLIST_NAME);
  const master = await fsp.readFile(masterPath, "utf8").catch(() => {
    throw new JobError("ffmpeg_failed", "FFmpeg wrote no master playlist.");
  });
  const files = (await listFiles(outDir)).filter((file) => file !== masterPath);
  await uploadTree(context, { localRoot: outDir, prefix, files, signal });
  throwIfAborted(signal);
  await uploadMaster(context, prefix, input.workDir, master);
  const dash = await publishDashManifest(
    context,
    prefix,
    input.workDir,
    await readDashTracks(outDir, master, input.logger),
    input.logger,
  );

  progress.stage = "verifying";
  progress.percent = overallPercent("verifying");
  await updateJob(context.db, fence, {
    stage: "verifying",
    progressPercent: progress.percent,
    renewLease: true,
  });
  await verifyPublished(context, prefix, master);

  await publishOutput(context.db, fence, {
    videoId: job.video_id,
    kind: "audio",
    manifestPath: versionedManifestPath(
      `${prefix}/${MASTER_PLAYLIST_NAME}`,
      job.id,
      1,
      { dash },
    ),
    final: true,
    durationSeconds: probe.durationSeconds,
    width: null,
    height: null,
  });
}

/**
 * The seek-preview sheets and their `index.json`, under the manifest's
 * folder (`<prefix>/storyboard/`), as the player and the API read them.
 */
async function makeStoryboard(
  context: JobContext,
  input: {
    prefix: string;
    outputId: string;
    intervalSeconds: number;
    sourcePath: string;
    probe: SourceProbe;
    workDir: string;
    signal: AbortSignal;
  },
): Promise<void> {
  const { probe, intervalSeconds } = input;
  if (probe.durationSeconds <= 0) return;
  const dir = path.join(input.workDir, "storyboard");
  await fsp.mkdir(dir, { recursive: true });
  const result = await runFfmpeg(
    context,
    buildStoryboardArgs({
      probe,
      inputPath: input.sourcePath,
      outputDir: dir,
      intervalSeconds,
      threads: context.config.threads,
    }),
    {
      timeoutMs: Math.max(30 * 60_000, probe.durationSeconds * 3000),
      signal: input.signal,
    },
  );
  assertFfmpegSucceeded(result, "Making the seek previews");
  const sheets = (await listFiles(dir))
    .map((file) => path.basename(file))
    .sort();
  if (sheets.length === 0) return;
  const { columns, rows } = STORYBOARD_GRID;
  const index = {
    version: 1,
    outputId: input.outputId,
    duration: probe.durationSeconds,
    coarse: {
      interval: intervalSeconds,
      ...storyboardFrameSize(probe),
      columns,
      rows,
      frameCount: Math.min(
        Math.ceil(probe.durationSeconds / intervalSeconds),
        sheets.length * columns * rows,
      ),
      sheets,
    },
  };
  await fsp.writeFile(path.join(dir, "index.json"), JSON.stringify(index));
  // The index goes last: it is what says the sheets are there.
  for (const names of [sheets, ["index.json"]]) {
    await uploadTree(context, {
      localRoot: input.workDir,
      prefix: input.prefix,
      files: names.map((name) => path.join(dir, name)),
      signal: input.signal,
    });
  }
}

/**
 * One frame (10% in, at most 60 s) as the poster, WebP, max 1280 wide, in
 * square pixels (an anamorphic source is not squeezed).
 */
async function makePoster(
  context: JobContext,
  input: {
    mediaId: string;
    sourcePath: string;
    probe: SourceProbe;
    workDir: string;
    signal: AbortSignal;
  },
): Promise<void> {
  const at = Math.min(60, Math.max(0, input.probe.durationSeconds * 0.1));
  const framePath = path.join(input.workDir, "poster.png");
  const result = await runFfmpeg(
    context,
    frameCaptureArgs({
      atSeconds: at,
      inputPath: input.sourcePath,
      outputPath: framePath,
      maxWidth: POSTER_MAX_WIDTH,
    }),
    { timeoutMs: 2 * 60_000, signal: input.signal },
  );
  assertFfmpegSucceeded(result, "Making the poster");
  const webp = await sharp(framePath).webp({ quality: 80 }).toBuffer();
  await context.storage.putObject(
    videoPosterKey(input.mediaId),
    webp,
    "image/webp",
    webp.byteLength,
  );
}
