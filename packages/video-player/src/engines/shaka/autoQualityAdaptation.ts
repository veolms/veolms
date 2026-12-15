/** Cooldown after an adaptation action (step-down or codec switch) before re-evaluating. */
export const ADAPTATION_COOLDOWN_MS = 5_000;
/** Grace period after start, seek, speed change, or load before sampling pressure. */
export const ADAPTATION_GRACE_MS = 2_000;
/** Number of recent 1s samples examined for sustained pressure. */
export const PRESSURE_WINDOW_SIZE = 6;
/** Pressured samples needed in the rolling window to trigger adaptation. */
export const PRESSURE_TICKS_REQUIRED = 3;
/** Consecutive severe samples needed to adapt faster under acute lag/underflow. */
export const SEVERE_TICKS_REQUIRED = 2;
/** Sustained A/V lag threshold (media clock ahead of presented video frame). */
export const AV_LAG_DRIFT_SECONDS = 0.25;
/** Maximum effective target FPS below which 60Hz display drops are unexpected. */
const DISPLAY_REFRESH_SAFE_FPS = 58;
const HAVE_FUTURE_DATA = 3;

export interface AdaptationSample {
  now: number;
  playing: boolean;
  visible: boolean;
  currentTime: number;
  playbackRate: number;
  bufferedAhead: number;
  readyState: number;
  bufferingHold: boolean;
  totalVideoFrames: number | null;
  droppedVideoFrames: number | null;
  sourceFps: number | null;
  /** Positive when audio/media clock is ahead of last presented video frame (`media.currentTime - frameMeta.mediaTime`). */
  videoLagSeconds: number | null;
  currentHeight: number | null;
  availableHeights: readonly number[];
  autoQuality: boolean;
  isAv1Active: boolean;
  canSwitchToH264: boolean;
  /** The device decodes AV1 in software (not `powerEfficient`). */
  av1Software?: boolean;
}

export type AdaptationAction =
  | { type: "none" }
  | {
      type: "step-down";
      toHeight: number;
      reason: string;
    }
  | {
      type: "switch-codec-h264";
      reason: string;
    }
  | {
      type: "exhausted-strain";
      cause: "device" | "loading";
    };

export interface SamplePressureAssessment {
  pressured: boolean;
  severe: boolean;
  reason: string;
  dropRatio: number;
  presentedFps: number | null;
  velocityRatio: number;
}

/**
 * Classifies one watchdog sample without assuming dropped-frame percentage
 * alone indicates decode strain (high-FPS playback over a 60Hz display drops
 * presentation frames even when decoding and A/V sync are healthy).
 */
export function assessSamplePressure(
  current: AdaptationSample,
  previous: AdaptationSample | null,
): SamplePressureAssessment {
  if (!previous) {
    return {
      pressured: false,
      severe: false,
      reason: "initial",
      dropRatio: 0,
      presentedFps: null,
      velocityRatio: 1,
    };
  }

  const dtWallSec = (current.now - previous.now) / 1000;
  const dtMediaSec = current.currentTime - previous.currentTime;
  const sourceFps =
    current.sourceFps && current.sourceFps > 0 ? current.sourceFps : 30;
  const targetFps = sourceFps * Math.max(0.25, current.playbackRate);
  const displayCapLikely = targetFps > DISPLAY_REFRESH_SAFE_FPS;

  let dropRatio = 0;
  let deltaDropped = 0;
  let presentedFps: number | null = null;
  if (
    current.totalVideoFrames !== null &&
    previous.totalVideoFrames !== null &&
    current.droppedVideoFrames !== null &&
    previous.droppedVideoFrames !== null &&
    current.totalVideoFrames >= previous.totalVideoFrames &&
    current.droppedVideoFrames >= previous.droppedVideoFrames
  ) {
    const deltaTotal = current.totalVideoFrames - previous.totalVideoFrames;
    deltaDropped = current.droppedVideoFrames - previous.droppedVideoFrames;
    if (deltaTotal >= 5) {
      dropRatio = deltaDropped / deltaTotal;
    }
    if (dtWallSec >= 0.25) {
      presentedFps = Math.max(0, (deltaTotal - deltaDropped) / dtWallSec);
    }
  }

  const velocityRatio =
    dtWallSec >= 0.25 && current.playbackRate > 0
      ? dtMediaSec / (dtWallSec * current.playbackRate)
      : 1;

  const driftPressure =
    current.videoLagSeconds !== null &&
    current.videoLagSeconds >= AV_LAG_DRIFT_SECONDS;
  const underflowPressure =
    (current.bufferingHold || current.readyState < HAVE_FUTURE_DATA) &&
    current.bufferedAhead >= 1.0;
  const velocityPressure =
    dtWallSec >= 0.5 && velocityRatio < 0.78 && current.bufferedAhead >= 1.5;

  // At <=58 effective FPS, a 60Hz display is not the bottleneck, so >=12%
  // dropped frames directly signals decode pressure. Above 58 effective FPS,
  // drops alone can come from display refresh limits; require collapsed
  // presented FPS (<24fps) or corroborating drift/underflow/velocity lag.
  const frameDropPressure = !displayCapLikely
    ? dropRatio >= 0.12 && deltaDropped >= 3
    : (dropRatio >= 0.35 &&
        presentedFps !== null &&
        presentedFps < 24 &&
        current.bufferedAhead >= 1.0) ||
      (dropRatio >= 0.2 &&
        (driftPressure || underflowPressure || velocityPressure));

  const reasons: string[] = [];
  if (driftPressure) reasons.push("av-lag");
  if (underflowPressure) reasons.push("underflow");
  if (velocityPressure) reasons.push("velocity-lag");
  if (frameDropPressure) reasons.push("frame-drops");

  const pressured = reasons.length > 0 && current.bufferedAhead >= 1.0;
  const severe =
    pressured &&
    (driftPressure ||
      (underflowPressure && velocityPressure) ||
      (dropRatio >= 0.45 &&
        (!displayCapLikely || (presentedFps !== null && presentedFps < 20))));

  return {
    pressured,
    severe,
    reason: reasons.join("+") || "healthy",
    dropRatio,
    presentedFps,
    velocityRatio,
  };
}

