import { BUFFERED_PLAYBACK_GRACE_SECONDS } from "../../core/playbackStall";

/** Maximum number of starved-stream nudges allowed before backoff/cap stops them. */
export const STARVED_NUDGE_MAX_ATTEMPTS = 3;
/** Initial starvation duration before the first nudge fires. */
export const STARVED_NUDGE_INITIAL_DELAY_MS = 10_000;
/** Exponential backoff multiplier applied after each nudge attempt. */
export const STARVED_NUDGE_BACKOFF_MULTIPLIER = 2;
/** Maximum backoff interval between starved-stream nudge attempts. */
export const STARVED_NUDGE_MAX_DELAY_MS = 40_000;
/** Continuous healthy playback needed to restore the starved-nudge budget. */
export const STARVED_NUDGE_RECOVERY_RESET_MS = 30_000;
/** Minimum HTMLMediaElement readyState indicating future data is decoded/available. */
const HAVE_FUTURE_DATA = 3;

export interface StarvedNudgeEvaluation {
  allowRetryStreaming: boolean;
  allowSeekNudge: boolean;
  requiredDelayMs: number;
  attempts: number;
  reason:
    | "ready"
    | "backoff-wait"
    | "retry-limit-reached"
    | "decoder-bound"
    | "buffered-ahead";
}

/**
 * Computes the exponential backoff delay required before nudge `attemptIndex`
 * (0-based) may fire: 10s -> 20s -> 40s.
 */
export function starvedNudgeDelayMs(attemptIndex: number): number {
  const safeIndex = Math.max(0, Math.floor(attemptIndex));
  return Math.min(
    STARVED_NUDGE_MAX_DELAY_MS,
    STARVED_NUDGE_INITIAL_DELAY_MS *
      STARVED_NUDGE_BACKOFF_MULTIPLIER ** safeIndex,
  );
}

/**
 * Whether a watchdog / engine failure code represents a decoder-bound freeze
 * rather than a missing network chunk or corrupt container spot.
 */
export function isDecoderBoundFailure(code: string): boolean {
  return code === "PLAYHEAD_FROZEN" || code === "NO_VIDEO_FRAMES";
}

/**
 * Whether skipping forward (`skipTo` seek) may be used when recovery repeats at
 * the same position. Never seeks to work around decoder-bound pressure.
 */
export function canSeekToRecover(
  code: string,
  decoderPressured: boolean,
): boolean {
  if (isDecoderBoundFailure(code)) return false;
  if (code === "STREAM_STARVED" && decoderPressured) return false;
  return true;
}

/**
 * Tracks starved-stream nudge retries with retry limits, exponential backoff,
 * and decoder-bound seek guards so transient stalls do not cause micro-seek
 * storms or seek-recoveries during CPU/decoder overload.
 */
export class StarvedNudgeTracker {
  #attempts = 0;
  #lastNudgeAt = 0;
  #healthySince = 0;

  get attempts(): number {
    return this.#attempts;
  }

  get lastNudgeAt(): number {
    return this.#lastNudgeAt;
  }

  reset(): void {
    this.#attempts = 0;
    this.#lastNudgeAt = 0;
    this.#healthySince = 0;
  }

