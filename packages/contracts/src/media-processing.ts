import { z } from "zod";
import {
  VIDEO_QUALITY_LEVELS,
  videoQualityLevelSchema,
  type VideoQualityLevel,
} from "./media.ts";

/**
 * The built-in media worker (`apps/media-worker`): transcoding profiles,
 * site-wide media processing settings, worker heartbeats and the job
 * snapshot the worker encodes from. See `docs/media-worker-prd.md`.
 */

// --- DASH --------------------------------------------------------------------

/** The MPD the worker writes beside an fMP4 output's HLS master. */
export const DASH_MANIFEST_NAME = "manifest.mpd";

/**
 * The key of the MPD beside a stored `video_outputs.master_playlist_path`, or
 * null when that output has none. The worker says so with `dash=1` in the
 * path's query (`.../master.m3u8?v=<job>-<n>&dash=1`): older outputs, TS
 * profiles and other transcoders have no flag.
 */
export function dashManifestKeyFor(storedPath: string): string | null {
  const [key = "", query = ""] = storedPath.split("?", 2);
  if (new URLSearchParams(query).get("dash") !== "1") return null;
  return key.replace(/^\/+|\/+$/g, "").replace(/[^/]*$/, DASH_MANIFEST_NAME);
}

// --- Profiles ---------------------------------------------------------------

export const TRANSCODING_PROFILE_BASES = [
  "coding",
  "slides",
  "camera",
  "high_quality",
] as const;
export type TranscodingProfileBase = (typeof TRANSCODING_PROFILE_BASES)[number];
export const transcodingProfileBaseSchema = z.enum(TRANSCODING_PROFILE_BASES);

export const TRANSCODING_PROFILE_KINDS = ["builtin", "advanced"] as const;
export type TranscodingProfileKind = (typeof TRANSCODING_PROFILE_KINDS)[number];
export const transcodingProfileKindSchema = z.enum(TRANSCODING_PROFILE_KINDS);

/** Nominal frame size of each quality level (16:9). */
export const QUALITY_LEVEL_DIMENSIONS: Readonly<
  Record<VideoQualityLevel, { width: number; height: number }>
> = {
  "2160p": { width: 3840, height: 2160 },
  "1440p": { width: 2560, height: 1440 },
  "1080p": { width: 1920, height: 1080 },
  "720p": { width: 1280, height: 720 },
  "480p": { width: 854, height: 480 },
  "360p": { width: 640, height: 360 },
  "240p": { width: 426, height: 240 },
  "144p": { width: 256, height: 144 },
};

/** One quality rung of a profile's ladder. */
export const transcodingRungSchema = z.strictObject({
  quality: videoQualityLevelSchema,
  enabled: z.boolean(),
  /** Target video bitrate. */
  videoBitrateKbps: z.number().int().min(30).max(100_000),
  /** Peak bitrate; null = 1.15 × videoBitrateKbps. */
  maxBitrateKbps: z.number().int().min(30).max(120_000).nullable(),
  /** VBV buffer; null = 2 × videoBitrateKbps. */
  bufferSizeKbps: z.number().int().min(30).max(240_000).nullable(),
  /** Audio bitrate for this rung. */
  audioBitrateKbps: z.number().int().min(16).max(320),
  /** Output width; null = keep the source aspect ratio at this height. */
  width: z.number().int().min(64).max(7680).nullable(),
  /** Output height (even number). */
  height: z.number().int().min(64).max(4320),
  /** Frame-rate cap for this rung; null = the profile's cap. */
  fpsCap: z.number().int().min(1).max(120).nullable(),
});
export type TranscodingRung = z.infer<typeof transcodingRungSchema>;

export const transcodingLadderSchema = z
  .array(transcodingRungSchema)
  .min(1)
  .max(VIDEO_QUALITY_LEVELS.length)
  .refine((rungs) => rungs.some((rung) => rung.enabled), {
    message: "At least one quality must be selected.",
  })
  .refine(
    (rungs) => new Set(rungs.map((rung) => rung.quality)).size === rungs.length,
    { message: "Each quality may appear once." },
  );