/** Picks the next lower height below `currentCap`, or null if already at bottom. */
export function nextLowerAutoHeight(
  availableHeights: readonly number[],
  currentHeight: number | null,
  activeCapHeight: number | null,
): number | null {
  const uniqueDescending = [
    ...new Set(availableHeights.filter((h) => Number.isFinite(h) && h > 0)),
  ].sort((a, b) => b - a);
  if (uniqueDescending.length < 2) return null;

  const ceiling =
    activeCapHeight !== null && currentHeight !== null
      ? Math.min(activeCapHeight, currentHeight)
      : (activeCapHeight ?? currentHeight ?? uniqueDescending[0]!);

  return uniqueDescending.find((h) => h < ceiling) ?? null;
}

/**
 * Tracks sustained decode/playback pressure once per second to coordinate:
 * 1) Auto quality step-downs (`abr.restrictions.maxHeight`),
 * 2) AV1 -> H.264 codec fallback (only when AV1 pressure persists),
 * 3) Gating `PlaybackStrainNotice` until adaptations fail or exhaust.
 */
export class AutoQualityPressureController {
  #previous: AdaptationSample | null = null;
  #window: { pressured: boolean; severe: boolean; reason: string }[] = [];
  #consecutiveSevere = 0;
  #graceUntil = Number.NEGATIVE_INFINITY;
  #cooldownUntil = Number.NEGATIVE_INFINITY;
  #adaptationCapHeight: number | null = null;
  #stepDownCount = 0;
  #codecFallbackTried = false;
  #exhaustedNoticeEmitted = false;
  #lastPressuredAt = 0;

  get adaptationCapHeight(): number | null {
    return this.#adaptationCapHeight;
  }

  get hasSteppedDown(): boolean {
    return this.#stepDownCount > 0;
  }

  get lastPressuredAt(): number {
    return this.#lastPressuredAt;
  }

  reset(now = 0): void {
    this.#previous = null;
    this.#window = [];
    this.#consecutiveSevere = 0;
    this.#graceUntil = now + ADAPTATION_GRACE_MS;
    this.#cooldownUntil = Number.NEGATIVE_INFINITY;
    this.#adaptationCapHeight = null;
    this.#stepDownCount = 0;
    this.#codecFallbackTried = false;
    this.#exhaustedNoticeEmitted = false;
    this.#lastPressuredAt = 0;
  }

  /** Resets transient window after seek, speed change, or manual re-enable. */
  notePlaybackTransition(
    now: number,
    options: { clearCap?: boolean } = {},
  ): void {
    this.#previous = null;
    this.#window = [];
    this.#consecutiveSevere = 0;
    this.#graceUntil = now + ADAPTATION_GRACE_MS;
    this.#exhaustedNoticeEmitted = false;
    if (options.clearCap) {
      this.#adaptationCapHeight = null;
      this.#stepDownCount = 0;
    }
  }

  markCodecFallbackApplied(now: number, resetHeightCap = true): void {
    this.#codecFallbackTried = true;
    this.#previous = null;
    this.#window = [];
    this.#consecutiveSevere = 0;
    this.#cooldownUntil = now + ADAPTATION_COOLDOWN_MS;
    this.#graceUntil = now + ADAPTATION_GRACE_MS;
    if (resetHeightCap) {
      this.#adaptationCapHeight = null;
      this.#stepDownCount = 0;
    }
  }

