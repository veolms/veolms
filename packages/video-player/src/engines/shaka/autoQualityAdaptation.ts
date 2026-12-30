/** Cooldown after an adaptation action (step-down or codec switch) before re-evaluating. */
export const ADAPTATION_COOLDOWN_MS = 5_000;
/** Grace period after start, seek, speed change, or load before sampling pressure. */
export const ADAPTATION_GRACE_MS = 2_000;
/** Samples come once a second: further apart, the video was not watched between them. */
const MAX_SAMPLE_GAP_MS = 2_500;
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
/**
 * Samples without pressure (two minutes of watching) before a lowered limit
 * goes up one step; doubled each time a raise did not hold that long.
 */
export const STEP_UP_CLEAN_TICKS = 120;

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
      /** The limit went up to `toHeight`; gone when that is the tallest. */
      type: "step-up";
      toHeight: number;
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

/** A stretch of the video, in seconds of it. */
interface PlayedSpan {
  from: number;
  to: number;
}

function playsWithin(
  span: PlayedSpan | null,
  sample: AdaptationSample,
): boolean {
  return (
    span !== null &&
    sample.currentTime >= span.from &&
    sample.currentTime < span.to
  );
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

const KEPT_LIMIT_KEY = "veolms.autoQualityLimit";

export interface KeptAutoLimit {
  codec: string;
  height: number;
  /** The speed it was lowered at. */
  rate: number;
}

/**
 * Keeps Auto's lowered limit for this browser session, so the next lesson
 * and a reloaded page do not strain the computer down to it again. For one
 * codec: what is too much in AV1 may play well in H.264. Null forgets it.
 */
export function keepAutoLimit(limit: KeptAutoLimit | null): void {
  try {
    if (limit === null) globalThis.sessionStorage?.removeItem(KEPT_LIMIT_KEY);
    else {
      globalThis.sessionStorage?.setItem(KEPT_LIMIT_KEY, JSON.stringify(limit));
    }
  } catch {
    // Storage is blocked or full: kept for this lesson only.
  }
}

/** The limit kept in this browser session, if any. */
export function keptAutoLimit(): KeptAutoLimit | null {
  try {
    const kept = JSON.parse(
      globalThis.sessionStorage?.getItem(KEPT_LIMIT_KEY) ?? "null",
    ) as Partial<KeptAutoLimit> | null;
    return typeof kept?.codec === "string" &&
      typeof kept.height === "number" &&
      kept.height > 0 &&
      typeof kept.rate === "number" &&
      kept.rate > 0
      ? { codec: kept.codec, height: kept.height, rate: kept.rate }
      : null;
  } catch {
    return null;
  }
}

/**
 * The limit to hold Auto to when the picture strains: the one it already
 * has while a taller picture is still there, else the next lower height.
 * Null at the lowest.
 */
export function nextAutoLimit(
  availableHeights: readonly number[],
  currentHeight: number | null,
  limit: number | null,
): number | null {
  if (limit !== null && currentHeight !== null && currentHeight > limit) {
    return limit;
  }
  return nextLowerAutoHeight(availableHeights, currentHeight, limit);
}

/**
 * Tracks sustained decode/playback pressure once per second to coordinate:
 * 1) Auto quality step-downs (`abr.restrictions.maxHeight`) and the step
 *    back up after clean minutes,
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
  #lastPressuredAt = 0;
  /** Waits for the first frames and raises the limit again (see `reset`). */
  #recovers = true;
  #framesShown = false;
  #cleanTicks = 0;
  #cleanTicksNeeded = STEP_UP_CLEAN_TICKS;
  #cleanRate = 0;
  /** Samples since the last raise was seen; null once that raise was judged. */
  #ticksSinceRaise: number | null = null;
  /**
   * Where the picture loaded before the last raise still plays (seconds of
   * video): the taller one follows it, minutes later on a good line.
   */
  #raiseUnseen: PlayedSpan | null = null;
  /** Where the picture a step down gave up still plays (see `holdReadings`). */
  #hold: PlayedSpan | null = null;

  readonly #onCapChange: (height: number | null) => void;

  /** `onCapChange`: told of every limit set here, not of a new lesson. */
  constructor(onCapChange: (height: number | null) => void = () => {}) {
    this.#onCapChange = onCapChange;
  }

  #setCap(height: number | null): void {
    this.#adaptationCapHeight = height;
    this.#onCapChange(height);
  }

  /**
   * Starts a lesson at a limit kept from before: at the tallest of its own
   * heights the limit allows (between two of them, the picture would always
   * be under the limit, and the limit would never go up again).
   */
  restoreCap(limit: number, heights: readonly number[]): void {
    const allowed = heights.filter((height) => height <= limit);
    const cap = allowed.length ? Math.max(...allowed) : Math.min(...heights);
    this.#adaptationCapHeight = heights.some((height) => height > cap)
      ? cap
      : null;
  }

  get adaptationCapHeight(): number | null {
    return this.#adaptationCapHeight;
  }

  get hasSteppedDown(): boolean {
    return this.#stepDownCount > 0;
  }

  get lastPressuredAt(): number {
    return this.#lastPressuredAt;
  }

  /**
   * A new lesson. `recovers: false` is the lesson's switch turned off
   * (`stepDownReachesScreen`): readings start with the lesson and a lowered
   * limit stays, as before.
   */
  reset(now = 0, recovers = true): void {
    this.#previous = null;
    this.#window = [];
    this.#consecutiveSevere = 0;
    this.#graceUntil = now + ADAPTATION_GRACE_MS;
    this.#cooldownUntil = Number.NEGATIVE_INFINITY;
    // Clean seconds under a limit count on in the next lesson: with lessons
    // of a minute the limit, kept for the session, would never go up.
    if (this.#adaptationCapHeight === null) {
      this.#cleanTicks = 0;
      this.#cleanRate = 0;
    }
    this.#adaptationCapHeight = null;
    this.#stepDownCount = 0;
    this.#codecFallbackTried = false;
    this.#lastPressuredAt = 0;
    this.#recovers = recovers;
    this.#framesShown = !recovers;
    this.#cleanTicksNeeded = STEP_UP_CLEAN_TICKS;
    this.#ticksSinceRaise = null;
    this.#raiseUnseen = null;
    this.#hold = null;
  }

  /** Resets transient window after seek, play, speed change, or manual re-enable. */
  notePlaybackTransition(
    now: number,
    options: { clearCap?: boolean } = {},
  ): void {
    this.#previous = null;
    this.#window = [];
    this.#consecutiveSevere = 0;
    this.#graceUntil = now + ADAPTATION_GRACE_MS;
    if (options.clearCap) {
      this.#hold = null;
      this.#setCap(null);
      this.#stepDownCount = 0;
    }
  }

  markCodecFallbackApplied(now: number, resetHeightCap = true): void {
    this.#codecFallbackTried = true;
    this.#hold = null;
    this.#previous = null;
    this.#window = [];
    this.#consecutiveSevere = 0;
    this.#cooldownUntil = now + ADAPTATION_COOLDOWN_MS;
    this.#graceUntil = now + ADAPTATION_GRACE_MS;
    if (resetHeightCap) {
      this.#setCap(null);
      this.#stepDownCount = 0;
    }
  }

  /**
   * Records a resolution step-down initiated outside `evaluateTick`
   * (such as a decoder freeze or strain-detector fallback).
   */
  recordStepDownCap(height: number, now: number): void {
    this.#lowerCap(height, now);
    this.#previous = null;
    this.#graceUntil = now + ADAPTATION_GRACE_MS;
  }

  #lowerCap(height: number, now: number): void {
    // A raise that did not hold as long as it was waited for: the next one
    // waits twice as long, so the limit does not go up and down all lesson.
    if (
      this.#ticksSinceRaise !== null &&
      this.#ticksSinceRaise < this.#cleanTicksNeeded
    ) {
      this.#cleanTicksNeeded *= 2;
    }
    this.#ticksSinceRaise = null;
    this.#raiseUnseen = null;
    this.#hold = null;
    this.#cleanTicks = 0;
    this.#setCap(height);
    this.#stepDownCount += 1;
    this.#cooldownUntil = now + ADAPTATION_COOLDOWN_MS;
    this.#window = [];
    this.#consecutiveSevere = 0;
  }

  /**
   * No readings while the playhead is between `from` and `to` (seconds of
   * video): a step down cut the buffer at `to`, or could not cut it, and
   * what plays up to it is still the picture given up. By the playhead, so a pause does not use it
   * up and a seek away ends it.
   */
  holdReadings(from: number, to: number): void {
    this.#hold = { from, to };
  }

  /** What `holdReadings` waited for is no longer loaded. */
  endHold(): void {
    this.#hold = null;
  }

  /**
   * Whether the lesson's picture has still to start. Loaded and asked to
   * play, with the decoder starting or the key on its way, the still
   * playhead read as a picture that cannot keep up.
   */
  #awaitsFirstFrames(sample: AdaptationSample): boolean {
    if (this.#framesShown) return false;
    if (!sample.playing || !sample.visible) return true;
    // Where frames cannot be counted, the element saying it has them stands in.
    this.#framesShown =
      sample.totalVideoFrames === null
        ? sample.readyState >= HAVE_FUTURE_DATA
        : sample.totalVideoFrames > (sample.droppedVideoFrames ?? 0);
    return !this.#framesShown;
  }

  /** One step up for a lowered limit after enough clean samples in a row. */
  #raiseCapWhenClean(sample: AdaptationSample): AdaptationAction {
    const cap = this.#adaptationCapHeight;
    if (
      !this.#recovers ||
      cap === null ||
      !sample.autoQuality ||
      this.#cleanTicks < this.#cleanTicksNeeded
    ) {
      return { type: "none" };
    }
    const taller = sample.availableHeights.filter((height) => height > cap);
    this.#cleanTicks = 0;
    if (!taller.length) {
      this.#setCap(null);
      return { type: "none" };
    }
    const toHeight = Math.min(...taller);
    this.#setCap(toHeight < Math.max(...taller) ? toHeight : null);
    this.#ticksSinceRaise = 0;
    this.#raiseUnseen = {
      from: sample.currentTime,
      to: sample.currentTime + sample.bufferedAhead,
    };
    return { type: "step-up", toHeight };
  }

  /**
   * Whether `PlaybackStrainNotice` should still wait because Auto adaptation
   * or AV1->H.264 fallback can still run or just ran within cooldown.
   * `currentHeight`: the taller of the picture on screen and the one fetched.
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
    // The picture stepped down to is not on screen yet.
    if (this.#hold !== null) return true;
    if (
      params.autoQuality &&
      nextAutoLimit(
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
    if (!playsWithin(this.#hold, sample)) this.#hold = null;
    const held = this.#awaitsFirstFrames(sample) || this.#hold !== null;
    if (
      !sample.playing ||
      !sample.visible ||
      held ||
      sample.now < this.#graceUntil ||
      sample.now < this.#cooldownUntil
    ) {
      this.#previous =
        sample.playing && sample.visible && !held ? sample : null;
      this.#consecutiveSevere = 0;
      return { type: "none" };
    }

    // No samples come while the video is paused or the computer sleeps. Compared
    // with the one before that, the clock would seem to have stood still.
    if (this.#previous && sample.now - this.#previous.now > MAX_SAMPLE_GAP_MS) {
      this.#previous = null;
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

    // Clean seconds at a lower speed say nothing about this one.
    if (sample.playbackRate > this.#cleanRate) this.#cleanTicks = 0;
    this.#cleanRate = sample.playbackRate;
    // Until the raised picture plays, clean seconds are the lower one's.
    if (!playsWithin(this.#raiseUnseen, sample)) this.#raiseUnseen = null;
    const raiseSeen = this.#raiseUnseen === null;
    if (this.#ticksSinceRaise !== null && raiseSeen) this.#ticksSinceRaise += 1;
    // Nor do they count while the line holds the picture under the limit.
    const underLimit =
      this.#adaptationCapHeight !== null &&
      sample.currentHeight !== null &&
      sample.currentHeight < this.#adaptationCapHeight;
    if (assessment.pressured) {
      this.#lastPressuredAt = sample.now;
      this.#consecutiveSevere = assessment.severe
        ? this.#consecutiveSevere + 1
        : 0;
      this.#cleanTicks = 0;
    } else {
      this.#consecutiveSevere = 0;
      if (raiseSeen && !underLimit) this.#cleanTicks += 1;
    }

    const pressuredCount = this.#window.filter(
      (entry) => entry.pressured,
    ).length;
    const sustained =
      pressuredCount >= PRESSURE_TICKS_REQUIRED ||
      this.#consecutiveSevere >= SEVERE_TICKS_REQUIRED;
    if (!sustained) return this.#raiseCapWhenClean(sample);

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
      const nextHeight = nextAutoLimit(
        sample.availableHeights,
        sample.currentHeight,
        this.#adaptationCapHeight,
      );
      if (nextHeight !== null) {
        this.#lowerCap(nextHeight, sample.now);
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

    // Nothing left to lower: the strain notice is for real stops only (see
    // `PlaybackStrainDetector`); drops and lag alone are no reason to stop the learner.
    return { type: "none" };
  }
}
