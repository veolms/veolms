import type { MediaJobErrorCode } from "@veolms/contracts/media-processing";

/**
 * Pure decisions about a claimed job's lifetime: fencing, failure outcome,
 * timeouts. Kept apart from the database code so they are unit-tested.
 */

/** Identifies the attempt a worker holds; every write is fenced on it. */
export interface JobFence {
  id: string;
  workerId: string;
  attempts: number;
  /**
   * A video job's `started_at` for this claim. The API's retry resets
   * `attempts`, so the same worker can claim a job twice with the same
   * number; the claim time tells the two runs apart. Image jobs omit it.
   */
  claimedAt?: Date;
}

/** A failure with a stable `video_jobs.error_code`. */
export class JobError extends Error {
  readonly code: MediaJobErrorCode;
  constructor(code: MediaJobErrorCode, message: string) {
    super(message);
    this.name = "JobError";
    this.code = code;
  }
}

/** The fence no longer matches: another attempt owns the job now. */
export class LeaseLostError extends JobError {
  constructor(message = "The job's lease was lost to another attempt.") {
    super("lease_lost", message);
    this.name = "LeaseLostError";
  }
}

/** Retrying cannot help: the source itself is the problem. */
export const PERMANENT_ERROR_CODES: ReadonlySet<MediaJobErrorCode> = new Set([
  "source_missing",
  "no_video_stream",
  "no_audio_stream",
  "source_too_long",
  "source_too_large",
  "invalid_snapshot",
]);

/** A fenced update or select found its row: the lease is still ours. */
export function fenceHeld(affectedRows: bigint | number | undefined): boolean {
  return affectedRows !== undefined && Number(affectedRows) > 0;
}

/**
 * Where a failed attempt goes: back to the queue while attempts remain and
 * the error is worth retrying, else failed for good.
 */
export function failureStatus(input: {
  code: MediaJobErrorCode;
  attempts: number;
  maxAttempts: number;
}): "queued" | "failed" {
  if (PERMANENT_ERROR_CODES.has(input.code)) return "failed";
  return input.attempts < input.maxAttempts ? "queued" : "failed";
}

/**
 * How long a failed attempt waits in the queue before it may be claimed
 * again: 30 s after the first failure, then 2 min, 8 min (at most 15 min).
 * Without it every attempt of a job was spent within a second on a short
 * outage (storage or the network down for a moment), and the media failed.
 */
export function retryDelaySeconds(attempts: number): number {
  const failures = Math.max(1, Math.floor(attempts));
  return Math.min(15 * 60, 30 * 4 ** (failures - 1));
}

/**
 * A failed job marks its media failed only when the media was not already
 * playable: a ready video being re-processed stays ready (safe replacement,
 * docs/video-upload-prd.md).
 */
export function shouldFailMedia(
  outcome: "queued" | "failed",
  mediaStatus: string | null | undefined,
): boolean {
  return outcome === "failed" && mediaStatus !== "ready";
}

/** What a released job (worker shutting down) is set back to. */
export function releasedAttempts(attempts: number): number {
  return Math.max(0, attempts - 1);
}

/** An FFmpeg run that moves no frame for this long is hung and killed. */
export const ENCODE_STALL_MS = 15 * 60_000;

/**
 * The hard ceiling of one FFmpeg run, only a backstop for the stall timeout:
 * one run encodes the whole ladder, niced and maybe with a very slow preset,
 * so a healthy encode may take many times the source duration. 100 × the
 * duration, at least 24 hours.
 */
export function encodeTimeoutMs(durationSeconds: number): number {
  const minimum = 24 * 60 * 60_000;
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return minimum;
  // setTimeout fires at once above 2^31 - 1 ms.
  return Math.min(
    2 ** 31 - 1,
    Math.max(minimum, Math.ceil(durationSeconds * 100 * 1000)),
  );
}

/** Any thrown value as a code and a short message for the job row. */
export function classifyError(error: unknown): {
  code: MediaJobErrorCode;
  message: string;
} {
  if (error instanceof JobError) {
    return { code: error.code, message: error.message.slice(0, 2000) };
  }
  const message =
    error instanceof Error ? error.message : String(error ?? "Unknown error");
  if (/ENOSPC|no space left/i.test(message)) {
    return { code: "disk_full", message: message.slice(0, 2000) };
  }
  return { code: "unknown", message: message.slice(0, 2000) };
}
