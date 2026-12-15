import crypto from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";
import type { Database } from "@veolms/database";
import {
  HWACCELS,
  MEDIA_WORKER_OFFLINE_AFTER_SECONDS,
  resolveMediaProcessingSettings,
  transcodingEncoderSettingsSchema,
  transcodingExtraArgsSchema,
  transcodingLadderSchema,
  transcodingPreviewResponseSchema,
  type CreateTranscodingProfileRequest,
  type Hwaccel,
  type MediaProcessingSettings,
  type MediaProcessingSettingsResponse,
  type MediaWorkerListResponse,
  type TranscodingPreviewRequest,
  type TranscodingPreviewResponse,
  type TranscodingProfile,
  type TranscodingProfileListResponse,
  type UpdateMediaProcessingSettingsRequest,
  type UpdateTranscodingProfileRequest,
  type AudioProfileSnapshot,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import * as repo from "./media-processing.repository.ts";
import {
  applyTranscodingProfileUpdate,
  buildAudioProfileSnapshot,
  buildVideoProfileSnapshot,
  builtinProfileFallback,
  mergeMediaProcessingSettings,
  planVideoJob,
  type VideoJobPlan,
} from "./media-processing.policy.ts";

export interface MediaProcessingServiceOptions {
  database: Kysely<Database>;
  /** VIDEO_DISPATCH_STRATEGY, shown on the worker page. */
  dispatchStrategy?: string;
  logger?: FastifyBaseLogger;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const KNOWN_HWACCELS: ReadonlySet<string> = new Set(HWACCELS);

function profileNotFound(): AppError {
  return new AppError(
    404,
    "TRANSCODING_PROFILE_NOT_FOUND",
    "Transcoding profile not found.",
  );
}

/** A stored profile as the contract describes it; null when unreadable. */
function toTranscodingProfile(
  row: repo.TranscodingProfileRow,
): TranscodingProfile | null {
  const ladder = transcodingLadderSchema.safeParse(row.ladder);
  const encoder = transcodingEncoderSettingsSchema.safeParse(row.encoder);
  const extraArgs = transcodingExtraArgsSchema.safeParse(row.extra_args ?? []);
  if (!ladder.success || !encoder.success || !extraArgs.success) return null;
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    base: row.base,
    ladder: ladder.data,
    encoder: encoder.data,
    extraArgs: extraArgs.data,
    isHidden: row.is_hidden,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

/**
 * Site-wide media processing settings and transcoding profiles for the
 * built-in media worker (docs/media-worker-prd.md), and what a new job is
 * queued with.
 */
export function createMediaProcessingService({
  database,
  dispatchStrategy,
  logger,
}: MediaProcessingServiceOptions) {
  async function readSettings(
    executor: Kysely<Database> = database,
    options: { forUpdate?: boolean } = {},
  ): Promise<MediaProcessingSettings> {
    return resolveMediaProcessingSettings(
      await repo.findMediaProcessingSettings(executor, options),
    );
  }

  async function getSettings(): Promise<MediaProcessingSettingsResponse> {
    return { settings: await readSettings() };
  }

  async function updateSettings(
    patch: UpdateMediaProcessingSettingsRequest,
    userId: string | null,
  ): Promise<MediaProcessingSettingsResponse> {
    // Read, merge and write under one lock, so two saves of different
    // fields cannot overwrite each other.
    const next = await database.transaction().execute(async (trx) => {
      const merged = mergeMediaProcessingSettings(
        await readSettings(trx, { forUpdate: true }),
        patch,
      );
      const row = await repo.findTranscodingProfileById(
        trx,
        merged.video.transcodingProfileId,
        { forUpdate: true },
      );
      if (!row) {
        throw new AppError(
          400,
          "TRANSCODING_PROFILE_NOT_FOUND",
          "The chosen transcoding profile does not exist.",
        );
      }
      if (row.is_hidden) {
        throw new AppError(
          400,
          "TRANSCODING_PROFILE_HIDDEN",
          "A hidden transcoding profile cannot be the site profile.",
        );
      }
      await repo.saveMediaProcessingSettings(trx, {
        settings: merged,
        updatedBy: userId,
      });
      return merged;
    });
    return { settings: next };
  }

  async function findProfile(
    id: string,
    executor: Kysely<Database> = database,
    options: { forUpdate?: boolean } = {},
  ): Promise<TranscodingProfile | null> {
    const row = await repo.findTranscodingProfileById(executor, id, options);
    if (!row) return null;
    const profile = toTranscodingProfile(row);
    if (!profile) {
      logger?.warn(
        { profileId: id },
        "A stored transcoding profile does not match its schema",
      );
    }
    return profile;
  }

  async function listProfiles(): Promise<TranscodingProfileListResponse> {
    const [rows, settings] = await Promise.all([
      repo.listTranscodingProfiles(database),
      readSettings(),
    ]);
    const profiles = rows.flatMap((row) => {
      const profile = toTranscodingProfile(row);
      if (!profile) {
        logger?.warn(
          { profileId: row.id },
          "Skipping a stored transcoding profile that does not match its schema",
        );
      }
      return profile ? [profile] : [];
    });
    return { profiles, siteProfileId: settings.video.transcodingProfileId };
  }

  async function createProfile(
    input: CreateTranscodingProfileRequest,
    userId: string | null,
  ): Promise<TranscodingProfile> {
    const source = await findProfile(input.fromProfileId);
    if (!source) throw profileNotFound();
    const row = await repo.insertTranscodingProfile(database, {
      id: crypto.randomUUID(),
      name: input.name,
      base: source.base,
      ladder: source.ladder,
      encoder: source.encoder,
      extraArgs: source.kind === "advanced" ? source.extraArgs : [],
      createdBy: userId,
    });
    const created = toTranscodingProfile(row);
    if (!created) throw new Error("Created transcoding profile is invalid.");
    return created;
  }

  async function updateProfile(
    id: string,
    patch: UpdateTranscodingProfileRequest,
    actor: { isAdmin: boolean },
  ): Promise<TranscodingProfile> {
    // Read, merge and write under one row lock, so two edits of different
    // fields cannot overwrite each other.
    return await database.transaction().execute(async (trx) => {
      const current = await findProfile(id, trx, { forUpdate: true });
      if (!current) throw profileNotFound();
      const settings = await readSettings(trx);
      const changes = applyTranscodingProfileUpdate(current, patch, {
        isAdmin: actor.isAdmin,
        siteProfileId: settings.video.transcodingProfileId,
      });
      const row = await repo.updateTranscodingProfile(trx, id, changes);
      const updated = row ? toTranscodingProfile(row) : null;
      if (!updated) throw profileNotFound();
      return updated;
    });
  }

  async function deleteProfile(id: string): Promise<void> {
    const current = await repo.findTranscodingProfileById(database, id);
    if (!current) throw profileNotFound();
    if (current.kind === "builtin") {
      throw new AppError(
        400,
        "BUILTIN_PROFILE_LOCKED",
        "A built-in profile cannot be deleted; hide it instead.",
      );
    }
    const settings = await readSettings();
    if (settings.video.transcodingProfileId === id) {
      throw new AppError(
        409,
        "TRANSCODING_PROFILE_IN_USE",
        "This profile is the site's video profile. Choose another site profile first.",
      );
    }
    if (!(await repo.deleteAdvancedTranscodingProfile(database, id))) {
      throw profileNotFound();
    }
  }

  /**
   * The renditions and FFmpeg arguments a profile would give for a source,
   * with placeholder file paths. The command builder is the worker's own
   * (`@veolms/media-tools`), loaded only here so nothing else depends on it.
   */
  async function previewProfile(
    input: TranscodingPreviewRequest,
  ): Promise<TranscodingPreviewResponse> {
    const profile = await findProfile(input.profileId);
    if (!profile) throw profileNotFound();
    const snapshot = buildVideoProfileSnapshot(profile, await readSettings());
    const { buildVideoEncodePlan } = await import("@veolms/media-tools");
    const plan = buildVideoEncodePlan({
      snapshot,
      probe: {
        width: input.sourceWidth,
        height: input.sourceHeight,
        fps: input.sourceFps,
        durationSeconds: 60,
        hasVideo: true,
        hasAudio: input.hasAudio,
      },
      inputPath: "input.mp4",
      outputDir: "output",
      allowExtraArgs: true,
    });
    return transcodingPreviewResponseSchema.parse({
      renditions: plan.renditions,
      ffmpegArgs: plan.args,
    });
  }

  async function listWorkers(): Promise<MediaWorkerListResponse> {
    const now = Date.now();
    const [rows, queue] = await Promise.all([
      repo.listMediaWorkers(database),
      repo.countMediaJobQueue(database, new Date(now - DAY_MS)),
    ]);
    return {
      workers: rows.map((row) => {
        const lastSeen = new Date(row.last_seen_at);
        return {
          id: row.id,
          name: row.name,
          version: row.version,
          ffmpegVersion: row.ffmpeg_version,
          encoders: row.encoders ?? [],
          hwaccel: (row.hwaccel ?? []).filter((value): value is Hwaccel =>
            KNOWN_HWACCELS.has(value),
          ),
          tags: row.tags ?? [],
          concurrency: row.concurrency,
          runningJobs: row.running_jobs,
          startedAt: new Date(row.started_at).toISOString(),
          lastSeenAt: lastSeen.toISOString(),
          online:
            now - lastSeen.getTime() <=
            MEDIA_WORKER_OFFLINE_AFTER_SECONDS * 1000,
        };
      }),
      queue,
      dispatchStrategy: dispatchStrategy ?? "mediaconvert",
    };
  }

  /**
   * What a new video job is queued with: the site profile's snapshot (fixed
   * now, so later edits never change the job), fitted to the source when
   * its size is known. A missing or unreadable site profile falls back to
   * the built-in of the same base (Camera by default).
   */
  async function planSiteVideoJob(source: {
    width?: number | null;
    height?: number | null;
    fps?: number | null;
  }): Promise<VideoJobPlan> {
    const settings = await readSettings();
    const profileId = settings.video.transcodingProfileId;
    const row = await repo.findTranscodingProfileById(database, profileId);
    const stored = row ? toTranscodingProfile(row) : null;
    if (!stored) {
      logger?.warn(
        { profileId },
        "The site transcoding profile is missing or invalid; using a built-in profile",
      );
    }
    const profile = stored ?? {
      ...builtinProfileFallback(row?.base),
      extraArgs: [],
    };
    return planVideoJob(buildVideoProfileSnapshot(profile, settings), source);
  }

  async function buildAudioJobSnapshot(): Promise<AudioProfileSnapshot> {
    return buildAudioProfileSnapshot(await readSettings());
  }

  /** Widths the worker pre-makes for an uploaded image; empty = none. */
  async function getImageVariantWidths(): Promise<number[]> {
    return (await readSettings()).images.variantWidths;
  }

  return {
    getSettings,
    updateSettings,
    listProfiles,
    createProfile,
    updateProfile,
    deleteProfile,
    previewProfile,
    listWorkers,
    planSiteVideoJob,
    buildAudioJobSnapshot,
    getImageVariantWidths,
  };
}

export type MediaProcessingService = ReturnType<
  typeof createMediaProcessingService
>;