export const VIDEO_CODECS = ["h264", "hevc", "av1"] as const;
export const RATE_CONTROLS = ["capped_crf", "vbr", "cbr"] as const;
export const ENCODER_PRESETS = [
  "ultrafast",
  "superfast",
  "veryfast",
  "faster",
  "fast",
  "medium",
  "slow",
  "slower",
  "veryslow",
] as const;
export const ENCODER_TUNES = [
  "none",
  "film",
  "animation",
  "stillimage",
] as const;
export const HWACCELS = ["none", "nvenc", "qsv", "vaapi"] as const;
export type Hwaccel = (typeof HWACCELS)[number];
export const hwaccelSchema = z.enum(HWACCELS);

/** Every encoder option. Simple profiles keep the built-in values. */
export const transcodingEncoderSettingsSchema = z.strictObject({
  videoCodec: z.enum(VIDEO_CODECS),
  rateControl: z.enum(RATE_CONTROLS),
  crf: z.number().int().min(16).max(35),
  preset: z.enum(ENCODER_PRESETS),
  tune: z.enum(ENCODER_TUNES),
  twoPass: z.boolean(),
  /** null = keep the source frame rate. */
  fpsCap: z.union([
    z.literal(10),
    z.literal(15),
    z.literal(24),
    z.literal(25),
    z.literal(30),
    z.literal(60),
    z.null(),
  ]),
  keyframeIntervalSeconds: z.number().int().min(1).max(10),
  segmentSeconds: z.union([z.literal(2), z.literal(4), z.literal(6)]),
  segmentFormat: z.enum(["fmp4", "ts"]),
  pixelFormat: z.enum(["yuv420p", "yuv420p10le"]),
  audioCodec: z.enum(["aac", "opus"]),
  audioChannels: z.enum(["mono", "stereo", "source"]),
  loudnessNormalize: z.boolean(),
  deinterlace: z.enum(["auto", "off"]),
  hwaccel: hwaccelSchema,
  /** Only workers that report this tag may take the job. */
  requiredTag: z
    .string()
    .trim()
    .regex(/^[a-z0-9][a-z0-9_-]{0,31}$/)
    .nullable(),
  thumbnails: z.boolean(),
  storyboardIntervalSeconds: z.number().int().min(2).max(60),
  maxDurationMinutes: z
    .number()
    .int()
    .min(1)
    .max(24 * 60),
  maxSourceHeight: z.number().int().min(144).max(4320),
});
export type TranscodingEncoderSettings = z.infer<
  typeof transcodingEncoderSettingsSchema
>;

/** Extra FFmpeg arguments: admin-only, Advanced profiles only. */
export const transcodingExtraArgsSchema = z
  .array(z.string().min(1).max(200))
  .max(40);

export const transcodingProfileSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().trim().min(1).max(80),
  kind: transcodingProfileKindSchema,
  base: transcodingProfileBaseSchema,
  ladder: transcodingLadderSchema,
  encoder: transcodingEncoderSettingsSchema,
  extraArgs: transcodingExtraArgsSchema,
  isHidden: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TranscodingProfile = z.infer<typeof transcodingProfileSchema>;

export const transcodingProfileListResponseSchema = z.strictObject({
  profiles: z.array(transcodingProfileSchema),
  siteProfileId: z.uuid(),
});
export type TranscodingProfileListResponse = z.infer<
  typeof transcodingProfileListResponseSchema
>;

export const createTranscodingProfileRequestSchema = z.strictObject({
  fromProfileId: z.uuid(),
  name: z.string().trim().min(1).max(80),
});
export type CreateTranscodingProfileRequest = z.infer<
  typeof createTranscodingProfileRequestSchema
>;

/**
 * Built-in profiles accept only `isHidden` and the `enabled` flag of each
 * rung (sent as a full ladder whose other values must match). Advanced
 * profiles accept everything; `extraArgs` only from an admin.
 */
export const updateTranscodingProfileRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(80).optional(),
  ladder: transcodingLadderSchema.optional(),
  encoder: transcodingEncoderSettingsSchema.optional(),
  extraArgs: transcodingExtraArgsSchema.optional(),
  isHidden: z.boolean().optional(),
});
export type UpdateTranscodingProfileRequest = z.infer<
  typeof updateTranscodingProfileRequestSchema
>;

export const transcodingPreviewRequestSchema = z.strictObject({
  profileId: z.uuid(),
  sourceWidth: z.number().int().min(16).max(7680),
  sourceHeight: z.number().int().min(16).max(4320),
  sourceFps: z.number().min(1).max(240).default(30),
  hasAudio: z.boolean().default(true),
});
export type TranscodingPreviewRequest = z.infer<
  typeof transcodingPreviewRequestSchema