  /**
   * Records a resolution step-down initiated outside `evaluateTick`
   * (such as a decoder freeze or strain-detector fallback).
   */
  recordStepDownCap(height: number, now: number): void {
    this.#adaptationCapHeight = height;
    this.#stepDownCount += 1;
    this.#previous = null;
    this.#window = [];
    this.#consecutiveSevere = 0;
    this.#cooldownUntil = now + ADAPTATION_COOLDOWN_MS;
    this.#graceUntil = now + ADAPTATION_GRACE_MS;
  }

  /**
   * Whether `PlaybackStrainNotice` should still wait because Auto adaptation
   * or AV1->H.264 fallback can still run or just ran within cooldown.
   */
  shouldSuppressStrainNotice(params: {
    now: number;
    autoQuality: boolean;
    currentHeight: number | null;
    availableHeights: readonly number[];
    isAv1Active: boolean;
    canSwitchToH264: boolean;
  }): boolean {
    if (params.now < this.#cooldownUntil) return true;
    if (
      params.autoQuality &&
      nextLowerAutoHeight(
        params.availableHeights,
        params.currentHeight,
        this.#adaptationCapHeight,
      ) !== null
    ) {
      return true;
    }
    if (
      params.isAv1Active &&
      params.canSwitchToH264 &&
      !this.#codecFallbackTried
    ) {
      return true;
    }
    return false;
  }

  evaluateTick(sample: AdaptationSample): AdaptationAction {
    if (
      !sample.playing ||
      !sample.visible ||
      sample.now < this.#graceUntil ||
      sample.now < this.#cooldownUntil
    ) {
      this.#previous = sample.playing && sample.visible ? sample : null;
      this.#consecutiveSevere = 0;
      return { type: "none" };
    }

    const assessment = assessSamplePressure(sample, this.#previous);
    this.#previous = sample;

    this.#window.push({
      pressured: assessment.pressured,
      severe: assessment.severe,
      reason: assessment.reason,
    });
    if (this.#window.length > PRESSURE_WINDOW_SIZE) {
      this.#window.shift();
    }

    if (assessment.pressured) {
      this.#lastPressuredAt = sample.now;
      this.#consecutiveSevere = assessment.severe
        ? this.#consecutiveSevere + 1
        : 0;
    } else {
      this.#consecutiveSevere = 0;
    }

    const pressuredCount = this.#window.filter(
      (entry) => entry.pressured,
    ).length;
    const sustained =
      pressuredCount >= PRESSURE_TICKS_REQUIRED ||
      this.#consecutiveSevere >= SEVERE_TICKS_REQUIRED;
    if (!sustained) {
      return { type: "none" };
    }

    const primaryReason =
      this.#window.findLast((entry) => entry.pressured)?.reason ?? "pressure";

    const canFallBackToH264 =
      sample.isAv1Active && sample.canSwitchToH264 && !this.#codecFallbackTried;

    // 1. Software AV1 costs several times H.264's decoding: H.264 keeps the
    // height where AV1 would have to give it up (15 Dec 2026, 2 cores: AV1
    // 1080p lagged at 1x, H.264 1080p30 played 2x in sync).
    if (canFallBackToH264 && sample.av1Software) {
      this.markCodecFallbackApplied(sample.now, sample.autoQuality);
      return { type: "switch-codec-h264", reason: primaryReason };
    }

    // 2. Prefer resolution step-down when Auto is enabled and a lower tier exists.
    if (sample.autoQuality) {
      const nextHeight = nextLowerAutoHeight(
        sample.availableHeights,
        sample.currentHeight,
        this.#adaptationCapHeight,
      );
      if (nextHeight !== null) {
        this.#adaptationCapHeight = nextHeight;
        this.#stepDownCount += 1;
        this.#cooldownUntil = sample.now + ADAPTATION_COOLDOWN_MS;
        this.#window = [];
        this.#consecutiveSevere = 0;
        return {
          type: "step-down",
          toHeight: nextHeight,
          reason: primaryReason,
        };
      }
    }

    // 3. Fall back smoothly from AV1 to H.264 only when AV1 pressure persists
    // (after Auto reached bottom or in manual quality lock).
    if (canFallBackToH264) {
      this.markCodecFallbackApplied(sample.now, sample.autoQuality);
      return {
        type: "switch-codec-h264",
        reason: primaryReason,
      };
    }

    // 4. Exhausted all adaptation steps and codec fallbacks at elevated speed.
    if (sample.playbackRate > 1 && !this.#exhaustedNoticeEmitted) {
      this.#exhaustedNoticeEmitted = true;
      this.#window = [];
      this.#consecutiveSevere = 0;
      return {
        type: "exhausted-strain",
        cause: sample.bufferedAhead >= 1.5 ? "device" : "loading",
      };
    }

    return { type: "none" };
  }
}
