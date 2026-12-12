import type {
  Hwaccel,
  PlannedRendition,
  VideoProfileSnapshot,
} from "@veolms/contracts/media-processing";
import type { SourceProbe } from "@veolms/media-tools";
import { JobError } from "./fencing.ts";

/**
 * Pure job-planning decisions: which hardware encoder to use, how the
 * renditions are split into FFmpeg runs, and whether a source is accepted.
 */

/**
 * The profile chooses the encoder; the worker says what it has. A profile
 * asking for hardware this worker lacks is encoded in software (slower,
 * same output) rather than failed.
 */
export function effectiveHwaccel(
  profile: Hwaccel,
  worker: Hwaccel,
): { hwaccel: Hwaccel; fellBack: boolean } {
  if (profile === "none") return { hwaccel: "none", fellBack: false };
  if (profile === worker) return { hwaccel: profile, fellBack: false };
  return { hwaccel: "none", fellBack: true };
}

/**
 * FFmpeg runs for the pending renditions. `first_ready` encodes the lowest
 * rung on its own first (so the lesson plays sooner), then the rest.
 */
export function encodeRuns(
  pending: readonly PlannedRendition[],
  playableWhen: VideoProfileSnapshot["playableWhen"],
): PlannedRendition[][] {
  const tallestFirst = [...pending].sort((a, b) => b.height - a.height);
  if (playableWhen !== "first_ready" || tallestFirst.length < 2) {
    return tallestFirst.length > 0 ? [tallestFirst] : [];
  }
  const lowest = tallestFirst.at(-1)!;
  return [[lowest], tallestFirst.slice(0, -1)];
}

/** Share of the encoding work in each run, by output pixels per second. */
export function runWeights(runs: readonly PlannedRendition[][]): number[] {
  const cost = (run: readonly PlannedRendition[]) =>
    run.reduce(
      (sum, rendition) =>
        sum + rendition.width * rendition.height * Math.max(rendition.fps, 1),
      0,
    );
  const total = runs.reduce((sum, run) => sum + cost(run), 0);
  if (total <= 0) return runs.map(() => 1 / Math.max(runs.length, 1));
  return runs.map((run) => cost(run) / total);
}

/** Rejects a video source the profile does not accept. */
export function validateVideoSource(
  probe: SourceProbe,
  encoder: Pick<
    VideoProfileSnapshot["encoder"],
    "maxDurationMinutes" | "maxSourceHeight"
  >,
): void {
  if (!probe.hasVideo || probe.width <= 0 || probe.height <= 0) {
    throw new JobError("no_video_stream", "The file has no video stream.");
  }
  if (probe.durationSeconds > encoder.maxDurationMinutes * 60) {
    throw new JobError(
      "source_too_long",
      `The video is ${Math.ceil(probe.durationSeconds / 60)} minutes long; the limit is ${encoder.maxDurationMinutes}.`,
    );
  }
  if (probe.height > encoder.maxSourceHeight) {
    throw new JobError(
      "source_too_large",
      `The video is ${probe.width}x${probe.height}; the limit is ${encoder.maxSourceHeight}p.`,
    );
  }
}

export function validateAudioSource(probe: SourceProbe): void {
  if (!probe.hasAudio) {
    throw new JobError("no_audio_stream", "The file has no audio stream.");
  }
}

/** `ffmpeg -version` first line → the version token. */
export function parseFfmpegVersion(output: string): string | null {
  const match = /ffmpeg version (\S+)/i.exec(output);
  return match?.[1] ?? null;
}

/** Encoder names from `ffmpeg -encoders`, limited to the ones we use. */
export function parseEncoders(
  output: string,
  known: readonly string[],
): string[] {
  const found = new Set<string>();
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*[VAS][.A-Z]{5}\s+(\S+)/.exec(line);
    if (match?.[1] && known.includes(match[1])) found.add(match[1]);
  }
  return [...found].sort();
}

const HARDWARE_ENCODER = /_(nvenc|qsv|vaapi)$/;

/**
 * The encoders this worker can really use: every software encoder FFmpeg
 * has, and hardware encoders only of the hardware that passed the start-up
 * test encode (an FFmpeg build lists NVENC/QSV/VAAPI encoders even on a
 * machine without the hardware, which misled the staff worker list).
 */
export function usableEncoders(
  encoders: readonly string[],
  hwaccel: Hwaccel,
): string[] {
  return encoders.filter((encoder) => {
    const hardware = HARDWARE_ENCODER.exec(encoder);
    return !hardware || hardware[1] === hwaccel;
  });
}

/**
 * Scratch folders (one per worker id) left by workers that died without
 * cleaning up (SIGKILL, OOM, power loss): not this worker's, not a worker
 * seen recently, and untouched for `minAgeMs`. Workers on one machine may
 * share the scratch root, so a live worker's folder is never chosen.
 */
export function abandonedScratchDirs(
  entries: readonly { name: string; modifiedMs: number }[],
  input: {
    selfId: string;
    liveIds: ReadonlySet<string>;
    nowMs: number;
    minAgeMs: number;
  },
): string[] {
  return entries
    .filter(
      (entry) =>
        entry.name !== input.selfId &&
        !input.liveIds.has(entry.name) &&
        input.nowMs - entry.modifiedMs >= input.minAgeMs,
    )
    .map((entry) => entry.name);
}

/** A video job's scratch space: this many times its source, plus the extra. */
export const SCRATCH_SOURCE_FACTOR = 3;
export const SCRATCH_EXTRA_BYTES = 512 * 1024 ** 2;

/** Scratch space a video job may fill (`claimVideoJob` uses the same sum). */
export function scratchReservationBytes(sourceBytes: number | null): number {
  return (sourceBytes ?? 0) * SCRATCH_SOURCE_FACTOR + SCRATCH_EXTRA_BYTES;
}

/**
 * The free scratch space no running job has a claim on: they have yet to
 * download and write. What they wrote already is counted twice (it is not
 * free either), which only makes a further job wait. Null when the free
 * space is unknown.
 */
export function unreservedBytes(
  freeBytes: number | null,
  reservations: Iterable<number>,
): number | null {
  if (freeBytes === null) return null;
  let left = freeBytes;
  for (const bytes of reservations) left -= bytes;
  return Math.max(0, left);
}

/**
 * Scratch space a chapter-frame job may fill: its source (it only writes a
 * few small images), plus the extra (`claimChapterThumbnailJob` uses the
 * same sum).
 */
export function chapterScratchReservationBytes(
  sourceBytes: number | string | null,
): number {
  const bytes = Number(sourceBytes ?? 0);
  return (
    (Number.isFinite(bytes) && bytes > 0 ? bytes : 0) + SCRATCH_EXTRA_BYTES
  );
}