>;

export const RENDITION_STATUSES = [
  "pending",
  "processing",
  "ready",
  "failed",
  "not_applicable",
] as const;
export type RenditionStatus = (typeof RENDITION_STATUSES)[number];
export const renditionStatusSchema = z.enum(RENDITION_STATUSES);

/** One output the worker will make, after the ladder is fitted to a source. */
export const plannedRenditionSchema = z.strictObject({
  quality: videoQualityLevelSchema,
  status: z.enum(["pending", "not_applicable"]),
  width: z.number().int(),
  height: z.number().int(),
  fps: z.number(),
  videoBitrateKbps: z.number().int(),
  maxBitrateKbps: z.number().int(),
  bufferSizeKbps: z.number().int(),
  audioBitrateKbps: z.number().int(),
});
export type PlannedRendition = z.infer<typeof plannedRenditionSchema>;

export const transcodingPreviewResponseSchema = z.strictObject({
  renditions: z.array(plannedRenditionSchema),
  ffmpegArgs: z.array(z.string()),
});
export type TranscodingPreviewResponse = z.infer<
  typeof transcodingPreviewResponseSchema
>;

// --- Site settings ----------------------------------------------------------

export const PLAYABLE_WHEN = ["all_ready", "first_ready"] as const;
export type PlayableWhen = (typeof PLAYABLE_WHEN)[number];

/**
 * Audio lessons' codec: AAC plays everywhere; Opus is smaller at the same
 * quality but HLS players before iOS / macOS 17 cannot play it (those
 * learners get the original file).
 */
export const AUDIO_CODECS = ["aac", "opus"] as const;
export type AudioCodec = (typeof AUDIO_CODECS)[number];

export const mediaProcessingSettingsSchema = z.strictObject({
  video: z.strictObject({
    /** The site profile every new video uses. */
    transcodingProfileId: z.uuid(),
    playableWhen: z.enum(PLAYABLE_WHEN),
  }),
  audio: z.strictObject({
    bitratesKbps: z.array(z.number().int().min(16).max(320)).min(1).max(4),
    channels: z.enum(["mono", "stereo"]),
    codec: z.enum(AUDIO_CODECS),
    normalize: z.boolean(),
  }),
  images: z.strictObject({
    /** Pre-made WebP widths; empty = leave sizing to the on-demand path. */
    variantWidths: z.array(z.number().int().min(16).max(4096)).max(12),
    quality: z.number().int().min(30).max(100),
  }),
});
export type MediaProcessingSettings = z.infer<
  typeof mediaProcessingSettingsSchema
>;

export const mediaProcessingSettingsResponseSchema = z.strictObject({
  settings: mediaProcessingSettingsSchema,
});
export type MediaProcessingSettingsResponse = z.infer<
  typeof mediaProcessingSettingsResponseSchema
>;

export const updateMediaProcessingSettingsRequestSchema = z.strictObject({
  video: mediaProcessingSettingsSchema.shape.video.partial().optional(),
  audio: mediaProcessingSettingsSchema.shape.audio.partial().optional(),
  images: mediaProcessingSettingsSchema.shape.images.partial().optional(),
});
export type UpdateMediaProcessingSettingsRequest = z.infer<
  typeof updateMediaProcessingSettingsRequestSchema
>;

// --- Workers ------------------------------------------------------------------

export const mediaWorkerSchema = z.strictObject({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  ffmpegVersion: z.string().nullable(),
  encoders: z.array(z.string()),
  hwaccel: z.array(hwaccelSchema),
  tags: z.array(z.string()),
  concurrency: z.number().int(),
  runningJobs: z.number().int(),
  startedAt: z.string(),
  lastSeenAt: z.string(),
  online: z.boolean(),
});
export type MediaWorker = z.infer<typeof mediaWorkerSchema>;

export const mediaWorkerListResponseSchema = z.strictObject({
  workers: z.array(mediaWorkerSchema),
  queue: z.strictObject({
    queued: z.number().int(),
    running: z.number().int(),
    failedLastDay: z.number().int(),
  }),
  /** The API's VIDEO_DISPATCH_STRATEGY, so the page can say whether it is used. */
  dispatchStrategy: z.string(),
});
export type MediaWorkerListResponse = z.infer<
  typeof mediaWorkerListResponseSchema
