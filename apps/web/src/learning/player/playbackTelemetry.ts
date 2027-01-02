import {
  buildPlaybackHealth,
  decodeRecoveryOf,
  keyOutcomeOf,
  networkFailureHttpStatus,
  waitingStepOf,
  type EngineHealth,
  type PlaybackWaitingStep,
  type TrackBuffers,
  type VideoPlayerEvent,
} from "@veolms/video-player";
import type { PlaybackSummary } from "@veolms/web-core";
import { trackPlayback } from "../../lib/analytics-track";
import { appVersion } from "../../lib/appVersion";
import { lessonSwitchedAt } from "../../lib/scheduleWarmUp";
import { readDeviceTier } from "./deviceTier";
import { reportPlaybackIncident } from "./playbackIncidents";
import {
  getTokenRefreshStats,
  type TokenRefreshStats,
} from "./learningHlsConstants";
import { getSegmentCacheStats, type SegmentCacheStats } from "./segmentCache";

export interface PlaybackTelemetryContext {
  courseKey: string | null;
  lessonNumber: number | null;
}

/** The player's state, read when an incident is reported. */
export interface PlaybackTelemetryState {
  currentTime: number;
  duration: number;
  buffered: readonly { start: number; end: number }[];
  qualityHeight: number | null;
  tracks: TrackBuffers | null;
  playbackRate: number;
  awaitingKey: boolean;
  health: EngineHealth | null;
  /** How long this player's loader has been on screen, all added up. */
  loaderShownMs: number;
}

/** Play asked for this long with no picture: a stuck start. */
const STUCK_START_REPORT_MS = 10_000;
/** A rebuffer this long is an incident... */
const LONG_BUFFERING_MS = 8_000;
/** ...and one still going this long is reported before it ends. */
const ONGOING_BUFFERING_MS = 30_000;
/** An opened lesson that got no video to load for this long is reported. */
const NO_LOAD_MS = 10_000;
/** Retries in a row that make an outage worth reporting. */
const CONNECTION_LOST_ATTEMPTS = 2;
/** Incidents one playback reports at most. */
const MAX_INCIDENTS_PER_PLAYBACK = 20;
/** Kinds one playback reports only once. */
const ONCE: ReadonlySet<string> = new Set([
  "release_reload",
  "sound_output_failed",
  "sync",
]);

interface OpenPlayback {
  playbackId: string;
  mediaKey: string;
  /** Known at the load, or looked up again when the playback ends. */
  courseKey: string | null;
  lessonNumber: number | null;
  startedAt: number;
  loadStartedAt: number;
  /** When play was asked for; a video left ready and played later starts
   * its clock here, not at the load. */
  playRequestedAt: number | null;
  firstFrameAt: number | null;
  /** The video as it was loaded: the same again is a repair, not a leaving. */
  src: string;
  /** Its playlist came with the start answer. */
  playlistInline: boolean;
  loaded: boolean;
  /** When the learner asked for the lesson; null where it is not known. */
  askedAt: number | null;
  /** The player's marks from here on belong to this playback. */
  marksFrom: number;
  firstCodec: string | null;
  loaderShownAtFirstFrame: number | null;
  topSpeed: number;
  strainNotices: number;
  streamRetries: { code: string; atSeconds: number | null }[];
  keyOutcome: "refused" | "timed_out" | null;
  /** A seek is under way: waiting for its place is not a rebuffer. */
  seeking: boolean;
  ended: boolean;
  errorCode: string | undefined;
  errorHttpStatus: number | undefined;
  /** Errors the player got over by itself (see `recoveredErrors`). */
  recoveredErrors: number;
  /** Streaming retries the engine reported (see `streamingretry`). */
  streamingRetries: number;
  /** The token renewal counts when the load started. */
  tokenRefreshAtStart: TokenRefreshStats;
  bufferingSince: number | null;
  /** What each track had loaded as that began: by its end it is mended. */
  bufferingTracks: TrackBuffers | null;
  bufferingCount: number;
  bufferingMs: number;
  playing: boolean;
  lastMediaTime: number | null;
  watchedSeconds: number;
  currentHeight: number | null;
  secondsByHeight: Map<number, number>;
  /** The segment cache's counts when the load started. */
  segmentCacheAtStart: SegmentCacheStats;
}

