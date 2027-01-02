import { networkFailureHttpStatus, type VideoEngineError } from "./errors";

/** What the engine knows of the video it plays, for the health report. */
export interface EngineHealth {
  videoCodec: string | null;
  streamFormat: "dash" | "hls" | "file" | null;
  /** The lesson is encrypted. */
  encrypted: boolean;
  /** The browser holds its keys (the element has MediaKeys). */
  browserKeys: boolean;
  droppedFrames: number | null;
  totalFrames: number | null;
  /** How far the picture was behind the sound at most. */
  maxLagMs: number | null;
  estimateKbps: number | null;
  /** On `performance.now()`'s clock, since the video was loaded. */
  canPlayAt: number | null;
  firstPictureAt: number | null;
  /** From asking for the key to its answer. */
  keyMs: number | null;
}

export type PlaybackWaitingStep =
  "start_answer" | "key" | "playlist" | "first_pieces" | "decoder";

export interface PlaybackRecoveryStep {
  kind: "codec_switch" | "reload" | "step_down" | "stream_retry";
  from?: string;
  to?: string;
  atSeconds?: number;
}

export interface PlaybackConnect {
  ms?: number;
  reused?: boolean;
}

/** One playback's health, in the words the analytics server takes. */
export interface PlaybackHealthReport {
  appBuild?: string;
  videoCodec?: string;
  firstCodec?: string;
  streamFormat?: "dash" | "hls" | "file";
  decryptPath?: "none" | "browser" | "script";
  clickToFrameMs?: number;
  startAnswerMs?: number;
  canPlayMs?: number;
  keyMs?: number;
  maxLagMs?: number;
  loaderMs?: number;
  droppedFrames?: number;
  totalFrames?: number;
  topSpeed?: number;
  strainNotices?: number;
  recoverySteps?: PlaybackRecoveryStep[];
  connection?: {
    type?: string;
    downlinkMbps?: number;
    rttMs?: number;
    estimateKbps?: number;
  };
  preloadUsed?: boolean;
  leftBeforeStart?: boolean;
  keyOutcome?: "answered" | "refused" | "timed_out";
  waitingStep?: PlaybackWaitingStep;
  connects?: {
    startAnswer?: PlaybackConnect;
    playlist?: PlaybackConnect;
    firstPiece?: PlaybackConnect;
  };
}

const MAX_MS = 600_000;
const MAX_LONG_MS = 86_400_000;
const MAX_FRAMES = 100_000_000;
const MAX_STEPS = 20;