>;

/** A worker is shown offline when it has not been seen for this long. */
export const MEDIA_WORKER_OFFLINE_AFTER_SECONDS = 60;

// --- Jobs ---------------------------------------------------------------------

export const MEDIA_JOB_KINDS = ["video", "audio"] as const;
export type MediaJobKind = (typeof MEDIA_JOB_KINDS)[number];
export const mediaJobKindSchema = z.enum(MEDIA_JOB_KINDS);

export const MEDIA_JOB_STAGES = [
  "queued",
  "probing",
  "encoding",
  "uploading",
  "verifying",
  "completed",
] as const;
export type MediaJobStage = (typeof MEDIA_JOB_STAGES)[number];

/** Stable failure codes the worker writes to `video_jobs.error_code`. */
export const MEDIA_JOB_ERROR_CODES = [
  "source_missing",
  "no_video_stream",
  "no_audio_stream",
  "source_too_long",
  "source_too_large",
  "ffmpeg_failed",
  "timeout",
  "upload_failed",
  "verify_failed",
  "disk_full",
  "lease_lost",
  "cancelled",
  "invalid_snapshot",
  "unknown",
] as const;
export type MediaJobErrorCode = (typeof MEDIA_JOB_ERROR_CODES)[number];

/**
 * What a job is encoded from: fixed when the job is queued, so changing the
 * site profile later never changes a queued job.
 */
export const videoProfileSnapshotSchema = z.strictObject({
  kind: z.literal("video"),
  profileId: z.uuid(),
  profileName: z.string(),
  ladder: transcodingLadderSchema,
  encoder: transcodingEncoderSettingsSchema,
  extraArgs: transcodingExtraArgsSchema,
  playableWhen: z.enum(PLAYABLE_WHEN),
});
export const audioProfileSnapshotSchema = z.strictObject({
  kind: z.literal("audio"),
  bitratesKbps: z.array(z.number().int().min(16).max(320)).min(1),
  channels: z.enum(["mono", "stereo"]),
  /** Absent = AAC (also every job queued before the codec choice). */
  codec: z.enum(AUDIO_CODECS).optional(),
  normalize: z.boolean(),
  segmentSeconds: z.number().int().min(2).max(10),
});
export const mediaJobSnapshotSchema = z.discriminatedUnion("kind", [
  videoProfileSnapshotSchema,
  audioProfileSnapshotSchema,
]);
export type VideoProfileSnapshot = z.infer<typeof videoProfileSnapshotSchema>;
export type AudioProfileSnapshot = z.infer<typeof audioProfileSnapshotSchema>;
export type MediaJobSnapshot = z.infer<typeof mediaJobSnapshotSchema>;

export const renditionProgressSchema = z.strictObject({
  quality: videoQualityLevelSchema,
  status: renditionStatusSchema,
});
export type RenditionProgress = z.infer<typeof renditionProgressSchema>;

// --- Built-ins ----------------------------------------------------------------

/** Fixed ids so migrations, settings and tests agree. */
export const BUILTIN_TRANSCODING_PROFILE_IDS: Readonly<
  Record<TranscodingProfileBase, string>
> = {
  coding: "6c0d1a10-0000-4000-8000-000000000001",
  slides: "6c0d1a10-0000-4000-8000-000000000002",
  camera: "6c0d1a10-0000-4000-8000-000000000003",
  high_quality: "6c0d1a10-0000-4000-8000-000000000004",
};

type RungRow = readonly [VideoQualityLevel, boolean, number];

function ladderOf(
  rows: readonly RungRow[],
  audioBitrateKbps: (quality: VideoQualityLevel) => number,
): TranscodingRung[] {
  return rows.map(([quality, enabled, videoBitrateKbps]) => ({
    quality,
    enabled,
    videoBitrateKbps,
    maxBitrateKbps: null,
    bufferSizeKbps: null,
    audioBitrateKbps: audioBitrateKbps(quality),
    width: null,
    height: QUALITY_LEVEL_DIMENSIONS[quality].height,
    fpsCap: null,
  }));
}

const LOW_QUALITIES: ReadonlySet<VideoQualityLevel> = new Set(["144p", "240p"]);