/** What the segment cache did between two readings of its counts. */
function segmentCacheSince(
  start: SegmentCacheStats,
): PlaybackSummary["segmentCache"] {
  const now = getSegmentCacheStats();
  const delta = {
    hits: now.hits - start.hits,
    misses: now.misses - start.misses,
    bytesFromCache: now.bytesFromCache - start.bytesFromCache,
    bytesFromNetwork: now.bytesFromNetwork - start.bytesFromNetwork,
    skippedForReserve: now.skippedForReserve - start.skippedForReserve,
    lessonsEvicted: now.lessonsEvicted - start.lessonsEvicted,
  };
  return delta.hits || delta.misses || delta.bytesFromNetwork
    ? delta
    : undefined;
}

type Requests = PerformanceResourceTiming[];

function pageRequests(): Requests {
  return performance.getEntriesByType("resource") as Requests;
}

/** The newest answered request for this lesson's start, if it was one. */
function startAnswerOf(
  requests: Requests,
  courseKey: string,
  lessonNumber: number | null,
  before: number,
): PerformanceResourceTiming | undefined {
  if (lessonNumber === null) return undefined;
  const path = `/courses/${encodeURIComponent(courseKey)}/lessons/${lessonNumber}/playback-bootstrap`;
  return requests.findLast(
    (request) => request.name.includes(path) && request.responseEnd <= before,
  );
}

/** Whether the page being shown is the one the browser opened by address. */
function openedByAddress(): boolean {
  const [page] = performance.getEntriesByType("navigation");
  try {
    return !!page && new URL(page.name).pathname === location.pathname;
  } catch {
    return false;
  }
}

/**
 * The playback before, in whichever player of the page (the lesson's or the
 * mini one): when it was loaded, and whether it ran to its end.
 */
let previous: { at: number; ended: boolean } | null = null;

// The page was in the background: a start then takes as long as that.
let hiddenAt = -1;
if (typeof document !== "undefined") {
  if (document.hidden) hiddenAt = performance.now();
  document.addEventListener("visibilitychange", () => {
    hiddenAt = performance.now();
  });
}

/** How often the player is read, for what it can no longer tell at the end. */
const LOOK_EVERY_MS = 1_000;
/** A gap between two time updates larger than this is a seek, not play. */
const MAX_TIMEUPDATE_STEP_SECONDS = 2;
/**
 * Play asked for this long ago with no frame shown yet, when the playback
 * is given up on: reported as a failed start (`STUCK_START`).
 */
const STUCK_START_MS = 8_000;

/**
 * Turns the player's events into one {@link PlaybackSummary} per video
 * played, handed to the analytics sink when the video is unloaded, fails,
 * or the page is left. Startup is measured from the load starting to the
 * first frame; buffering counts only after that first frame, so a slow
 * start is not also a rebuffer. Nothing is kept once reported.
 */