const PLAYLIST = /\.(?:mpd|m3u8)(?:[?#]|$)/iu;
const PIECE = /\.(?:m4s|ts|mp4)(?:[?#]|$)/iu;

/** What is read of a request the page made (`PerformanceResourceTiming`). */
export type RequestTiming = Pick<
  PerformanceResourceTiming,
  | "name"
  | "startTime"
  | "responseEnd"
  | "requestStart"
  | "connectStart"
  | "connectEnd"
  | "transferSize"
>;

export interface PlaybackMark {
  name: string;
  startTime: number;
  detail?: unknown;
}

/** A whole number from 0 to `max`; left out when it cannot be right. */
export function wholeNumber(
  value: number | null | undefined,
  max: number,
): number | undefined {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return undefined;
  }
  const whole = Math.round(value);
  return whole < 0 ? undefined : Math.min(whole, max);
}

const text = (value: unknown, max: number) =>
  typeof value === "string" && value ? value.slice(0, max) : undefined;
const height = (value: unknown) =>
  typeof value === "number" && value > 0 ? `${value}p` : undefined;

/** The object without the entries that have no value. */
function told<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as T;
}

/**
 * How a request got its connection. Another address's times are zero unless
 * it allows them to be read, and an answer out of the browser's cache used
 * none: nothing is told then.
 */
export function connectOf(
  request: RequestTiming | undefined,
): PlaybackConnect | undefined {
  if (!request || !request.requestStart || !request.transferSize) {
    return undefined;
  }
  const ms = request.connectEnd - request.connectStart;
  return ms > 0
    ? { ms: wholeNumber(ms, MAX_MS), reused: false }
    : { reused: true };
}

/** The player's own marks that say it repaired something, in a few words. */
export function recoveryStepOf(
  mark: PlaybackMark,
): PlaybackRecoveryStep | null {
  const detail = (mark.detail ?? {}) as Record<string, unknown>;
  const at = [detail.segmentStart, detail.startTime, detail.at].find(
    (value) => typeof value === "number",
  ) as number | undefined;
  const step = (
    kind: PlaybackRecoveryStep["kind"],
    from?: string,
    to?: string,
  ): PlaybackRecoveryStep =>
    told({
      kind,
      from,
      to,
      atSeconds: at === undefined ? undefined : Math.round(at * 10) / 10,
    });
  switch (mark.name) {
    case "veo:codec-switch-smooth":
      return step("codec_switch", text(detail.from, 32), text(detail.to, 32));
    case "veo:auto-quality-step-down":
      return step(
        "step_down",
        height(detail.fromHeight),
        height(detail.toHeight),
      );
    case "veo:media-recovery":
    case "veo:interruption-reload":
      return step("reload");
    case "veo:sound-recovery":
      return detail.step === "reload" ? step("reload") : null;
    case "veo:decode-recovery":
      if (detail.step === "codec-h264") {
        return step("codec_switch", text(detail.codec, 32), "avc1");
      }
      return detail.step === "step-down"
        ? step("step_down", height(detail.height), height(detail.toHeight))
        : detail.step === "repeat-reload"
          ? step("reload")
          : null;
    default:
      return null;
  }
}

/** How the key's request ended, by the error that ended the start. */
export function keyOutcomeOf(
  error: VideoEngineError,
): "refused" | "timed_out" | null {
  // Shaka's LICENSE_REQUEST_FAILED, with the failed request's error in it.
  if (error.code !== "SHAKA_6007") return null;
  const status = networkFailureHttpStatus(error);
  if (status !== null) return status >= 400 && status < 500 ? "refused" : null;
  const inner = error.details[0] as { code?: unknown } | undefined;
  return inner?.code === 1003 ? "timed_out" : null;
}

/** What a video that has not started is waiting for. */
export function waitingStepOf(reading: {
  awaitingKey: boolean;
  /** The engine has taken the video in: its playlist is read. */
  loaded: boolean;
  /** The playlist came with the start answer, or was answered. */
  playlistHere: boolean;
  bufferedAhead: number;
}): PlaybackWaitingStep {
  if (reading.awaitingKey) return "key";
  if (reading.bufferedAhead > 0) return "decoder";
  return reading.loaded || reading.playlistHere ? "first_pieces" : "playlist";
}

/** Prepared ahead, and not dropped again because it did not fit. */
function preloadUsed(marks: readonly PlaybackMark[]): boolean {
  let used = false;
  for (const { name } of marks) {
    // Readied in an element of its own: only its place can still be wrong.
    if (name === "veo:standby-switched") return true;
    if (name.startsWith("veo:preload-adopted")) used = true;
    else if (/^veo:preload-(?:.+-mismatch|attach-failed)$/u.test(name)) {
      used = false;
    }
  }
  return used;
}

export interface PlaybackHealthInput {
  appBuild: string | null;
  engine: EngineHealth | null;
  firstCodec: string | null;
  /** When the video was loaded; times are on `performance.now()`'s clock. */
  loadStartedAt: number;
  /** When the learner asked for the lesson, where that is known. */
  askedAt: number | null;
  /** How long the loader was up after the first picture. */
  loaderMs: number | null;
  topSpeed: number;
  strainNotices: number;
  streamRetries: readonly { code: string; atSeconds: number | null }[];
  keyOutcome: "refused" | "timed_out" | null;
  waitingStep: PlaybackWaitingStep | null;
  leftBeforeStart: boolean;
  /** The player's marks since the last playback ended. */
  marks: readonly PlaybackMark[];
  requests: readonly RequestTiming[];
  /** The request that answered this lesson's start, where it is known. */
  startAnswer: RequestTiming | undefined;
  connection:
    { effectiveType?: string; downlink?: number; rtt?: number } | undefined;
}

/** Puts one playback's health together. What is not known is left out. */
export function buildPlaybackHealth(
  input: PlaybackHealthInput,
): PlaybackHealthReport {
  const { engine, loadStartedAt, startAnswer } = input;
  const since = (at: number | null | undefined, from: number | null) =>
    at == null || from === null ? undefined : wholeNumber(at - from, MAX_MS);
  const ownRequests = input.requests.filter(
    (request) => request.startTime >= loadStartedAt,
  );
  const marks = input.marks.filter((mark) => mark.startTime >= loadStartedAt);
  const steps = [
    ...marks.map(recoveryStepOf).filter((step) => step !== null),
    ...input.streamRetries.map(({ code, atSeconds }) =>
      told<PlaybackRecoveryStep>({
        kind: "stream_retry",
        from: text(code, 32),
        atSeconds:
          atSeconds === null ? undefined : Math.round(atSeconds * 10) / 10,
      }),
    ),
  ].slice(0, MAX_STEPS);
  const connects = told({
    startAnswer: connectOf(startAnswer),
    playlist: connectOf(ownRequests.find(({ name }) => PLAYLIST.test(name))),
    firstPiece: connectOf(ownRequests.find(({ name }) => PIECE.test(name))),
  });
  const connection = told({
    type: text(input.connection?.effectiveType, 16),
    downlinkMbps: input.connection?.downlink,
    rttMs: wholeNumber(input.connection?.rtt, MAX_MS),
    estimateKbps: engine?.estimateKbps ?? undefined,
  });
  return told<PlaybackHealthReport>({
    appBuild: text(input.appBuild, 64),
    videoCodec: text(engine?.videoCodec, 64),
    firstCodec: text(input.firstCodec, 64),
    streamFormat: engine?.streamFormat ?? undefined,
    decryptPath: !engine
      ? undefined
      : engine.browserKeys
        ? "browser"
        : !engine.encrypted
          ? "none"
          : // Without keys in the element an encrypted video that plays is
            // decrypted by script; one that never played tells nothing.
            engine.firstPictureAt !== null
            ? "script"
            : undefined,
    clickToFrameMs: since(engine?.firstPictureAt, input.askedAt),
    startAnswerMs: startAnswer
      ? since(startAnswer.responseEnd, startAnswer.startTime)
      : undefined,
    canPlayMs: since(engine?.canPlayAt, loadStartedAt),
    keyMs: wholeNumber(engine?.keyMs, MAX_MS),
    maxLagMs: wholeNumber(engine?.maxLagMs, MAX_MS),
    loaderMs: wholeNumber(input.loaderMs, MAX_LONG_MS),
    droppedFrames: wholeNumber(engine?.droppedFrames, MAX_FRAMES),
    totalFrames: wholeNumber(engine?.totalFrames, MAX_FRAMES),
    topSpeed: Math.min(16, Math.max(0.1, input.topSpeed)),
    strainNotices: Math.min(1_000, input.strainNotices),
    recoverySteps: steps.length > 0 ? steps : undefined,
    connection: Object.keys(connection).length > 0 ? connection : undefined,
    preloadUsed: preloadUsed(input.marks),
    leftBeforeStart: input.leftBeforeStart || undefined,
    keyOutcome:
      input.keyOutcome ??
      (engine?.keyMs !== null && engine?.keyMs !== undefined
        ? "answered"
        : undefined),
    waitingStep: input.waitingStep ?? undefined,
    connects: Object.keys(connects).length > 0 ? connects : undefined,
  });
}