const DEFAULT_ENCODER: TranscodingEncoderSettings = {
  videoCodec: "h264",
  rateControl: "capped_crf",
  crf: 23,
  preset: "veryfast",
  tune: "none",
  twoPass: false,
  fpsCap: 30,
  keyframeIntervalSeconds: 2,
  segmentSeconds: 2,
  segmentFormat: "fmp4",
  pixelFormat: "yuv420p",
  audioCodec: "aac",
  audioChannels: "stereo",
  loudnessNormalize: true,
  deinterlace: "auto",
  hwaccel: "none",
  requiredTag: null,
  thumbnails: true,
  storyboardIntervalSeconds: 10,
  maxDurationMinutes: 360,
  maxSourceHeight: 2160,
};

export interface BuiltinTranscodingProfile {
  id: string;
  name: string;
  base: TranscodingProfileBase;
  ladder: TranscodingRung[];
  encoder: TranscodingEncoderSettings;
}

/** Ladders per docs/media-worker-prd.md. Bitrates are starting points. */
export const BUILTIN_TRANSCODING_PROFILES: readonly BuiltinTranscodingProfile[] =
  [
    {
      id: BUILTIN_TRANSCODING_PROFILE_IDS.coding,
      name: "Coding / screen",
      base: "coding",
      ladder: ladderOf(
        [
          ["2160p", false, 9000],
          ["1440p", false, 5000],
          ["1080p", true, 2700],
          ["720p", true, 1400],
          ["480p", false, 700],
          ["360p", true, 500],
          ["240p", false, 250],
          ["144p", false, 100],
        ],
        () => 64,
      ),
      // Screen recordings: 25 fps, slow and small (x264 veryslow, CRF 24),
      // a keyframe every 6 s, mono 64 kb/s audio.
      encoder: {
        ...DEFAULT_ENCODER,
        crf: 24,
        preset: "veryslow",
        fpsCap: 25,
        keyframeIntervalSeconds: 6,
        segmentSeconds: 6,
        audioChannels: "mono",
      },
    },
    {
      id: BUILTIN_TRANSCODING_PROFILE_IDS.slides,
      name: "Slides / PPT video",
      base: "slides",
      ladder: ladderOf(
        [
          ["2160p", false, 4500],
          ["1440p", false, 2500],
          ["1080p", true, 1400],
          ["720p", true, 700],
          ["480p", false, 350],
          ["360p", true, 250],
          ["240p", false, 120],
          ["144p", false, 60],
        ],
        () => 96,
      ),
      encoder: {
        ...DEFAULT_ENCODER,
        fpsCap: 15,
        tune: "stillimage",
        keyframeIntervalSeconds: 6,
        segmentSeconds: 6,
        audioChannels: "mono",
      },
    },
    {
      id: BUILTIN_TRANSCODING_PROFILE_IDS.camera,
      name: "Camera / talking head",
      base: "camera",
      ladder: ladderOf(
        [
          ["2160p", false, 14000],
          ["1440p", false, 8000],
          ["1080p", true, 4500],
          ["720p", true, 2400],
          ["480p", true, 1200],
          ["360p", true, 800],
          ["240p", true, 400],
          ["144p", false, 150],
        ],
        (quality) => (LOW_QUALITIES.has(quality) ? 64 : 128),
      ),
      encoder: { ...DEFAULT_ENCODER, tune: "film" },
    },
    {
      id: BUILTIN_TRANSCODING_PROFILE_IDS.high_quality,
      name: "High quality",
      base: "high_quality",
      ladder: ladderOf(
        [
          ["2160p", false, 16000],
          ["1440p", true, 10000],
          ["1080p", true, 6000],
          ["720p", true, 3000],
          ["480p", false, 1500],
          ["360p", true, 1000],
          ["240p", false, 500],
          ["144p", false, 200],
        ],
        (quality) => (LOW_QUALITIES.has(quality) ? 96 : 192),
      ),
      encoder: {
        ...DEFAULT_ENCODER,
        crf: 20,
        preset: "slow",
        fpsCap: 60,
      },
    },
  ];

export const DEFAULT_MEDIA_PROCESSING_SETTINGS: MediaProcessingSettings = {
  video: {
    transcodingProfileId: BUILTIN_TRANSCODING_PROFILE_IDS.camera,
    playableWhen: "all_ready",
  },
  audio: {
    bitratesKbps: [64, 128],
    channels: "stereo",
    codec: "aac",
    normalize: true,
  },
  images: { variantWidths: [320, 640, 960, 1280, 1920], quality: 80 },
};