export function createPlaybackTelemetry(
  getContext: () => PlaybackTelemetryContext,
  getState: () => PlaybackTelemetryState | null = () => null,
): {
  handle: (event: VideoPlayerEvent) => void;
  flush: () => void;
  /** The page is about to load itself again for a newer build. */
  releaseReload: () => void;
  /** Reports an opened lesson that gets no video to load; returns a stop. */
  watchNoLoad: (mediaKey: string) => () => void;
} {
  let open: OpenPlayback | null = null;
  // Incident bookkeeping for the open playback (see playbackIncidents.ts).
  let incidentsSent = 0;
  const sentOnce = new Set<string>();
  // The last reading of the player: once the next video loads, or this one
  // is taken away, the player no longer tells anything of this one.
  let lastLook: PlaybackTelemetryState | null = null;
  let lookTimer: number | undefined;
  let noLoadTold: string | null = null;
  let stuckStartTimer: number | undefined;
  let ongoingBufferingTimer: number | undefined;
  let outage: {
    since: number;
    attempts: number;
    code: string;
    httpStatus: number | null;
  } | null = null;

  const clearIncidentTimers = () => {
    window.clearTimeout(stuckStartTimer);
    window.clearTimeout(ongoingBufferingTimer);
    window.clearInterval(lookTimer);
    stuckStartTimer = undefined;
    ongoingBufferingTimer = undefined;
    lookTimer = undefined;
  };

  const readState = (): PlaybackTelemetryState | null => {
    try {
      return getState();
    } catch {
      return null;
    }
  };

  const look = () => {
    // At rest after its start nothing changes that is worth a look.
    if (open && open.firstFrameAt !== null && !open.playing) return;
    const state = readState();
    if (!state?.health) return;
    lastLook = state;
    if (open) open.topSpeed = Math.max(open.topSpeed, state.playbackRate);
  };

  /**
   * When the lesson being loaded was asked for: picked in the open player,
   * or the page opened at its address. Not known for one that came by
   * itself after the last, or from another page of the app.
   */
  const askedForAt = (lessonNumber: number | null): number | null => {
    const picked = lessonSwitchedAt(lessonNumber);
    if (previous) {
      return picked !== null && !previous.ended && picked >= previous.at
        ? picked
        : null;
    }
    return picked ?? (openedByAddress() ? 0 : null);
  };

  const waitingStep = (
    playback: OpenPlayback,
    state: PlaybackTelemetryState | null,
  ): PlaybackWaitingStep => {
    return waitingStepOf({
      awaitingKey: state?.awaitingKey ?? false,
      loaded: playback.loaded,
      playlistHere:
        playback.playlistInline ||
        pageRequests().some(
          ({ name, startTime }) =>
            startTime >= playback.loadStartedAt &&
            /\.(?:mpd|m3u8)(?:[?#]|$)/iu.test(name),
        ),
      bufferedAhead: (state?.buffered ?? []).reduce(
        (most, { start, end }) => Math.max(most, end - start),
        0,
      ),
    });
  };

  const readHealth = (
    playback: OpenPlayback,
    courseKey: string,
    leftBeforeStart: boolean,
  ): PlaybackSummary["health"] => {
    try {
      const state = lastLook;
      const requests = pageRequests();
      const engine = state?.health ?? null;
      return buildPlaybackHealth({
        appBuild: appVersion(),
        engine,
        firstCodec: playback.firstCodec,
        loadStartedAt: playback.loadStartedAt,
        askedAt: playback.askedAt,
        loaderMs:
          state && playback.loaderShownAtFirstFrame !== null
            ? state.loaderShownMs - playback.loaderShownAtFirstFrame
            : null,
        topSpeed: playback.topSpeed,
        strainNotices: playback.strainNotices,
        streamRetries: playback.streamRetries,
        keyOutcome: playback.keyOutcome,
        waitingStep:
          playback.firstFrameAt === null ? waitingStep(playback, state) : null,
        leftBeforeStart,
        marks: (
          performance.getEntriesByType("mark") as PerformanceMark[]
        ).filter((mark) => mark.startTime >= playback.marksFrom),
        requests,
        startAnswer: startAnswerOf(
          requests,
          courseKey,
          playback.lessonNumber,
          playback.loadStartedAt,
        ),
        connection: (
          navigator as Navigator & {
            connection?: {
              effectiveType?: string;
              downlink?: number;
              rtt?: number;
            };
          }
        ).connection,
      });
    } catch {
      // Diagnostics never cost the summary.
      return undefined;
    }
  };

  const incident = (
    kind: Parameters<typeof reportPlaybackIncident>[0],
    fields: Parameters<typeof reportPlaybackIncident>[2] = {},
  ) => {
    const playback = open;
    if (!playback || incidentsSent >= MAX_INCIDENTS_PER_PLAYBACK) return;
    if (ONCE.has(kind)) {
      if (sentOnce.has(kind)) return;
      sentOnce.add(kind);
    }
    const context = getContext();
    const courseKey = playback.courseKey ?? context.courseKey;
    if (!courseKey) return;
    incidentsSent += 1;
    const state = readState();
    const position = state?.currentTime ?? playback.lastMediaTime ?? null;
    const ahead =
      state && position !== null
        ? (state.buffered.find(
            (range) => range.start <= position + 0.1 && position < range.end,
          )?.end ?? position) - position
        : null;
    reportPlaybackIncident(
      kind,
      {
        playbackId: playback.playbackId,
        courseKey,
        lessonNumber: playback.lessonNumber ?? context.lessonNumber,
        mediaKey: playback.mediaKey,
        started: playback.firstFrameAt !== null,
        positionSeconds: position,
        durationSeconds: state?.duration ?? null,
        qualityHeight: state?.qualityHeight ?? playback.currentHeight,
        bufferAheadSeconds: ahead,
      },
      {
        ...fields,
        tracks:
          kind === "long_buffering" ? playback.bufferingTracks : state?.tracks,
        ...(kind === "stuck_start"
          ? { waitingStep: waitingStep(playback, state ?? lastLook) }
          : {}),
      },
    );
  };

  /** An outage the player waited out, reported once it is over. */
  const endOutage = (recovered: boolean) => {
    const current = outage;
    outage = null;
    if (!current || current.attempts < CONNECTION_LOST_ATTEMPTS) return;
    incident("connection_lost", {
      code: recovered ? current.code : `${current.code}:GAVE_UP`,
      httpStatus: current.httpStatus,
      attempts: current.attempts,
      waitedMs: performance.now() - current.since,
    });
  };

  const finish = (reason: "unloaded" | "error" | "flush" | "repair") => {
    const playback = open;
    if (!playback) return;
    if (reason === "error" || reason === "flush") look();
    previous = { at: playback.loadStartedAt, ended: playback.ended };
    // A stall still running when the playback ends is reported first.
    if (playback.bufferingSince !== null) {
      const waited = performance.now() - playback.bufferingSince;
      if (waited >= LONG_BUFFERING_MS) {
        incident("long_buffering", { waitedMs: waited, code: "AT_END" });
      }
    }
    if (playback.firstFrameAt === null && playback.playRequestedAt !== null) {
      const waited = performance.now() - playback.playRequestedAt;
      if (waited >= STUCK_START_MS && reason !== "error") {
        incident("stuck_start", { waitedMs: waited, code: "GAVE_UP" });
      }
    }
    endOutage(false);
    clearIncidentTimers();
    open = null;
    if (playback.bufferingSince !== null) {
      playback.bufferingMs += performance.now() - playback.bufferingSince;
    }
    // The course key arrives through a prop that can settle after the
    // load has started; asked again now, so an early load is not lost.
    const context = getContext();
    const courseKey = playback.courseKey ?? context.courseKey;
    if (!courseKey) return;
    const now = Date.now();
    const device = readDeviceTier();
    const stuckStart =
      reason !== "error" &&
      playback.firstFrameAt === null &&
      playback.playRequestedAt !== null &&
      performance.now() - playback.playRequestedAt >= STUCK_START_MS;
    // Play was wanted, and the learner went away before it was a stuck start.
    const leftBeforeStart =
      (reason === "unloaded" || reason === "flush") &&
      playback.firstFrameAt === null &&
      playback.playRequestedAt !== null &&
      !playback.errorCode &&
      !stuckStart;
    const summary: PlaybackSummary = {
      playbackId: playback.playbackId,
      courseKey,
      lessonNumber: playback.lessonNumber ?? context.lessonNumber,
      mediaKey: playback.mediaKey,
      startedAt: new Date(playback.startedAt).toISOString(),
      endedAt: new Date(now).toISOString(),
      startupMs:
        playback.firstFrameAt === null
          ? null
          : Math.max(
              0,
              Math.round(
                playback.firstFrameAt -
                  Math.max(
                    playback.loadStartedAt,
                    playback.playRequestedAt ?? playback.loadStartedAt,
                  ),
              ),
            ),
      // A video whose first frame never came, given up on (the page
      // left, another lesson opened) after waiting this long, failed to
      // start as surely as one that errored; it used to go unreported.
      startFailed:
        playback.firstFrameAt === null &&
        (reason === "error" || stuckStart || leftBeforeStart),
      ...(playback.errorCode
        ? { errorCode: playback.errorCode }
        : stuckStart
          ? { errorCode: "STUCK_START" }
          : {}),
      ...(playback.errorHttpStatus !== undefined
        ? { errorHttpStatus: playback.errorHttpStatus }
        : {}),
      streamingRetries: playback.streamingRetries,
      recoveredErrors: playback.recoveredErrors,
      tokenRefreshFailures:
        getTokenRefreshStats().failures - playback.tokenRefreshAtStart.failures,
      ...(device.deviceMemoryGb !== null
        ? { deviceMemoryGb: device.deviceMemoryGb }
        : {}),
      ...(device.cpuCores !== null ? { cpuCores: device.cpuCores } : {}),
      bufferingCount: playback.bufferingCount,
      bufferingMs: Math.round(playback.bufferingMs),
      watchedSeconds: Math.round(playback.watchedSeconds),
      qualities: [...playback.secondsByHeight.entries()]
        .map(([height, seconds]) => ({ height, seconds: Math.round(seconds) }))
        .filter((entry) => entry.seconds > 0),
    };
    const segmentCache = segmentCacheSince(playback.segmentCacheAtStart);
    if (segmentCache) summary.segmentCache = segmentCache;
    // A load that was abandoned before anything happened says nothing.
    if (
      summary.startupMs === null &&
      !summary.startFailed &&
      summary.watchedSeconds === 0
    ) {
      return;
    }
    summary.health = readHealth(playback, courseKey, leftBeforeStart);
    trackPlayback(summary);
  };

  const handle = (event: VideoPlayerEvent) => {
    switch (event.type) {
      case "loadstart": {
        const { source } = event.detail;
        // A repair can come with a renewed address: the lesson tells.
        const again = open?.mediaKey
          ? open.mediaKey === source.id
          : open?.src === source.src;
        finish(again ? "repair" : "unloaded");
        incidentsSent = 0;
        sentOnce.clear();
        const context = getContext();
        open = {
          playbackId: crypto.randomUUID(),
          mediaKey: source.id ?? "",
          src: source.src,
          playlistInline: Boolean(source.inlinedManifest),
          loaded: false,
          askedAt: askedForAt(context.lessonNumber),
          // A lesson readied before the player was there is marked earlier.
          marksFrom: previous ? performance.now() : 0,
          firstCodec: null,
          loaderShownAtFirstFrame: null,
          topSpeed: readState()?.playbackRate ?? 1,
          strainNotices: 0,
          streamRetries: [],
          keyOutcome: null,
          seeking: false,
          ended: false,
          courseKey: context.courseKey,
          lessonNumber: context.lessonNumber,
          startedAt: Date.now(),
          loadStartedAt: performance.now(),
          playRequestedAt: null,
          firstFrameAt: null,
          errorCode: undefined,
          errorHttpStatus: undefined,
          recoveredErrors: 0,
          streamingRetries: 0,
          tokenRefreshAtStart: getTokenRefreshStats(),
          bufferingSince: null,
          bufferingTracks: null,
          bufferingCount: 0,
          bufferingMs: 0,
          playing: false,
          lastMediaTime: null,
          watchedSeconds: 0,
          currentHeight: null,
          secondsByHeight: new Map(),
          segmentCacheAtStart: getSegmentCacheStats(),
        };
        lastLook = null;
        window.clearInterval(lookTimer);
        lookTimer = window.setInterval(look, LOOK_EVERY_MS);
        return;
      }
      case "play": {
        if (
          open &&
          open.firstFrameAt === null &&
          open.playRequestedAt === null
        ) {
          open.playRequestedAt = performance.now();
          const playback = open;
          window.clearTimeout(stuckStartTimer);
          stuckStartTimer = window.setTimeout(() => {
            if (open !== playback || playback.firstFrameAt !== null) return;
            incident("stuck_start", { waitedMs: STUCK_START_REPORT_MS });
          }, STUCK_START_REPORT_MS);
        }
        return;
      }
      case "playing": {
        if (!open) return;
        open.playing = true;
        open.lastMediaTime = null;
        if (open.firstFrameAt === null) {
          open.firstFrameAt = performance.now();
          window.clearTimeout(stuckStartTimer);
          stuckStartTimer = undefined;
          look();
          open.firstCodec = lastLook?.health?.videoCodec ?? null;
          open.loaderShownAtFirstFrame = lastLook?.loaderShownMs ?? null;
          // In the background a start takes as long as the learner is away.
          if (document.hidden || hiddenAt >= (open.askedAt ?? 0)) {
            open.askedAt = null;
          }
        }
        return;
      }
      case "loaded": {
        if (open) open.loaded = true;
        look();
        return;
      }
      case "playbackstrain": {
        if (open) open.strainNotices += 1;
        return;
      }
      case "syncfault": {
        if (!open) return;
        const { from, to, lagMs } = event.detail;
        const state = readState();
        const health = state?.health;
        incident("sync", {
          sync: {
            from: Math.round(from * 10) / 10,
            to: Math.round(to * 10) / 10,
            speed: state?.playbackRate ?? 1,
            ...(state?.qualityHeight ? { height: state.qualityHeight } : {}),
            ...(health?.videoCodec ? { codec: health.videoCodec } : {}),
            ...(health?.streamFormat ? { format: health.streamFormat } : {}),
            lagMs,
          },
        });
        return;
      }
      case "pause":
      case "ended": {
        if (!open) return;
        look();
        open.ended = event.type === "ended";
        open.playing = false;
        open.lastMediaTime = null;
        return;
      }
      case "seeking":
      case "seeked": {
        if (!open) return;
        open.lastMediaTime = null;
        if (event.type === "seeking") open.seeking = true;
        return;
      }
      case "timeupdate": {
        if (!open || !open.playing) return;
        const mediaTime = event.detail.currentTime;
        const before = open.lastMediaTime;
        open.lastMediaTime = mediaTime;
        if (before === null) return;
        const step = mediaTime - before;
        if (step > 0) open.seeking = false;
        if (step <= 0 || step > MAX_TIMEUPDATE_STEP_SECONDS) return;
        open.watchedSeconds += step;
        if (open.currentHeight !== null) {
          open.secondsByHeight.set(
            open.currentHeight,
            (open.secondsByHeight.get(open.currentHeight) ?? 0) + step,
          );
        }
        return;
      }
      case "bufferingchange": {
        if (!open || open.firstFrameAt === null) return;
        if (event.detail.buffering) {
          // Asked for by the learner's seek, not run into.
          if (open.seeking) return;
          if (open.bufferingSince === null) {
            open.bufferingSince = performance.now();
            open.bufferingTracks = readState()?.tracks ?? null;
            open.bufferingCount += 1;
            const playback = open;
            const since = open.bufferingSince;
            window.clearTimeout(ongoingBufferingTimer);
            ongoingBufferingTimer = window.setTimeout(() => {
              if (open !== playback || playback.bufferingSince !== since) {
                return;
              }
              incident("long_buffering", {
                waitedMs: ONGOING_BUFFERING_MS,
                code: "ONGOING",
              });
            }, ONGOING_BUFFERING_MS);
          }
        } else if (open.bufferingSince !== null) {
          const waited = performance.now() - open.bufferingSince;
          open.bufferingMs += waited;
          open.bufferingSince = null;
          window.clearTimeout(ongoingBufferingTimer);
          ongoingBufferingTimer = undefined;
          if (waited >= LONG_BUFFERING_MS && waited < ONGOING_BUFFERING_MS) {
            incident("long_buffering", { waitedMs: waited });
          } else if (waited >= ONGOING_BUFFERING_MS) {
            incident("long_buffering", { waitedMs: waited, code: "ENDED" });
          }
        }
        return;
      }
      case "qualitychange": {
        if (!open) return;
        open.currentHeight = event.detail.quality?.height ?? null;
        return;
      }
      case "streamingretry": {
        if (!open) return;
        open.streamingRetries += 1;
        open.streamRetries.push({
          code: event.detail.code,
          atSeconds: open.lastMediaTime,
        });
        if (!outage) {
          outage = {
            since: performance.now(),
            attempts: 0,
            code: event.detail.code,
            httpStatus: event.detail.httpStatus,
          };
        }
        outage.attempts = Math.max(outage.attempts, event.detail.attempt);
        outage.code = event.detail.code;
        outage.httpStatus = event.detail.httpStatus ?? outage.httpStatus;
        return;
      }
      case "streamingrecovered": {
        endOutage(true);
        return;
      }
      case "error": {
        if (!open) return;
        const error = event.detail.error;
        // An error the player got over by itself (Shaka switching away
        // from a quality the CDN refused, a decode hiccup it reset) used to
        // close the summary as a failure, so the rest of the lesson went
        // unrecorded and the Viewing tab counted an error no learner saw.
        // It is counted and the playback goes on.
        const status = networkFailureHttpStatus(error);
        // A picture the browser could not decode: what the player did.
        const decode = decodeRecoveryOf(error) ?? undefined;
        if (!error.fatal) {
          open.recoveredErrors += 1;
          incident("recovered", {
            code: error.code !== undefined ? String(error.code) : "unknown",
            httpStatus: status,
            decode,
          });
          return;
        }
        open.errorCode =
          error.code !== undefined ? String(error.code) : "unknown";
        open.errorHttpStatus = status === null ? undefined : status;
        open.keyOutcome = keyOutcomeOf(error);
        endOutage(false);
        incident("error_shown", {
          code: open.errorCode,
          httpStatus: status,
          decode,
        });
        if (error.code === "SOUND_OUTPUT_FAILED") {
          incident("sound_output_failed", { code: error.code });
        }
        finish("error");
        return;
      }
      case "unloaded": {
        finish("unloaded");
        return;
      }
      default:
        return;
    }
  };

  return {
    handle,
    flush: () => finish("flush"),
    releaseReload: () => incident("release_reload"),
    watchNoLoad: (mediaKey) => {
      const now = performance.now();
      const asked = askedForAt(getContext().lessonNumber);
      // From when the lesson was asked for: the page gives up on the start
      // answer about then too, and its message would end this wait. An older
      // asking is not this one's.
      const since = asked !== null && now - asked < NO_LOAD_MS ? asked : now;
      const timer = window.setTimeout(
        () => {
          const { courseKey, lessonNumber } = getContext();
          // A page in the background is given no time to load.
          if (!courseKey || mediaKey === noLoadTold || document.hidden) return;
          noLoadTold = mediaKey;
          reportPlaybackIncident(
            "no_load",
            {
              // There is no playback yet to belong to.
              playbackId: crypto.randomUUID(),
              courseKey,
              lessonNumber,
              mediaKey,
              started: false,
              positionSeconds: null,
              durationSeconds: null,
              qualityHeight: null,
              bufferAheadSeconds: null,
            },
            {
              waitedMs: performance.now() - since,
              waitingStep: "start_answer",
            },
          );
        },
        since + NO_LOAD_MS - now,
      );
      return () => window.clearTimeout(timer);
    },
  };
}