  /**
   * Clears healthy streak when starved, or restores the nudge budget after
   * sustained smooth progress.
   */
  recordProgress(now: number, healthyMoving: boolean): void {
    if (!healthyMoving) {
      this.#healthySince = 0;
      return;
    }
    if (this.#attempts === 0) return;
    if (this.#healthySince === 0) {
      this.#healthySince = now;
      return;
    }
    if (now - this.#healthySince >= STARVED_NUDGE_RECOVERY_RESET_MS) {
      this.reset();
    }
  }

  evaluate(params: {
    now: number;
    starvedSince: number;
    aheadSeconds: number;
    readyState: number;
    decoderPressured: boolean;
  }): StarvedNudgeEvaluation {
    const requiredDelayMs = starvedNudgeDelayMs(this.#attempts);
    if (this.#attempts >= STARVED_NUDGE_MAX_ATTEMPTS) {
      return {
        allowRetryStreaming: false,
        allowSeekNudge: false,
        requiredDelayMs,
        attempts: this.#attempts,
        reason: "retry-limit-reached",
      };
    }

    const starvedElapsed = params.now - params.starvedSince;
    const sinceLastNudge =
      this.#lastNudgeAt > 0 ? params.now - this.#lastNudgeAt : starvedElapsed;
    if (starvedElapsed < requiredDelayMs || sinceLastNudge < requiredDelayMs) {
      return {
        allowRetryStreaming: false,
        allowSeekNudge: false,
        requiredDelayMs,
        attempts: this.#attempts,
        reason: "backoff-wait",
      };
    }

    // Never seek when playback is decoder-bound, when future data is already
    // decoded (`readyState >= HAVE_FUTURE_DATA`), or when enough data is
    // buffered right ahead of the playhead.
    if (params.decoderPressured) {
      return {
        allowRetryStreaming: false,
        allowSeekNudge: false,
        requiredDelayMs,
        attempts: this.#attempts,
        reason: "decoder-bound",
      };
    }

    const hasBufferedHeadroom =
      params.aheadSeconds >= BUFFERED_PLAYBACK_GRACE_SECONDS ||
      params.readyState >= HAVE_FUTURE_DATA;
    if (hasBufferedHeadroom) {
      return {
        allowRetryStreaming: true,
        allowSeekNudge: false,
        requiredDelayMs,
        attempts: this.#attempts,
        reason: "buffered-ahead",
      };
    }

    return {
      allowRetryStreaming: true,
      allowSeekNudge: true,
      requiredDelayMs,
      attempts: this.#attempts,
      reason: "ready",
    };
  }

  recordAttempt(now: number): void {
    this.#attempts += 1;
    this.#lastNudgeAt = now;
    this.#healthySince = 0;
  }
}

export type RecoveryQualityMode = "auto" | "manual";

export interface PlaybackRecoveryRestoreSnapshot {
  startTime: number;
  playing: boolean;
  rate: number;
  qualityMode: RecoveryQualityMode;
  manualHeight: number | null;
  maxAutoHeight: number | null;
}

/**
 * Single source of truth for playback recovery state across Shaka reloads,
 * codec switches, and interruption rebuilds: preserves user play/pause intent,
 * desired speed, resume position, and manual/capped quality even if the learner
 * interacts with controls while an async recovery load is in flight.
 */
export class PlaybackRecoveryStateManager {
  #inFlight = false;
  #desiredPlaying: boolean | null = null;
  #qualityMode: RecoveryQualityMode = "auto";
  #manualHeight: number | null = null;
  #maxAutoHeight: number | null = null;
  #lastRecoveryPosition: number | null = null;
  #recoveryTimestamps: number[] = [];

  get inFlight(): boolean {
    return this.#inFlight;
  }

  get desiredPlaying(): boolean | null {
    return this.#desiredPlaying;
  }

  get qualityMode(): RecoveryQualityMode {
    return this.#qualityMode;
  }

  get manualHeight(): number | null {
    return this.#manualHeight;
  }

  get maxAutoHeight(): number | null {
    return this.#maxAutoHeight;
  }

  get lastRecoveryPosition(): number | null {
    return this.#lastRecoveryPosition;
  }

  get recentAttemptCount(): number {
    return this.#recoveryTimestamps.length;
  }

  resetForNewSource(): void {
    this.#inFlight = false;
    this.#desiredPlaying = null;
    this.#qualityMode = "auto";
    this.#manualHeight = null;
    this.#maxAutoHeight = null;
    this.#lastRecoveryPosition = null;
    this.#recoveryTimestamps = [];
  }

  clearRecoveryHistory(): void {
    this.#recoveryTimestamps = [];
    this.#maxAutoHeight = null;
    this.#lastRecoveryPosition = null;
  }

  setPlayIntent(playing: boolean): void {
    this.#desiredPlaying = playing;
  }

  setQualityChoice(
    mode: RecoveryQualityMode,
    manualHeight: number | null,
  ): void {
    this.#qualityMode = mode;
    this.#manualHeight = mode === "manual" ? manualHeight : null;
  }

  isStuckNearLastRecovery(
    positionSeconds: number,
    toleranceSeconds = 8,
  ): boolean {
    const last = this.#lastRecoveryPosition;
    return (
      last !== null && Math.abs(positionSeconds - last) <= toleranceSeconds
    );
  }

  markProgressedPast(positionSeconds: number, graceSeconds = 20): void {
    if (
      this.#lastRecoveryPosition !== null &&
      positionSeconds > this.#lastRecoveryPosition + graceSeconds
    ) {
      this.#lastRecoveryPosition = null;
    }
  }

  beginRecoveryAttempt(
    now: number,
    startTime: number,
    options: {
      windowMs?: number;
      limit?: number;
      countAttempt?: boolean;
      stepDownAfterAttempts?: number;
      stepDownMaxHeight?: number;
    } = {},
  ): {
    allowed: boolean;
    attempt: number;
    maxAutoHeight: number | null;
  } {
    const {
      windowMs = 10 * 60_000,
      limit = 3,
      countAttempt = true,
      stepDownAfterAttempts = 2,
      stepDownMaxHeight = 720,
    } = options;

    this.#recoveryTimestamps = this.#recoveryTimestamps.filter(
      (at) => now - at < windowMs,
    );
    if (countAttempt) {
      if (this.#recoveryTimestamps.length >= limit) {
        return {
          allowed: false,
          attempt: this.#recoveryTimestamps.length,
          maxAutoHeight: this.#maxAutoHeight,
        };
      }
      this.#recoveryTimestamps.push(now);
      if (this.#recoveryTimestamps.length >= stepDownAfterAttempts) {
        this.#maxAutoHeight =
          this.#maxAutoHeight === null
            ? stepDownMaxHeight
            : Math.min(this.#maxAutoHeight, stepDownMaxHeight);
      }
    }

    this.#inFlight = true;
    this.#lastRecoveryPosition = startTime;
    return {
      allowed: true,
      attempt: this.#recoveryTimestamps.length,
      maxAutoHeight: this.#maxAutoHeight,
    };
  }

  finishRecoveryAttempt(): void {
    this.#inFlight = false;
  }

  buildRestoreSnapshot(params: {
    startTime: number;
    fallbackPlaying: boolean;
    currentDesiredRate: number;
    fallbackRate: number;
  }): PlaybackRecoveryRestoreSnapshot {
    const rate =
      params.currentDesiredRate !== 1
        ? params.currentDesiredRate
        : params.fallbackRate > 0
          ? params.fallbackRate
          : 1;
    return {
      startTime: params.startTime,
      playing: this.#desiredPlaying ?? params.fallbackPlaying,
      rate,
      qualityMode: this.#qualityMode,
      manualHeight: this.#manualHeight,
      maxAutoHeight: this.#qualityMode === "auto" ? this.#maxAutoHeight : null,
    };
  }
}