/** Fills a stored (possibly partial or older) settings document with defaults. */
export function resolveMediaProcessingSettings(
  stored: unknown,
): MediaProcessingSettings {
  const value =
    stored && typeof stored === "object"
      ? (stored as Partial<Record<keyof MediaProcessingSettings, object>>)
      : {};
  const merged = {
    video: { ...DEFAULT_MEDIA_PROCESSING_SETTINGS.video, ...value.video },
    audio: { ...DEFAULT_MEDIA_PROCESSING_SETTINGS.audio, ...value.audio },
    images: { ...DEFAULT_MEDIA_PROCESSING_SETTINGS.images, ...value.images },
  };
  const parsed = mediaProcessingSettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : DEFAULT_MEDIA_PROCESSING_SETTINGS;
}

/**
 * Fits a ladder to a source: enabled rungs taller than the source are
 * `not_applicable` (never upscale); if every enabled rung is taller, one
 * rendition is made at the source height from the smallest enabled rung.
 * Shared by the API (preview, rendition rows) and the worker (encode).
 */
export function planRenditions(input: {
  ladder: readonly TranscodingRung[];
  encoder: Pick<TranscodingEncoderSettings, "fpsCap">;
  sourceWidth: number;
  sourceHeight: number;
  sourceFps: number;
}): PlannedRendition[] {
  const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);
  const aspect =
    input.sourceWidth > 0 && input.sourceHeight > 0
      ? input.sourceWidth / input.sourceHeight
      : 16 / 9;
  const enabled = input.ladder
    .filter((rung) => rung.enabled)
    .sort((a, b) => b.height - a.height);

  const toPlanned = (
    rung: TranscodingRung,
    height: number,
    status: PlannedRendition["status"],
  ): PlannedRendition => {
    const cap = rung.fpsCap ?? input.encoder.fpsCap;
    return {
      quality: rung.quality,
      status,
      width: even(rung.width ?? height * aspect),
      height: even(height),
      fps: cap === null ? input.sourceFps : Math.min(cap, input.sourceFps),
      videoBitrateKbps: rung.videoBitrateKbps,
      maxBitrateKbps:
        rung.maxBitrateKbps ?? Math.round(rung.videoBitrateKbps * 1.15),
      bufferSizeKbps: rung.bufferSizeKbps ?? rung.videoBitrateKbps * 2,
      audioBitrateKbps: rung.audioBitrateKbps,
    };
  };

  const fits = enabled.filter((rung) => rung.height <= input.sourceHeight);
  if (fits.length === 0) {
    const smallest = enabled.at(-1);
    if (!smallest) return [];
    return [
      toPlanned(smallest, input.sourceHeight, "pending"),
      ...enabled
        .slice(0, -1)
        .map((rung) => toPlanned(rung, rung.height, "not_applicable")),
    ];
  }
  return enabled.map((rung) =>
    toPlanned(
      rung,
      rung.height,
      rung.height <= input.sourceHeight ? "pending" : "not_applicable",
    ),
  );
}

z.globalRegistry.add(transcodingProfileSchema, {
  id: "TranscodingProfile",
});
z.globalRegistry.add(transcodingProfileListResponseSchema, {
  id: "TranscodingProfileListResponse",
});
z.globalRegistry.add(createTranscodingProfileRequestSchema, {
  id: "CreateTranscodingProfileRequest",
});
z.globalRegistry.add(updateTranscodingProfileRequestSchema, {
  id: "UpdateTranscodingProfileRequest",
});
z.globalRegistry.add(transcodingPreviewRequestSchema, {
  id: "TranscodingPreviewRequest",
});
z.globalRegistry.add(transcodingPreviewResponseSchema, {
  id: "TranscodingPreviewResponse",
});
z.globalRegistry.add(mediaProcessingSettingsResponseSchema, {
  id: "MediaProcessingSettingsResponse",
});
z.globalRegistry.add(updateMediaProcessingSettingsRequestSchema, {
  id: "UpdateMediaProcessingSettingsRequest",
});
z.globalRegistry.add(mediaWorkerListResponseSchema, {
  id: "MediaWorkerListResponse",
});
