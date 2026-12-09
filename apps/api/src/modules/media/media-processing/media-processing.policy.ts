import { isDeepStrictEqual } from "node:util";
import {
  BUILTIN_TRANSCODING_PROFILES,
  mediaJobSnapshotSchema,
  mediaProcessingSettingsSchema,
  planRenditions,
  transcodingEncoderSettingsSchema,
  transcodingExtraArgsSchema,
  transcodingLadderSchema,
  type AudioProfileSnapshot,
  type MediaProcessingSettings,
  type RenditionStatus,
  type TranscodingProfile,
  type UpdateMediaProcessingSettingsRequest,
  type UpdateTranscodingProfileRequest,
  type VideoProfileSnapshot,
  type VideoQualityLevel,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";

/**
 * The rules of the media worker's settings and profiles, as pure functions
 * (no database, no Fastify) so they are tested on their own. The service
 * applies them; see docs/media-worker-prd.md.
 */

/** Merges a partial settings change into the current settings; 400 if invalid. */
export function mergeMediaProcessingSettings(
  current: MediaProcessingSettings,
  patch: UpdateMediaProcessingSettingsRequest,
): MediaProcessingSettings {
  const merged = {
    video: { ...current.video, ...stripUndefined(patch.video) },
    audio: { ...current.audio, ...stripUndefined(patch.audio) },
    images: { ...current.images, ...stripUndefined(patch.images) },
  };
  const parsed = mediaProcessingSettingsSchema.safeParse(merged);
  if (!parsed.success) {
    throw new AppError(
      400,
      "INVALID_MEDIA_PROCESSING_SETTINGS",
      parsed.error.issues[0]?.message ?? "Invalid media processing settings.",
    );
  }
  return parsed.data;
}

function stripUndefined<T extends object>(value: T | undefined): Partial<T> {
  if (!value) return {};
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as Partial<T>;
}

/** What may be stored for a profile after an edit. */
export interface TranscodingProfileChanges {
  name: string;
  ladder: TranscodingProfile["ladder"];
  encoder: TranscodingProfile["encoder"];
  extraArgs: string[];
  isHidden: boolean;
}

const BUILTIN_LOCKED_MESSAGE =
  "A built-in profile can only be hidden or have qualities ticked on or off. Create an Advanced profile from it to change anything else.";

/**
 * Applies an edit to a profile.
 *
 * - Built-in profiles accept only `isHidden` and each rung's `enabled` flag;
 *   any other difference is a 400 `BUILTIN_PROFILE_LOCKED`.
 * - Advanced profiles accept everything; `extraArgs` only from an admin
 *   (403 `EXTRA_ARGS_ADMIN_ONLY`).
 * - The site profile cannot be hidden (400 `SITE_PROFILE_HIDDEN`).
 */
export function applyTranscodingProfileUpdate(
  current: TranscodingProfile,
  patch: UpdateTranscodingProfileRequest,
  context: { isAdmin: boolean; siteProfileId: string },
): TranscodingProfileChanges {
  if (current.kind === "builtin") {
    const locked =
      (patch.name !== undefined && patch.name !== current.name) ||
      (patch.encoder !== undefined &&
        !isDeepStrictEqual(
          transcodingEncoderSettingsSchema.parse(patch.encoder),
          transcodingEncoderSettingsSchema.parse(current.encoder),
        )) ||
      (patch.extraArgs !== undefined &&
        !isDeepStrictEqual(patch.extraArgs, current.extraArgs)) ||
      (patch.ladder !== undefined &&
        !onlyEnabledFlagsDiffer(current.ladder, patch.ladder));
    if (locked) {
      throw new AppError(400, "BUILTIN_PROFILE_LOCKED", BUILTIN_LOCKED_MESSAGE);
    }
  } else if (
    patch.extraArgs !== undefined &&
    !context.isAdmin &&
    !isDeepStrictEqual(patch.extraArgs, current.extraArgs)
  ) {
    throw new AppError(
      403,
      "EXTRA_ARGS_ADMIN_ONLY",
      "Only an administrator can set extra FFmpeg arguments.",
    );
  }

  if (patch.isHidden === true && current.id === context.siteProfileId) {
    throw new AppError(
      400,
      "SITE_PROFILE_HIDDEN",
      "The site's video profile cannot be hidden. Choose another site profile first.",
    );
  }

  return {
    name: patch.name ?? current.name,
    ladder: transcodingLadderSchema.parse(patch.ladder ?? current.ladder),
    encoder: transcodingEncoderSettingsSchema.parse(
      patch.encoder ?? current.encoder,
    ),
    extraArgs: transcodingExtraArgsSchema.parse(
      current.kind === "builtin" ? [] : (patch.extraArgs ?? current.extraArgs),
    ),
    isHidden: patch.isHidden ?? current.isHidden,
  };
}

/** Same rungs in the same order, differing at most in `enabled`. */
function onlyEnabledFlagsDiffer(
  current: TranscodingProfile["ladder"],
  next: TranscodingProfile["ladder"],
): boolean {
  if (current.length !== next.length) return false;
  return current.every((rung, index) => {
    const other = next[index];
    if (!other) return false;
    return isDeepStrictEqual(
      { ...rung, enabled: true },
      { ...other, enabled: true },
    );
  });
}

/**
 * The fallback when a stored profile is missing or unreadable: the built-in
 * one of the same base, else Camera (the default site profile).
 */
export function builtinProfileFallback(
  base?: string,
): (typeof BUILTIN_TRANSCODING_PROFILES)[number] {
  return (
    BUILTIN_TRANSCODING_PROFILES.find((profile) => profile.base === base) ??
    BUILTIN_TRANSCODING_PROFILES.find((profile) => profile.base === "camera") ??
    BUILTIN_TRANSCODING_PROFILES[0]!
  );
}

/** The snapshot a video job is encoded from (validated). */
export function buildVideoProfileSnapshot(
  profile: Pick<
    TranscodingProfile,
    "id" | "name" | "ladder" | "encoder" | "extraArgs"
  >,
  settings: MediaProcessingSettings,
): VideoProfileSnapshot {
  const snapshot = mediaJobSnapshotSchema.parse({
    kind: "video",
    profileId: profile.id,
    profileName: profile.name,
    ladder: profile.ladder,
    encoder: profile.encoder,
    extraArgs: profile.extraArgs,
    playableWhen: settings.video.playableWhen,
  });
  if (snapshot.kind !== "video") throw new Error("unreachable");
  return snapshot;
}

/** Audio lessons: fixed 6 s segments, the rest from the site settings. */
export const AUDIO_SEGMENT_SECONDS = 6;

export function buildAudioProfileSnapshot(
  settings: MediaProcessingSettings,
): AudioProfileSnapshot {
  const snapshot = mediaJobSnapshotSchema.parse({
    kind: "audio",
    bitratesKbps: settings.audio.bitratesKbps,
    channels: settings.audio.channels,
    // AAC is the default and stays implicit in the snapshot.
    ...(settings.audio.codec === "opus" ? { codec: "opus" } : {}),
    normalize: settings.audio.normalize,
    segmentSeconds: AUDIO_SEGMENT_SECONDS,
  });
  if (snapshot.kind !== "audio") throw new Error("unreachable");
  return snapshot;
}

/** What a queued video job stores besides its snapshot. */
export interface VideoJobPlan {
  snapshot: VideoProfileSnapshot;
  profileId: string;
  requiredTag: string | null;
  /** The enabled rungs' qualities (`video_jobs.qualities`). */
  qualities: VideoQualityLevel[];
  /** One `video_renditions` row per enabled rung. */
  renditions: { quality: VideoQualityLevel; status: RenditionStatus }[];
}

/**
 * Fits the snapshot to the source when its size is known: rungs taller than
 * the source are `not_applicable` (never upscale). Unknown size: every
 * enabled rung is `pending` and the worker decides after probing.
 */
export function planVideoJob(
  snapshot: VideoProfileSnapshot,
  source: {
    width?: number | null;
    height?: number | null;
    fps?: number | null;
  },
): VideoJobPlan {
  const enabled = snapshot.ladder.filter((rung) => rung.enabled);
  const qualities = enabled.map((rung) => rung.quality);
  const height = source.height && source.height > 0 ? source.height : null;
  const renditions = height
    ? planRenditions({
        ladder: snapshot.ladder,
        encoder: snapshot.encoder,
        sourceWidth: source.width && source.width > 0 ? source.width : 0,
        sourceHeight: height,
        sourceFps: source.fps && source.fps > 0 ? source.fps : 30,
      }).map(({ quality, status }) => ({ quality, status }))
    : qualities.map((quality) => ({
        quality,
        status: "pending" as RenditionStatus,
      }));
  return {
    snapshot,
    profileId: snapshot.profileId,
    requiredTag: snapshot.encoder.requiredTag,
    qualities,
    renditions,
  };
}
