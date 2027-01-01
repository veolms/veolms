import type { VideoEngineEventMap } from "../../core/events";
import {
  type DecodeRecoveryReport,
  VideoEngineError,
  isKeyFailure,
  isSoundOutputCard,
  networkFailureHttpStatus,
  networkFailureKind,
  normalizeUnknownError,
} from "../../core/errors";
import type {
  VideoAudioTrack,
  VideoEngineCapabilities,
  VideoLoadOptions,
  VideoNetworkRequest,
  VideoQuality,
  VideoSource,
  VideoTextTrack,
} from "../../core/types";
import {
  BUFFERED_PLAYBACK_GRACE_SECONDS,
  isPlaybackStalled,
} from "../../core/playbackStall";
import { PictureClock, type SyncFault } from "../../core/pictureClock";
import type { EngineHealth } from "../../core/playbackHealth";
import {
  bufferedAhead,
  readTrackBuffers,
  type TrackBuffers,
} from "../../core/trackBuffers";
import { MediaElementEngineBase } from "../base/MediaElementEngineBase";
import {
  AutoQualityPressureController,
  keepAutoLimit,
  keptAutoLimit,
  nextAutoLimit,
} from "./autoQualityAdaptation";
import {
  canSeekToRecover,
  PlaybackRecoveryStateManager,
  StarvedNudgeTracker,
} from "./playbackRecovery";
import {
  keepsPictureOnReload,
  ReloadStill,
  secondElement,
  showsPicture,
} from "./reload-still";
import {
  AV1_CODEC_PREFIX,
  H264_CODEC_PREFIX,
  deviceVideoCodec,
  evaluateCodecSpeedCapability,
  isHandheldDevice,
  noteAv1Failure,
  videoCodecSettled,
  preferredVideoCodecs,
  queryPlaybackCodecCapability,
  videoCodecOverride,
} from "./codec-choice";
import {
  backgroundTestRefusal,
  browserDecodeText,
  bufferedEndAt,
  DECODE_ERROR_WINDOW_MS,
  DECODE_ERRORS_BEFORE_STOP,
  initSegmentUri,
  isAppendFailure,
  isDecodeError,
  isSoundOutputError,
  probeDecodes,
  rememberedLowerHeight,
  rememberedLimitedHeights,
  rememberLowerHeight,
} from "./decodeLadder";
import {
  measureSegmentFetches,
  parallelSegmentFetchCount,
  segmentPrefetchLimitFor,
} from "./parallel-segment-fetch";
import {
  measureLinkBandwidth,
  recentDownloadsCarry,
  readDashStartNeeds,
  startNeedEnd,
  startNeedMaxHeight,
} from "./start-need";
import {
  abandonEarlyShakaPreloadSession,
  claimEarlyShakaPreloadSession,
  consumeEarlyShakaPreloadSession,
  discardEarlyShakaPreloadManager,
  earlyShakaPreloadMatches,
  getEarlyShakaPreloadSession,
  isWarmLicenceFailure,
  noteEarlyShakaPreloadAdopted,
  noteShakaSourceLoading,
  forgetAdoptedShakaPreload,
  onSpeculativeShakaPreload,
  releaseEarlyShakaLicence,
  waitForEarlyShakaPreloadSession,
  type EarlyShakaPreloadSession,
} from "./shaka-early-preload";
import {
  addExternalTextTrack,
  configureShakaPlayer,
  createShakaConfiguration,
  createShakaNetworkingFilters,
  defaultShakaRuntimeLoader,
  forgetPlayingShakaPlayer,
  getShakaMeasuredBandwidth,
  getShakaStartupBandwidthEstimate,
  isShakaAutoQuality,
  keepsAllQualities,
  isShakaStreamingChunks,
  measuredShakaBandwidth,
  noteAssumedShakaBandwidthEstimate,
  notePlayingShakaPlayer,
  normalizeShakaAudioTrack,
  PREFERRED_QUALITY_START_BANDWIDTH,
  normalizeShakaQuality,
  normalizeShakaTextTrack,
  registerShakaNetworkingFilters,
  setShakaLicenceAskedAt,
  shakaLicenceWait,
  rememberShakaBandwidthEstimate,
  SHAKA_ABR_DEFAULTS,
  SHAKA_LICENSE_RETRY_DEFAULTS,
  resolveShakaLoadMimeType,
  resolveShakaRuntime,
  shakaDrmServers,
  shakaLessonKey,
  shakaVideoCodecs,
  shakaHeldVideoHeight,
  shakaPreferredVideoHeight,
  shakaStartVideoHeight,
  unregisterShakaNetworkingFilters,
  type ShakaLicenceWait,
  type ShakaNetworkingFilters,
  withoutPreferredVideoHeight,
  withoutStartVideoHeight,
} from "./shaka-internal";
import type {
  ShakaAudioTrackLike,
  ShakaErrorLike,
  ShakaEventLike,
  ShakaManifestLike,
  ShakaNetworkResponseLike,
  ShakaPlayerLike,
  ShakaPreloadManagerLike,
  ShakaRequestContextLike,
  ShakaRequestFilterLike,
  ShakaResponseFilterLike,
  ShakaRuntimeLike,
  ShakaRuntimeLoader,
  ShakaTextTrackLike,
  ShakaVariantTrackLike,
} from "./shaka-internal";

export interface ShakaVideoEngineOptions {
  runtimeLoader?: () => Promise<unknown>;
}

type ShakaListener = (event: ShakaEventLike) => void;

const PRELOAD_START_TOLERANCE_SECONDS = 2;
/**
 * A quality switch keeps what is buffered up to a point ahead of the
 * playhead and fetches the new quality from there, so the picture changes
 * over without a stall. The new quality must start far enough ahead to
 * arrive in time: room for the request, an init segment and a licence...
 */
const QUALITY_SWITCH_BASE_LEAD_SECONDS = 1.5;
/** ...plus the new quality's first segment downloading, with room to spare. */
const QUALITY_SWITCH_DOWNLOAD_SAFETY = 1.25;
/**
 * The most that lead allows for. A link that really cannot fetch a segment
 * in this long cannot play that quality without stalls anyway.
 */
const QUALITY_SWITCH_MAX_LEAD_SECONDS = 6;
/**
 * A switch up cuts this far past the segment start it changes at, so the
 * segment Shaka fetches first (the one holding the cut) starts right there.
 */
const QUALITY_SWITCH_PAST_SEGMENT_START_SECONDS = 0.1;
/** The segment length assumed when Shaka cannot say (DASH lessons: ~8s). */
const QUALITY_SWITCH_FALLBACK_SEGMENT_SECONDS = 8;
/** Room for segment times that are not exactly what the manifest says. */
const QUALITY_SWITCH_SEGMENT_SLACK_SECONDS = 1;
/**
 * How much of the better picture already buffered a switch down plays
 * before the lower quality takes over (it changes at the segment holding
 * this point, so a few seconds sooner). All of it when less is buffered.
 */
const QUALITY_DOWN_SWITCH_KEEP_SECONDS = 20;
/**
 * A standby (the next video, prepared out of sight) keeps only its start:
 * enough to begin on at once, little to download for a hover that may not
 * turn into a click. The full buffer applies once it is switched to.
 */
const STANDBY_BUFFERING_GOAL_SECONDS = 6;
/**
 * How long a load waits for a standby still on its way to a first frame.
 * A standby already under way is ahead of any fresh load: it has the
 * manifest, the licence and the first segments, and a fresh load repeats all
 * of it. With a video playing beside it a standby took 2.5 to 4 s to be
 * ready, so a click after a 2 to 3 s hover gave up after 1.5 s and started
 * over: 6 to 8 s to a picture, and only a hover of 7 s or more was fast
 * (production, 18 Dec 2026).
 */
const STANDBY_READY_WAIT_MS = 6_000;
/** A standby without a decoded first frame by then is given up. */
const STANDBY_FIRST_FRAME_TIMEOUT_MS = 8_000;
/**
 * How long the second element may take to be free and to get its player
 * (see `moveToSecondElement`); past it the lesson loads again the old way.
 */
const SECOND_ELEMENT_WAIT_MS = 1_000;
/**
 * How long a detach or destroy waits for a player whose attach has not
 * ended (see `endOrAbandon`). An attach is the browser opening a media
 * source: milliseconds, when it opens at all.
 */
const STUCK_ATTACH_WAIT_MS = 1_000;
/** `HTMLMediaElement.HAVE_CURRENT_DATA`: a frame is decoded and showable. */
const HAVE_CURRENT_DATA = 2;
/**
 * A segment that still could not be downloaded after its own retries (the
 * CDN answering 500, or nothing arriving for a while) stops that stream for
 * good in Shaka on a video that is not live: it then switches to another
 * quality, but only with automatic quality on and another stream to switch
 * to. A chosen quality, and the one audio stream of a DASH lesson, have
 * none, so the error was final: "Something went wrong" on HLS lessons, and
 * on DASH lessons a picture that froze once what was buffered ran out.
 *
 * The stream is asked for again instead, for as long as it takes while the
 * failure is one that passes (see `networkFailureKind`): the connection
 * dropping or the server failing for a minute, a token the CDN refused that
 * the request hook renews on the next try. Eight tries in a row used to be
 * the limit, under a minute of waiting in all: a laptop that lost its WiFi
 * for two minutes, or a phone in a lift, then showed "Something went wrong"
 * for a video that would have played on, and a reload was the only way
 * back. Now it waits as YouTube does: the loader turns, and the video goes
 * on where it was once segments arrive again. Only a file the server says
 * is not there (a 404) is given up, after a few tries: that video is broken
 * and no retry mends it. The first retry comes this long after the
 * failure, twice as long after each next one...
 */
const STREAMING_RETRY_FIRST_DELAY_SECONDS = 1;
/** ...and never longer than this. */
const STREAMING_RETRY_MAX_DELAY_SECONDS = 8;
/** Offline, how often to look whether the line is back (see `waitForLine`). */
const OFFLINE_POLL_MS = 1_000;
/** Tries for a segment the server says does not exist (see above). */
const STREAMING_MISSING_RETRY_LIMIT = 6;
/**
 * A load that failed on the network (the manifest, the first segments or
 * the licence not arriving) is tried again this many times before the
 * failure is shown, waiting 1s, 2s and 4s. A lesson opened on a flaky link,
 * or just as the connection comes back, then starts instead of failing.
 */
const LOAD_RETRY_LIMIT = 3;
const LOAD_RETRY_FIRST_DELAY_MS = 1_000;
/** With the browser offline, a load retry waits for `online` up to this long. */
const LOAD_RETRY_OFFLINE_WAIT_MS = 20_000;
/**
 * A decoder that fails mid-lesson (the browser's MEDIA_ERR_DECODE, Shaka's
 * VIDEO_ERROR or a media source that threw) is the second most common error
 * students met after a video had started, often half an hour in, and the
 * only way on was the Try again button, which loads the video again where
 * it was. That reload is now made for them: the video is loaded again at
 * its position and played on, with the loader up for the moment it takes
 * (its segments are on the device, see segmentCache.ts). This many times
 * within the window; a video that keeps failing then shows its error.
 */
const MEDIA_RECOVERY_LIMIT = 3;
/**
 * A video that fails again where the last recovery reloaded it, before it
 * has played on past that place, is not mended by loading it once more: the
 * video file itself stops there (lecture 603's sound that ends at 1:04,
 * lecture 42's pieces that cannot be decoded). Production showed learners
 * a loader for two to three minutes while the same reload was tried three
 * times. The second failure at the same place now shows the error at once
 * (`MEDIA_STUCK`), saying what happened, and the host reports it.
 *
 * "The same place" is within this many seconds of where the last recovery
 * reloaded it; playing on this far past that place forgets it.
 */
const SAME_PLACE_SECONDS = 3;
/**
 * Before the error, one reload past the place: at the start of the next
 * segment (its own keyframe), or this far on when the manifest cannot say.
 * Lecture 42's broken piece is one segment of about 5 s; past it the video
 * plays on. A video broken from there on (lecture 603) fails again and the
 * error is shown.
 */
const SKIP_PAST_FALLBACK_SECONDS = 6;
/**
 * A refused segment further ahead than this is dealt with when the video
 * gets there (see `approachDecodeSpot`), not where it plays now.
 */
const DECODE_DEFER_AHEAD_SECONDS = 2;
/** How far before a failed spot the buffer stops. */
const DECODE_FENCE_MARGIN_SECONDS = 1;
const DECODE_FENCE_MIN_SECONDS = 0.4;
const DECODE_FENCE_REAPPLY_MS = 2_000;
/** How long before a failed spot the video goes to the lower quality. */
const DECODE_HOLD_AHEAD_SECONDS = 30;
/** How close to a failed spot, with no lower quality, the skip is made. */
const DECODE_SKIP_AT_SECONDS = 1;
/** How far into the next segment a skip lands (see its use). */
const SKIP_LANDING_SECONDS = 0.1;
/** A skip longer than this is told in seconds, not as "a few". */
const SKIP_NOTICE_FEW_SECONDS = 8;
const SAME_PLACE_PLAYED_PAST_SECONDS = 10;
/**
 * A stream that starves again at the place it was last reloaded at is
 * taken as stuck after this long, without the nudge (see WATCHDOG_STARVED_MS).
 */
const WATCHDOG_STARVED_AGAIN_MS = 4_000;
/**
 * The sound buffered far ahead while the picture has nothing where the
 * playhead stands, or the other way round, and the playhead not moving:
 * the two tracks of the file do not line up there (lecture 603's sound,
 * whose times started over in every part, so it was laid down at the
 * wrong place and the video waited for sound that never came). A slow
 * connection leaves both tracks short; this is the file. Mended as a
 * freeze (one reload) once it has lasted this long; the second time at
 * the same place shows the error (see SAME_PLACE_SECONDS). The starved
 * check took minutes to see it, as the stream kept fetching far ahead.
 */
const WATCHDOG_TRACKS_APART_AHEAD_SECONDS = 10;
const WATCHDOG_TRACKS_APART_MS = 8_000;
const MEDIA_RECOVERY_WINDOW_MS = 10 * 60_000;
/**
 * A decoder that failed twice in the window is probably struggling with
 * the picture itself (1080p is High profile level 4.2; the renditions below
 * are lighter): automatic quality stays at or under this height for the
 * rest of the video. A quality the viewer picks still applies.
 */
const MEDIA_RECOVERY_MAX_HEIGHT = 720;
/** A load that times out (see LOAD_TIMEOUT_MS) is started over this many times. */
const TIMED_OUT_LOAD_RETRY_LIMIT = 1;
/**
 * The watchdog looks at a playing video this often for the freezes the
 * browser reports no error for (see `watchPlayback`): the playhead not
 * moving although this much is buffered in front of it, a key the browser
 * is waiting for, or video frames no longer being drawn while the sound
 * goes on (a black picture). Each counts as a media failure after it has
 * lasted this long, and is mended the way a decoder failure is.
 */
const WATCHDOG_INTERVAL_MS = 1_000;
const WATCHDOG_BUFFERED_AHEAD_SECONDS = 2;
const WATCHDOG_FROZEN_PLAYHEAD_MS = 8_000;
const WATCHDOG_WAITING_FOR_KEY_MS = 8_000;
/**
 * While a lesson's first key is being fetched, a picture that stands still
 * is waiting for it: reloaded as a freeze after 8 s, the lesson asked for
 * its key again and dropped the answer that was on its way. Every try
 * starts the wait again (see `ShakaLicenceWait`), so it lasts as long as
 * one try can, and a little: Shaka does not always tell of a key it gave
 * up (of two keys' requests, only the last to fail is reported).
 */
const KEY_REQUEST_ALIVE_MS =
  SHAKA_LICENSE_RETRY_DEFAULTS.connectionTimeout +
  SHAKA_LICENSE_RETRY_DEFAULTS.stallTimeout +
  3_000;
/** A key awaited for this long is told to the page (`awaitingKey`). */
const KEY_WAIT_NOTICE_MS = 3_000;
const WATCHDOG_NO_FRAMES_MS = 6_000;
/** Safe forward buffer kept when Auto quality steps down cleanly mid-playback. */
const AUTO_ADAPT_SAFE_MARGIN_SECONDS = 1.5;
/**
 * A playing video with nothing buffered in front of it whose streaming has
 * gone quiet: no segment asked for or received for this long (a request
 * still under way counts as activity for `WATCHDOG_REQUEST_ALIVE_MS`).
 * Production showed it on fast connections (43 Mbps, the tab's network at
 * zero): the loader stayed until the page was reloaded. First the stream
 * is nudged (`retryStreaming` and a seek to where it stands); if it is
 * still starved `WATCHDOG_STARVED_RELOAD_MS` later, the video is loaded
 * again where it was, as after a decoder failure.
 */
const WATCHDOG_STARVED_MS = 10_000;
const WATCHDOG_STARVED_RELOAD_MS = 8_000;
const WATCHDOG_REQUEST_ALIVE_MS = 30_000;
// Under what the frozen-playhead check needs (WATCHDOG_BUFFERED_AHEAD_SECONDS):
// Shaka holds a video still with up to its rebuffering goal (1.5 s) in hand.
const WATCHDOG_STARVED_AHEAD_SECONDS = WATCHDOG_BUFFERED_AHEAD_SECONDS;
/**
 * A chosen quality (the menu's, kept for every lesson on the device) that
 * the link cannot carry: playback waiting for data this long at once, or
 * this many seconds within a minute, hands the lesson to automatic quality,
 * as YouTube does. A learner who once picked 1080p on good Wi-Fi stayed at
 * 1080p on a link that took 15s to fetch each 5s piece (production, 14-15
 * Nov), the loader up most of the lesson.
 */
const CHOSEN_QUALITY_WAIT_MS = 8_000;
const CHOSEN_QUALITY_WAIT_SECONDS_PER_MINUTE = 12;
/**
 * Only a link that cannot carry the chosen quality at normal speed with this
 * much room lets the chosen quality go. On a 200 Mbps line a 1080p lesson at
 * 16x waited for segments the CDN did not hold, and the old rule dropped the
 * learner's 1080p for Auto (2026-11-21); the measurement (waits included)
 * read 4.5 Mbps against a 1.1 Mbps video.
 */
const CHOSEN_QUALITY_LINK_HEADROOM = 1.5;
/** More than the few the line is judged by: some come from the cache. */
const PICTURE_ADDRESSES_KEPT = 50;
/**
 * How long after a learner's seek, and how many times, a forward gap jump
 * past the place they sought to is undone (see `keepLearnerSeekTarget`).
 */
const LEARNER_SEEK_HOLD_MS = 15_000;
const LEARNER_SEEK_MAX_RESTORES = 3;

/** Resolves true once `media` has a decoded frame to show, false on timeout. */
function waitForFirstFrame(
  media: HTMLMediaElement,
  timeoutMs: number,
): Promise<boolean> {
  if (media.readyState >= HAVE_CURRENT_DATA) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ready: boolean) => {
      window.clearTimeout(timer);
      media.removeEventListener("loadeddata", onData);
      media.removeEventListener("canplay", onData);
      media.removeEventListener("emptied", onEmptied);
      resolve(ready);
    };
    const onData = () => {
      if (media.readyState >= HAVE_CURRENT_DATA) done(true);
    };
    const onEmptied = () => done(false);
    const timer = window.setTimeout(() => done(false), timeoutMs);
    media.addEventListener("loadeddata", onData);
    media.addEventListener("canplay", onData);
    media.addEventListener("emptied", onEmptied);
  });
}

/** Whether media at `time` is buffered (a range holds it). */
function isTimeBuffered(media: HTMLMediaElement, time: number): boolean {
  const { buffered } = media;
  for (let index = 0; index < buffered.length; index += 1) {
    if (buffered.start(index) <= time + 0.1 && time < buffered.end(index)) {
      return true;
    }
  }
  return false;
}

/** Seconds buffered without a gap from the playhead on. */
function bufferedAheadSeconds(media: HTMLMediaElement): number {
  const { buffered, currentTime } = media;
  for (let index = 0; index < buffered.length; index += 1) {
    if (
      buffered.start(index) <= currentTime + 0.1 &&
      currentTime < buffered.end(index)
    ) {
      return buffered.end(index) - currentTime;
    }
  }
  return 0;
}

/**
 * How close before a buffered part a seek may land and still be moved onto
 * it (see `seekTarget`): well under a frame of a 24 fps video.
 */
const SEEK_ONTO_BUFFER_SECONDS = 0.04;
/**
 * How far into that part the seek goes. Shaka checks each source buffer on
 * its own and its check has no tolerance, so the seek lands a millisecond
 * inside, not on the very edge.
 */
const SEEK_INTO_BUFFER_SECONDS = 0.001;

/**
 * The start of the buffered part that begins just after `time` (within
 * SEEK_ONTO_BUFFER_SECONDS), or null when `time` is buffered or nothing
 * begins that close after it.
 */
function bufferStartJustAfter(
  media: HTMLMediaElement,
  time: number,
): number | null {
  const { buffered } = media;
  for (let index = 0; index < buffered.length; index += 1) {
    const start = buffered.start(index);
    const end = buffered.end(index);
    if (time >= start && time < end) return null;
    if (start > time && start - time <= SEEK_ONTO_BUFFER_SECONDS) {
      return Math.min(start + SEEK_INTO_BUFFER_SECONDS, end);
    }
  }
  return null;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/** A `veo:` performance mark; diagnostic only, never in the way of playback. */
/** How often the opening's quality limit is worked out again. */
const START_NEED_CHECK_INTERVAL_MS = 1_000;

function markPlayback(name: string, detail?: Record<string, unknown>): void {
  try {
    performance.mark(`veo:${name}`, detail ? { detail } : undefined);
  } catch {
    // Marks are diagnostics.
  }
}

/** Thrown inside `loadOnce` for a failure that `load` is to try again. */
class LoadRetry extends Error {
  readonly failure: VideoEngineError;
  /** The load was cut off inside the player: retried on a new player. */
  readonly interrupted: boolean;
  constructor(failure: VideoEngineError, interrupted = false) {
    super(failure.message);
    this.name = "LoadRetry";
    this.failure = failure;
    this.interrupted = interrupted;
  }
}

/**
 * Shaka's codes for a load cut off inside the player: interrupted by
 * another top-level call (7000), its media element taken (7002), the
 * player destroyed (7003), its preload destroyed (7006). A load this
 * engine still stands behind (its operation is current) was not cut off
 * by the engine, so something else reached the player; the load is made
 * again on a new player rather than shown as "Something went wrong".
 */
const INTERRUPTED_LOAD_CODES = new Set([
  "SHAKA_7000",
  "SHAKA_7002",
  "SHAKA_7003",
  "SHAKA_7006",
]);
/**
 * Waits before a load cut off inside the player is made again, one per
 * try: the first at once on a new player, the later ones longer, each on a
 * new player that takes no preload or standby (the "clean" load). Counted
 * apart from network retries, so a slow network never uses them up.
 */
const INTERRUPTED_LOAD_RETRY_DELAYS_MS = [250, 500, 1_000, 2_000, 4_000];

/** Reloads after an interruption outside a load: at most so many a minute. */
const INTERRUPTION_RELOAD_LIMIT = 3;
const INTERRUPTION_RELOAD_WINDOW_MS = 60_000;

/** Whether `code` is a load cut off inside the player. */
function isInterruptedLoadCode(code: string | undefined): boolean {
  return code !== undefined && INTERRUPTED_LOAD_CODES.has(code);
}

/** Whether the browser says it has no network. */
function browserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** Resolves on the browser's `online` event, or after `maxMs`. */
function waitForOnline(maxMs: number): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      window.clearTimeout(timer);
      window.removeEventListener("online", done);
      resolve();
    };
    const timer = window.setTimeout(done, maxMs);
    window.addEventListener("online", done);
  });
}

let resourceTimingsKept = false;

/**
 * The browser keeps 250 resource timings and then records no more. A
 * lesson passes that in minutes (a segment every few seconds), and the
 * download speed read from them (`measuredSegmentBandwidth`) was then
 * frozen at what the first minutes showed, so every quality switch later
 * in a long lesson was timed on stale figures. The buffer is widened and
 * emptied when it fills, so the latest downloads are always there.
 */
function keepResourceTimings(): void {
  if (resourceTimingsKept || typeof performance === "undefined") return;
  resourceTimingsKept = true;
  try {
    performance.setResourceTimingBufferSize(2000);
    performance.addEventListener("resourcetimingbufferfull", () => {
      performance.clearResourceTimings();
    });
  } catch {
    // Older browsers: measurements then stop with the buffer, as before.
  }
}

/**
 * The player's subtitle layer (see `SubtitleLayer`): subtitles drawn there
 * stay out of the picture's zoom and can be moved and resized on their own.
 * Without one Shaka draws them in the media element. Shaka makes its
 * subtitle renderer as media is attached, so it is handed over before every
 * attach.
 */
function subtitleLayerFor(media: HTMLMediaElement): HTMLElement | null {
  return (
    media
      .closest("[data-video-player-root]")
      ?.querySelector<HTMLElement>("[data-video-player-subtitles]") ?? null
  );
}

function preloadSessionMatchesSource(
  session: EarlyShakaPreloadSession,
  source: VideoSource,
): boolean {
  // The paid bootstrap can resolve after the player source was created. A
  // stable media key is sufficient to adopt that session; its manifest URL
  // may be the protected API HLS path rather than the local fallback URL.
  // Judged by what the preload's player holds (see the function).
  return earlyShakaPreloadMatches(session, source);
}

function visualQualityKey(track: ShakaVariantTrackLike): string {
  return [
    track.width ?? "",
    track.height ?? "",
    track.frameRate ?? "",
    track.videoCodec ?? "",
    track.hdr ?? "",
  ].join("|");
}

function hasSameRoles(
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
): boolean {
  if (!left?.length || !right?.length) return true;
  if (left.length !== right.length) return false;
  const expected = new Set(left);
  return right.every((role) => expected.has(role));
}

function variantMatchesAudioTrack(
  variant: ShakaVariantTrackLike,
  audio: ShakaAudioTrackLike,
): boolean {
  if (
    variant.audioId != null &&
    audio.id != null &&
    String(variant.audioId) !== String(audio.id)
  ) {
    return false;
  }
  if (
    variant.language &&
    audio.language &&
    variant.language !== audio.language
  ) {
    return false;
  }
  if (!hasSameRoles(variant.audioRoles, audio.roles)) return false;
  if (
    variant.channelsCount != null &&
    audio.channelsCount != null &&
    variant.channelsCount !== audio.channelsCount
  ) {
    return false;
  }
  return true;
}

function variantsForSelectedAudio(
  variants: readonly ShakaVariantTrackLike[],
  audioTracks: readonly ShakaAudioTrackLike[],
): ShakaVariantTrackLike[] {
  const activeAudio = audioTracks.find((track) => track.active);
  const matching = activeAudio
    ? variants.filter((variant) =>
        variantMatchesAudioTrack(variant, activeAudio),
      )
    : [...variants];
  const candidates = matching.length > 0 ? matching : [...variants];
  const byVisualQuality = new Map<string, ShakaVariantTrackLike>();

  for (const candidate of candidates) {
    const key = visualQualityKey(candidate);
    const current = byVisualQuality.get(key);
    if (
      !current ||
      candidate.active ||
      (!current.active && (candidate.bandwidth ?? 0) > (current.bandwidth ?? 0))
    ) {
      byVisualQuality.set(key, candidate);
    }
  }

  return [...byVisualQuality.values()];
}

/**
 * Plays `toHeight` (or the lower height already downloading) from just
 * ahead of the playhead, by dropping the video buffered beyond it. A new ABR
 * cap alone only changes what is fetched next, and the buffer ahead can hold
 * the whole lesson in the old height: on a decoder too slow for it, the
 * picture kept lagging the sound for minutes after the step-down (15 Dec
 * 2026). Shaka clears even when the variant is already the active one.
 *
 * The cut lies just past the first segment start at least the safe margin
 * ahead, so the segment fetched first starts there. A cut inside a segment
 * that began at or behind the playhead made Shaka append that whole segment
 * over the audio being played, and the sound stayed up to 35 ms off until
 * the next seek (16 Dec 2026).
 *
 * `margin` is where to cut, in seconds past `now`: worked out by
 * `stepDownCutAhead` BEFORE the new cap is configured, because Shaka
 * switches variant the moment it is and drops the segment index of the one
 * it leaves, with the new one's not built yet. Left out, it is worked out
 * here, which is right only while the playing variant still has its index.
 * Returns it, or null when there is no variant to step down to.
 */
export function selectStepDownVariant(
  player: Pick<
    ShakaPlayerLike,
    "getVariantTracks" | "getAudioTracks" | "selectVariantTrack" | "getManifest"
  >,
  toHeight: number,
  now: number,
  margin = stepDownCutAhead(player, now, AUTO_ADAPT_SAFE_MARGIN_SECONDS),
): number | null {
  const candidates = variantsForSelectedAudio(
    player.getVariantTracks(),
    player.getAudioTracks(),
  );
  const active = candidates.find((track) => track.active);
  const target =
    active && (active.height ?? Infinity) <= toHeight
      ? active
      : variantForHeight(candidates, toHeight);
  if (!target) return null;
  player.selectVariantTrack(target, true, margin);
  return margin;
}

/**
 * Where a step down cuts the buffer, in seconds past `now`: just past the
 * playing variant's first segment start at least `lead` ahead, or `lead`
 * when Shaka cannot say where its segments start.
 */
export function stepDownCutAhead(
  player: Pick<
    ShakaPlayerLike,
    "getVariantTracks" | "getAudioTracks" | "getManifest"
  >,
  now: number,
  lead: number,
): number {
  const active = variantsForSelectedAudio(
    player.getVariantTracks(),
    player.getAudioTracks(),
  ).find((track) => track.active);
  const segmentStart = nextSegmentStart(player, active, now + lead);
  return segmentStart === null
    ? lead
    : segmentStart - now + QUALITY_SWITCH_PAST_SEGMENT_START_SECONDS;
}

/**
 * The variant to play for a chosen height: the tallest not above it, or the
 * shortest when every variant is taller. Among variants of one height the
 * playing one, else the one with the most bandwidth (the best encode).
 */
function variantForHeight(
  variants: readonly ShakaVariantTrackLike[],
  height: number,
): ShakaVariantTrackLike | null {
  let best: ShakaVariantTrackLike | null = null;
  let shortest: ShakaVariantTrackLike | null = null;
  for (const variant of variants) {
    const variantHeight = variant.height ?? 0;
    if (!variantHeight) continue;
    if (
      !shortest ||
      variantHeight < (shortest.height ?? 0) ||
      (variantHeight === shortest.height &&
        (variant.bandwidth ?? 0) < (shortest.bandwidth ?? 0))
    ) {
      shortest = variant;
    }
    if (variantHeight > height) continue;
    const bestHeight = best?.height ?? 0;
    if (
      !best ||
      variantHeight > bestHeight ||
      (variantHeight === bestHeight &&
        !best.active &&
        (variant.active || (variant.bandwidth ?? 0) > (best.bandwidth ?? 0)))
    ) {
      best = variant;
    }
  }
  return best ?? shortest;
}

/** Whether `track` is a lower quality than `than`: shorter, or leaner. */
function isLowerQuality(
  track: ShakaVariantTrackLike,
  than: ShakaVariantTrackLike,
): boolean {
  if (track.height && than.height && track.height !== than.height) {
    return track.height < than.height;
  }
  return (track.bandwidth ?? 0) < (than.bandwidth ?? 0);
}

/**
 * The start of the first segment of the playing video at or after `time`
 * (seconds), from the manifest; null when Shaka cannot say. A new picture
 * can only begin at a segment start, where its keyframe is.
 */
function nextSegmentStart(
  player: Pick<ShakaPlayerLike, "getManifest">,
  active: ShakaVariantTrackLike | undefined,
  time: number,
): number | null {
  if (!active) return null;
  try {
    const variant = player
      .getManifest?.()
      ?.variants.find(
        (candidate) => String(candidate.id) === String(active.id),
      );
    const index = variant?.video?.segmentIndex;
    if (!index) return null;
    const position = index.find(time);
    if (position === null) return null;
    const segment = index.get(position);
    if (!segment) return null;
    if (segment.startTime >= time) return segment.startTime;
    return index.get(position + 1)?.startTime ?? segment.endTime;
  } catch {
    return null;
  }
}

/**
 * A decode failure within this long of the last one the ladder acted on is
 * the same failure, reported again (by Shaka and by the video element, or
 * by the pipeline the reload is replacing).
 */
const DECODE_DUPLICATE_MS = 2_500;
/** A lesson is loaded again for a failed sound output this often at most. */
const SOUND_RELOAD_LIMIT = 3;

/** The playing video's segment holding `time` (seconds), from the manifest. */
function segmentAt(
  player: ShakaPlayerLike,
  active: ShakaVariantTrackLike | undefined,
  time: number,
) {
  if (!active) return null;
  try {
    const variant = player
      .getManifest?.()
      ?.variants.find(
        (candidate) => String(candidate.id) === String(active.id),
      );
    const index = variant?.video?.segmentIndex;
    const position = index?.find(time) ?? null;
    if (!index || position === null) return null;
    return index.get(position);
  } catch {
    return null;
  }
}

function segmentBoundsAt(
  player: ShakaPlayerLike,
  active: ShakaVariantTrackLike | undefined,
  time: number,
): { start: number; end: number } | null {
  const segment = segmentAt(player, active, time);
  return segment ? { start: segment.startTime, end: segment.endTime } : null;
}

/** The segments of a higher quality the decode ladder tests (step 2). */
interface DecodeTestPlan {
  height: number;
  mimeType: string;
  initUri: string | null;
  segmentUris: string[];
}

/** The codec without its profile and level: "av01", "avc1". */
function codecKind(track: ShakaVariantTrackLike | undefined): string {
  return track?.videoCodec?.split(".")[0] ?? "";
}

/** What the decode ladder remembers a lesson by on this device. */
function lessonKeyOf(source: VideoSource): string {
  return shakaLessonKey(source);
}

/**
 * When a video's parts' init segments are fetched in the background (see
 * `warmInitSegments`): looked at this long after it loads, and again this
 * often up to INIT_WARM_CHECKS times, until it plays with
 * INIT_WARM_MIN_AHEAD_SECONDS in hand on a link at least
 * INIT_WARM_MIN_LINK_RATIO times its bitrate. On a slow or busy link they
 * only took room from the video's own segments: production's log showed
 * learners whose last requests were all these, with the video still
 * waiting for its first picture (14-15 Nov).
 */
const INIT_WARM_DELAY_MS = 15_000;
const INIT_WARM_CHECKS = 8;
const INIT_WARM_MIN_AHEAD_SECONDS = 10;
const INIT_WARM_MIN_LINK_RATIO = 4;
/** How many of them are fetched at once. */
const INIT_WARM_PARALLEL = 2;
/** More than this many is not a lesson's: nothing is fetched. */
const INIT_WARM_MAX = 400;

/**
 * Every distinct init segment of a DASH video's playing quality (the video
 * representations `height` tall, or all when unknown) and its audio, in
 * period order, from the manifest's text. Only the codecs playing (a lesson
 * can hold H.264 and AV1, Opus and AAC), when known. A lesson is packaged as one
 * period per key (about a minute each), each with its own init segment.
 * Read from the text, not from Shaka's manifest objects: its compiled
 * build renames the field that holds a segment's init segment.
 */
export function dashInitSegmentUris(
  mpd: string,
  manifestUrl: string,
  height: number | null,
  codecs: { video?: string | null; audio?: string | null } = {},
): string[] {
  const uris: string[] = [];
  // Compared by codec family ("av01", "avc1", "opus", "mp4a").
  const family = (codec: string | null | undefined) =>
    codec ? (codec.split(".")[0] ?? "") : null;
  const playing = { video: family(codecs.video), audio: family(codecs.audio) };
  if (typeof DOMParser === "undefined" || !/<MPD[\s>]/.test(mpd)) return uris;
  try {
    const doc = new DOMParser().parseFromString(mpd, "application/xml");
    const seen = new Set<string>();
    const base = (element: Element | null, from: string): string => {
      const own = element?.querySelector(":scope > BaseURL")?.textContent;
      return own ? new URL(own.trim(), from).toString() : from;
    };
    const root = base(doc.documentElement, manifestUrl);
    for (const period of Array.from(doc.getElementsByTagName("Period"))) {
      const periodBase = base(period, root);
      for (const set of Array.from(
        period.getElementsByTagName("AdaptationSet"),
      )) {
        const setBase = base(set, periodBase);
        const setTemplate = set.querySelector(":scope > SegmentTemplate");
        for (const rep of Array.from(
          set.getElementsByTagName("Representation"),
        )) {
          const mime =
            rep.getAttribute("mimeType") ?? set.getAttribute("mimeType") ?? "";
          const isVideo = mime.startsWith("video/");
          if (!isVideo && !mime.startsWith("audio/")) continue;
          if (
            isVideo &&
            height !== null &&
            Number(rep.getAttribute("height")) !== height
          ) {
            continue;
          }
          const wanted = isVideo ? playing.video : playing.audio;
          const codec = family(
            rep.getAttribute("codecs") ?? set.getAttribute("codecs"),
          );
          if (wanted && codec && codec !== wanted) continue;
          const template =
            rep.querySelector(":scope > SegmentTemplate") ?? setTemplate;
          const init = template?.getAttribute("initialization");
          if (!init) continue;
          const path = init
            .replace(/\$RepresentationID\$/g, rep.getAttribute("id") ?? "")
            .replace(/\$Bandwidth\$/g, rep.getAttribute("bandwidth") ?? "");
          const uri = new URL(path, base(rep, setBase)).toString();
          if (seen.has(uri)) continue;
          seen.add(uri);
          uris.push(uri);
        }
      }
    }
  } catch {
    // Only a head start: nothing is fetched.
    return [];
  }
  return uris;
}

/**
 * How many segments are fetched at once is looked at this often while the
 * video plays fast or is fetching several (`fetchSegmentsTogetherWhenNeeded`),
 * and every fifth time otherwise: at normal speed the answer is almost
 * always one.
 */
const PARALLEL_FETCH_CHECK_MS = 2_000;
const PARALLEL_FETCH_IDLE_CHECKS = 5;
/** At or under this speed, with one at a time, the look is the rare one. */
const PARALLEL_FETCH_IDLE_RATE = 1.5;
/**
 * More at once is taken up straight away; fewer only after it has been
 * enough for this long, so a few quick answers among slow ones do not
 * switch it down and up again (each change drops the fetches under way).
 */
const PARALLEL_FETCH_LOWER_AFTER_MS = 10_000;
/** One at a time from a seek until this long after it has ended. */
const PARALLEL_FETCH_SEEK_QUIET_MS = 1_000;

/**
 * How long the segment of the playing video at `time` plays for (seconds)
 * and whether its sound comes as segments of its own, from the manifest;
 * null when Shaka cannot say.
 */
function segmentShapeAt(
  player: ShakaPlayerLike,
  manifest: () => ShakaManifestLike | null,
  time: number,
): { seconds: number; streams: number } | null {
  try {
    const active = player.getVariantTracks().find((track) => track.active);
    if (!active) return null;
    const variant = manifest()?.variants.find(
      (candidate) => String(candidate.id) === String(active.id),
    );
    const index = (variant?.video ?? variant?.audio)?.segmentIndex;
    if (!index) return null;
    const position = index.find(time);
    const segment = position === null ? null : index.get(position);
    if (!segment) return null;
    const seconds = segment.endTime - segment.startTime;
    if (!(seconds > 0)) return null;
    return { seconds, streams: variant?.video && variant.audio ? 2 : 1 };
  } catch {
    return null;
  }
}

/**
 * The buffer ahead grows with the connection, as YouTube's does, instead of
 * staying at the source's goal (60s for a lesson). Checked this often while
 * the video plays.
 */
const ADAPTIVE_BUFFER_CHECK_MS = 10_000;
/** The connection this many times the playing bitrate: up to this far ahead. */
const ADAPTIVE_BUFFER_FAST_RATIO = 4;
const ADAPTIVE_BUFFER_FAST_SECONDS = 600;
/** This many times: three minutes. Less: the source's own goal. */
const ADAPTIVE_BUFFER_GOOD_RATIO = 2;
const ADAPTIVE_BUFFER_GOOD_SECONDS = 180;
/**
 * What the buffer (ahead and behind) may hold. Chrome keeps about 150 MB of
 * video per page before it evicts; more ahead than fits would be fetched
 * only to be thrown away.
 */
const ADAPTIVE_BUFFER_MEMORY_BYTES = 110 * 1024 * 1024;
/** A goal is changed only when the new one differs by more than this. */
const ADAPTIVE_BUFFER_STEP_SECONDS = 20;

/**
 * How far ahead to buffer: the source's goal on a connection under twice
 * the playing bitrate; three minutes on one at least twice as fast; up to
 * ten on one four times as fast. A lesson shorter than that is buffered
 * whole (Shaka stops at its end). Never more than the memory budget holds
 * at this bitrate, the part kept behind included, and never under the
 * source's goal.
 */
export function adaptiveBufferingGoal(options: {
  baseGoal: number;
  bufferBehind: number;
  bandwidth: number | null;
  bitrate: number | null;
  /**
   * The highest bitrate the video may switch up to: the memory budget is
   * reckoned at it, so a switch up never overfills the browser's buffer
   * (an overfilled one refuses segments and can hold playback still).
   */
  maxBitrate?: number | null;
  remaining: number;
}): number {
  const { baseGoal, bufferBehind, bandwidth, bitrate, remaining } = options;
  const budgetBitrate = Math.max(bitrate ?? 0, options.maxBitrate ?? 0);
  if (!bandwidth || !bitrate || bandwidth <= 0 || bitrate <= 0) return baseGoal;
  const ratio = bandwidth / bitrate;
  const wanted =
    ratio >= ADAPTIVE_BUFFER_FAST_RATIO
      ? ADAPTIVE_BUFFER_FAST_SECONDS
      : ratio >= ADAPTIVE_BUFFER_GOOD_RATIO
        ? ADAPTIVE_BUFFER_GOOD_SECONDS
        : baseGoal;
  const fits =
    (ADAPTIVE_BUFFER_MEMORY_BYTES * 8) / budgetBitrate - bufferBehind;
  const goal = Math.min(
    wanted,
    fits,
    Number.isFinite(remaining) && remaining > 0 ? remaining + 1 : wanted,
  );
  return Math.max(baseGoal, Math.round(goal));
}

/** A response this big is a video segment, not a manifest or a key. */
const MEASURED_SEGMENT_MIN_BYTES = 100_000;

/**
 * The speed recent segment downloads showed (bits per second, latency
 * included), from the browser's own timing of them; null with too few.
 * Shaka's estimate runs far below the link: a lesson whose 1.3 MB 1080p
 * segments arrived in 0.9s was estimated at under 1 Mbps.
 */
function measuredSegmentBandwidth(): number | null {
  if (typeof performance === "undefined") return null;
  const speeds: number[] = [];
  const entries = performance.getEntriesByType(
    "resource",
  ) as PerformanceResourceTiming[];
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (!/\.(?:m4s|ts|mp4)(?:[?#]|$)/u.test(entry.name)) continue;
    if (entry.encodedBodySize < MEASURED_SEGMENT_MIN_BYTES) continue;
    const seconds =
      (entry.responseEnd - (entry.requestStart || entry.startTime)) / 1000;
    if (seconds > 0) speeds.push((entry.encodedBodySize * 8) / seconds);
    if (speeds.length === 6) break;
  }
  if (speeds.length < 2) return null;
  speeds.sort((left, right) => left - right);
  return speeds[Math.floor(speeds.length / 2)]!;
}

export class ShakaVideoEngine extends MediaElementEngineBase {
  readonly name = "shaka";

  readonly #runtimeLoader: ShakaRuntimeLoader;
  readonly #shakaListeners = new Map<string, ShakaListener>();
  readonly #qualityTracks = new Map<string, ShakaVariantTrackLike>();
  readonly #audioTracks = new Map<string, ShakaAudioTrackLike>();
  readonly #textTracks = new Map<string, ShakaTextTrackLike>();
  #runtime: ShakaRuntimeLike | null = null;
  #attachTurn = 0;
  /** The player whose attach has not ended yet (see `endOrAbandon`). */
  #attachingPlayer: ShakaPlayerLike | null = null;
  #player: ShakaPlayerLike | null = null;
  #requestFilter: ReturnType<
    typeof createShakaNetworkingFilters
  >["requestFilter"] = null;
  #responseFilter: ReturnType<
    typeof createShakaNetworkingFilters
  >["responseFilter"] = null;
  #adoptedPreloadSession: EarlyShakaPreloadSession | null = null;
  /** The hidden element the next video is prepared in (see setStandbyMedia). */
  #standbyMedia: HTMLMediaElement | null = null;
  /** Settles once the player last playing in the standby element is gone. */
  #standbyReleased: Promise<void> = Promise.resolve();
  /** A stopped or replaced player still letting go of the element. */
  #teardown: Promise<void> = Promise.resolve();
  /**
   * `#teardown` up to the old player's end, without the new player's attach
   * that follows it: a detach or destroy waits for this much only, and
   * `endOrAbandon` sees to an attach that never ends.
   */
  #oldPlayerGone: Promise<void> = Promise.resolve();
  /** Players `endOrAbandon` gave up on. */
  readonly #givenUp = new WeakSet<ShakaPlayerLike>();
  /** Streaming failures retried in a row (see `retryFailedStreaming`). */
  #streamingRetries = 0;
  /** The generation of the load most recently started (see `load`). */
  #loadGeneration = 0;
  /** Runs while a stream that failed offline waits (see `waitForLine`). */
  #linePoll: number | null = null;
  /**
   * Where the video last stood while it was playing well, and unified recovery
   * state across media/decode/interruption reloads (playing intent, speed,
   * manual/capped quality, recovery position and history).
   */
  #lastGoodTime: number | null = null;
  readonly #recoveryState = new PlaybackRecoveryStateManager();
  /** The reload past the place has been made (see SKIP_PAST_FALLBACK_SECONDS). */
  #skippedPast = false;
  /**
   * The last segment download that failed for a reason that passes (no
   * answer, a timeout, 5xx), while no segment has arrived since; null once
   * one does. Set, a stall is the network's, never the video's.
   */
  #networkTrouble: VideoEngineError | null = null;
  /** `MEDIA_STUCK` is on screen: later errors of this load would hide it. */
  #stuckShown = false;
  /**
   * The decode-error ladder (see `decodeLadder.ts`): when decode errors
   * happened lately; the highest quality allowed (a hard limit, applied
   * before every load, so a quality chosen by hand is held too); the
   * quality that failed, to come back to; the media time past which the
   * higher quality is tested; whether the lesson stays lower; the spots
   * that failed; the background test's state; and whether it came back up.
   */
  #decodeErrorTimes: number[] = [];
  /** When the ladder last acted: the same failure reported twice (by
   * Shaka and by the video element) is not a second one. */
  #decodeHandledAt = 0;
  /** Reloads repeated for the last failure (at most one). */
  #decodeRepeats = 0;
  #decodeLastReload: {
    startTime: number;
    playing: boolean;
    rate: number;
  } | null = null;
  #decodeCap: number | null = null;
  /** The heights above the cap, which Shaka leaves out of its tracks. */
  #decodeLimited: number[] = [];
  /** What each height needs of the line, also once it has left the tracks. */
  #decodeBandwidths = new Map<number, number>();
  #decodeCapFrom: number | null = null;
  #decodeCapUntil: number | null = null;
  #decodeTempCap = false;
  #decodeStayLower = false;
  #decodeSpots: {
    start: number;
    end: number;
    heights: number[];
    skipped: boolean;
    /** Failed ahead of the video, not yet dealt with there (a refused append). */
    announce: boolean;
  }[] = [];
  /** "waiting": the line cut it off; again once a segment has arrived. */
  #decodeProbe: "idle" | "running" | "waiting" | "done" = "idle";
  #decodeTestCutOff = false;
  /** What the background test fetches, or why it cannot run. */
  #decodeTestPlan: DecodeTestPlan | string | null = null;
  /**
   * The buffer goal held short of a failed spot ahead (`setDecodeFence`),
   * and the goal it replaced.
   */
  #decodeFence: {
    goal: number;
    normal: number;
    normalRebuffer: number;
    at: number;
  } | null = null;
  #decodeApproachTimer: number | undefined;
  /**
   * The quality the learner chose by hand when the ladder stepped down:
   * kept chosen by hand through its loads (at most the cap), and taken
   * again when it comes back up. Cleared by a choice of the learner's own.
   */
  #decodeManualHeight: number | null = null;
  #decodeSelecting = false;
  /** Raised at the error screen: a ladder reload still queued is dropped. */
  #decodeStops = 0;
  #decodeCameBackUp = false;
  /** When the lesson was loaded again for a failed sound output, if it was. */
  #soundFailedAt: number | null = null;
  #soundReloadRepeated = false;
  /** Loads for it in this lesson, at most SOUND_RELOAD_LIMIT. */
  #soundReloads = 0;
  /** The video element's error then: met again, it is the same failure. */
  #soundMediaError: MediaError | null = null;
  /** Good playback since, for forgetting it. */
  #soundGoodMs = 0;
  /** The source and options of the load most recently asked for. */
  #lastLoad: { src: string; options: VideoLoadOptions } | null = null;
  #timedOutLoadRetries = 0;
  /** The next load takes no standby or preload (reloadAfterInterruption). */
  #nextLoadClean = false;
  /** When each reload after an interruption outside a load began. */
  #interruptionReloads: number[] = [];
  #interruptionReloadInFlight = false;
  /** The watchdog's timer and what it last saw (see `watchPlayback`). */
  #watchdog: number | null = null;
  #watchdogMedia: HTMLMediaElement | null = null;
  #lastPlayheadTime = -1;
  #playheadStillSince = 0;
  #lastFrameCount = -1;
  #framesStillSince = 0;
  #waitingForKeySince = 0;
  /** The licence request of the player the lesson is loaded on. */
  #keyWait: ShakaLicenceWait | null = null;
  #keyNoticeTimer: ReturnType<typeof setTimeout> | null = null;
  /** The key failure of the lesson on the player, since it was loaded. */
  #keyFailure: VideoEngineError | null = null;
  /** The lesson being loaded has the player (see `installNetworkingFilters`). */
  #sourceOnPlayer = false;
  /** Starved with nothing ahead since (see WATCHDOG_STARVED_MS); 0 if not. */
  #starvedSince = 0;
  /** When the starved stream was nudged in the current episode; 0 if not. */
  #starvedNudgedAt = 0;
  readonly #starvedNudgeTracker = new StarvedNudgeTracker();
  readonly #pressureController = new AutoQualityPressureController((height) =>
    this.keepLoweredLimit(height),
  );
  #rvfcPending = false;
  #lastMeasuredVideoLagSec: number | null = null;
  #pictureClock = new PictureClock();
  #lastMeasuredVideoLagAt = 0;
  /**
   * Up to where (seconds of video) a picture taller than Auto's limit was
   * loaded at the last step down.
   */
  #tallerLoadedTo = 0;
  readonly #streamCapabilityChecks = new Map<string, Promise<boolean>>();
  /** Seconds a chosen quality waited for data (see CHOSEN_QUALITY_WAIT_MS). */
  #chosenQualityWaits: number[] = [];
  #chosenQualityWaitSince = 0;
  /** The playhead the starved check last saw. */
  #starvedLastTime = -1;
  /** When one track was first seen far ahead of the other (see above). */
  #tracksApartSince = 0;
  /** The lagging track, while that lasts. */
  #tracksApartLagging: "audio" | "video" | null = null;
  /** Segments of the lagging track answered when it was first seen. */
  #tracksApartAnswered = 0;
  /**
   * Segments asked for and answered for each track (see
   * `watchSegmentActivity`); the difference is what is still on its way.
   * A failed request is never answered, so it counts as on its way: a
   * track waiting on the network is never taken for a broken file.
   */
  #segmentsAsked = { audio: 0, video: 0 };
  #segmentsAnswered = { audio: 0, video: 0 };
  /** Addresses of the newest pieces of picture that arrived. */
  readonly #pictureAddresses = new Set<string>();
  /** The newest segment request asked for, and the newest answered. */
  #lastSegmentRequestAt = 0;
  #lastSegmentResponseAt = 0;
  #segmentActivityFilters: {
    player: ShakaPlayerLike;
    request: ShakaRequestFilterLike;
    response: ShakaResponseFilterLike;
  } | null = null;
  #stopWatchingSpeculativePreloads: (() => void) | null = null;
  /** Stops growing the buffer with the connection (see `growBufferWithConnection`). */
  #stopAdaptiveBuffer: (() => void) | null = null;
  /** A caller limited the buffer (`setBufferAheadLimit`): it is not grown. */
  #bufferAheadLimited = false;
  #bufferAheadLimitSeconds: number | null = null;
  /** The goal the adaptive buffer set, or null while it is the source's. */
  #adaptiveGoal: number | null = null;
  /** Drops a source's streaming settings still waiting for its first frame. */
  #cancelDeferredStreaming: (() => void) | null = null;
  /** Turns a preload's segment prefetch off now (see `lowerPrefetchLater`). */
  #lowerPrefetchNow: (() => void) | null = null;
  /** Stops waiting to turn a preload's segment prefetch off. */
  #cancelPrefetchOff: (() => void) | null = null;
  /** Stops `fetchSegmentsTogetherWhenNeeded` for the load it was made for. */
  #stopParallelFetch: (() => void) | null = null;
  /**
   * The tallest picture automatic quality may choose while the lesson's
   * heavy opening plays (see `start-need.ts`); null for no limit.
   */
  #startNeedMaxHeight: number | null = null;
  #stopStartNeed: (() => void) | null = null;
  /** Back to one segment at a time now: a seek is starting. */
  #pauseParallelFetch: (() => void) | null = null;
  /** The place the learner last sought to (see `keepLearnerSeekTarget`). */
  #learnerSeek: { target: number; at: number; restores: number } | null = null;
  #autoQuality = true;
  /** The picked height that strains (`pickedqualitystrain`), until another choice. */
  #strainedPick: number | null = null;
  /** The quality the viewer picked since the current load, if any. */
  #qualityChoice: "auto" | "manual" | null = null;
  /**
   * The height the current source holds at while its video segments come
   * from the device (see `holdVideoHeight`); null once released.
   */
  #heldHeight: number | null = null;
  /** Watches the responses for the first video segment from the network. */
  #holdReleaseFilter: ShakaResponseFilterLike | null = null;
  /** The element whose picture `hideOutgoingVideo` hid, until revealed. */
  #hiddenMedia: HTMLMediaElement | null = null;
  readonly #still = new ReloadStill();
  /**
   * The second element, from the moment a locked lesson was moved into it
   * to load again until its first frame or a later load: a failure there
   * may be the second decoder refused (see `secondElementOnTrial`).
   */
  #secondTrial: HTMLMediaElement | null = null;
  /**
   * The code of the load failure the second element was left for, until
   * the plain repeat is loaded: Shaka's error event may tell of it again.
   */
  #leftSecondWith: string | null = null;
  #selectedTextTrackId: string | null = null;
  #browserSupported: boolean | null = null;

  constructor(options: ShakaVideoEngineOptions = {}) {
    super();
    this.#runtimeLoader = options.runtimeLoader ?? defaultShakaRuntimeLoader;
    keepResourceTimings();
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.handleOnline);
    }
  }

  /** The network is back: a stream waiting for it is asked for at once. */
  private readonly handleOnline = (): void => {
    if (this.#linePoll === null) return;
    this.stopWaitingForLine();
    const player = this.#player;
    if (!player?.retryStreaming || this.getSnapshot().lifecycle !== "ready") {
      return;
    }
    markPlayback("streaming-retry-online");
    // The tries made offline say nothing about the line now: when this one
    // comes too early, the next follows soon. Never 0 after a failure, or
    // `streamingrecovered` would not be sent.
    this.#streamingRetries = Math.min(this.#streamingRetries, 1);
    player.retryStreaming(0.1);
  };

  /**
   * Leaves a stream that failed offline standing until `handleOnline`. Shaka
   * is not asked to retry later: while its timer for that runs, it ignores
   * every other call to retry, and the video waited up to 8 s with the line
   * back. The poll finds a line that came back without an `online` event,
   * and tries anyway now and then: a browser can say it is offline on a line
   * that works. It ends with the wait, not with the first segment: sound and
   * picture fail apart, and one may still stand when the other goes on.
   *
   * A live stream does not stand: Shaka's own handling of a live failure
   * asks for it again within a second, offline too.
   */
  private waitForLine(): void {
    if (this.#linePoll !== null) return;
    const triesEvery =
      (STREAMING_RETRY_MAX_DELAY_SECONDS * 1_000) / OFFLINE_POLL_MS;
    let polls = 0;
    this.#linePoll = window.setInterval(() => {
      // An error is shown, or a failure came while the player was closing.
      if (this.getSnapshot().lifecycle !== "ready") {
        this.stopWaitingForLine();
        return;
      }
      polls += 1;
      if (!browserOffline()) this.handleOnline();
      else if (polls % triesEvery === 0) this.#player?.retryStreaming?.(0);
    }, OFFLINE_POLL_MS);
  }

  private stopWaitingForLine(): void {
    if (this.#linePoll === null) return;
    window.clearInterval(this.#linePoll);
    this.#linePoll = null;
  }

  setStandbyMedia(media: HTMLMediaElement | null): void {
    if (this.#standbyMedia === media) return;
    // It may be the element holding the kept picture.
    this.#still.drop();
    const previous = this.#standbyMedia;
    this.assignStandbyMedia(media);
    if (previous) void this.dropStandbyPreparedIn(previous);
    if (!media) {
      this.#stopWatchingSpeculativePreloads?.();
      this.#stopWatchingSpeculativePreloads = null;
      return;
    }
    this.#stopWatchingSpeculativePreloads ??= onSpeculativeShakaPreload(
      (session) => void this.prepareStandby(session),
    );
  }

  override getCapabilities(): VideoEngineCapabilities {
    const base = super.getCapabilities();
    return {
      ...base,
      browserSupported: this.#browserSupported ?? base.browserSupported,
      adaptiveStreaming: true,
      drm:
        typeof navigator !== "undefined" &&
        "requestMediaKeySystemAccess" in navigator,
    };
  }

  override setPlaybackRate(rate: number): void {
    const previousRate = this.desiredPlaybackRate;
    super.setPlaybackRate(rate);
    this.#lastMeasuredVideoLagSec = null;
    this.#lastMeasuredVideoLagAt = 0;
    // Back at the speed the limit was lowered at (a press for 2x let go, the
    // learner's own speed set as a page opens), it is as needed as it was.
    const loweredAt = this.keepsLoweredLimit() ? keptAutoLimit()?.rate : null;
    const clearCap =
      rate < previousRate && rate <= 1.25 && rate < (loweredAt ?? Infinity);
    this.#pressureController.notePlaybackTransition(Date.now(), { clearCap });
    const player = this.#player;
    const runtime = this.#runtime;
    const source = this.getSnapshot().source;
    if (clearCap && this.#autoQuality && player && runtime && source) {
      player.configure({ abr: this.abrConfiguration(source, runtime) });
    }
    if (rate > previousRate && player && runtime && source) {
      this.cutLoadedAboveLimit(player, source, runtime);
    }
    if (player && rate > 1 && this.isAv1CurrentlyActive(player)) {
      const active = player.getVariantTracks().find((track) => track.active);
      if (active) this.warmStreamCodecCapability(active, rate);
    }
  }

  async load(
    source: VideoSource,
    options: VideoLoadOptions = {},
  ): Promise<void> {
    if (this.#lastLoad?.src !== source.src) {
      // Another video: what the last one's decoder could not take says
      // nothing about this one.
      this.#recoveryState.resetForNewSource();
      this.#skippedPast = false;
      this.#networkTrouble = null;
      this.#soundFailedAt = null;
      this.#soundReloads = 0;
      this.#decodeErrorTimes = [];
      this.#decodeSpots = [];
      this.#decodeFence = null;
      this.#decodeManualHeight = null;
      window.clearTimeout(this.#decodeApproachTimer);
      this.#decodeApproachTimer = undefined;
      this.#decodeProbe = "idle";
      this.#decodeTestCutOff = false;
      this.#decodeCameBackUp = false;
      this.#decodeTempCap = false;
      this.#decodeCapUntil = null;
      // A lesson that could not decode its higher quality here lately
      // stays at the lower one (step 3), from its first segment.
      const lower = rememberedLowerHeight(lessonKeyOf(source));
      this.#decodeCap = lower;
      this.#decodeLimited = rememberedLimitedHeights(lessonKeyOf(source));
      this.#decodeBandwidths.clear();
      this.#decodeCapFrom = null;
      this.#decodeStayLower = lower !== null;
      this.#lastGoodTime = null;
      this.#timedOutLoadRetries = 0;
      this.#starvedNudgeTracker.reset();
      this.#pressureController.reset(
        Date.now(),
        source.streaming?.stepDownReachesScreen !== false,
      );
      this.#streamCapabilityChecks.clear();
    }
    this.forgetTallerLoaded();
    this.#secondTrial = null;
    this.#lastLoad = { src: source.src, options };
    this.#stuckShown = false;
    // A hovered lesson's preload asks for its licence as a warm-up (counted at
    // a fraction): this is the lesson opened, so its requests are real now.
    releaseEarlyShakaLicence(source);
    // Asked for by a reload after an interruption (reloadAfterInterruption).
    const startClean = this.#nextLoadClean;
    this.#nextLoadClean = false;
    let interruptions = 0;
    for (let attempt = 0; ;) {
      try {
        // After an interruption, the load takes nothing prepared before
        // (no standby, no preload): whatever cut it off cannot again.
        await this.loadOnce(
          source,
          options,
          attempt,
          interruptions,
          startClean || interruptions > 0,
        );
        this.warmInitSegments(source);
        this.growBufferWithConnection(source);
        this.fetchSegmentsTogetherWhenNeeded(source);
        return;
      } catch (error) {
        if (!(error instanceof LoadRetry)) throw error;
        const generation = this.#loadGeneration;
        if (error.interrupted) {
          const delayMs =
            INTERRUPTED_LOAD_RETRY_DELAYS_MS[interruptions] ??
            INTERRUPTED_LOAD_RETRY_DELAYS_MS.at(-1) ??
            1_000;
          interruptions += 1;
          markPlayback("load-interrupted-retry", {
            attempt: interruptions,
            code: error.failure.code,
            delayMs,
          });
          this.emit("streamingretry", {
            attempt: interruptions,
            delaySeconds: delayMs / 1000,
            code: error.failure.code,
            httpStatus: null,
            offline: false,
          });
          await delay(delayMs);
          if (!this.isCurrentOperation(generation)) return;
          await this.rebuildPlayer();
          if (!this.isCurrentOperation(generation)) return;
          continue;
        }
        const offline = browserOffline();
        const delayMs = offline
          ? LOAD_RETRY_OFFLINE_WAIT_MS
          : LOAD_RETRY_FIRST_DELAY_MS * 2 ** attempt;
        attempt += 1;
        const httpStatus = networkFailureHttpStatus(error.failure);
        markPlayback("load-retry", {
          attempt,
          delayMs,
          code: error.failure.code,
          status: httpStatus,
          offline,
        });
        this.emit("streamingretry", {
          attempt,
          delaySeconds: delayMs / 1000,
          code: error.failure.code,
          httpStatus,
          offline,
        });
        if (offline) await waitForOnline(delayMs);
        else await delay(delayMs);
        // Another load, a stop or the teardown came meanwhile: that one
        // has the player now.
        if (!this.isCurrentOperation(generation)) return;
      }
    }
  }

  /**
   * Grows the buffer ahead with the connection while the video plays
   * (`adaptiveBufferingGoal`), for as long as this load lasts. A source
   * whose goal is under a minute (a low-memory phone, a muted hero video)
   * keeps it.
   */
  private growBufferWithConnection(source: VideoSource): void {
    this.#stopAdaptiveBuffer?.();
    this.#adaptiveGoal = null;
    const player = this.#player;
    const runtime = this.#runtime;
    const media = this.mediaElement;
    if (!player || !runtime || !media) return;
    const streaming = createShakaConfiguration(source, runtime).streaming as
      Record<string, unknown> | undefined;
    const baseGoal = Number(streaming?.bufferingGoal);
    const bufferBehind = Number(streaming?.bufferBehind);
    if (!(baseGoal >= 60)) return;
    const generation = this.#loadGeneration;
    const check = (): void => {
      if (this.#player !== player || !this.isCurrentOperation(generation)) {
        stop();
        return;
      }
      if (this.#bufferAheadLimited || this.#decodeFence || media.paused) {
        return;
      }
      const active = player.getVariantTracks().find((track) => track.active);
      const bandwidth =
        measuredSegmentBandwidth() ??
        player.getStats?.()?.estimatedBandwidth ??
        null;
      const goal = adaptiveBufferingGoal({
        baseGoal,
        bufferBehind: Number.isFinite(bufferBehind) ? bufferBehind : 30,
        bandwidth,
        bitrate: active?.bandwidth ?? null,
        maxBitrate: player
          .getVariantTracks()
          .reduce((top, track) => Math.max(top, track.bandwidth ?? 0), 0),
        remaining: media.duration - media.currentTime,
      });
      const current = this.#adaptiveGoal ?? baseGoal;
      if (Math.abs(goal - current) <= ADAPTIVE_BUFFER_STEP_SECONDS) return;
      this.#adaptiveGoal = goal === baseGoal ? null : goal;
      player.configure({ streaming: { bufferingGoal: goal } });
      markPlayback("buffer-goal", {
        goal,
        bandwidth: bandwidth === null ? null : Math.round(bandwidth),
        bitrate: active?.bandwidth ?? null,
      });
    };
    const timer = setInterval(check, ADAPTIVE_BUFFER_CHECK_MS);
    const stop = (): void => {
      clearInterval(timer);
      if (this.#stopAdaptiveBuffer === stop) this.#stopAdaptiveBuffer = null;
    };
    this.#stopAdaptiveBuffer = stop;
  }

  /**
   * Fetches several segments at once for as long as one at a time cannot
   * keep up with the video (`parallelSegmentFetchCount`: how fast it plays,
   * how long its segments are, how long one takes to arrive),
   * through Shaka's segment prefetch, for as long as this load lasts. At
   * normal speeds that is never, and nothing here touches the player.
   *
   * A seek runs without it (see `SHAKA_SEGMENT_PREFETCH_LIMIT`: with prefetch
   * on, a seek that cancelled an init segment left playback waiting for
   * good). The limit goes to the source's own before the seek starts, which
   * empties Shaka's prefetch, init segments included, and comes back once
   * the seek has been over for a moment. Scrubbing, which limits the buffer,
   * stays at one too.
   */
  private fetchSegmentsTogetherWhenNeeded(source: VideoSource): void {
    this.#stopParallelFetch?.();
    const player = this.#player;
    const runtime = this.#runtime;
    const media = this.mediaElement;
    if (!player || !runtime || !media) return;
    if (typeof performance === "undefined") return;
    const generation = this.#loadGeneration;
    const ownLimit = Number(
      (
        createShakaConfiguration(source, runtime).streaming as
          Record<string, unknown> | undefined
      )?.segmentPrefetchLimit ?? 0,
    );
    /** How many are fetched at once now; 1 while the player is untouched. */
    let count = 1;
    let fewerWantedSince = 0;
    let quietUntil = 0;
    let idleChecks = 0;
    let lastRate = 1;
    /** Asked for once a load: Shaka logs a warning each time. */
    let held: ShakaManifestLike | null = null;
    const manifest = () => (held ??= player.getManifest?.() ?? null);
    const current = (): boolean =>
      this.#player === player && this.isCurrentOperation(generation);
    /**
     * The speed the video is set to. Shaka's own figure, the one its
     * prefetch multiplies by: while Shaka holds a video that ran out of
     * data, the element's rate is 0 and Shaka's is still the set speed.
     */
    const setRate = (): number => {
      let rate = Number.NaN;
      try {
        rate = Math.abs(player.getPlaybackRate?.() ?? media.playbackRate);
      } catch {
        // Between loads Shaka has no rate to give: the last one stands.
      }
      if (rate > 0) lastRate = rate;
      return lastRate;
    };
    const apply = (
      next: number,
      rate: number,
      detail?: Record<string, unknown>,
    ): void => {
      // Never set while it has always been one: the player is as it was.
      if (next <= 1 && count <= 1) return;
      const limit = next > 1 ? segmentPrefetchLimitFor(next, rate) : ownLimit;
      const set = player.getConfiguration?.()?.streaming?.segmentPrefetchLimit;
      // A preload's own prefetch is still on (`lowerPrefetchLater` turns it
      // off when nothing is lost by it) and fetches at least as many: left
      // alone, since any change here drops what it has fetched.
      const preloadCovers =
        this.#cancelPrefetchOff !== null &&
        typeof set === "number" &&
        set >= limit;
      if (
        !preloadCovers &&
        (typeof set !== "number" || Math.abs(set - limit) > 1e-6)
      ) {
        // This decides the limit now, not the wait for a preload's to end.
        if (next > 1) this.#cancelPrefetchOff?.();
        player.configure({ streaming: { segmentPrefetchLimit: limit } });
      }
      if (next !== count) {
        markPlayback("parallel-fetch", { count: next, rate, ...detail });
      }
      count = next;
    };
    const check = (rare = false): void => {
      if (!current()) {
        stop();
        return;
      }
      // A preload taken over plays with its own settings until its first
      // frame (`applyStreamingAfterFirstFrame`): nothing is set before.
      if (this.#cancelDeferredStreaming) return;
      const now = performance.now();
      const rate = setRate();
      if (media.seeking || now < quietUntil || this.#bufferAheadLimited) {
        fewerWantedSince = 0;
        apply(1, rate, { reason: "seek" });
        return;
      }
      if (rare && count <= 1 && rate <= PARALLEL_FETCH_IDLE_RATE) {
        idleChecks = (idleChecks + 1) % PARALLEL_FETCH_IDLE_CHECKS;
        if (idleChecks !== 0) return;
      }
      const shape = segmentShapeAt(player, manifest, media.currentTime);
      const measured = measureSegmentFetches(
        performance.getEntriesByType("resource") as PerformanceResourceTiming[],
        now,
      );
      const wanted = parallelSegmentFetchCount({
        rate,
        segmentSeconds: shape?.seconds ?? null,
        fetchSeconds: measured.fetchSeconds,
        bandwidth: measured.bandwidth,
        bitrate:
          shape && measured.meanBytes !== null
            ? (measured.meanBytes * 8 * shape.streams) / shape.seconds
            : null,
      });
      const detail = {
        segment: shape?.seconds ?? null,
        fetch:
          measured.fetchSeconds === null
            ? null
            : Math.round(measured.fetchSeconds * 1000),
      };
      if (wanted >= count) {
        fewerWantedSince = 0;
        apply(wanted, rate, detail);
        return;
      }
      if (fewerWantedSince === 0) fewerWantedSince = now;
      if (now - fewerWantedSince >= PARALLEL_FETCH_LOWER_AFTER_MS) {
        fewerWantedSince = 0;
        apply(wanted, rate, detail);
        return;
      }
      // Kept for now, at the speed the video plays at now.
      apply(count, rate);
    };
    const pause = (): void => {
      if (!current()) {
        stop();
        return;
      }
      quietUntil = performance.now() + PARALLEL_FETCH_SEEK_QUIET_MS;
      fewerWantedSince = 0;
      apply(1, setRate(), { reason: "seek" });
      // Looked at again as soon as the seek has been over that long, not
      // at the next regular look: at 16× that wait empties the buffer.
      clearTimeout(afterSeek);
      afterSeek = setTimeout(check, PARALLEL_FETCH_SEEK_QUIET_MS + 50);
    };
    // Shaka hears the same event first (it listened first), so its rate
    // is the new one by now.
    const onRateChange = (): void => check();
    let afterSeek: ReturnType<typeof setTimeout> | undefined;
    const timer = setInterval(() => check(true), PARALLEL_FETCH_CHECK_MS);
    const stop = (): void => {
      clearInterval(timer);
      clearTimeout(afterSeek);
      media.removeEventListener("ratechange", onRateChange);
      media.removeEventListener("seeking", pause);
      media.removeEventListener("seeked", pause);
      if (this.#stopParallelFetch === end) {
        this.#stopParallelFetch = null;
        this.#pauseParallelFetch = null;
      }
    };
    // Stopped from outside (another load, an unload, the teardown): the
    // video still on the player goes back to its own limit, so the next
    // one does not start with this one's.
    const end = (): void => {
      const together = count > 1;
      stop();
      if (!together || this.#player !== player) return;
      count = 1;
      try {
        player.configure({ streaming: { segmentPrefetchLimit: ownLimit } });
      } catch {
        // The player is on its way out.
      }
    };
    media.addEventListener("ratechange", onRateChange);
    // A seek made on the element itself, not through `seek`: late, but
    // before Shaka fetches for the new place (as `lowerPrefetchLater`).
    media.addEventListener("seeking", pause);
    media.addEventListener("seeked", pause);
    this.#stopParallelFetch = end;
    this.#pauseParallelFetch = pause;
    check();
  }

  /**
   * Fetches the init segment of every part of the video in the background,
   * a few seconds after it loads. A seek into a part not reached yet needed
   * two downloads one after the other, that part's init segment and then
   * its media segment, and for a part nobody watched lately both came cold
   * from storage through the CDN (about a second each): two seconds of
   * loader on any connection. The init segments are a kilobyte each and
   * kept by the browser for a year (`immutable`), so after this a seek
   * waits for its media segment only. The same request filter as the
   * player's own requests makes the same addresses, which the browser's
   * cache then answers. Skipped when the viewer asked to save data.
   */
  private warmInitSegments(source: VideoSource): void {
    const player = this.#player;
    if (!player || typeof fetch !== "function") return;
    const connection = (
      navigator as Navigator & { connection?: { saveData?: boolean } }
    ).connection;
    if (connection?.saveData) return;
    const generation = this.#loadGeneration;
    const current = () =>
      this.#player === player && this.isCurrentOperation(generation);
    // Asked for as the player's own requests are: the same request filter
    // (the media origin, tokens, cache keys) makes the same addresses, which
    // the browser's cache then answers.
    const filtered = async (
      type: VideoNetworkRequest["type"],
      uri: string,
    ): Promise<VideoNetworkRequest> => {
      const request: VideoNetworkRequest = {
        type,
        uris: [uri],
        method: "GET",
        headers: {},
        body: null,
        allowCrossSiteCredentials: false,
      };
      await source.networking?.requestFilter?.(request);
      return request;
    };
    const fetchFiltered = async (
      type: VideoNetworkRequest["type"],
      uri: string,
    ): Promise<Response> => {
      const request = await filtered(type, uri);
      return fetch(request.uris[0] ?? uri, {
        headers: request.headers,
        priority: "low",
      } as RequestInit);
    };
    let checks = 0;
    const warmWhenRoomy = async (): Promise<void> => {
      if (!current()) return;
      const media = this.mediaElement;
      const active = player.getVariantTracks().find((track) => track.active);
      const bandwidth =
        measuredSegmentBandwidth() ??
        player.getStats?.()?.estimatedBandwidth ??
        0;
      const roomy =
        media !== null &&
        !media.paused &&
        bufferedAheadSeconds(media) >= INIT_WARM_MIN_AHEAD_SECONDS &&
        (active?.bandwidth ?? 0) > 0 &&
        bandwidth >= (active?.bandwidth ?? 0) * INIT_WARM_MIN_LINK_RATIO;
      if (!roomy) {
        checks += 1;
        if (checks < INIT_WARM_CHECKS) {
          setTimeout(() => void warmWhenRoomy(), INIT_WARM_DELAY_MS);
        }
        return;
      }
      let manifestUrl: string;
      let mpd = source.inlinedManifest ?? "";
      try {
        // The source's address may be relative to the media origin, which
        // only the request filter knows.
        const request = await filtered("manifest", source.src);
        manifestUrl = new URL(
          request.uris[0] ?? source.src,
          globalThis.location?.href,
        ).toString();
        if (!/^https?:/i.test(manifestUrl)) return;
        if (!mpd) {
          // Not handed over with the source: the manifest's few kilobytes
          // once more (the init segments it lists are what saves the time).
          const response = await fetch(manifestUrl, {
            headers: request.headers,
            priority: "low",
          } as RequestInit);
          if (!response.ok) throw new Error(String(response.status));
          mpd = await response.text();
        }
      } catch {
        markPlayback("init-warm", { count: 0, manifest: "unreadable" });
        return;
      }
      if (!current()) return;
      const uris = dashInitSegmentUris(
        mpd,
        manifestUrl,
        active?.height ?? null,
        { video: active?.videoCodec, audio: active?.audioCodec },
      );
      markPlayback("init-warm", {
        count: uris.length,
        inline: Boolean(source.inlinedManifest),
      });
      if (uris.length < 2 || uris.length > INIT_WARM_MAX) return;
      let next = 0;
      const worker = async (): Promise<void> => {
        while (next < uris.length && current()) {
          const uri = uris[next]!;
          next += 1;
          try {
            await (await fetchFiltered("segment", uri)).arrayBuffer();
          } catch {
            // Only a head start: the seek fetches it as before.
          }
        }
      };
      for (let index = 0; index < INIT_WARM_PARALLEL; index += 1) {
        void worker();
      }
    };
    setTimeout(() => void warmWhenRoomy(), INIT_WARM_DELAY_MS);
  }

  /**
   * See `MediaElementEngineBase.recoverFromMediaFailure` and
   * `MEDIA_RECOVERY_LIMIT`. The same failure reaches here twice (from the
   * media element and from Shaka): the second finds the recovery under way.
   */
  protected override recoverFromMediaFailure(error: VideoEngineError): boolean {
    const media = this.mediaElement;
    const source = this.getSnapshot().source;
    // In the second element, before its first frame: that says nothing
    // about the lesson, the place or the quality.
    if (media && source && this.secondElementOnTrial(media)) {
      this.repeatWithoutSecondElement(error, media, source);
      return true;
    }
    // Shaka's word (3016) on an error of the video element, which tells of it
    // itself: during a load it is late, about the failure being mended.
    if (
      error.code === "SHAKA_3016" &&
      this.getSnapshot().lifecycle === "loading"
    ) {
      return true;
    }
    if (media && source && isSoundOutputError(error)) {
      return this.recoverFromSoundFailure(error, media, source);
    }
    if (
      !media ||
      !source ||
      this.getSnapshot().lifecycle !== "ready" ||
      error.category === "UNSUPPORTED"
    ) {
      return false;
    }
    if (this.#recoveryState.inFlight) return true;
    const place = this.recoveryPlace(media);
    const stuck = this.stuckAtLastRecovery(place.time);
    // Nothing has come in since a download failed with no answer (or a
    // timeout, or a server error), or the browser is offline: a stall here
    // is the network's. Blamed on the video, a learner whose connection
    // dropped at 13:38 of a lesson saw "This part of the video can't play"
    // and the video was reported broken (45 of 45 requests unanswered,
    // 21 Nov 2026). It is never skipped past or called stuck then.
    const networkDown = browserOffline() || this.#networkTrouble !== null;
    if (stuck && networkDown) {
      this.showNetworkTrouble(error, place.time);
      return true;
    }
    // A picture that waits for a key says nothing about the codec, the
    // place or the quality: the lesson is loaded again, which asks for the
    // key, and when that did not help the key's error is shown.
    const keyWait = error.code === "WAITING_FOR_KEY";
    if (keyWait && stuck) return false;
    // AV1 that fails here (a decode error, or a picture that stopped while
    // the sound and the network went on): before any step down, skip or
    // error screen, the same place in H.264.
    if (
      !networkDown &&
      !keyWait &&
      this.playH264Instead(error, source, place)
    ) {
      return true;
    }
    // The browser could not decode this part: never the same spot again in
    // the same quality (decode-error ladder, decodeLadder.ts).
    if (!networkDown && isDecodeError(error)) {
      return this.recoverFromDecodeFailure(error, media, source, place);
    }
    let skipTo: number | null = null;
    if (
      stuck &&
      !this.#skippedPast &&
      canSeekToRecover(error.code, this.hasDecoderPressure())
    ) {
      // Failed again at the same place: once, take it up just past it.
      this.#skippedPast = true;
      const player = this.#player;
      const active = player?.getVariantTracks().find((track) => track.active);
      const past =
        (player ? nextSegmentStart(player, active, place.time + 0.5) : null) ??
        place.time + SKIP_PAST_FALLBACK_SECONDS;
      const duration = media.duration;
      if (!Number.isFinite(duration) || past < duration - 1) {
        markPlayback("media-recovery-skip", {
          code: error.code,
          from: place.time,
          to: past,
        });
        skipTo = past;
      }
    }
    if (stuck && skipTo === null) {
      const position = place.time;
      markPlayback("media-recovery-stopped", { code: error.code, position });
      this.emitError(
        new VideoEngineError({
          category: "MEDIA",
          code: "MEDIA_STUCK",
          message: `Playback stops at ${position.toFixed(1)} s each time (${error.code}).`,
          cause: error,
          details: [{ position, failure: error.code, details: error.details }],
        }),
      );
      this.#stuckShown = true;
      return true;
    }
    const now = Date.now();
    // A skip past a place the file cannot play is neither a loop (it moves
    // on, and fails for good the next time at the same place) nor the
    // device struggling with the picture: it is not counted against the
    // limit and does not lower the quality. Lecture 42 has 44 such pieces;
    // counted, a learner at 16x ran out of recoveries in minutes.
    const startTime = skipTo ?? place.time;
    const recovery = this.#recoveryState.beginRecoveryAttempt(now, startTime, {
      windowMs: MEDIA_RECOVERY_WINDOW_MS,
      limit: MEDIA_RECOVERY_LIMIT,
      countAttempt: skipTo === null,
      stepDownAfterAttempts: keyWait ? Infinity : 2,
      stepDownMaxHeight: MEDIA_RECOVERY_MAX_HEIGHT,
    });
    if (!recovery.allowed) {
      if (!networkDown) return false;
      this.showNetworkTrouble(error, place.time);
      return true;
    }
    const wasPlaying = place.playing;
    const playbackRate = place.rate;
    markPlayback("media-recovery", {
      attempt: recovery.attempt,
      code: error.code,
      startTime,
      maxHeight: recovery.maxAutoHeight,
    });
    // Told to whoever listens, as a failure the player got over.
    this.emit("error", {
      error: new VideoEngineError({
        category: error.category,
        code: error.code,
        message: error.message,
        fatal: false,
        recoverable: true,
        cause: error.cause,
        details: error.details,
      }),
    });
    void (async () => {
      // Let Shaka finish dispatching the failure first.
      await Promise.resolve();
      const endPreserve = this.beginPreservingPlaybackRate();
      try {
        await this.load(source, { startTime });
        // Another lesson was opened meanwhile: it is not this one's to start.
        if (this.getSnapshot().source?.src !== source.src) return;
        const restore = this.#recoveryState.buildRestoreSnapshot({
          startTime,
          fallbackPlaying: wasPlaying,
          currentDesiredRate: this.desiredPlaybackRate,
          fallbackRate: playbackRate,
        });
        if (restore.rate !== this.desiredPlaybackRate) {
          this.setPlaybackRate(restore.rate);
        } else {
          this.applyDesiredPlaybackRate();
        }
        if (restore.qualityMode === "manual" && restore.manualHeight !== null) {
          this.reselectManualQuality(restore.manualHeight);
        } else if (restore.maxAutoHeight !== null) {
          const runtime = this.#runtime;
          const player = this.#player;
          if (runtime && player) {
            player.configure({ abr: this.abrConfiguration(source, runtime) });
          }
        }
        // Asked for, not waited on: the play promise settles only once the
        // picture moves, and at a place the file cannot play it never did,
        // which kept the recovery "in flight" and the watchdog off for good.
        if (restore.playing) void this.play().catch(() => undefined);
      } catch {
        // The load showed its own failure.
      } finally {
        endPreserve();
        this.#recoveryState.finishRecoveryAttempt();
      }
    })();
    return true;
  }

  /**
   * The computer's sound output failed, which says nothing about the video,
   * its codec or this place: the lesson is loaded once more as it was, and
   * a second failure shows the card about the sound device. Trying again
   * from there or another lesson starts over; so does
   * DECODE_ERROR_WINDOW_MS of good playback, up to SOUND_RELOAD_LIMIT loads.
   */
  private recoverFromSoundFailure(
    error: VideoEngineError,
    media: HTMLMediaElement,
    source: VideoSource,
  ): boolean {
    const { lifecycle } = this.getSnapshot();
    // A card is up already (this one, or the key's).
    if (lifecycle === "error") return true;
    // Until a load has its video on the player, what fails is the one it
    // replaces: the same failure told again, or that of a lesson being left.
    if (
      lifecycle === "ready"
        ? this.#recoveryState.inFlight
        : !this.#sourceOnPlayer
    ) {
      return true;
    }
    const busy = this.#recoveryState.inFlight || lifecycle !== "ready";
    const failedAt = this.#soundFailedAt;
    // The video element and Shaka both report one failure, in either order.
    if (
      failedAt !== null &&
      ((media.error !== null && media.error === this.#soundMediaError) ||
        (error.code !== "MEDIA_ERR_DECODE" &&
          // With no error on the element, Shaka's word is about the last one.
          (media.error === null ||
            Date.now() - failedAt < DECODE_DUPLICATE_MS)))
    ) {
      const last = this.#decodeLastReload;
      if (
        !busy &&
        last &&
        !this.#soundReloadRepeated &&
        this.#soundReloads < SOUND_RELOAD_LIMIT
      ) {
        // As in the ladder: its own reset can leave the new load frozen.
        this.#soundReloadRepeated = true;
        this.#soundReloads += 1;
        this.reloadAfterDecodeFailure(source, last);
      }
      return true;
    }
    if (failedAt !== null || busy || this.#soundReloads >= SOUND_RELOAD_LIMIT) {
      markPlayback("sound-recovery", { step: "card" });
      this.#soundFailedAt = null;
      this.#soundReloads = 0;
      // Shaka's own mending plays on only what was playing.
      media.pause();
      this.emitError(
        new VideoEngineError({
          category: "PLAYER",
          code: "SOUND_OUTPUT_FAILED",
          message: `The sound output failed (${browserDecodeText(error)}).`,
          cause: error,
          details: error.details,
        }),
      );
      this.#stuckShown = true;
      return true;
    }
    this.#soundFailedAt = Date.now();
    this.#soundReloads += 1;
    this.#soundReloadRepeated = false;
    this.#soundMediaError = media.error;
    this.#soundGoodMs = 0;
    const place = this.recoveryPlace(media);
    markPlayback("sound-recovery", { step: "reload", at: place.time });
    this.emit("error", {
      error: new VideoEngineError({
        category: error.category,
        code: error.code,
        message: error.message,
        fatal: false,
        recoverable: true,
        cause: error.cause,
        details: error.details,
      }),
    });
    const reload = {
      startTime: place.time,
      playing: place.playing,
      rate: place.rate,
    };
    this.#decodeLastReload = reload;
    this.reloadAfterDecodeFailure(source, reload);
    return true;
  }

  /**
   * A lesson playing AV1 that failed in a way that is not the network's:
   * it plays H.264 from here on, from the same place (codec-choice.ts).
   * Hardware decoders often fail silently, the picture stopping where the
   * AV1 is damaged (measured 2 Dec 2026: Chrome on Windows, no decode
   * error, the stall watchdog's TRACKS_APART), so any such failure counts
   * for the lesson; only a decode error counts towards turning AV1 off on
   * the device. False when the lesson was not playing AV1 by the device's
   * choice (an AV1-only lesson, or the test override): the usual recovery.
   */
  private playH264Instead(
    error: VideoEngineError,
    source: VideoSource,
    place: { time: number; playing: boolean; rate: number },
  ): boolean {
    if (this.#stuckShown) return false;
    const player = this.#player;
    const playing = player?.getVariantTracks().find((track) => track.active);
    if (!playing?.videoCodec?.startsWith(AV1_CODEC_PREFIX)) return false;
    if (
      !noteAv1Failure(lessonKeyOf(source), {
        countForDevice: isDecodeError(error),
      })
    ) {
      return false;
    }
    const report: DecodeRecoveryReport = {
      step: "codec-h264",
      segmentStart: Number(place.time.toFixed(2)),
      segmentEnd: Number(place.time.toFixed(2)),
      height: playing.height ?? null,
      codec: playing.videoCodec ?? null,
      browserError: browserDecodeText(error),
      manualQuality: this.#qualityChoice === "manual",
      recentErrors: this.#decodeErrorTimes.length,
    };
    markPlayback("decode-recovery", { code: error.code, ...report });
    // The bad spots and limits so far were AV1's.
    this.#decodeSpots = [];
    this.#recoveryState.clearRecoveryHistory();
    this.emit("error", {
      error: new VideoEngineError({
        category: error.category,
        code: error.code,
        message: error.message,
        fatal: false,
        recoverable: true,
        cause: error.cause,
        details: [{ decodeRecovery: report }, ...error.details],
      }),
    });
    const media = this.mediaElement;
    if (
      player &&
      media &&
      !media.error &&
      this.applySmoothH264Switch(player, source, error.code)
    ) {
      return true;
    }
    const reload = {
      startTime: place.time,
      playing: place.playing,
      rate: place.rate,
    };
    this.#decodeLastReload = reload;
    this.reloadAfterDecodeFailure(source, reload);
    return true;
  }

  private isAv1CurrentlyActive(player: ShakaPlayerLike | null): boolean {
    const active = player?.getVariantTracks().find((track) => track.active);
    return Boolean(active?.videoCodec?.startsWith(AV1_CODEC_PREFIX));
  }

  private hasH264Variant(player: ShakaPlayerLike | null): boolean {
    if (!player) return false;
    // Shaka drops the other codec's variants from the loaded manifest, so
    // with AV1 playing neither list below ever shows H.264 and the fallback
    // never ran (15 Dec 2026). Every AV1 lesson is encoded on top of H.264.
    // shortcut: assumes H.264 exists for any AV1 lesson; read the unfiltered
    // manifest if AV1-only lessons are ever published (the reload then plays
    // AV1 again, once).
    // The manifest comes last: the watchdog asks this every second, and
    // Shaka logs a warning each time it hands the manifest out.
    return (
      this.isAv1CurrentlyActive(player) ||
      player
        .getVariantTracks()
        .some((track) => track.videoCodec?.startsWith(H264_CODEC_PREFIX)) ||
      Boolean(
        player
          .getManifest?.()
          ?.variants?.some((variant) =>
            variant.video?.codecs?.startsWith(H264_CODEC_PREFIX),
          ),
      )
    );
  }

  private supportsSmoothCodecSwitch(): boolean {
    return (
      typeof SourceBuffer !== "undefined" &&
      typeof SourceBuffer.prototype?.changeType === "function"
    );
  }

  /**
   * Attempts Shaka's smooth codec transition (`preferredVideo` -> `SourceBuffer.changeType`)
   * without tearing down or reloading the media element, preserving playback rate and position.
   */
  private applySmoothH264Switch(
    player: ShakaPlayerLike,
    source: VideoSource,
    reason: string,
  ): boolean {
    const media = this.mediaElement;
    const runtime = this.#runtime;
    if (!media || media.error || !this.hasH264Variant(player)) return false;
    if (!this.supportsSmoothCodecSwitch()) return false;

    const manualHeight =
      this.#qualityChoice === "manual"
        ? (player.getVariantTracks().find((track) => track.active)?.height ??
          null)
        : null;

    const endPreserve = this.beginPreservingPlaybackRate();
    try {
      this.#decodeSpots = [];
      this.#recoveryState.clearRecoveryHistory();
      this.#pressureController.markCodecFallbackApplied(
        Date.now(),
        this.#qualityChoice !== "manual",
      );
      player.configure({
        preferredVideo: [
          {
            label: "",
            role: "",
            language: "",
            codec: H264_CODEC_PREFIX,
            hdrLevel: "AUTO",
            layout: "",
          },
        ],
        ...(runtime ? { abr: this.abrConfiguration(source, runtime) } : {}),
      });
      const tracksAfter = player.getVariantTracks();
      const switched =
        tracksAfter.length > 0 &&
        tracksAfter.every((track) =>
          track.videoCodec?.startsWith(H264_CODEC_PREFIX),
        );
      if (!switched) return false;

      if (manualHeight !== null) {
        const matching = variantForHeight(
          variantsForSelectedAudio(tracksAfter, player.getAudioTracks()),
          manualHeight,
        );
        if (matching) player.selectVariantTrack(matching, true, 0);
      }
      this.refreshTracks(true);
      this.applyDesiredPlaybackRate(media);
      this.resetStrainDetector();
      markPlayback("codec-switch-smooth", {
        from: AV1_CODEC_PREFIX,
        to: H264_CODEC_PREFIX,
        reason,
        manualHeight,
      });
      return true;
    } catch {
      return false;
    } finally {
      endPreserve();
    }
  }

  /**
   * Switches a pressured AV1 stream to H.264, trying Shaka's smooth codec
   * switching first and reloading only if smooth switching is unavailable or rejected.
   */
  private switchH264OnPressure(source: VideoSource, reason: string): boolean {
    const player = this.#player;
    const media = this.mediaElement;
    if (!player || !media || !this.isAv1CurrentlyActive(player)) return false;
    if (!this.hasH264Variant(player) || videoCodecOverride()) return false;
    if (!noteAv1Failure(lessonKeyOf(source), { countForDevice: false })) {
      return false;
    }
    if (!media.error && this.applySmoothH264Switch(player, source, reason)) {
      return true;
    }
    const place = this.recoveryPlace(media);
    const reload = {
      startTime: place.time,
      playing: place.playing,
      rate: place.rate,
    };
    this.#pressureController.markCodecFallbackApplied(
      Date.now(),
      this.#qualityChoice !== "manual",
    );
    this.#decodeLastReload = reload;
    this.reloadAfterDecodeFailure(source, reload);
    return true;
  }

  /** The hard quality limit of the decode-error ladder, or none. */
  private applyDecodeCap(player: ShakaPlayerLike): void {
    player.configure({
      restrictions: { maxHeight: this.#decodeCap ?? Infinity },
    });
  }

  private limitDecodeHeight(player: ShakaPlayerLike, height: number): void {
    this.#decodeCap = height;
    for (const track of player.getVariantTracks()) {
      if (track.height && track.bandwidth) {
        this.#decodeBandwidths.set(track.height, track.bandwidth);
      }
    }
    this.#decodeLimited = [
      ...new Set([
        ...this.#decodeLimited,
        ...player.getVariantTracks().map((track) => track.height ?? 0),
      ]),
    ].filter((candidate) => candidate > height);
  }

  private decodeNotice(title: string, detail?: string): void {
    this.emit("playbacknotice", { title, detail });
  }

  /**
   * Steps 1, 3, 4 and 5 of the decode-error ladder (decodeLadder.ts):
   * down one quality at the spot (or stay lower for the lesson if it had
   * come back up), skip the spot once, then the error screen.
   */
  private recoverFromDecodeFailure(
    error: VideoEngineError,
    media: HTMLMediaElement,
    source: VideoSource,
    place: { time: number; playing: boolean; rate: number },
  ): boolean {
    const player = this.#player;
    if (!player) return false;
    // The error screen is up: nothing more (a late report of the last
    // failure would load the video again behind it).
    if (this.#stuckShown) return true;
    const now = Date.now();
    if (
      now - this.#decodeHandledAt < DECODE_DUPLICATE_MS &&
      this.#decodeRepeats < 1
    ) {
      this.#decodeRepeats += 1;
      // The same failure again (Shaka reports it after the video element,
      // and its own reset of the stream then leaves the picture frozen):
      // the same reload once more, not another step down.
      const last = this.#decodeLastReload;
      if (last) {
        markPlayback("decode-recovery", { step: "repeat-reload" });
        this.reloadAfterDecodeFailure(source, last);
      }
      return true;
    }
    this.#decodeHandledAt = now;
    this.#decodeRepeats = 0;
    this.noteManualQualityForLadder();
    this.#decodeErrorTimes = this.#decodeErrorTimes.filter(
      (at) => now - at < DECODE_ERROR_WINDOW_MS,
    );
    this.#decodeErrorTimes.push(now);
    const tracks = player.getVariantTracks();
    const active = tracks.find((track) => track.active);
    const failedHeight = active?.height ?? null;
    // Where it failed: a refused append at the next segment to buffer, a
    // decode failure where the video is.
    const failAt = isAppendFailure(error)
      ? (bufferedEndAt(media, place.time) ?? place.time) + 0.05
      : place.time;
    const bounds = segmentBoundsAt(player, active, failAt) ?? {
      start: failAt,
      end: failAt + SKIP_PAST_FALLBACK_SECONDS,
    };
    let spot = this.#decodeSpots.find(
      (candidate) => Math.abs(candidate.start - bounds.start) < 0.25,
    );
    if (!spot) {
      spot = { ...bounds, heights: [], skipped: false, announce: false };
      this.#decodeSpots.push(spot);
    }
    if (failedHeight !== null) spot.heights.push(failedHeight);
    const heights = [
      ...new Set(
        tracks.map((track) => track.height ?? 0).filter((height) => height > 0),
      ),
    ].sort((a, b) => b - a);
    const lower =
      failedHeight === null
        ? null
        : (heights.find((height) => height < failedHeight) ?? null);
    // What this step did, for the marks, the incident log and Report.
    let report: DecodeRecoveryReport | null = null;
    const step = (
      name: string,
      extra: Pick<DecodeRecoveryReport, "toHeight" | "skipTo" | "reason"> = {},
    ) => {
      report = {
        step: name,
        segmentStart: Number(spot.start.toFixed(2)),
        segmentEnd: Number(spot.end.toFixed(2)),
        height: failedHeight,
        codec: active?.videoCodec ?? null,
        browserError: browserDecodeText(error),
        manualQuality: this.#qualityChoice === "manual",
        recentErrors: this.#decodeErrorTimes.length,
        ...extra,
      };
      markPlayback("decode-recovery", { code: error.code, ...report });
    };
    const stop = (reason: string) => {
      step("error-screen", { reason });
      const position = place.time;
      this.emitError(
        new VideoEngineError({
          category: "MEDIA",
          code: "MEDIA_STUCK",
          message: `Playback stops at ${position.toFixed(1)} s each time (${error.code}).`,
          cause: error,
          details: [
            { decodeRecovery: report },
            {
              position,
              failure: error.code,
              details: error.details,
            },
          ],
        }),
      );
      this.#stuckShown = true;
      this.#decodeStops += 1;
      return true;
    };
    // Step 5: errors keep coming.
    if (this.#decodeErrorTimes.length >= DECODE_ERRORS_BEFORE_STOP) {
      return stop("too-many");
    }
    let startTime = place.time;
    if (spot.start > place.time + DECODE_DEFER_AHEAD_SECONDS) {
      // A segment refused ahead of the video (the buffer reaches minutes
      // ahead): where it plays, nothing is wrong. It plays on from here,
      // with the buffer kept short of that segment, and the step down or
      // the skip happens there (`approachDecodeSpot`).
      spot.announce = true;
      this.setDecodeFence(
        player,
        spot.start - place.time - DECODE_FENCE_MARGIN_SECONDS,
      );
      step("fence");
    } else if (
      lower !== null &&
      !spot.heights.some((height) => height > (failedHeight ?? 0))
    ) {
      const from = failedHeight ?? 0;
      // Dealt with here, so met again later it is a known spot.
      spot.announce = false;
      this.limitDecodeHeight(player, lower);
      this.#decodeTempCap = false;
      this.#decodeCapUntil = spot.end;
      this.#decodeProbe = "idle";
      if (this.#decodeCameBackUp || this.#decodeStayLower) {
        // Step 3: the higher quality failed again in this lesson.
        this.stayLowerForLesson(source, lower);
        step("stay-lower", { toHeight: lower });
      } else {
        // Step 1.
        this.#decodeCapFrom = this.#decodeCapFrom ?? from;
        this.#decodeTestPlan = this.planHigherQualityTest(
          player,
          this.#decodeCapFrom,
          spot.end + 0.05,
        );
        step("step-down", { toHeight: lower });
        this.decodeNotice(
          `Playback problem at ${from}p`,
          `Switched to ${lower}p for now.`,
        );
      }
    } else if (!spot.skipped) {
      // Step 4: the lower quality fails here too (or there is none).
      // Past the damaged segment (a refused append can be ahead of the
      // video: what lies between is lost with it, and the notice says so).
      // Just inside the next segment: a load at its exact start can take
      // the damaged one before it (their times are sums of rounded
      // durations) and fail again.
      const past =
        (spot.end > place.time + 0.25
          ? spot.end
          : (nextSegmentStart(player, active, place.time + 0.5) ??
            place.time + SKIP_PAST_FALLBACK_SECONDS)) + SKIP_LANDING_SECONDS;
      const duration = media.duration;
      if (Number.isFinite(duration) && past >= duration - 1) {
        return stop("nothing-after");
      }
      spot.skipped = true;
      startTime = past;
      step("skip", { skipTo: Number(past.toFixed(2)) });
      const skipped = Math.round(past - place.time);
      this.decodeNotice(
        skipped > SKIP_NOTICE_FEW_SECONDS
          ? `Skipped ${skipped} seconds of damaged video`
          : "Skipped a few seconds of damaged video",
        "Playback carries on from the next part.",
      );
    } else {
      return stop("skip-did-not-help");
    }
    // Told to whoever listens (telemetry: a recovered incident).
    this.emit("error", {
      error: new VideoEngineError({
        category: error.category,
        code: error.code,
        message: error.message,
        fatal: false,
        recoverable: true,
        cause: error.cause,
        details: [{ decodeRecovery: report }, ...error.details],
      }),
    });
    const reload = {
      startTime,
      playing: place.playing,
      rate: place.rate,
    };
    this.#decodeLastReload = reload;
    this.reloadAfterDecodeFailure(source, reload);
    return true;
  }

  private reloadAfterDecodeFailure(
    source: VideoSource,
    reload: { startTime: number; playing: boolean; rate: number },
  ): void {
    this.#recoveryState.beginRecoveryAttempt(Date.now(), reload.startTime, {
      countAttempt: false,
    });
    const stops = this.#decodeStops;
    void (async () => {
      await Promise.resolve();
      const endPreserve = this.beginPreservingPlaybackRate();
      try {
        // The error screen came up meanwhile: no load behind it.
        if (stops !== this.#decodeStops) return;
        await this.load(source, { startTime: reload.startTime });
        // Another lesson was opened meanwhile: it is not this one's to start.
        if (this.getSnapshot().source?.src !== source.src) return;
        const restore = this.#recoveryState.buildRestoreSnapshot({
          startTime: reload.startTime,
          fallbackPlaying: reload.playing,
          currentDesiredRate: this.desiredPlaybackRate,
          fallbackRate: reload.rate,
        });
        if (restore.rate !== this.desiredPlaybackRate) {
          this.setPlaybackRate(restore.rate);
        } else {
          this.applyDesiredPlaybackRate();
        }
        this.reselectManualQuality(restore.manualHeight ?? undefined);
        if (restore.playing) void this.play().catch(() => undefined);
      } catch {
        // The load showed its own failure.
      } finally {
        endPreserve();
        this.#recoveryState.finishRecoveryAttempt();
      }
    })();
  }

  private noteManualQualityForLadder(): void {
    if (this.#qualityChoice !== "manual" || this.#decodeManualHeight !== null) {
      return;
    }
    const active = this.#player
      ?.getVariantTracks()
      .find((track) => track.active);
    this.#decodeManualHeight = active?.height ?? null;
  }

  /** The learner's own choice again, at most the ladder's cap. */
  private reselectManualQuality(overrideHeight?: number): void {
    const wanted =
      overrideHeight ??
      this.#decodeManualHeight ??
      this.#recoveryState.manualHeight;
    if (wanted === null || !this.#player) return;
    const limit = Math.min(wanted, this.#decodeCap ?? Infinity);
    // The list as the cap now leaves it (lifted, the higher quality is back).
    this.refreshTracks(false);
    const quality = this.getQualities()
      .filter((candidate) => (candidate.height ?? 0) <= limit)
      .sort((a, b) => (b.height ?? 0) - (a.height ?? 0))[0];
    if (!quality) return;
    this.#decodeSelecting = true;
    try {
      this.selectQuality(quality.id);
    } catch {
      // The tracks changed under it: Auto carries on.
    } finally {
      this.#decodeSelecting = false;
    }
  }

  /**
   * Step 2 (once past the bad spot, test the higher quality in the
   * background and come back up when it decodes) and the return to the
   * higher quality after a known bad spot played lower. Looked at from the
   * watchdog, a few times a second while the video plays.
   */
  private tickDecodeLadder(media: HTMLMediaElement): void {
    const player = this.#player;
    const source = this.getSnapshot().source;
    if (
      !player ||
      !source ||
      this.#recoveryState.inFlight ||
      this.#stuckShown
    ) {
      return;
    }
    const time = media.currentTime;
    if (this.approachDecodeSpot(player, source, media, time)) return;
    if (this.#decodeCap === null) return;
    if (this.#decodeStayLower || this.#decodeCapUntil === null) return;
    if (time < this.#decodeCapUntil + 1) return;
    if (!this.mayGoBackUp(player, media)) return;
    if (this.#decodeTempCap) {
      // A known bad spot played lower: back up, it was tested before.
      this.liftDecodeCap(player, false);
      return;
    }
    if (this.#decodeProbe !== "idle") return;
    this.#decodeProbe = "running";
    const target = this.#decodeCapFrom;
    void this.testHigherQuality(source, this.#decodeTestPlan).then((result) => {
      // Another lesson, or another bad spot, since the test began.
      if (
        this.#decodeProbe !== "running" ||
        this.#lastLoad?.src !== source.src
      ) {
        return;
      }
      const again = result === "cut off" && !this.#decodeTestCutOff;
      if (result === "cut off") {
        // Cut off twice, the test is not made a third time: no answer.
        if (this.#decodeTestCutOff) this.#decodeTestPlan = "cut off twice";
        this.#decodeTestCutOff = true;
      }
      const current = this.#player;
      const element = this.mediaElement;
      if (!current || !element || !this.mayGoBackUp(current, element)) {
        this.#decodeProbe = "idle";
        return;
      }
      if (again) {
        this.#decodeProbe = "waiting";
        return;
      }
      this.#decodeProbe = "done";
      if (this.#decodeCap === null) return;
      markPlayback("decode-recovery", {
        step: result === "ok" ? "test-passed" : "test-failed",
        result,
        height: target,
      });
      if (result === "failed") {
        const lower = this.#decodeCap;
        this.stayLowerForLesson(source, lower);
        markPlayback("decode-recovery", {
          step: "stay-lower",
          toHeight: lower,
        });
      } else {
        // Without an answer (a phone, a locked lesson, a poor link), playing
        // it is the test: once, since a second failure stays lower.
        this.liftDecodeCap(current, true);
      }
    });
  }

  /**
   * The way back up can load the lesson again, so it waits while anything
   * else is going on, and while a new load could not get its data. A lower
   * quality the learner picked meanwhile stays.
   */
  private mayGoBackUp(
    player: ShakaPlayerLike,
    media: HTMLMediaElement,
  ): boolean {
    const { lifecycle, error } = this.getSnapshot();
    if (
      lifecycle !== "ready" ||
      error !== null ||
      this.#recoveryState.inFlight ||
      this.#networkTrouble !== null ||
      (this.#qualityChoice === "manual" && this.#decodeManualHeight === null)
    ) {
      return false;
    }
    if (!browserOffline()) return true;
    // Downloaded lessons have addresses of their own and need no line.
    const active = player.getVariantTracks().find((track) => track.active);
    const uri = segmentAt(player, active, media.currentTime)?.getUris?.()[0];
    return uri !== undefined && !/^https?:/iu.test(uri);
  }

  /** Whether Auto, with its limits and the line as they are, takes `height`. */
  private autoReaches(player: ShakaPlayerLike, height: number): boolean {
    const source = this.getSnapshot().source;
    const runtime = this.#runtime;
    if (!source || !runtime) return true;
    const { restrictions } = this.abrConfiguration(source, runtime) as {
      restrictions?: { maxHeight?: number };
    };
    if ((restrictions?.maxHeight ?? Infinity) < height) return false;
    const estimate = measuredShakaBandwidth(player);
    const needed = this.#decodeBandwidths.get(height);
    return (
      estimate === null ||
      !needed ||
      needed * Math.max(1, this.desiredPlaybackRate) <= estimate
    );
  }

  /** Step 3: no way back up in this lesson, and the learner is told. */
  private stayLowerForLesson(source: VideoSource, height: number): void {
    this.#decodeStayLower = true;
    rememberLowerHeight(lessonKeyOf(source), height, this.#decodeLimited);
    this.decodeNotice(
      `Staying at ${height}p for this lesson`,
      `Pick ${Math.min(...this.#decodeLimited)}p in Quality to try it again.`,
    );
  }

  /** The learner picked a quality held back here: it is tried again. */
  private takeLimitedQuality(
    player: ShakaPlayerLike,
    source: VideoSource,
    height: number,
  ): void {
    rememberLowerHeight(lessonKeyOf(source), null);
    this.#decodeStayLower = false;
    this.#decodeErrorTimes = [];
    this.#decodeCapFrom = height;
    this.#decodeManualHeight = height;
    this.#recoveryState.setQualityChoice("manual", height);
    this.liftDecodeCap(player, false);
  }

  private liftDecodeCap(player: ShakaPlayerLike, announce: boolean): void {
    const back = this.#decodeCapFrom;
    this.#decodeCap = null;
    this.#decodeCapUntil = null;
    this.#decodeTempCap = false;
    this.#decodeCameBackUp = true;
    this.applyDecodeCap(player);
    const media = this.mediaElement;
    const source = this.getSnapshot().source;
    if (
      back !== null &&
      media &&
      source &&
      !player.getVariantTracks().some((candidate) => candidate.height === back)
    ) {
      // Held back before the load, the quality was left out of this load's
      // tracks: loaded again here, from this moment, with it.
      const place = this.recoveryPlace(media);
      this.reloadAfterDecodeFailure(source, {
        startTime: place.time,
        playing: place.playing,
        rate: place.rate,
      });
    } else if (this.#decodeManualHeight !== null) {
      this.reselectManualQuality();
    } else if (back !== null && !this.#autoQuality) {
      // A quality chosen by hand is taken again (Auto climbs on its own).
      const track = player
        .getVariantTracks()
        .filter((candidate) => candidate.height === back)
        .sort((a, b) => (b.bandwidth ?? 0) - (a.bandwidth ?? 0))[0];
      if (track) player.selectVariantTrack(track, false, 0);
    }
    if (announce && back !== null) {
      markPlayback("decode-recovery", { step: "back-up", toHeight: back });
      if (!this.#autoQuality || this.autoReaches(player, back)) {
        this.decodeNotice(`Back to ${back}p`);
      }
    }
  }

  /**
   * A spot that failed at the playing quality, ahead of the video (a
   * refused append, or a seek back over a spot): what is buffered is kept
   * short of it, so the failed segment is not taken in again, and when the
   * video gets there it plays that part one quality lower (one that has
   * not failed there) or, with none, skips just that segment. Returns
   * whether it acted.
   */
  private approachDecodeSpot(
    player: ShakaPlayerLike,
    source: VideoSource,
    media: HTMLMediaElement,
    time: number,
  ): boolean {
    const active = player.getVariantTracks().find((track) => track.active);
    const height = active?.height ?? 0;
    const spot = this.#decodeSpots
      .filter(
        (candidate) =>
          candidate.end > time + 0.05 && candidate.heights.includes(height),
      )
      .sort((a, b) => a.start - b.start)[0];
    if (!spot) {
      this.setDecodeFence(player, null);
      return false;
    }
    // Below that quality already; Shaka has yet to switch.
    if (height > (this.#decodeCap ?? Infinity)) return false;
    const distance = spot.start - time;
    this.setDecodeFence(player, distance - DECODE_FENCE_MARGIN_SECONDS);
    if (distance > DECODE_HOLD_AHEAD_SECONDS) return false;
    const lower =
      spot.skipped || this.#decodeCap !== null
        ? undefined
        : [
            ...new Set(
              player.getVariantTracks().map((track) => track.height ?? 0),
            ),
          ]
            .filter(
              (candidate) =>
                candidate > 0 &&
                candidate < height &&
                !spot.heights.includes(candidate),
            )
            .sort((a, b) => b - a)[0];
    const at = Number(spot.start.toFixed(2));
    if (lower !== undefined) {
      // First time here (step 1, then the background test after it), or
      // a known spot again (lower for that part only, quietly).
      const first = spot.announce;
      // Step 3: a new bad spot after the way back up.
      const staysLower = first && this.#decodeCameBackUp;
      spot.announce = false;
      this.limitDecodeHeight(player, lower);
      this.#decodeCapFrom = height;
      this.#decodeCapUntil = spot.end;
      this.#decodeTempCap = !first;
      this.#decodeProbe = "idle";
      if (first) {
        this.#decodeTestPlan = this.planHigherQualityTest(
          player,
          height,
          spot.end + 0.05,
        );
      }
      this.noteManualQualityForLadder();
      this.setDecodeFence(player, null);
      this.applyDecodeCap(player);
      this.reselectManualQuality();
      markPlayback("decode-recovery", {
        step: staysLower
          ? "stay-lower"
          : first
            ? "step-down"
            : "known-spot-lower",
        segmentStart: at,
        height,
        toHeight: lower,
      });
      if (staysLower) {
        this.stayLowerForLesson(source, lower);
      } else if (first) {
        this.decodeNotice(
          `Playback problem at ${height}p`,
          `Switched to ${lower}p for now.`,
        );
      }
      return true;
    }
    if (distance > DECODE_SKIP_AT_SECONDS) {
      // Done at the moment the video gets there (the watchdog looks only
      // once a second).
      this.scheduleDecodeApproach(
        media,
        (distance - DECODE_SKIP_AT_SECONDS) /
          Math.max(media.playbackRate || 1, 0.25),
      );
      return false;
    }
    // Step 4 where the spot is: past just that segment.
    spot.skipped = true;
    spot.announce = false;
    const to = spot.end + SKIP_LANDING_SECONDS;
    this.setDecodeFence(player, null);
    const report: DecodeRecoveryReport = {
      step: "skip",
      segmentStart: at,
      segmentEnd: Number(spot.end.toFixed(2)),
      height,
      skipTo: Number(to.toFixed(2)),
      codec: active?.videoCodec ?? null,
      browserError: "",
      manualQuality: this.#qualityChoice === "manual",
      recentErrors: this.#decodeErrorTimes.length,
    };
    markPlayback("decode-recovery", { ...report });
    media.currentTime = to;
    const skipped = Math.round(to - time);
    this.decodeNotice(
      skipped > SKIP_NOTICE_FEW_SECONDS
        ? `Skipped ${skipped} seconds of damaged video`
        : "Skipped a few seconds of damaged video",
      "Playback carries on from the next part.",
    );
    // For the incident log, like the other steps.
    this.emit("error", {
      error: new VideoEngineError({
        category: "MEDIA",
        code: "MEDIA_ERR_DECODE",
        message: "A part of the video that failed before was skipped.",
        fatal: false,
        recoverable: true,
        details: [{ decodeRecovery: report }],
      }),
    });
    return true;
  }

  private scheduleDecodeApproach(
    media: HTMLMediaElement,
    seconds: number,
  ): void {
    if (this.#decodeApproachTimer !== undefined) return;
    this.#decodeApproachTimer = window.setTimeout(
      () => {
        this.#decodeApproachTimer = undefined;
        if (this.mediaElement === media) this.tickDecodeLadder(media);
      },
      Math.max(0, seconds * 1_000),
    );
  }

  /**
   * Holds Shaka's buffer goal at `goal` seconds ahead of the video (never
   * under DECODE_FENCE_MIN_SECONDS) while that is less than the goal it
   * has, so a failed segment ahead is not fetched and taken in again; null
   * gives the goal back. Set again every few seconds: a load or a setting
   * of the app may have put another in its place.
   */
  private setDecodeFence(player: ShakaPlayerLike, goal: number | null): void {
    const fence = this.#decodeFence;
    if (goal !== null) {
      const configured = player.getConfiguration?.()?.streaming;
      const normal = fence?.normal ?? configured?.bufferingGoal ?? Infinity;
      const normalRebuffer =
        fence?.normalRebuffer ?? configured?.rebufferingGoal ?? Infinity;
      if (goal < normal) {
        const held = Math.max(DECODE_FENCE_MIN_SECONDS, goal);
        const now = Date.now();
        if (
          fence &&
          Math.abs(fence.goal - held) < 0.5 &&
          now - fence.at < DECODE_FENCE_REAPPLY_MS
        ) {
          return;
        }
        this.#decodeFence = { goal: held, normal, normalRebuffer, at: now };
        // Shaka fills up to the larger of the two goals.
        player.configure({
          streaming: {
            bufferingGoal: held,
            rebufferingGoal: Math.min(held, normalRebuffer),
          },
        });
        return;
      }
    }
    if (!fence) return;
    this.#decodeFence = null;
    this.#adaptiveGoal = null;
    player.configure({
      streaming: {
        ...(Number.isFinite(fence.normal)
          ? { bufferingGoal: fence.normal }
          : {}),
        ...(Number.isFinite(fence.normalRebuffer)
          ? { rebufferingGoal: fence.normalRebuffer }
          : {}),
      },
    });
  }

  /**
   * What the background test of quality `height` will fetch: the segment
   * at `time` (just past the bad spot) and the two after it. Worked out at
   * the step down, while the manifest still has that quality: a quality
   * held back by the cap is dropped from the manifest of the next load.
   */
  private planHigherQualityTest(
    player: ShakaPlayerLike,
    height: number,
    time: number,
  ): DecodeTestPlan | string {
    try {
      const variant = (player.getManifest?.()?.variants ?? [])
        .filter((candidate) => candidate.video?.height === height)
        .sort((a, b) => (b.bandwidth ?? 0) - (a.bandwidth ?? 0))[0];
      const video = variant?.video;
      const index = video?.segmentIndex;
      if (!variant || !video || !index) return "no stream";
      if (video.encrypted) return "protected";
      const position = index.find(time);
      if (position === null) return "no segment";
      const references = [position, position + 1, position + 2]
        .map((at) => index.get(at))
        .filter((reference) => reference !== null);
      const uris = references.map((reference) => reference.getUris?.()[0]);
      if (uris.length < 2 || uris.some((uri) => !uri)) {
        return "no segment addresses";
      }
      // Sound inside the video segments (old HLS) is part of the type.
      const audioCodec = variant.audio
        ? null
        : (player.getVariantTracks().find((candidate) => candidate.active)
            ?.audioCodec ?? null);
      const codecs = [
        video.codecs,
        audioCodec && !video.codecs?.includes(audioCodec) ? audioCodec : null,
      ]
        .filter(Boolean)
        .join(",");
      return {
        height,
        mimeType: `${video.mimeType ?? "video/mp4"}; codecs="${codecs}"`,
        initUri: references[0] ? initSegmentUri(references[0]) : null,
        segmentUris: uris as string[],
      };
    } catch (error) {
      return String(error).slice(0, 100);
    }
  }

  /** Plays the planned segments in a hidden video (see `probeDecodes`). */
  private async testHigherQuality(
    source: VideoSource,
    plan: DecodeTestPlan | string | null,
  ): Promise<"ok" | "failed" | "unknown" | "cut off"> {
    const unknown = (reason: string) => {
      markPlayback("decode-recovery", { step: "test-unknown", reason });
      return "unknown" as const;
    };
    const refusal = backgroundTestRefusal();
    if (refusal === "device") return unknown("not possible here");
    if (plan === null) return unknown("no plan");
    if (typeof plan === "string") return unknown(plan);
    if (source.drm) return unknown("protected");
    if (refusal) return unknown("not allowed here");
    markPlayback("decode-recovery", {
      step: "test-started",
      height: plan.height,
      mimeType: plan.mimeType,
      init: plan.initUri !== null,
      segments: plan.segmentUris.length,
    });
    let cutOff = false;
    const result = await probeDecodes({
      mimeType: plan.mimeType,
      initUri: plan.initUri,
      segmentUris: plan.segmentUris,
      onUnknown: (reason) =>
        markPlayback("decode-recovery", { step: "test-unknown", reason }),
      fetchBytes: async (uri) => {
        const request: VideoNetworkRequest = {
          type: "segment",
          uris: [uri],
          method: "GET",
          headers: {},
          body: null,
          allowCrossSiteCredentials: false,
        };
        await source.networking?.requestFilter?.(request);
        const address = request.uris[0] ?? uri;
        try {
          const response = await fetch(address, { headers: request.headers });
          if (response.ok) return await response.arrayBuffer();
          throw new Error(`HTTP ${response.status}`);
        } catch (error) {
          // No answer from the server, or not all of it: the line.
          if (error instanceof TypeError && /^https?:/iu.test(address)) {
            cutOff = true;
          }
          throw error;
        }
      },
    });
    return result === "unknown" && cutOff ? "cut off" : result;
  }

  private bufferedInfo(): ReturnType<
    NonNullable<ShakaPlayerLike["getBufferedInfo"]>
  > | null {
    try {
      return this.#player?.getBufferedInfo?.() ?? null;
    } catch {
      return null;
    }
  }

  getHealth(): EngineHealth | null {
    const media = this.mediaElement as HTMLVideoElement | null;
    const { source, lifecycle } = this.getSnapshot();
    if (!media || !source || lifecycle === "unloading") return null;
    const active = this.#player
      ?.getVariantTracks()
      .find((track) => track.active);
    const frames = media.getVideoPlaybackQuality?.();
    const estimate = this.#player?.getStats?.()?.estimatedBandwidth;
    const address = source.src.split(/[?#]/u)[0] ?? "";
    return {
      videoCodec: active?.videoCodec ?? null,
      streamFormat: /\.mpd$/iu.test(address)
        ? "dash"
        : /\.m3u8$/iu.test(address)
          ? "hls"
          : source.kind && source.kind !== "auto"
            ? source.kind
            : null,
      encrypted: Boolean(source.drm),
      browserKeys: Boolean(media.mediaKeys),
      droppedFrames: frames?.droppedVideoFrames ?? null,
      totalFrames: frames?.totalVideoFrames ?? null,
      maxLagMs: this.#pictureClock.maxLagMs,
      estimateKbps:
        typeof estimate === "number" && Number.isFinite(estimate)
          ? Math.round(estimate / 1000)
          : null,
      ...this.startTimes(),
      keyMs: this.#keyWait?.tookMs ?? null,
    };
  }

  getTrackBuffers(): TrackBuffers | null {
    const info = this.bufferedInfo();
    const media = this.mediaElement;
    if (!info || !media) return null;
    return readTrackBuffers(info.audio, info.video, media.currentTime);
  }

  /**
   * The track (sound or picture) that has nothing at `time` while the
   * other is buffered far past it (see WATCHDOG_TRACKS_APART_MS), or null.
   */
  private laggingTrackAt(time: number): "audio" | "video" | null {
    const info = this.bufferedInfo();
    if (!info) return null;
    // A video with one track only (an audio lesson) has nothing to compare.
    if (!info.audio?.length || !info.video?.length) return null;
    const audio = bufferedAhead(info.audio, time);
    const video = bufferedAhead(info.video, time);
    if (audio < 0.5 && video >= WATCHDOG_TRACKS_APART_AHEAD_SECONDS) {
      return "audio";
    }
    if (video < 0.5 && audio >= WATCHDOG_TRACKS_APART_AHEAD_SECONDS) {
      return "video";
    }
    return null;
  }

  /**
   * Where a recovery takes the video up again (see `#lastGoodTime`): the
   * element's own time while it still has one, else where it last stood.
   */
  /**
   * The stall, shown as what it is: the failed download itself when there
   * was one (its status picks the words: our server, or the connection),
   * else the connection lost. Not the video's fault, so not reported.
   */
  private showNetworkTrouble(failure: VideoEngineError, position: number) {
    const trouble = this.#networkTrouble;
    markPlayback("media-recovery-network", {
      code: failure.code,
      position,
      download: trouble?.code ?? null,
    });
    this.emitError(
      trouble
        ? new VideoEngineError({
            category: trouble.category,
            code: trouble.code,
            message: trouble.message,
            cause: failure,
            details: trouble.details,
          })
        : new VideoEngineError({
            category: "NETWORK",
            code: "NETWORK_LOST",
            message: `The browser is offline; playback stopped at ${position.toFixed(1)} s (${failure.code}).`,
            cause: failure,
            details: [{ position, failure: failure.code }],
          }),
    );
  }

  private hasDecoderPressure(): boolean {
    const recentPressure =
      this.#pressureController.lastPressuredAt > 0 &&
      Date.now() - this.#pressureController.lastPressuredAt < 10_000;
    return (
      recentPressure ||
      this.#playheadStillSince > 0 ||
      this.#framesStillSince > 0 ||
      this.#decodeErrorTimes.length > 0
    );
  }

  private recoveryPlace(media: HTMLMediaElement): {
    time: number;
    playing: boolean;
    rate: number;
  } {
    const reset = media.currentTime === 0 && (this.#lastGoodTime ?? 0) > 0;
    const fallbackPlaying = reset
      ? Boolean(this.#recoveryState.desiredPlaying)
      : (!media.paused && !media.ended) ||
        Boolean(this.#recoveryState.desiredPlaying);
    const snapshot = this.#recoveryState.buildRestoreSnapshot({
      startTime: reset ? (this.#lastGoodTime ?? 0) : media.currentTime,
      fallbackPlaying,
      currentDesiredRate: this.desiredPlaybackRate,
      fallbackRate: media.playbackRate,
    });
    return {
      time: snapshot.startTime,
      playing: snapshot.playing,
      rate: snapshot.rate,
    };
  }

  /**
   * Once `MEDIA_STUCK` is shown, the failures that follow it (Shaka's own
   * reports of the same broken place) are left out: the last one used to
   * take the screen and the report, with a code that says nothing.
   */
  protected override emitError(
    error: VideoEngineError,
    setErrorState = true,
  ): void {
    this.#still.drop();
    if (this.#stuckShown && error.code !== "MEDIA_STUCK") return;
    // The key is what is missing: whatever the waiting picture brings on
    // after that is not the video's fault, and does not take its place.
    if (isKeyFailure(this.getSnapshot().error) && !isKeyFailure(error)) return;
    super.emitError(error, setErrorState);
  }

  /** No kept picture under a failure or a wait for the line. */
  protected override emit<Type extends keyof VideoEngineEventMap>(
    type: Type,
    event: VideoEngineEventMap[Type],
  ): void {
    if (type === "error" || type === "streamingretry") this.#still.drop();
    super.emit(type, event);
  }

  /** Whether `position` is where the last recovery reloaded the video. */
  private stuckAtLastRecovery(position: number): boolean {
    return this.#recoveryState.isStuckNearLastRecovery(
      position,
      SAME_PLACE_SECONDS,
    );
  }

  /**
   * A load cut off inside the player that reached Shaka's error event
   * outside a load (a playing video's player was reached by something
   * else). The video is loaded again where it was, on a clean load, and
   * plays on if it was playing. Three in a minute at most; past that the
   * failure is shown, so a loop never hides behind a spinner.
   */
  private reloadAfterInterruption(error: VideoEngineError): void {
    const media = this.mediaElement;
    const source = this.getSnapshot().source;
    if (!media || !source || this.#interruptionReloadInFlight) return;
    const now = Date.now();
    this.#interruptionReloads = this.#interruptionReloads.filter(
      (at) => now - at < INTERRUPTION_RELOAD_WINDOW_MS,
    );
    if (this.#interruptionReloads.length >= INTERRUPTION_RELOAD_LIMIT) {
      this.emitError(error);
      return;
    }
    this.#interruptionReloads.push(now);
    this.#interruptionReloadInFlight = true;
    const startTime = media.currentTime;
    const wasPlaying = !media.paused && !media.ended;
    const playbackRate = this.desiredPlaybackRate;
    // Another lesson opened (or a stop) meanwhile: this one is over.
    const generation = this.#loadGeneration;
    markPlayback("interruption-reload", { code: error.code, startTime });
    void (async () => {
      await Promise.resolve();
      const endPreserve = this.beginPreservingPlaybackRate();
      try {
        if (!this.isCurrentOperation(generation)) return;
        await this.rebuildPlayer();
        if (!this.isCurrentOperation(generation)) return;
        this.#nextLoadClean = true;
        await this.load(source, { startTime });
        if (this.getSnapshot().source?.src !== source.src) return;
        const restore = this.#recoveryState.buildRestoreSnapshot({
          startTime,
          fallbackPlaying: wasPlaying,
          currentDesiredRate: this.desiredPlaybackRate,
          fallbackRate: playbackRate,
        });
        if (restore.rate !== this.desiredPlaybackRate) {
          this.setPlaybackRate(restore.rate);
        } else {
          this.applyDesiredPlaybackRate();
        }
        if (restore.qualityMode === "manual" && restore.manualHeight !== null) {
          this.reselectManualQuality(restore.manualHeight);
        }
        if (restore.playing) await this.play();
      } catch {
        // The load showed its own failure.
      } finally {
        endPreserve();
        this.#interruptionReloadInFlight = false;
      }
    })();
  }

  /** See `MediaElementEngineBase.retryTimedOutLoad`. */
  protected override retryTimedOutLoad(): boolean {
    const last = this.#lastLoad;
    if (!last || this.#timedOutLoadRetries >= TIMED_OUT_LOAD_RETRY_LIMIT) {
      return false;
    }
    const source = this.getSnapshot().source;
    if (!source || source.src !== last.src) return false;
    this.#timedOutLoadRetries += 1;
    markPlayback("load-timeout-retry", { attempt: this.#timedOutLoadRetries });
    this.emit("streamingretry", {
      attempt: this.#timedOutLoadRetries,
      delaySeconds: 0,
      code: "LOAD_TIMEOUT",
      httpStatus: null,
      offline: browserOffline(),
    });
    void this.load(source, last.options).catch(() => undefined);
    return true;
  }

  /**
   * Whether a load that failed with `error` is tried again (see
   * `LOAD_RETRY_LIMIT`): a network failure that passes, within the limit.
   */
  /**
   * A new Shaka player on the same element in place of the current one, as
   * `stop` makes, for a load cut off inside the player (see
   * `INTERRUPTED_LOAD_CODES`). The old player is destroyed (it may be
   * already); a preload it had adopted is let go.
   */
  private async rebuildPlayer(): Promise<void> {
    await this.#teardown;
    const media = this.mediaElement;
    const runtime = this.#runtime;
    if (!media || !runtime) return;
    const previous = this.#player;
    this.#cancelDeferredStreaming?.();
    this.#cancelPrefetchOff?.();
    this.#stopParallelFetch?.();
    this.#stopStartNeed?.();
    this.#learnerSeek = null;
    this.takeNetworkingFilters();
    if (previous) this.unbindShakaEvents(previous);
    const adoptedSession = this.#adoptedPreloadSession;
    this.#adoptedPreloadSession = null;
    if (adoptedSession && !adoptedSession.consumed) {
      consumeEarlyShakaPreloadSession(adoptedSession);
      await discardEarlyShakaPreloadManager(adoptedSession);
    }
    const next = new runtime.Player();
    this.#player = next;
    this.bindShakaEvents(next);
    if (previous) await previous.destroy().catch(() => undefined);
    if (media.currentSrc || media.hasAttribute("src")) {
      media.removeAttribute("src");
      media.load();
    }
    next.setVideoContainer?.(subtitleLayerFor(media));
    await this.attachPlayer(next, media).catch(() => undefined);
    markPlayback("player-rebuilt");
  }

  private shouldRetryLoad(error: VideoEngineError, attempt: number): boolean {
    if (attempt >= LOAD_RETRY_LIMIT) return false;
    if (error.code === "LOAD_TIMEOUT") return false;
    return networkFailureKind(error) === "transient";
  }

  private async loadOnce(
    source: VideoSource,
    options: VideoLoadOptions,
    attempt: number,
    interruptions = 0,
    clean = false,
  ): Promise<void> {
    let media = this.requireMedia();
    let player = this.requirePlayer();
    const runtime = this.requireRuntime();
    const generation = this.beginOperation();
    this.#loadGeneration = generation;
    this.#streamingRetries = 0;
    this.#sourceOnPlayer = false;
    this.#keyFailure = null;
    this.stopWaitingForLine();
    const keepPicture =
      // Not on a later try: a message about the wait may be up by then.
      attempt + interruptions === 0 &&
      keepsPictureOnReload(source, this.getSnapshot());
    // A locked lesson cannot be drawn into a canvas: its element stays as
    // the picture, and the lesson loads into the second one.
    const second =
      keepPicture &&
      !clean &&
      (source.drm || (media as HTMLVideoElement).mediaKeys)
        ? this.freeSecondElement(media)
        : null;
    if (second) {
      this.#still.drop();
      media.pause();
    } else {
      this.hideOutgoingVideo(media, keepPicture && !source.drm);
    }
    this.#pictureClock = new PictureClock();
    this.startLoading(source);
    this.#selectedTextTrackId = null;
    this.#autoQuality = isShakaAutoQuality(source);
    this.#qualityChoice = null;
    this.#strainedPick = null;
    this.#cancelDeferredStreaming?.();
    this.#cancelPrefetchOff?.();
    this.#stopParallelFetch?.();
    this.#stopStartNeed?.();
    this.#learnerSeek = null;
    this.stopWatchingForHoldRelease();
    // Watched for release once the networking filters are in (they are
    // cleared and set again on the way, see installNetworkingFilters).
    this.#heldHeight = shakaHeldVideoHeight(source);
    if (this.#heldHeight !== null) {
      markPlayback("cached-height-held", { height: this.#heldHeight });
    }
    // What the previous video measured sets where this one starts.
    rememberShakaBandwidthEstimate(player);
    markPlayback("shaka-load", { id: source.id });

    try {
      await videoCodecSettled();
      if (!this.isCurrentOperation(generation)) return;
      // Prepared out of sight (a hovered or next lesson): switch to it.
      if (clean) markPlayback("clean-load", { interruptions });
      const standbySession = clean
        ? null
        : await this.readyStandbyFor(source, generation);
      if (!this.isCurrentOperation(generation)) return;
      if (standbySession) {
        this.switchToStandby(standbySession, media);
        await this.completeStandbyLoad(
          standbySession,
          source,
          options,
          runtime,
          generation,
        );
        return;
      }

      // From here on the element on screen is used again.
      await this.#teardown;
      // After the second element let a reload down: its old player first.
      if (secondElement.refused) {
        await Promise.race([
          this.#standbyReleased,
          delay(SECOND_ELEMENT_WAIT_MS),
        ]);
      }
      if (!this.isCurrentOperation(generation)) return;
      if (second) {
        media = await this.moveToSecondElement(
          media,
          second,
          runtime,
          generation,
        );
        if (!this.isCurrentOperation(generation)) return;
      }

      const speculativeSession = clean
        ? null
        : await this.adoptSpeculativePreloadSession(source, media, generation);
      if (!this.isCurrentOperation(generation)) {
        if (speculativeSession) {
          await discardEarlyShakaPreloadManager(speculativeSession);
        }
        return;
      }
      player = this.requirePlayer();
      this.clearNetworkingFilters();
      const preloadSession = clean
        ? null
        : (speculativeSession ?? this.takeMatchingPreloadSession(source));
      if (!preloadSession) noteShakaSourceLoading(source.src, this);
      const keepPreloadStreaming = Boolean(preloadSession?.preloadPromise);
      if (
        !configureShakaPlayer(player, source, runtime, {
          reset: !preloadSession,
          keepPreloadStreaming,
        })
      ) {
        throw new VideoEngineError({
          category: "PLAYER",
          code: "INVALID_SHAKA_CONFIGURATION",
          message: "Shaka rejected the supplied playback configuration.",
        });
      }
      this.installNetworkingFilters(source);
      this.applyDecodeCap(player);
      if (this.#decodeFence) {
        player.configure({
          streaming: {
            bufferingGoal: this.#decodeFence.goal,
            rebufferingGoal: this.#decodeFence.goal,
          },
        });
      }

      const startTime = options.startTime ?? source.startTime;
      this.watchStartNeed(player, source, runtime, startTime ?? 0);
      // A preload plays from where it was preloaded; one made for another
      // position (the learner's place changed since) would start there.
      if (
        preloadSession?.preloadPromise &&
        Math.abs((preloadSession.startTime ?? 0) - (startTime ?? 0)) >
          PRELOAD_START_TOLERANCE_SECONDS
      ) {
        markPlayback("preload-start-mismatch", {
          preloaded: preloadSession.startTime ?? 0,
          requested: startTime ?? 0,
        });
        await discardEarlyShakaPreloadManager(preloadSession);
      }
      // A preload keeps the licence servers it was started with. The page's
      // first lesson is preloaded from the document head, and when Shaka
      // comes from the browser cache that can be before an extension (DRM)
      // has added its licence server: played, it fails with Shaka 6012.
      if (
        preloadSession?.preloadPromise &&
        preloadSession.drmServers !== undefined &&
        preloadSession.drmServers !== shakaDrmServers(player)
      ) {
        markPlayback("preload-drm-mismatch");
        await discardEarlyShakaPreloadManager(preloadSession);
      }
      // A preload chose its codec when it was made: one made in AV1 for a
      // lesson that has since failed in AV1 (or on a device that has since
      // turned AV1 off) would play AV1 again.
      if (
        preloadSession?.preloadPromise &&
        preloadSession.videoCodecs !== undefined &&
        preloadSession.videoCodecs !== shakaVideoCodecs(player)
      ) {
        markPlayback("preload-codec-mismatch", {
          preloaded: preloadSession.videoCodecs,
          wanted: shakaVideoCodecs(player) ?? "",
        });
        await discardEarlyShakaPreloadManager(preloadSession);
      }
      const mimeType = resolveShakaLoadMimeType(source, options);
      const asset =
        preloadSession?.preloadPromise != null
          ? await this.resolveLoadAsset(preloadSession, source.src)
          : source.src;
      if (typeof asset !== "string") {
        if (!this.isCurrentOperation(generation)) {
          await asset.destroy().catch(() => undefined);
          return;
        }
        await player.load(asset, startTime);
        if (this.isCurrentOperation(generation)) {
          // Shaka gets it at the first frame: before, it drops what is loaded.
          this.restoreLoweredLimit(player, source);
          this.applyStreamingAfterFirstFrame(player, source, runtime);
        }
      } else {
        if (keepPreloadStreaming) {
          // The preload was dropped after all (made for another position):
          // this source's buffering and quality apply from the start.
          player.configure({
            streaming: createShakaConfiguration(source, runtime).streaming,
            abr: this.abrConfiguration(source, runtime),
          });
          // The dropped preload's key does not count for this load.
          this.forgetKeyWait();
          this.watchKeyWait(player);
        }
        const stopPreferring = this.startAtPreferredQuality(
          player,
          source,
          runtime,
        );
        // A start height caps the first variant until the first frame.
        if (shakaStartVideoHeight(source) !== null) {
          this.applyStreamingAfterFirstFrame(player, source, runtime);
        }
        try {
          await player.load(asset, startTime, mimeType);
        } finally {
          stopPreferring();
        }
      }

      if (!this.isCurrentOperation(generation)) {
        return;
      }

      this.revealVideo(true);
      await this.finishLoad(player, source, generation);
    } catch (error) {
      if (!this.isCurrentOperation(generation)) {
        return;
      }

      const existing = this.getSnapshot().error;
      const normalized =
        existing ??
        this.normalizeShakaError(error, "SHAKA_LOAD_FAILED", "SOURCE");
      // Not the network's failure, nor a licence refused: it may be the
      // second element's. Once more, the old way, before anything is said.
      if (
        !existing &&
        this.secondElementOnTrial(media) &&
        networkFailureKind(normalized) === null &&
        normalized.code !== "SHAKA_6007"
      ) {
        const startTime = this.placeAfterSecondElement(media);
        this.leaveSecondElement(normalized);
        // Shaka may tell of it once more, with its error event.
        this.#leftSecondWith = normalized.code;
        return this.loadOnce(
          source,
          { ...options, startTime },
          attempt,
          interruptions,
          clean,
        );
      }
      this.revealVideo();
      // A failure on the network is not shown yet: `load` tries again
      // (the error event during a load leaves such failures to this path,
      // see bindShakaEvents).
      // A load cut off inside the player: made again on a new player (see
      // INTERRUPTED_LOAD_RETRY_DELAYS_MS). Shaka's error event leaves these
      // to this path while loading, so none is on the snapshot yet. A refused
      // warm-up likewise: the clean load asks for the key with a real request.
      if (
        !existing &&
        interruptions < INTERRUPTED_LOAD_RETRY_DELAYS_MS.length &&
        (isInterruptedLoadCode(normalized.code) ||
          isWarmLicenceFailure(normalized))
      ) {
        throw new LoadRetry(normalized, true);
      }
      if (!existing && this.shouldRetryLoad(normalized, attempt)) {
        throw new LoadRetry(normalized);
      }
      if (!existing) {
        this.emitError(normalized, normalized.fatal);
      }
      throw normalized;
    }
  }

  /**
   * See `VideoEngine.stop`. The Shaka player that played the video is
   * destroyed, which takes its MediaSource, its downloads and its licences
   * with it, and a new one is attached to the same element for the next
   * load. That teardown is not waited for: a lesson already prepared in the
   * standby element shows at once, and a load that needs this element waits
   * for `#teardown`. A load on its way is given up (`beginOperation`). The
   * hidden standby and what is prepared in it are left alone: they are for
   * the next video.
   */
  async stop(): Promise<void> {
    const media = this.mediaElement;
    const runtime = this.#runtime;
    const previous = this.#player;
    const generation = this.beginOperation();
    this.stopWaitingForLine();
    forgetAdoptedShakaPreload(this);
    media?.pause();
    if (!media || !runtime || !previous) return;
    this.setBufferingHold(false);
    this.#cancelDeferredStreaming?.();
    this.#cancelPrefetchOff?.();
    this.#stopParallelFetch?.();
    this.#stopStartNeed?.();
    this.#learnerSeek = null;
    rememberShakaBandwidthEstimate(previous);
    // The old player's last requests still go out until it is gone.
    this.takeNetworkingFilters();
    this.unbindShakaEvents(previous);
    const adoptedSession = this.#adoptedPreloadSession;
    this.#adoptedPreloadSession = null;
    // In place before the old one is gone, so nothing finds no player.
    const next = new runtime.Player();
    this.#player = next;
    this.bindShakaEvents(next);
    this.hideOutgoingVideo(media);
    this.clearTrackMaps();
    this.finishUnloading();

    const earlier = this.#teardown;
    this.#oldPlayerGone = (async () => {
      await earlier;
      if (adoptedSession && !adoptedSession.consumed) {
        consumeEarlyShakaPreloadSession(adoptedSession);
        await discardEarlyShakaPreloadManager(adoptedSession);
      }
      await previous.destroy().catch(() => undefined);
      if (media.currentSrc || media.hasAttribute("src")) {
        media.removeAttribute("src");
        media.load();
      }
    })().catch(() => undefined);
    this.#teardown = this.#oldPlayerGone
      .then(async () => {
        // Switched to the standby, or stopped again, meanwhile.
        if (this.#player !== next) return;
        next.setVideoContainer?.(subtitleLayerFor(media));
        await this.attachPlayer(next, media);
        if (this.isCurrentOperation(generation)) this.revealVideo();
      })
      .catch(() => undefined);
  }

  async unload(): Promise<void> {
    this.requireMedia();
    const player = this.requirePlayer();
    const generation = this.beginOperation();
    this.#still.drop();
    this.stopWaitingForLine();
    forgetAdoptedShakaPreload(this);
    this.updateSnapshot({ lifecycle: "unloading" });
    rememberShakaBandwidthEstimate(player);
    const filters = this.takeNetworkingFilters();

    try {
      await this.#teardown;
      await player.unload();
      if (!this.isCurrentOperation(generation)) {
        return;
      }
      this.revealVideo();
      this.clearTrackMaps();
      this.finishUnloading();
    } catch (error) {
      if (!this.isCurrentOperation(generation)) {
        return;
      }
      const normalized = this.normalizeShakaError(
        error,
        "SHAKA_UNLOAD_FAILED",
        "PLAYER",
      );
      this.emitError(normalized);
      throw normalized;
    } finally {
      unregisterShakaNetworkingFilters(player, filters);
    }
  }

  override async play(): Promise<void> {
    this.#recoveryState.setPlayIntent(true);
    return super.play();
  }

  override async pause(): Promise<void> {
    this.#recoveryState.setPlayIntent(false);
    return super.pause();
  }

  override selectQuality(id: string): void {
    if (!this.#decodeSelecting) {
      this.#decodeManualHeight = null;
    }
    if (id === "auto") {
      this.enableAutoQuality();
      return;
    }

    const player = this.requirePlayer();
    const track = this.#qualityTracks.get(id);
    if (!track) {
      const limited = this.getQualities().find(
        (quality) => quality.id === id && quality.limited,
      );
      const source = this.getSnapshot().source;
      if (limited?.height && source) {
        this.takeLimitedQuality(player, source, limited.height);
        return;
      }
      throw new VideoEngineError({
        category: "PLAYER",
        code: "QUALITY_NOT_FOUND",
        message: `Quality '${id}' is not available.`,
      });
    }

    if (!this.#decodeSelecting) {
      this.#recoveryState.setQualityChoice("manual", track.height ?? null);
    }

    try {
      const manifestVariant = player
        .getManifest?.()
        ?.variants.find(
          (candidate) => String(candidate.id) === String(track.id),
        );
      if (
        manifestVariant &&
        typeof manifestVariant.disabledUntilTime === "number" &&
        manifestVariant.disabledUntilTime > 0
      ) {
        manifestVariant.disabledUntilTime = 0;
      }
    } catch {
      // Manifest inspection is best-effort.
    }

    player.configure({ abr: { enabled: false } });
    this.#qualityChoice = "manual";
    this.#strainedPick = null;
    this.#heldHeight = null;
    this.#lastMeasuredVideoLagSec = null;
    this.#pressureController.notePlaybackTransition(Date.now(), {
      clearCap: false,
    });
    this.#pressureController.endHold();
    this.stopWatchingForHoldRelease();
    this.switchQualitySmoothly(player, track, { upAtOnce: true });
    this.#autoQuality = false;
    this.refreshTracks(false);
    const quality = this.getQualities().find((item) => item.id === id) ?? null;
    this.setTrackState({ autoQuality: false, selectedQualityId: id });
    this.emit("qualitychange", { quality, auto: false });
  }

  setBufferAheadLimit(seconds: number | null): void {
    const player = this.#player;
    const runtime = this.#runtime;
    const source = this.getSnapshot().source;
    if (!player || !runtime || !source) return;
    // A limit holds the adaptive buffer back; lifted, the source's goal is
    // back and the next check grows it again.
    this.#bufferAheadLimited = seconds !== null;
    this.#bufferAheadLimitSeconds = seconds;
    this.#adaptiveGoal = null;
    const streaming = createShakaConfiguration(source, runtime).streaming;
    player.configure({
      streaming: seconds === null ? streaming : { bufferingGoal: seconds },
    });
    const fence = this.#decodeFence;
    if (fence) {
      // Still short of the failed spot; the new goal is what comes back.
      const goal = Number(
        (streaming as { bufferingGoal?: unknown } | undefined)?.bufferingGoal,
      );
      this.#decodeFence = {
        ...fence,
        normal: seconds ?? (Number.isFinite(goal) ? goal : fence.normal),
        at: 0,
      };
      this.setDecodeFence(player, fence.goal);
    }
  }

  /**
   * The better variant Auto is switched to early when it comes back from a
   * quality picked by hand, or null. It is the one Shaka takes by itself as
   * soon as Auto is on (the best within `bandwidthDowngradeTarget` of its
   * own measure of the line, under the height cap), so the two agree; and
   * only when the line carries it with room to spare at the speed played.
   * Without that room Auto is only turned on and what is loaded is kept.
   * Null as well while Shaka has measured nothing, with the line down, and
   * where Shaka's list held that variant before too (heights of one codec
   * string, most H.264 lessons).
   */
  private variantAutoStepsUpTo(
    player: ShakaPlayerLike,
    abr: Record<string, unknown>,
  ): ShakaVariantTrackLike | null {
    if (browserOffline() || this.#networkTrouble !== null) return null;
    // Pieces read from the browser's cache can make a poor line look fast.
    const estimate = measuredShakaBandwidth(player);
    if (estimate === null) return null;
    const candidates = variantsForSelectedAudio(
      player.getVariantTracks(),
      player.getAudioTracks(),
    );
    const active = candidates.find((track) => track.active);
    if (!active) return null;
    const maxHeight = Number(
      (abr.restrictions as { maxHeight?: unknown } | undefined)?.maxHeight ??
        Infinity,
    );
    const kept =
      estimate *
      (Number(abr.bandwidthDowngradeTarget) ||
        SHAKA_ABR_DEFAULTS.bandwidthDowngradeTarget);
    let taken = active;
    for (const track of candidates) {
      if (
        (track.height ?? 0) <= maxHeight &&
        (track.bandwidth ?? Infinity) <= kept &&
        isLowerQuality(taken, track)
      ) {
        taken = track;
      }
    }
    if (taken.videoCodec === active.videoCodec) return null;
    const needed =
      (taken.bandwidth ?? Infinity) *
      CHOSEN_QUALITY_LINK_HEADROOM *
      Math.max(1, this.desiredPlaybackRate);
    return estimate >= needed ? taken : null;
  }

  override enableAutoQuality(options: { fallback?: boolean } = {}): void {
    const player = this.requirePlayer();
    const runtime = this.#runtime;
    const source = this.getSnapshot().source;
    const wasPicked = this.#qualityChoice === "manual";
    // Not when the line was why the pick is left, nor once it plays well again.
    const strainedPick =
      options.fallback || this.#pressureController.playsWell
        ? null
        : this.#strainedPick;
    this.#strainedPick = null;
    this.#qualityChoice = "auto";
    this.#recoveryState.setQualityChoice("auto", null);
    this.#decodeManualHeight = null;
    this.#heldHeight = null;
    this.#lastMeasuredVideoLagSec = null;
    if (!options.fallback) {
      this.#pressureController.notePlaybackTransition(Date.now(), {
        clearCap: true,
      });
    }
    this.stopWatchingForHoldRelease();
    // The device could not keep up with the picked quality: Auto starts below
    // it, not at the best one the line carries.
    const below =
      strainedPick !== null
        ? nextAutoLimit(
            player.getVariantTracks().flatMap(({ height }) => height ?? []),
            strainedPick,
            null,
          )
        : null;
    if (below !== null && runtime && source) {
      this.#pressureController.recordStepDownCap(below, Date.now());
      this.stepDownAutoQuality(
        player,
        source,
        runtime,
        below,
        "picked-quality-strain",
      );
      return;
    }
    const abr =
      runtime && source
        ? this.abrConfiguration(source, runtime)
        : { enabled: true };
    // Auto fetches the better picture only after what is buffered (up to a
    // minute of the lower one). Not when the picked quality was given up
    // for waiting, nor while Shaka's list is still the picked height alone.
    const better =
      wasPicked &&
      !options.fallback &&
      runtime &&
      source &&
      keepsAllQualities(source, runtime)
        ? this.variantAutoStepsUpTo(player, abr)
        : null;
    if (better) this.switchQualitySmoothly(player, better);
    player.configure({ abr });
    this.#autoQuality = true;
    this.refreshTracks(false);
    const active =
      this.getQualities().find((quality) => quality.active) ?? null;
    this.setTrackState({
      autoQuality: true,
      selectedQualityId: active?.id ?? null,
    });
    this.emit("qualitychange", {
      quality: active,
      auto: true,
      ...(options.fallback ? { fallback: true } : {}),
    });
  }

  override selectAudioTrack(id: string): void {
    const player = this.requirePlayer();
    const track = this.#audioTracks.get(id);
    if (!track) {
      throw new VideoEngineError({
        category: "PLAYER",
        code: "AUDIO_TRACK_NOT_FOUND",
        message: `Audio track '${id}' is not available.`,
      });
    }

    player.selectAudioTrack(track);
    this.refreshTracks(false);
    const selected =
      this.getAudioTracks().find((item) => item.id === id) ?? null;
    this.setTrackState({ selectedAudioTrackId: id });
    this.emit("audiotrackchange", { track: selected });
  }

  override selectTextTrack(id: string | null): void {
    const player = this.requirePlayer();
    if (id === null) {
      this.#selectedTextTrackId = null;
      player.selectTextTrack(null);
      player.setTextTrackVisibility?.(false);
      this.refreshTracks(false);
      this.setTrackState({ selectedTextTrackId: null });
      this.emit("texttrackchange", { track: null });
      return;
    }

    const track = this.#textTracks.get(id);
    if (!track) {
      throw new VideoEngineError({
        category: "TEXT",
        code: "TEXT_TRACK_NOT_FOUND",
        message: `Text track '${id}' is not available.`,
      });
    }

    this.#selectedTextTrackId = id;
    player.selectTextTrack(track);
    player.setTextTrackVisibility?.(true);
    this.refreshTracks(false);
    const selected =
      this.getTextTracks().find((item) => item.id === id) ?? null;
    this.setTrackState({ selectedTextTrackId: id });
    this.emit("texttrackchange", { track: selected });
  }

  /**
   * Shaka shows captions through <track> elements of its own, which mirror
   * its text tracks under other ids and stay hidden until one is picked. The
   * list stays Shaka's, so a caption picked in the menu is one this engine
   * can select (from the browser's list it was "not available").
   */
  protected override refreshNativeTextTracks(): void {
    this.refreshTracks(true);
  }

  protected override async onAttached(media: HTMLMediaElement): Promise<void> {
    const turn = ++this.#attachTurn;
    const preloadSession = await waitForEarlyShakaPreloadSession();
    const runtime =
      this.#runtime ?? resolveShakaRuntime(await this.#runtimeLoader());
    this.#runtime = runtime;
    runtime.polyfill.installAll();
    this.#browserSupported = runtime.Player.isBrowserSupported();

    if (!this.#browserSupported) {
      if (preloadSession) {
        await abandonEarlyShakaPreloadSession({ destroyPlayer: true });
      }
      throw new VideoEngineError({
        category: "UNSUPPORTED",
        code: "SHAKA_BROWSER_UNSUPPORTED",
        message: "This browser does not support Shaka Player.",
      });
    }

    // Overtaken while it waited (the element was taken away, or a newer
    // attach has begun): the element is not this attach's to touch, and
    // the player is the newer one's.
    if (turn !== this.#attachTurn || this.mediaElement !== media) return;
    if (
      !this.#player &&
      preloadSession?.player &&
      !preloadSession.standby &&
      claimEarlyShakaPreloadSession(preloadSession, this)
    ) {
      markPlayback("preload-adopted-on-attach");
      noteEarlyShakaPreloadAdopted(preloadSession, this);
      this.#player = preloadSession.player;
      this.#adoptedPreloadSession = preloadSession;
      if (preloadSession.networkingFilters) {
        this.#requestFilter = preloadSession.networkingFilters.requestFilter;
        this.#responseFilter = preloadSession.networkingFilters.responseFilter;
      }
      this.bindShakaEvents(this.#player);
    } else if (!this.#player) {
      if (getEarlyShakaPreloadSession()) {
        await abandonEarlyShakaPreloadSession({ destroyPlayer: true });
      }
      // Meanwhile a newer attach may have taken over: this one then makes
      // no player, or the element would be given to two.
      if (turn !== this.#attachTurn || this.mediaElement !== media) return;
      if (!this.#player) {
        this.#player = new runtime.Player();
        this.bindShakaEvents(this.#player);
      }
    }
    this.#player.setVideoContainer?.(subtitleLayerFor(media));
    try {
      await this.attachPlayer(this.#player, media);
    } catch (error) {
      const adopted = this.#adoptedPreloadSession;
      if (!adopted) throw error;
      // The preloaded player could not take the element (its preload was
      // cut off meanwhile): a new player takes over and loads from scratch,
      // rather than "Something went wrong" before the video was asked for.
      markPlayback("preload-attach-failed", {
        code: this.normalizeShakaError(error, "SHAKA_ATTACH_FAILED", "PLAYER")
          .code,
      });
      const previous = this.#player;
      this.takeNetworkingFilters();
      this.unbindShakaEvents(previous);
      // Not this engine's player any longer: a detach or a newer attach
      // meanwhile must not be handed a player that is being destroyed.
      this.#player = null;
      await this.discardAdoptedPreload();
      await previous.destroy().catch(() => undefined);
      // Let go of, overtaken or closed meanwhile: no player for nobody.
      if (turn !== this.#attachTurn || this.mediaElement !== media) return;
      this.#player = new runtime.Player();
      this.bindShakaEvents(this.#player);
      this.#player.setVideoContainer?.(subtitleLayerFor(media));
      await this.attachPlayer(this.#player, media);
    }
  }

  /** A preload is only its own player's: no other player may load it. */
  private async discardAdoptedPreload(): Promise<void> {
    const adopted = this.#adoptedPreloadSession;
    this.#adoptedPreloadSession = null;
    if (!adopted || adopted.consumed) return;
    consumeEarlyShakaPreloadSession(adopted);
    await discardEarlyShakaPreloadManager(adopted);
  }

  private async attachPlayer(
    player: ShakaPlayerLike,
    media: HTMLMediaElement,
  ): Promise<void> {
    this.#attachingPlayer = player;
    try {
      await player.attach(media);
    } finally {
      if (this.#attachingPlayer === player) this.#attachingPlayer = null;
    }
  }

  /**
   * Waits for `end`, the detach or destroy of `player`. Not for good when
   * its attach has not ended: a media source the browser never opens (seen
   * once) leaves Shaka's attach waiting, and its detach, unload and destroy
   * wait their turn behind it, so "Try again" and closing the player did
   * nothing. Past the wait the player is left to itself and the next attach
   * makes a new one. The element is emptied here: its media source can then
   * never open late and let the old player empty an element given onward.
   */
  private async endOrAbandon(
    player: ShakaPlayerLike,
    end: () => Promise<unknown>,
    media: HTMLMediaElement | null,
  ): Promise<void> {
    if (player !== this.#attachingPlayer) {
      await end();
      return;
    }
    const ending = end();
    const ended = await Promise.race([
      ending.then(() => true),
      delay(STUCK_ATTACH_WAIT_MS).then(() => false),
    ]);
    // Given up by another call meanwhile (a detach, then a destroy).
    if (ended || this.#givenUp.has(player)) return;
    // The attach has ended meanwhile: this player will finish, and, given
    // up, would later empty an element that a new player may have by then.
    if (this.#attachingPlayer !== player) {
      await ending;
      return;
    }
    markPlayback("attach-never-ended");
    this.#givenUp.add(player);
    this.#attachingPlayer = null;
    // A stop's teardown that waited for this attach waits no longer.
    this.#teardown = Promise.resolve();
    this.unbindShakaEvents(player);
    if (this.#player === player) this.#player = null;
    void this.discardAdoptedPreload().catch(() => undefined);
    void player.destroy().catch(() => undefined);
    if (media && (media.currentSrc || media.hasAttribute("src"))) {
      media.removeAttribute("src");
      media.load();
    }
  }

  protected override async onDetaching(
    _media: HTMLMediaElement,
  ): Promise<void> {
    // An attach still waiting is overtaken from here on (see onAttached):
    // the element stays this engine's until the detach is through.
    this.#attachTurn += 1;
    this.stopWatchdog();
    this.stopWaitingForLine();
    this.setBufferingHold(false);
    this.#selectedTextTrackId = null;
    this.#cancelDeferredStreaming?.();
    this.#cancelPrefetchOff?.();
    this.#stopParallelFetch?.();
    this.#stopStartNeed?.();
    this.#learnerSeek = null;
    this.revealVideo();
    rememberShakaBandwidthEstimate(this.#player);
    const filters = this.takeNetworkingFilters();
    this.clearTrackMaps();
    await this.#oldPlayerGone;
    const player = this.#player;
    try {
      if (player) {
        await this.endOrAbandon(player, () => player.detach(), _media);
      }
    } finally {
      unregisterShakaNetworkingFilters(player, filters);
    }
  }

  protected override async onDestroying(
    _media: HTMLMediaElement | null,
  ): Promise<void> {
    // As in onDetaching: the element is the engine's until this is through.
    this.#attachTurn += 1;
    this.#still.drop();
    forgetAdoptedShakaPreload(this);
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.handleOnline);
    }
    this.stopWatchdog();
    this.stopWaitingForLine();
    this.#cancelDeferredStreaming?.();
    this.#cancelPrefetchOff?.();
    this.#stopParallelFetch?.();
    this.#stopStartNeed?.();
    this.#learnerSeek = null;
    rememberShakaBandwidthEstimate(this.#player);
    this.takeNetworkingFilters();
    this.#stopWatchingSpeculativePreloads?.();
    this.#stopWatchingSpeculativePreloads = null;
    if (this.#standbyMedia)
      await this.dropStandbyPreparedIn(this.#standbyMedia);
    this.assignStandbyMedia(null);
    await this.#oldPlayerGone;
    const player = this.#player;
    const adoptedSession = this.#adoptedPreloadSession;
    this.#adoptedPreloadSession = null;
    if (adoptedSession && !adoptedSession.consumed) {
      consumeEarlyShakaPreloadSession(adoptedSession);
      await discardEarlyShakaPreloadManager(adoptedSession);
    } else if (!adoptedSession) {
      // A speculative preload (a hovered or next lesson) is for whichever
      // player opens that lesson next, often the one replacing this one; it
      // must outlive this player's teardown.
      const leftover = getEarlyShakaPreloadSession();
      if (leftover && !leftover.speculative) {
        await abandonEarlyShakaPreloadSession({ destroyPlayer: true });
      }
    }
    if (player) {
      this.unbindShakaEvents(player);
      await this.endOrAbandon(player, () => player.destroy(), _media);
    }
    this.#player = null;
    this.#runtime = null;
    this.clearTrackMaps();
  }

  /**
   * A preload plays with the settings it was made with (a hovered lesson
   * preloads less); this source's buffering and quality settings apply once
   * its first frame has played. Not before: in Shaka 5.2.7 every
   * `configure` call re-runs the whole configuration, which drops the
   * segments the preload fetched but has not appended yet (the prefetch
   * limit goes back to 0) and makes ABR choose again from the preload's
   * fast downloads. The first frame then waited for a fresh 1080p segment:
   * about 1.6 s of a 4.1 s lesson switch on production. The quality
   * settings were still given before the load as well (configureShakaPlayer
   * with `keepPreloadStreaming` leaves them out now): the lesson opened from
   * the home page, prepared there at 360p, fetched its start again in
   * 1080p. Quality then rises from the preload's tier as it plays.
   */
  private applyStreamingAfterFirstFrame(
    player: ShakaPlayerLike,
    source: VideoSource,
    runtime: ShakaRuntimeLike,
  ): void {
    this.#cancelDeferredStreaming?.();
    this.#cancelPrefetchOff?.();
    this.#stopParallelFetch?.();
    this.#learnerSeek = null;
    const media = this.mediaElement;
    const apply = (): void => {
      cancel();
      if (this.#player !== player) return;
      const abr = this.abrConfiguration(source, runtime);
      player.configure({
        streaming: this.streamingKeepingPrefetch(player, source, runtime),
        abr: { ...abr, ...this.startHeightBandwidthFloor(player, source, abr) },
      });
      this.keepPreferredQuality(player, source);
    };
    const cancel = (): void => {
      media?.removeEventListener("playing", apply);
      if (this.#cancelDeferredStreaming === cancel) {
        this.#cancelDeferredStreaming = null;
      }
    };
    if (!media) {
      apply();
      return;
    }
    media.addEventListener("playing", apply);
    this.#cancelDeferredStreaming = cancel;
  }

  /**
   * `source`'s streaming settings, but with the segment prefetch limit the
   * player has now. A preload prefetches (it needs to, to fetch its first
   * segment) and playback does not; in Shaka 5.2.7 a `configure` that
   * lowers the limit to 0 aborts the segment being prefetched, or drops
   * one already fetched, and the streaming engine fetches it again: the
   * segment downloading at the first frame came twice on every start, at
   * the moment the buffer is smallest. The limit is lowered later instead,
   * when nothing is lost by it (`lowerPrefetchLater`).
   */
  private streamingKeepingPrefetch(
    player: ShakaPlayerLike,
    source: VideoSource,
    runtime: ShakaRuntimeLike,
  ): Record<string, unknown> {
    const streaming = createShakaConfiguration(source, runtime)
      .streaming as Record<string, unknown>;
    const target = Number(streaming.segmentPrefetchLimit ?? 0);
    const current =
      player.getConfiguration?.()?.streaming?.segmentPrefetchLimit;
    if (typeof current !== "number" || !(current > target)) return streaming;
    // A lesson that streams in chunks (a hovered or next one, prepared ahead)
    // gives the prefetch up now, at its first frame. On such a manifest Shaka
    // prefetches the next segment while the current one is still arriving,
    // for as long as the limit is above zero, and on a slow line the two
    // downloads starve the picture for the whole first minute. What the
    // prefetch has in flight is fetched once more, in chunks; the preloaded
    // first segment is already in the buffer.
    if (isShakaStreamingChunks(player)) {
      markPlayback("prefetch-off", { limit: target, chunked: true });
      return streaming;
    }
    const goal = Number(streaming.bufferingGoal);
    this.lowerPrefetchLater(
      player,
      target,
      Number.isFinite(goal) && goal > 0 ? goal : 60,
    );
    return { ...streaming, segmentPrefetchLimit: current };
  }

  /**
   * Lowers the prefetch limit to `limit` once the buffer has reached its
   * goal (the streaming engine stops fetching, so no prefetch is in flight)
   * or just before the first seek, whichever comes first. A seek must run
   * without prefetch: see `SHAKA_SEGMENT_PREFETCH_LIMIT` (a DASH seek that
   * cancels an init segment left playback waiting forever).
   */
  private lowerPrefetchLater(
    player: ShakaPlayerLike,
    limit: number,
    bufferingGoal: number,
  ): void {
    this.#cancelPrefetchOff?.();
    this.#learnerSeek = null;
    const media = this.mediaElement;
    const cancel = (): void => {
      media?.removeEventListener("progress", check);
      media?.removeEventListener("timeupdate", check);
      media?.removeEventListener("seeking", lower);
      if (this.#cancelPrefetchOff === cancel) {
        this.#cancelPrefetchOff = null;
        this.#lowerPrefetchNow = null;
      }
    };
    const lower = (): void => {
      cancel();
      if (this.#player !== player) return;
      player.configure({ streaming: { segmentPrefetchLimit: limit } });
      markPlayback("prefetch-off", { limit });
    };
    // Within half a second of the goal: Shaka fetches while less than the
    // goal is ahead, and the playhead moves on between checks.
    const check = (): void => {
      if (!media) return;
      const now = media.currentTime;
      const ranges = media.buffered;
      for (let index = 0; index < ranges.length; index += 1) {
        if (ranges.start(index) <= now + 0.1 && ranges.end(index) > now) {
          if (ranges.end(index) - now >= bufferingGoal - 0.5) lower();
          return;
        }
      }
    };
    if (!media) {
      lower();
      return;
    }
    media.addEventListener("progress", check);
    media.addEventListener("timeupdate", check);
    // A seek made on the element itself, not through `seek`: late, but
    // the limit still goes before the seek's own segments are fetched.
    media.addEventListener("seeking", lower);
    this.#cancelPrefetchOff = cancel;
    this.#lowerPrefetchNow = lower;
  }

  override seek(time: number): void {
    // Prefetch off before the seek starts (see `lowerPrefetchLater`).
    this.#lowerPrefetchNow?.();
    this.#pauseParallelFetch?.();
    super.seek(time);
    const media = this.mediaElement;
    this.#learnerSeek = media
      ? { target: media.currentTime, at: performance.now(), restores: 0 }
      : null;
  }

  /**
   * Shaka's gap jumper took the playhead forward, past where the learner
   * just sought to. After a seek back into a part not downloaded yet, a
   * segment still on its way for the old position can be appended first;
   * Shaka then sees the learner's place as a gap before the first buffered
   * range and jumps to that range: a seek back to 14:46 played from 15:12,
   * skipping what the learner went back for (production, 12 Nov). The
   * playhead goes back to the learner's place, where Shaka fetches it. Not
   * for a gap the video itself has after the place (that place is buffered
   * once played from), nor more than 3 times or 15 s after a seek.
   */
  private keepLearnerSeekTarget(): void {
    const seek = this.#learnerSeek;
    const media = this.mediaElement;
    if (!seek || !media) return;
    if (performance.now() - seek.at > LEARNER_SEEK_HOLD_MS) {
      this.#learnerSeek = null;
      return;
    }
    const jumpedTo = media.currentTime;
    if (jumpedTo <= seek.target + 1) return;
    if (isTimeBuffered(media, seek.target)) return;
    if (seek.restores >= LEARNER_SEEK_MAX_RESTORES) return;
    seek.restores += 1;
    markPlayback("seek-target-kept", { target: seek.target, jumpedTo });
    media.currentTime = seek.target;
  }

  /**
   * Holds automatic quality, while the lesson's heavy opening plays, to the
   * tallest picture the connection is known to carry (see `start-need.ts`).
   * Only for a source whose manifest text states what its opening needs,
   * played on automatic quality from inside the opening; every other load
   * leaves here at once and is untouched. The limit binds ABR alone
   * (`abr.restrictions`): the quality menu still offers every size.
   */
  private watchStartNeed(
    player: ShakaPlayerLike,
    source: VideoSource,
    runtime: ShakaRuntimeLike,
    startTime: number,
  ): void {
    this.#stopStartNeed?.();
    this.#startNeedMaxHeight = null;
    const media = this.mediaElement;
    const needs = readDashStartNeeds(
      source.inlinedManifest,
      source.streaming?.videoCodecs ??
        preferredVideoCodecs(lessonKeyOf(source)),
    );
    if (!media || !needs.length) return;
    const end = startNeedEnd(needs);
    // A chosen quality, a size kept on the device, or a start past the opening.
    if (!isShakaAutoQuality(source)) return;
    if (this.targetVideoHeight(source) !== null) return;
    if (startTime >= end) return;

    // What earlier playback measured, read once: while this player has
    // measured nothing, the kept figure is overwritten with the estimate it
    // was only configured with (an assumption, not a measurement).
    const kept = getShakaMeasuredBandwidth();
    let lastCheck = 0;
    // Until this video has data in the element, its clock is the last video's.
    let showing = false;
    const nowShowing = (): void => {
      showing = true;
    };
    const apply = (height: number | null, known: number | null): void => {
      if (height === this.#startNeedMaxHeight) return;
      this.#startNeedMaxHeight = height;
      markPlayback("start-need-cap", { height, known, until: end });
      this.configureAutoRestrictions(player, source, runtime);
    };
    const stop = (): void => {
      media.removeEventListener("timeupdate", check);
      media.removeEventListener("progress", check);
      media.removeEventListener("loadeddata", nowShowing);
      if (this.#stopStartNeed === stop) this.#stopStartNeed = null;
    };
    const check = (): void => {
      if (this.#player !== player) {
        stop();
        return;
      }
      if ((showing ? media.currentTime : startTime) >= end) {
        stop();
        apply(null, null);
        return;
      }
      const now = Date.now();
      if (now - lastCheck < START_NEED_CHECK_INTERVAL_MS) return;
      lastCheck = now;
      // The viewer's own choice stands; back on automatic, the limit returns.
      if (this.#qualityChoice === "manual") return;
      const known = this.knownBandwidth(kept);
      const audio = player
        .getVariantTracks()
        .find((track) => track.active)?.audioBandwidth;
      apply(
        startNeedMaxHeight(
          needs,
          known,
          typeof audio === "number" && audio > 0 ? audio : 0,
          SHAKA_ABR_DEFAULTS.bandwidthUpgradeTarget,
        ),
        known,
      );
    };
    media.addEventListener("timeupdate", check);
    media.addEventListener("progress", check);
    media.addEventListener("loadeddata", nowShowing);
    this.#stopStartNeed = stop;
    // Before the first variant is chosen, from what earlier playback measured.
    check();
  }

  /** Gives Shaka the limits Auto has now and leaves its other settings. */
  private configureAutoRestrictions(
    player: ShakaPlayerLike,
    source: VideoSource,
    runtime: ShakaRuntimeLike,
  ): void {
    const base = createShakaConfiguration(source, runtime).abr as Record<
      string,
      unknown
    >;
    const restrictions =
      this.mediaRecoveryRestrictions(base).restrictions ?? base.restrictions;
    player.configure({ abr: { restrictions } });
  }

  /** Not with the switch off, where nothing raises the limit again. */
  private keepsLoweredLimit(
    source: VideoSource | null = this.getSnapshot().source,
  ): boolean {
    return source?.streaming?.stepDownReachesScreen !== false;
  }

  /** Keeps the limit Auto was lowered (or raised) to for the session. */
  private keepLoweredLimit(height: number | null): void {
    if (height === null) return keepAutoLimit(null);
    if (!this.keepsLoweredLimit()) return;
    const codec = codecKind(
      this.#player?.getVariantTracks().find((track) => track.active),
    );
    const before = keptAutoLimit();
    // A raise, or the same limit applied again, was not found at this speed,
    // and one lowered further in a press for 2x was needed before it too.
    const rate =
      before?.codec !== codec
        ? this.desiredPlaybackRate
        : height >= before.height
          ? before.rate
          : Math.min(before.rate, this.desiredPlaybackRate);
    keepAutoLimit({ codec, height, rate });
  }

  /**
   * Holds Auto to the limit kept for this lesson's codec. Only once the
   * manifest is in: before, the codec it will play is not known. True when
   * one is kept.
   */
  private restoreLoweredLimit(
    player: ShakaPlayerLike,
    source: VideoSource,
  ): boolean {
    if (!this.keepsLoweredLimit(source)) return false;
    const tracks = player.getVariantTracks();
    const codec = codecKind(tracks[0]);
    if (!codec || tracks.some((track) => codecKind(track) !== codec)) {
      return false;
    }
    const kept = keptAutoLimit();
    if (kept?.codec !== codec) return false;
    // A lesson loaded again (a recovery) still has its own.
    if (this.#pressureController.adaptationCapHeight === null) {
      this.#pressureController.restoreCap(
        kept.height,
        tracks.flatMap((track) => (track.height ? [track.height] : [])),
      );
    }
    return true;
  }

  /**
   * What the connection is known to carry, in bits per second, or null when
   * nothing is known: how fast the link carried the large video segments just
   * fetched (`measureLinkBandwidth`), and until one has been fetched, `kept`:
   * what the last playback on this device measured. Not Shaka's running estimate:
   * while small segments are fetched it sinks far below the link (0.64 Mbps
   * on a 2 Mbps line, measured 24 Nov 2026), and a limit worked out from it
   * walked the picture down to 360p.
   */
  private knownBandwidth(kept: number | null): number | null {
    try {
      const link = measureLinkBandwidth(
        performance.getEntriesByType("resource") as PerformanceResourceTiming[],
        performance.now(),
      );
      if (link !== null) return link;
    } catch {
      // No resource timing here: the kept figure stands.
    }
    return kept;
  }

  /**
   * Once a start height's cap is lifted, ABR has measured nothing (segments
   * from the device cache are not counted) and would step down to its
   * default estimate, fetching from the network what was kept. It starts
   * from at least the variant playing instead, and moves once it measures.
   */
  private startHeightBandwidthFloor(
    player: ShakaPlayerLike,
    source: VideoSource,
    abr: Record<string, unknown>,
  ): { defaultBandwidthEstimate?: number } {
    // A start height only: a held height (a replay from the device) is
    // let go of on the first segment from the network, and from there the
    // network's own speed decides. Floored at the held 1080p, a learner on
    // a 1.4 Mbps evening link was sent 1.7 MB pieces that took ten seconds
    // each until enough of them had come to measure (production, 15 Nov).
    if (shakaStartVideoHeight(source) === null || abr.enabled === false) {
      return {};
    }
    const active = player.getVariantTracks().find((track) => track.active);
    const bandwidth = active?.bandwidth;
    if (typeof bandwidth !== "number" || !(bandwidth > 0)) return {};
    const downgradeTarget =
      typeof abr.bandwidthDowngradeTarget === "number" &&
      abr.bandwidthDowngradeTarget > 0
        ? abr.bandwidthDowngradeTarget
        : 0.95;
    const floor = Math.ceil((bandwidth / downgradeTarget) * 1.01);
    const current =
      typeof abr.defaultBandwidthEstimate === "number"
        ? abr.defaultBandwidthEstimate
        : 0;
    if (floor <= current) return {};
    noteAssumedShakaBandwidthEstimate(player, floor);
    return { defaultBandwidthEstimate: floor };
  }

  /**
   * The ABR settings for `source` as the viewer has it now: auto quality
   * when they picked it since the load (or the source has no chosen
   * quality), the chosen quality's otherwise.
   */
  private abrConfiguration(
    source: VideoSource,
    runtime: ShakaRuntimeLike,
  ): Record<string, unknown> {
    const auto =
      this.#qualityChoice === null
        ? isShakaAutoQuality(source)
        : this.#qualityChoice === "auto";
    // A hold still on (nothing from the network yet, no choice made): ABR
    // stays off at the held height.
    if (this.#qualityChoice === null && this.#heldHeight !== null) {
      return createShakaConfiguration(source, runtime).abr as Record<
        string,
        unknown
      >;
    }
    // A start height only caps the first variant (see `startVideoHeight`).
    const abr = createShakaConfiguration(
      withoutStartVideoHeight(
        auto ? withoutPreferredVideoHeight(source) : source,
      ),
      runtime,
    ).abr as Record<string, unknown>;
    return { ...abr, ...this.mediaRecoveryRestrictions(abr), enabled: auto };
  }

  /**
   * ABR restrictions after a decoder failed twice (see
   * `MEDIA_RECOVERY_MAX_HEIGHT`), on top of the source's own.
   */
  private mediaRecoveryRestrictions(abr: Record<string, unknown>): {
    restrictions?: Record<string, unknown>;
  } {
    const caps = [
      this.#recoveryState.maxAutoHeight,
      this.#startNeedMaxHeight,
      this.#autoQuality ? this.#pressureController.adaptationCapHeight : null,
    ].filter((height): height is number => height !== null);
    if (!caps.length) return {};
    const cap = Math.min(...caps);
    const restrictions = (abr.restrictions ?? {}) as Record<string, unknown>;
    const maxHeight =
      typeof restrictions.maxHeight === "number"
        ? Math.min(restrictions.maxHeight, cap)
        : cap;
    return { restrictions: { ...restrictions, maxHeight } };
  }

  /** The height the source is to play at: chosen, or held while on auto. */
  private targetVideoHeight(source: VideoSource): number | null {
    const chosen = shakaPreferredVideoHeight(source);
    if (chosen !== null) return chosen;
    if (this.#qualityChoice !== null) return null;
    if (this.#heldHeight !== null) return this.#heldHeight;
    const start = shakaStartVideoHeight(source);
    const limit = this.#pressureController.adaptationCapHeight;
    return start !== null && limit !== null ? Math.min(start, limit) : start;
  }

  /**
   * Releases a held height (see `holdVideoHeight`) the moment a video
   * segment comes from the network: the device no longer has what plays
   * next, so ABR chooses from here on, from what the network measures.
   */
  private watchForHoldRelease(
    player: ShakaPlayerLike,
    source: VideoSource,
    runtime: ShakaRuntimeLike,
  ): void {
    const networkingEngine = player.getNetworkingEngine();
    const segmentType = runtime.net?.NetworkingEngine?.RequestType?.SEGMENT;
    if (!networkingEngine || typeof segmentType !== "number") return;
    const filter = (
      type: number,
      response: ShakaNetworkResponseLike,
      context?: ShakaRequestContextLike,
    ): void => {
      if (this.#holdReleaseFilter !== filter) return;
      if (type !== segmentType || response.fromCache) return;
      const streamType =
        context?.stream?.type ?? response.originalRequest?.contentType;
      if (streamType === "audio" || streamType === "text") return;
      this.releaseHold(player, source, runtime);
    };
    networkingEngine.registerResponseFilter(filter);
    this.#holdReleaseFilter = filter;
  }

  private stopWatchingForHoldRelease(): void {
    const filter = this.#holdReleaseFilter;
    if (!filter) return;
    this.#holdReleaseFilter = null;
    this.#player?.getNetworkingEngine()?.unregisterResponseFilter(filter);
  }

  private releaseHold(
    player: ShakaPlayerLike,
    source: VideoSource,
    runtime: ShakaRuntimeLike,
  ): void {
    const height = this.#heldHeight;
    this.stopWatchingForHoldRelease();
    if (height === null || this.#player !== player) return;
    this.#heldHeight = null;
    markPlayback("cached-height-released", { height });
    if (this.#qualityChoice !== null) return;
    // ABR from what the network was measured at, not from the held height
    // (see startHeightBandwidthFloor).
    player.configure({ abr: this.abrConfiguration(source, runtime) });
  }

  /** The variant to play for the height chosen for `source`, if any. */
  private preferredVariant(
    player: ShakaPlayerLike,
    source: VideoSource,
  ): ShakaVariantTrackLike | null {
    const height = this.targetVideoHeight(source);
    if (height === null) return null;
    return variantForHeight(
      variantsForSelectedAudio(
        player.getVariantTracks(),
        player.getAudioTracks(),
      ),
      height,
    );
  }

  /**
   * A player that has measured the connection (the one that played the
   * previous video) would let that measurement pick the first variant; with
   * a chosen quality the load starts at it instead. Shaka's `streaming`
   * event comes once the manifest is in, before the first variant is
   * picked. Auto's lowered limit is given there too, for the same reason.
   * Returns the function that stops listening.
   */
  private startAtPreferredQuality(
    player: ShakaPlayerLike,
    source: VideoSource,
    runtime: ShakaRuntimeLike,
  ): () => void {
    const onStreaming = (): void => {
      if (
        this.restoreLoweredLimit(player, source) &&
        this.#autoQuality &&
        this.#heldHeight === null
      ) {
        this.configureAutoRestrictions(player, source, runtime);
      }
      const variant = this.preferredVariant(player, source);
      if (variant) player.selectVariantTrack(variant);
    };
    player.addEventListener("streaming", onStreaming);
    return () => player.removeEventListener("streaming", onStreaming);
  }

  /**
   * A preload plays the quality it was made at; one made before the viewer
   * chose another moves to the chosen one (smoothly) once it plays.
   */
  private keepPreferredQuality(
    player: ShakaPlayerLike,
    source: VideoSource,
  ): void {
    if (this.#qualityChoice !== null || this.#player !== player) return;
    const variant = this.preferredVariant(player, source);
    if (!variant || variant.active) return;
    this.switchQualitySmoothly(player, variant);
    this.refreshTracks(false);
  }

  /**
   * Switches to `track` without a stall: what is buffered keeps playing up
   * to `qualitySwitchMargin` ahead, and the new quality's segments are
   * fetched from there while it plays and replace what lies beyond. Up, that
   * is the first segment start the new quality can reach in time. Down, the
   * better picture already buffered plays on for up to
   * `QUALITY_DOWN_SWITCH_KEEP_SECONDS` (all of it when there is less) while
   * the lower quality is fetched to follow. A 2s margin dropped the segments
   * the playhead was about to reach and left it waiting for the new
   * quality's first one: a buffering spinner on every switch.
   *
   * `upAtOnce` (a quality the viewer picked): a better quality replaces the
   * picture from where it is, the buffer dropped and its segment fetched
   * there, with the loader up for the moment that takes. Waiting for the
   * next segment start (6.3s apart on DASH lessons) kept the worse picture
   * for 3-7s, too long after asking for a better one.
   */
  private switchQualitySmoothly(
    player: ShakaPlayerLike,
    track: ShakaVariantTrackLike,
    options: { upAtOnce?: boolean } = {},
  ): void {
    const active = player.getVariantTracks().find((variant) => variant.active);
    const down = Boolean(active && isLowerQuality(track, active));
    if (options.upAtOnce && !down) {
      player.selectVariantTrack(track, true, 0);
      markPlayback("quality-switch", {
        height: track.height ?? null,
        atOnce: true,
      });
      return;
    }
    const margin = this.qualitySwitchMargin(player, track, active, down);
    if (margin === null) {
      player.selectVariantTrack(track, false);
    } else {
      player.selectVariantTrack(track, true, margin);
    }
  }

  /**
   * How far past the playhead a switch to `track` keeps the buffer. Shaka
   * cuts the buffer there but fetches the new quality from the start of the
   * segment holding the cut and appends it over what is there; the picture
   * changes at that segment's start. That start must lie at least the lead
   * ahead (the new quality's first segment arriving), or the frames being
   * decoded are replaced mid-group and the player waits (a spinner). Up,
   * the cut lies just past the first segment start beyond the lead, read
   * from the manifest; without one, a whole segment beyond the lead. Down,
   * at least `QUALITY_DOWN_SWITCH_KEEP_SECONDS`. Null when less than the
   * margin is buffered: the new quality then follows on from the end of it.
   */
  private qualitySwitchMargin(
    player: ShakaPlayerLike,
    track: ShakaVariantTrackLike,
    active: ShakaVariantTrackLike | undefined,
    down: boolean,
  ): number | null {
    const media = this.mediaElement;
    if (!media) return null;
    let stats: ReturnType<NonNullable<ShakaPlayerLike["getStats"]>> | undefined;
    try {
      stats = player.getStats?.();
    } catch {
      stats = undefined;
    }
    // What the downloads showed first; Shaka's estimate runs low, and with a
    // chosen quality it can still be the start value set to pick that
    // quality (above every link), which says nothing about this one.
    const estimate = stats?.estimatedBandwidth;
    const bandwidth =
      measuredSegmentBandwidth() ??
      (typeof estimate === "number" &&
      Number.isFinite(estimate) &&
      estimate > 0 &&
      estimate < PREFERRED_QUALITY_START_BANDWIDTH
        ? estimate
        : getShakaStartupBandwidthEstimate());
    const longest = stats?.maxSegmentDuration;
    const segmentSeconds =
      typeof longest === "number" && Number.isFinite(longest) && longest > 0
        ? longest
        : QUALITY_SWITCH_FALLBACK_SEGMENT_SECONDS;
    const downloadSeconds =
      ((track.bandwidth ?? 0) * segmentSeconds) / bandwidth;
    const lead = Math.min(
      QUALITY_SWITCH_MAX_LEAD_SECONDS,
      QUALITY_SWITCH_BASE_LEAD_SECONDS +
        downloadSeconds * QUALITY_SWITCH_DOWNLOAD_SAFETY,
    );
    const safeMargin =
      lead + segmentSeconds + QUALITY_SWITCH_SEGMENT_SLACK_SECONDS;
    const now = media.currentTime;
    const segmentStart = down
      ? null
      : nextSegmentStart(player, active, now + lead);
    const margin = down
      ? Math.max(QUALITY_DOWN_SWITCH_KEEP_SECONDS, safeMargin)
      : segmentStart === null
        ? safeMargin
        : segmentStart - now + QUALITY_SWITCH_PAST_SEGMENT_START_SECONDS;
    const ahead = bufferedAheadSeconds(media);
    markPlayback("quality-switch", {
      height: track.height ?? null,
      bandwidth,
      segmentSeconds,
      lead,
      segmentStart,
      margin,
      ahead,
    });
    return margin < ahead ? margin : null;
  }

  /**
   * A load into an element still holding another video (the lesson being
   * left, playing or paused) stops it at once and hides its picture until
   * the new video is in. Left alone it played on under the loader, or a
   * play asked for meanwhile started it again, until the new video had
   * loaded (up to seconds, waiting for a standby or a preload). A load
   * that switches to a ready standby swaps the elements in the same moment,
   * so nothing is seen of this.
   */
  private hideOutgoingVideo(
    media: HTMLMediaElement,
    keepPicture = false,
  ): void {
    this.#still.drop();
    if (media.readyState === 0 && !media.currentSrc) return;
    media.pause();
    if (this.#hiddenMedia !== media) this.revealVideo();
    if (keepPicture) this.#still.take(media);
    this.#hiddenMedia = media;
    media.style.visibility = "hidden";
  }

  /**
   * Shows the element `hideOutgoingVideo` hid, if any. A picture kept over
   * it goes too, at once; with `loaded`, at the new video's first frame.
   */
  private revealVideo(loaded = false): void {
    if (loaded) this.#still.release();
    else this.#still.drop();
    const media = this.#hiddenMedia;
    if (!media) return;
    this.#hiddenMedia = null;
    media.style.visibility = "";
  }

  /**
   * A seek that lands a hair before the buffered part goes onto it instead.
   * The usual case is a seek back to 0:00: in a DASH video whose first
   * frame is a little after 0 (the encode has a presentation time offset,
   * and Shaka adds 1 ms to every negative timestamp offset) the buffer
   * starts at 0.001. The browser plays 0 from that
   * buffer at once, but Shaka's `seeked` finds 0 unbuffered, clears every
   * source buffer and downloads the start again. The video decoder is
   * already past the keyframe by then and can only go on from the next one,
   * so the clock and sound ran on over a still picture until the next
   * keyframe, 5 s on (production, 12 Nov: lesson 86 of the backend course).
   */
  protected override seekTarget(media: HTMLMediaElement, time: number): number {
    const target = bufferStartJustAfter(media, time);
    if (target === null) return time;
    markPlayback("seek-onto-buffer", { time, target });
    return target;
  }

  private requirePlayer(): ShakaPlayerLike {
    this.assertNotDestroyed();
    if (!this.#player) {
      throw new VideoEngineError({
        category: "PLAYER",
        code: "SHAKA_NOT_INITIALIZED",
        message: "Attach a media element before loading with Shaka.",
      });
    }
    return this.#player;
  }

  private requireRuntime(): ShakaRuntimeLike {
    if (!this.#runtime) {
      throw new VideoEngineError({
        category: "PLAYER",
        code: "SHAKA_NOT_INITIALIZED",
        message: "The Shaka runtime has not been initialized.",
      });
    }
    return this.#runtime;
  }

  private async finishLoad(
    player: ShakaPlayerLike,
    source: VideoSource,
    generation: number,
  ): Promise<void> {
    // A load does not wait for the key. Given up meanwhile, the lesson is
    // loaded and not ready: the key's error is its state until it is
    // loaded again, or plays after all.
    this.#leftSecondWith = null;
    const keyFailure = this.#keyFailure;
    const { error } = this.getSnapshot();
    const told = error === keyFailure;
    this.refreshTracks(true);
    this.finishLoading(
      source,
      keyFailure ?? (isSoundOutputCard(error) ? error : null),
    );
    if (keyFailure && !told) this.emit("error", { error: keyFailure });
    this.startWatchdog();
    void this.addSourceTextTracks(player, source, generation);
  }

  /** Watches the loaded video for silent freezes (see WATCHDOG_INTERVAL_MS). */
  private startWatchdog(): void {
    this.stopWatchdog();
    const media = this.mediaElement;
    if (!media || typeof window === "undefined") return;
    this.#watchdogMedia = media;
    this.#lastPlayheadTime = -1;
    this.#lastFrameCount = -1;
    this.#waitingForKeySince = 0;
    this.#starvedSince = 0;
    this.#starvedNudgedAt = 0;
    this.#tracksApartSince = 0;
    this.#tracksApartLagging = null;
    this.#chosenQualityWaits = [];
    this.#chosenQualityWaitSince = 0;
    this.watchSegmentActivity();
    media.addEventListener("waitingforkey", this.handleWaitingForKey);
    media.addEventListener("seeking", this.handleDecodeSeek);
    media.addEventListener("play", this.handlePlayAfterPause);
    this.#watchdog = window.setInterval(
      () => this.watchPlayback(),
      WATCHDOG_INTERVAL_MS,
    );
  }

  /**
   * Notes when segments are asked for and answered, for the starved-stream
   * check (WATCHDOG_STARVED_MS). A failed request never reaches the
   * response filter; the next attempt is a new request, so it still counts.
   */
  private watchSegmentActivity(): void {
    this.stopWatchingSegmentActivity();
    const player = this.#player;
    const runtime = this.#runtime;
    const networking = player?.getNetworkingEngine();
    const segmentType = runtime?.net?.NetworkingEngine?.RequestType?.SEGMENT;
    if (!player || !networking || typeof segmentType !== "number") return;
    const now = Date.now();
    this.#lastSegmentRequestAt = now;
    this.#lastSegmentResponseAt = now;
    this.#segmentsAsked = { audio: 0, video: 0 };
    this.#segmentsAnswered = { audio: 0, video: 0 };
    const request: ShakaRequestFilterLike = (type, _request, context) => {
      if (type !== segmentType) return;
      this.#lastSegmentRequestAt = Date.now();
      const kind = context?.stream?.type;
      if (kind === "audio" || kind === "video") {
        this.#segmentsAsked[kind] += 1;
      }
    };
    const response: ShakaResponseFilterLike = (type, answer, context) => {
      if (type !== segmentType) return;
      this.#lastSegmentResponseAt = Date.now();
      const kind = context?.stream?.type;
      if (kind === "audio" || kind === "video") {
        this.#segmentsAnswered[kind] += 1;
      }
      if (kind === "video") {
        // The address asked for, which the browser lists it by.
        this.#pictureAddresses.add(answer.originalUri ?? answer.uri);
        if (this.#pictureAddresses.size > PICTURE_ADDRESSES_KEPT) {
          const [oldest] = this.#pictureAddresses;
          this.#pictureAddresses.delete(oldest!);
        }
      }
    };
    networking.registerRequestFilter(request);
    networking.registerResponseFilter(response);
    this.#segmentActivityFilters = { player, request, response };
  }

  private stopWatchingSegmentActivity(): void {
    const filters = this.#segmentActivityFilters;
    if (!filters) return;
    this.#segmentActivityFilters = null;
    const networking = filters.player.getNetworkingEngine();
    networking?.unregisterRequestFilter(filters.request);
    networking?.unregisterResponseFilter(filters.response);
  }

  /** Whether segment streaming has gone quiet (see WATCHDOG_STARVED_MS). */
  private segmentStreamingQuiet(now: number): boolean {
    const requested = this.#lastSegmentRequestAt;
    const answered = this.#lastSegmentResponseAt;
    // A request asked for after the last answer is still under way, unless
    // it has been a very long time.
    if (requested > answered) {
      return now - requested >= WATCHDOG_REQUEST_ALIVE_MS;
    }
    return now - Math.max(requested, answered) >= WATCHDOG_STARVED_MS;
  }

  private stopWatchdog(): void {
    this.stopWatchingSegmentActivity();
    if (this.#watchdog !== null) {
      window.clearInterval(this.#watchdog);
      this.#watchdog = null;
    }
    this.#watchdogMedia?.removeEventListener(
      "waitingforkey",
      this.handleWaitingForKey,
    );
    this.#watchdogMedia?.removeEventListener("seeking", this.handleDecodeSeek);
    this.#watchdogMedia?.removeEventListener("play", this.handlePlayAfterPause);
    this.#watchdogMedia = null;
    this.#rvfcPending = false;
    this.#lastMeasuredVideoLagSec = null;
    this.#lastMeasuredVideoLagAt = 0;
  }

  /**
   * A seek towards a spot that failed: the buffer is held short of it (and
   * the part played lower) before Shaka fetches past the new position; the
   * watchdog, once a second, would be too late.
   */
  private readonly handleDecodeSeek = (): void => {
    const media = this.#watchdogMedia;
    this.#pictureClock.interrupt();
    // Not loaded there: Shaka fetches it anew, under the limit.
    if (media && bufferedAheadSeconds(media) === 0) this.forgetTallerLoaded();
    this.#lastMeasuredVideoLagSec = null;
    this.#lastMeasuredVideoLagAt = 0;
    this.#pressureController.notePlaybackTransition(Date.now(), {
      clearCap: false,
    });
    if (media && this.#decodeSpots.length > 0) this.tickDecodeLadder(media);
  };

  /** The clock stood still for a pause, and takes a moment to run again. */
  private readonly handlePlayAfterPause = (): void => {
    this.#pressureController.notePlaybackTransition(Date.now(), {
      clearCap: false,
    });
  };

  /** Follows the licence request of `player` (see `shakaLicenceWait`). */
  private watchKeyWait(player: ShakaPlayerLike): void {
    const wait = shakaLicenceWait(player);
    // A prepared lesson's request that failed before it was opened.
    if (Date.now() - wait.askedAt >= KEY_REQUEST_ALIVE_MS) wait.askedAt = 0;
    this.#keyWait = wait;
    wait.changed = () => {
      if (this.#keyWait !== wait) return;
      // A key came: what stands still now does not wait for it.
      if (wait.answered) this.#waitingForKeySince = 0;
      this.showKeyWait();
    };
    this.showKeyWait();
  }

  /** The lesson is over: its request goes with it, unanswered. */
  private forgetKeyWait(): void {
    if (this.#keyWait) {
      this.#keyWait.askedAt = 0;
      this.#keyWait.answered = false;
      this.#keyWait.firstAskedAt = undefined;
      this.#keyWait.tookMs = undefined;
    }
    this.#keyWait = null;
    this.showKeyWait();
  }

  private showKeyWait(): void {
    if (this.#keyNoticeTimer !== null) clearTimeout(this.#keyNoticeTimer);
    this.#keyNoticeTimer = null;
    const askedAt = this.#keyWait?.askedAt ?? 0;
    if (!this.keyRequestUnderWay(Date.now())) {
      this.setAwaitingKey(false);
      return;
    }
    this.#keyNoticeTimer = setTimeout(
      () => {
        this.setAwaitingKey(true);
        // Said no longer than the try can last.
        this.#keyNoticeTimer = setTimeout(
          () => this.showKeyWait(),
          askedAt + KEY_REQUEST_ALIVE_MS - Date.now(),
        );
      },
      Math.max(0, askedAt + KEY_WAIT_NOTICE_MS - Date.now()),
    );
  }

  private keyRequestUnderWay(now: number): boolean {
    const askedAt = this.#keyWait?.askedAt ?? 0;
    return askedAt !== 0 && now - askedAt < KEY_REQUEST_ALIVE_MS;
  }

  private readonly handleWaitingForKey = (): void => {
    if (this.#waitingForKeySince === 0) {
      this.#waitingForKeySince = Date.now();
      // Where it stopped: only a move from here ends the wait, not the way
      // it came since the watchdog last looked.
      const stoppedAt = this.mediaElement?.currentTime ?? -1;
      this.#starvedLastTime = stoppedAt;
      this.#lastPlayheadTime = stoppedAt;
      markPlayback("waiting-for-key");
    }
  };

  /**
   * One look at the playing video. Nothing here runs while it is paused,
   * ended, hidden with the page, or waiting on the network (nothing
   * buffered ahead), so a slow connection is never taken for a freeze.
   */
  private watchPlayback(): void {
    const media = this.mediaElement;
    if (
      !media ||
      media !== this.#watchdogMedia ||
      this.#recoveryState.inFlight ||
      this.getSnapshot().lifecycle !== "ready"
    ) {
      return;
    }
    const now = Date.now();
    this.tickDecodeLadder(media);
    // What a recovery starts from (see `#lastGoodTime`), read only while
    // the video stands somewhere: Shaka's own mending shows time 0, paused.
    if (!media.seeking && media.currentTime > 0) {
      this.#lastGoodTime = media.currentTime;
      this.#recoveryState.setPlayIntent(!media.paused && !media.ended);
    }
    // Nothing in front of the playhead and the stream asking for nothing:
    // waiting would never end. Online only; offline is the network's. Shaka
    // holds a starved video at rate 0, so play asked for is enough here.
    const playRequested = !media.paused && !media.ended;
    const starvedTime = media.currentTime;
    const starvedMoved = starvedTime !== this.#starvedLastTime;
    this.#starvedLastTime = starvedTime;
    if (this.#soundFailedAt !== null && playRequested && starvedMoved) {
      this.#soundGoodMs += WATCHDOG_INTERVAL_MS;
      if (this.#soundGoodMs >= DECODE_ERROR_WINDOW_MS) {
        this.#soundFailedAt = null;
      }
    }
    if (playRequested && !media.seeking) {
      this.noteSyncFault(
        this.#pictureClock.playhead(
          starvedTime,
          performance.now(),
          this.desiredPlaybackRate,
        ),
      );
    } else {
      this.#pictureClock.interrupt();
    }
    const starvedAhead = bufferedAheadSeconds(media);
    const prevRecovery = this.#recoveryState.lastRecoveryPosition;
    this.#recoveryState.markProgressedPast(
      starvedTime,
      SAME_PLACE_PLAYED_PAST_SECONDS,
    );
    if (
      prevRecovery !== null &&
      this.#recoveryState.lastRecoveryPosition === null
    ) {
      this.#skippedPast = false;
    }
    // The key is on its way, or the browser says it waits for one, and the
    // picture waits with it: nothing here is frozen, starved or too much
    // for the device.
    const keyComing = this.keyRequestUnderWay(now);
    // Played on after its key was refused (an opening that needs none) and
    // stands now: the same error, nothing asked again. Not at the browser's
    // word that it waits, which can come while the last pictures still run.
    // Shown, it ends these looks, so it is told once for the stop.
    const refused = this.#keyFailure;
    if (
      refused &&
      playRequested &&
      !starvedMoved &&
      !keyComing &&
      !this.#keyWait?.answered
    ) {
      this.emitError(refused);
      return;
    }
    if (
      playRequested &&
      !starvedMoved &&
      (keyComing || (this.#waitingForKeySince !== 0 && media.playbackRate > 0))
    ) {
      if (keyComing && this.#waitingForKeySince !== 0) {
        this.#waitingForKeySince = now;
      }
      this.#playheadStillSince = 0;
      this.#framesStillSince = 0;
      this.#starvedSince = 0;
      this.#starvedNudgedAt = 0;
      this.#tracksApartSince = 0;
      this.#tracksApartLagging = null;
      this.#chosenQualityWaitSince = 0;
      // Nobody is fetching it: the key never came for this part of the
      // video, or it is not the one the browser holds.
      if (
        !keyComing &&
        now - this.#waitingForKeySince >= WATCHDOG_WAITING_FOR_KEY_MS
      ) {
        this.#waitingForKeySince = 0;
        this.recoverFromFreeze("WAITING_FOR_KEY", { ahead: starvedAhead });
      }
      return;
    }
    // A seek into such a place never ends (no sound to land on), so a
    // seeking video is looked at too; a slow link is told apart below.
    const lagging =
      playRequested && !starvedMoved ? this.laggingTrackAt(starvedTime) : null;
    if (lagging && lagging === this.#tracksApartLagging) {
      // The file, not the link, when the lagging track is not waiting on
      // the network (nothing of it on its way), or when segments of it kept
      // arriving and none filled the gap: they are laid down somewhere else.
      // On a slow link a segment of it is on its way, and the first to land
      // fills the gap, which ends this.
      const nothingOnItsWay =
        this.#segmentsAsked[lagging] <= this.#segmentsAnswered[lagging];
      const arrivedInVain =
        this.#segmentsAnswered[lagging] - this.#tracksApartAnswered >= 2;
      if (
        now - this.#tracksApartSince >= WATCHDOG_TRACKS_APART_MS &&
        (nothingOnItsWay || arrivedInVain)
      ) {
        this.#tracksApartSince = 0;
        this.#tracksApartLagging = null;
        this.#starvedSince = 0;
        this.#starvedNudgedAt = 0;
        this.recoverFromFreeze("TRACKS_APART", {
          position: starvedTime,
          readyState: media.readyState,
        });
        return;
      }
    } else if (lagging) {
      this.#tracksApartSince = now;
      this.#tracksApartLagging = lagging;
      this.#tracksApartAnswered = this.#segmentsAnswered[lagging];
    } else {
      this.#tracksApartSince = 0;
      this.#tracksApartLagging = null;
    }
    // Starved again where the last recovery left it: that reload did not
    // help, so neither will a nudge (see SAME_PLACE_SECONDS).
    const starvedAgain = this.stuckAtLastRecovery(starvedTime);
    if (
      this.chosenQualityCannotKeepUp(media, playRequested, starvedAhead, now)
    ) {
      return;
    }
    const decoderPressured = this.hasDecoderPressure();
    this.#starvedNudgeTracker.recordProgress(
      now,
      playRequested &&
        starvedMoved &&
        starvedAhead >= WATCHDOG_STARVED_AHEAD_SECONDS &&
        !decoderPressured,
    );
    if (
      !playRequested ||
      starvedMoved ||
      starvedAhead >= WATCHDOG_STARVED_AHEAD_SECONDS ||
      browserOffline() ||
      !this.segmentStreamingQuiet(now)
    ) {
      this.#starvedSince = 0;
      this.#starvedNudgedAt = 0;
    } else if (this.#starvedSince === 0) {
      this.#starvedSince = now;
    } else if (
      starvedAgain &&
      now - this.#starvedSince >= WATCHDOG_STARVED_AGAIN_MS
    ) {
      this.#starvedSince = 0;
      this.#starvedNudgedAt = 0;
      this.recoverFromFreeze("STREAM_STARVED", {
        ahead: starvedAhead,
        readyState: media.readyState,
        again: true,
      });
      return;
    } else if (this.#starvedNudgedAt === 0) {
      const nudge = this.#starvedNudgeTracker.evaluate({
        now,
        starvedSince: this.#starvedSince,
        aheadSeconds: starvedAhead,
        readyState: media.readyState,
        decoderPressured,
      });
      if (nudge.allowRetryStreaming || nudge.allowSeekNudge) {
        this.#starvedNudgeTracker.recordAttempt(now);
        this.#starvedNudgedAt = now;
        this.nudgeStarvedStream(media, starvedAhead, nudge.allowSeekNudge);
        return;
      }
      if (
        (nudge.reason === "retry-limit-reached" ||
          nudge.reason === "decoder-bound") &&
        now - this.#starvedSince >=
          WATCHDOG_STARVED_MS + WATCHDOG_STARVED_RELOAD_MS
      ) {
        this.#starvedSince = 0;
        this.#starvedNudgedAt = 0;
        this.recoverFromFreeze("STREAM_STARVED", {
          ahead: starvedAhead,
          readyState: media.readyState,
        });
        return;
      }
    } else if (
      this.#starvedNudgedAt !== 0 &&
      now - this.#starvedNudgedAt >= WATCHDOG_STARVED_RELOAD_MS
    ) {
      this.#starvedSince = 0;
      this.#starvedNudgedAt = 0;
      this.recoverFromFreeze("STREAM_STARVED", {
        ahead: starvedAhead,
        readyState: media.readyState,
      });
      return;
    }

    const wantsToPlay = !media.paused && !media.ended && media.playbackRate > 0;
    if (!wantsToPlay) {
      this.#playheadStillSince = 0;
      this.#framesStillSince = 0;
      this.#waitingForKeySince = 0;
      this.#lastPlayheadTime = media.currentTime;
      return;
    }
    const ahead = bufferedAheadSeconds(media);
    const time = media.currentTime;
    const moved = time !== this.#lastPlayheadTime;
    this.#lastPlayheadTime = time;

    // The picture moves: the key it waited for is there (see above).
    if (moved) this.#waitingForKeySince = 0;

    // Data in front of the playhead, play asked for, and no movement.
    if (moved || ahead < WATCHDOG_BUFFERED_AHEAD_SECONDS) {
      this.#playheadStillSince = 0;
    } else if (this.#playheadStillSince === 0) {
      this.#playheadStillSince = now;
    } else if (now - this.#playheadStillSince >= WATCHDOG_FROZEN_PLAYHEAD_MS) {
      this.#playheadStillSince = 0;
      const source = this.getSnapshot().source;
      const runtime = this.#runtime;
      const player = this.#player;
      if (
        player &&
        source &&
        runtime &&
        this.tryAdaptFromDecoderFreeze(
          player,
          source,
          runtime,
          "PLAYHEAD_FROZEN",
        )
      ) {
        return;
      }
      this.recoverFromFreeze("PLAYHEAD_FROZEN", {
        ahead,
        readyState: media.readyState,
      });
      return;
    }

    const playbackQuality =
      typeof document !== "undefined" &&
      document.visibilityState === "visible" &&
      typeof HTMLVideoElement !== "undefined" &&
      media instanceof HTMLVideoElement &&
      media.videoWidth > 0 &&
      typeof media.getVideoPlaybackQuality === "function"
        ? media.getVideoPlaybackQuality()
        : null;

    if (
      this.evaluateAutoPressureAndAdapt(
        media,
        playbackQuality,
        playRequested,
        ahead,
        now,
      )
    ) {
      return;
    }

    // The sound goes on but no frame has been drawn for a while: a black
    // picture. Only while the page is shown; a hidden tab draws nothing.
    const quality = playbackQuality;
    if (!quality || !moved) {
      this.#framesStillSince = 0;
      if (quality) this.#lastFrameCount = quality.totalVideoFrames;
      return;
    }
    const frames = quality.totalVideoFrames;
    if (this.#lastFrameCount === -1 || frames !== this.#lastFrameCount) {
      this.#lastFrameCount = frames;
      this.#framesStillSince = 0;
      return;
    }
    if (this.#framesStillSince === 0) {
      this.#framesStillSince = now;
    } else if (now - this.#framesStillSince >= WATCHDOG_NO_FRAMES_MS) {
      this.#framesStillSince = 0;
      const source = this.getSnapshot().source;
      const runtime = this.#runtime;
      const player = this.#player;
      if (
        player &&
        source &&
        runtime &&
        this.tryAdaptFromDecoderFreeze(
          player,
          source,
          runtime,
          "NO_VIDEO_FRAMES",
        )
      ) {
        return;
      }
      this.recoverFromFreeze("NO_VIDEO_FRAMES", { frames });
    }
  }

  protected override shouldEmitPlaybackStrain(
    _report: Omit<VideoEngineEventMap["playbackstrain"], "playbackRate">,
  ): boolean {
    const player = this.#player;
    const source = this.getSnapshot().source;
    const runtime = this.#runtime;
    if (!player || !source || !runtime) return true;
    // A picture that stands for its key is not the device falling behind.
    if (this.#waitingForKeySince !== 0 || this.keyRequestUnderWay(Date.now())) {
      this.resetStrainDetector();
      return false;
    }
    const tracksForAudio = variantsForSelectedAudio(
      player.getVariantTracks(),
      player.getAudioTracks(),
    );
    const active =
      player.getVariantTracks().find((track) => track.active) ?? null;
    const availableHeights = tracksForAudio
      .map((track) => track.height)
      .filter(
        (height): height is number => typeof height === "number" && height > 0,
      );
    const isAv1Active = Boolean(
      active?.videoCodec?.startsWith(AV1_CODEC_PREFIX),
    );
    const canSwitchToH264 =
      isAv1Active && !videoCodecOverride() && this.hasH264Variant(player);

    const currentHeight = this.tallestShownOrFetched(player);
    const suppress = this.#pressureController.shouldSuppressStrainNotice({
      now: Date.now(),
      autoQuality: this.#autoQuality,
      currentHeight,
      availableHeights,
      isAv1Active,
      canSwitchToH264,
    });
    if (!suppress) return true;

    if (this.#autoQuality) {
      const limit = this.#pressureController.adaptationCapHeight;
      const nextHeight = nextAutoLimit(availableHeights, currentHeight, limit);
      if (nextHeight !== null) {
        const ahead =
          nextHeight === limit
            ? this.loadedAboveLimitSeconds(player, limit)
            : undefined;
        this.#pressureController.recordStepDownCap(nextHeight, Date.now());
        this.stepDownAutoQuality(
          player,
          source,
          runtime,
          nextHeight,
          "playback-strain",
          ahead,
        );
        this.resetStrainDetector();
        return false;
      }
    }
    if (isAv1Active && canSwitchToH264) {
      this.switchH264OnPressure(source, "playback-strain");
    }
    this.resetStrainDetector();
    return false;
  }

  private noteSyncFault(fault: SyncFault | null): void {
    if (fault) this.emit("syncfault", fault);
  }

  private scheduleOneShotVideoLagCheck(media: HTMLMediaElement): void {
    if (
      this.#rvfcPending ||
      typeof HTMLVideoElement === "undefined" ||
      !(media instanceof HTMLVideoElement) ||
      typeof media.requestVideoFrameCallback !== "function" ||
      media.paused ||
      media.seeking
    ) {
      return;
    }
    this.#rvfcPending = true;
    const targetMedia = media;
    targetMedia.requestVideoFrameCallback((_now, metadata) => {
      this.#rvfcPending = false;
      if (
        this.mediaElement !== targetMedia ||
        targetMedia.paused ||
        targetMedia.seeking
      ) {
        return;
      }
      const lag = targetMedia.currentTime - metadata.mediaTime;
      this.#lastMeasuredVideoLagSec = Number.isFinite(lag) ? lag : null;
      this.#lastMeasuredVideoLagAt = Date.now();
      this.noteSyncFault(
        this.#pictureClock.frame(
          metadata.mediaTime,
          targetMedia.currentTime,
          performance.now() - metadata.expectedDisplayTime,
          targetMedia.playbackRate || 1,
        ),
      );
    });
  }

  private warmStreamCodecCapability(
    track: ShakaVariantTrackLike,
    playbackRate: number,
  ): void {
    const codec = track.videoCodec;
    if (!codec || !codec.startsWith(AV1_CODEC_PREFIX)) return;
    const width = track.width ?? 1920;
    const height = track.height ?? 1080;
    const frameRate = track.frameRate ?? 30;
    const key = `${codec}:${width}x${height}@${frameRate}*${playbackRate}`;
    if (this.#streamCapabilityChecks.has(key)) return;
    const check = (async () => {
      const [av1Info, h264Info] = await Promise.all([
        queryPlaybackCodecCapability({
          codec,
          width,
          height,
          bitrate: track.bandwidth,
          frameRate,
          playbackRate,
        }),
        queryPlaybackCodecCapability({
          codec: "avc1.64002a",
          width,
          height,
          bitrate: track.bandwidth,
          frameRate,
          playbackRate,
        }),
      ]);
      const verdict = evaluateCodecSpeedCapability(av1Info, h264Info, {
        handheld: isHandheldDevice(),
      });
      markPlayback("codec-speed-capability", {
        height,
        frameRate,
        playbackRate,
        preferH264: verdict.shouldPreferH264,
        reason: verdict.reason,
      });
      return verdict.shouldPreferH264;
    })().catch(() => false);
    this.#streamCapabilityChecks.set(key, check);
  }

  private stepDownAutoQuality(
    player: ShakaPlayerLike,
    source: VideoSource,
    runtime: ShakaRuntimeLike,
    toHeight: number,
    reason: string,
    ahead = this.mediaElement
      ? bufferedAheadSeconds(this.mediaElement)
      : Infinity,
  ): void {
    this.#heldHeight = null;
    this.stopWatchingForHoldRelease();
    this.#autoQuality = true;
    this.#qualityChoice = "auto";
    const fromHeight =
      player.getVariantTracks().find((track) => track.active)?.height ?? null;
    const now = this.mediaElement?.currentTime ?? 0;
    // Before the limit: with it Shaka leaves the playing variant, whose
    // segment starts say where to cut.
    const cut = this.stepDownCut(player, source, runtime, toHeight, now, ahead);
    player.configure({ abr: this.abrConfiguration(source, runtime) });
    this.#tallerLoadedTo = now + ahead;
    if (cut && selectStepDownVariant(player, toHeight, now, cut.margin)) {
      this.#tallerLoadedTo = now + Math.min(ahead, cut.margin);
      if (cut.hold) {
        this.#pressureController.holdReadings(now, now + cut.margin);
      }
    }
    this.refreshTracks(false);
    const active =
      this.getQualities().find((quality) => quality.active) ?? null;
    this.setTrackState({
      autoQuality: true,
      selectedQualityId: active?.id ?? null,
    });
    this.emit("qualitychange", { quality: active, auto: true });
    this.#playheadStillSince = 0;
    this.#framesStillSince = 0;
    this.resetStrainDetector();
    markPlayback("auto-quality-step-down", {
      fromHeight,
      toHeight,
      reason,
    });
  }

  /** The taller of the picture on screen and the one being fetched. */
  private tallestShownOrFetched(player: ShakaPlayerLike): number | null {
    const fetched =
      player.getVariantTracks().find((track) => track.active)?.height ?? null;
    const media = this.mediaElement as Partial<HTMLVideoElement> | null;
    const shown = media?.videoHeight;
    if (!shown) return fetched;
    // A file's size can differ by a few lines from what its lesson states.
    const nearest = player
      .getVariantTracks()
      .reduce<number | null>(
        (best, { height }) =>
          height &&
          (best === null || Math.abs(height - shown) < Math.abs(best - shown))
            ? height
            : best,
        null,
      );
    return Math.max(nearest ?? shown, fetched ?? 0);
  }

  private forgetTallerLoaded(): void {
    this.#tallerLoadedTo = 0;
    this.#pressureController.endHold();
  }

  /** For how long from the playhead on a picture above `limit` is loaded. */
  private loadedAboveLimitSeconds(
    player: ShakaPlayerLike,
    limit: number,
  ): number {
    const media = this.mediaElement;
    if (!media) return 0;
    const ahead = bufferedAheadSeconds(media);
    if (this.#tallerLoadedTo > media.currentTime) {
      return Math.min(ahead, this.#tallerLoadedTo - media.currentTime);
    }
    return (this.tallestShownOrFetched(player) ?? 0) > limit ? ahead : 0;
  }

  /**
   * A higher speed asks more of the computer: what is loaded above the limit
   * Auto was already lowered to is given up now, not after it has strained.
   */
  private cutLoadedAboveLimit(
    player: ShakaPlayerLike,
    source: VideoSource,
    runtime: ShakaRuntimeLike,
  ): void {
    const limit = this.#pressureController.adaptationCapHeight;
    if (!this.#autoQuality || limit === null) return;
    // Held from the device: only a picture that strains there ends that.
    if (this.#heldHeight !== null) return;
    if (!this.stepDownCutsAtEverySpeed(source, runtime)) return;
    const ahead = this.loadedAboveLimitSeconds(player, limit);
    const now = this.mediaElement?.currentTime ?? 0;
    if (
      !(ahead > 0) ||
      !this.stepDownCut(player, source, runtime, limit, now, ahead)
    ) {
      return;
    }
    this.stepDownAutoQuality(
      player,
      source,
      runtime,
      limit,
      "speed-raised",
      ahead,
    );
  }

  private stepDownCutsAtEverySpeed(
    source: VideoSource,
    runtime: ShakaRuntimeLike,
  ): boolean {
    return (
      source.streaming?.stepDownReachesScreen !== false &&
      keepsAllQualities(source, runtime)
    );
  }

  /**
   * Where a step down to `toHeight` cuts the buffer (seconds past `now`),
   * or null to keep it. The new limit alone only changes what is fetched
   * next, and the taller picture loaded ahead (minutes of it on a good
   * line) went on stuttering, and being judged, at normal speed. What is
   * kept is what the lower picture's first piece needs to arrive, at the
   * speed played, on the better of Shaka's measure of the line and the
   * speed of the pieces just fetched from the network. The buffer stays
   * when that is not known or too long (offline, a line in trouble, nothing
   * measured, a poor line), and when no more than that is loaded of the
   * taller picture (`ahead`, in seconds).
   *
   * With `stepDownReachesScreen` off, or where the cut would leave Auto at
   * one height (see `keepsAllQualities`): above normal speed only, with no
   * readings held, as before but for the cut's place at a segment start.
   */
  private stepDownCut(
    player: ShakaPlayerLike,
    source: VideoSource,
    runtime: ShakaRuntimeLike,
    toHeight: number,
    now: number,
    ahead: number,
  ): { margin: number; hold: boolean } | null {
    const rate = this.desiredPlaybackRate;
    if (!this.stepDownCutsAtEverySpeed(source, runtime)) {
      if (!(rate > 1)) return null;
      const lead = AUTO_ADAPT_SAFE_MARGIN_SECONDS;
      return { margin: stepDownCutAhead(player, now, lead), hold: false };
    }
    const kept = (why: string): null => {
      markPlayback("auto-quality-step-down-buffer-kept", { toHeight, why });
      // What is loaded plays out in the taller picture: not judged again,
      // nor after a way back, where it is loaded too.
      this.#pressureController.holdReadings(0, now + ahead);
      return null;
    };
    if (browserOffline() || this.#networkTrouble !== null) {
      return kept("line-down");
    }
    const line = Math.max(
      measuredShakaBandwidth(player) ?? 0,
      this.knownBandwidth(null) ?? 0,
    );
    // The heaviest the lower picture can be; Shaka may take less.
    const bitrate = variantForHeight(
      variantsForSelectedAudio(
        player.getVariantTracks(),
        player.getAudioTracks(),
      ),
      toHeight,
    )?.bandwidth;
    if (!(line > 0) || !bitrate) return kept("line-unknown");
    let longest: number | undefined;
    try {
      longest = player.getStats?.()?.maxSegmentDuration;
    } catch {
      longest = undefined;
    }
    const segmentSeconds =
      typeof longest === "number" && Number.isFinite(longest) && longest > 0
        ? longest
        : QUALITY_SWITCH_FALLBACK_SEGMENT_SECONDS;
    const arrivesIn =
      QUALITY_SWITCH_BASE_LEAD_SECONDS +
      ((bitrate * segmentSeconds) / line) * QUALITY_SWITCH_DOWNLOAD_SAFETY;
    if (arrivesIn > QUALITY_SWITCH_MAX_LEAD_SECONDS) return kept("line-poor");
    const margin = stepDownCutAhead(player, now, arrivesIn * Math.max(1, rate));
    if (margin >= ahead) return kept("little-loaded");
    return { margin, hold: true };
  }

  private tryAdaptFromDecoderFreeze(
    player: ShakaPlayerLike,
    source: VideoSource,
    runtime: ShakaRuntimeLike,
    code: string,
  ): boolean {
    const tracks = variantsForSelectedAudio(
      player.getVariantTracks(),
      player.getAudioTracks(),
    );
    const active = tracks.find((track) => track.active) ?? null;
    const heights = tracks
      .map((track) => track.height)
      .filter(
        (height): height is number => typeof height === "number" && height > 0,
      );
    if (this.#autoQuality) {
      const nextHeight = nextAutoLimit(
        heights,
        active?.height ?? null,
        this.#pressureController.adaptationCapHeight,
      );
      if (nextHeight !== null) {
        this.#pressureController.recordStepDownCap(nextHeight, Date.now());
        this.stepDownAutoQuality(player, source, runtime, nextHeight, code);
        return true;
      }
    }
    if (
      this.isAv1CurrentlyActive(player) &&
      !videoCodecOverride() &&
      this.hasH264Variant(player)
    ) {
      return this.switchH264OnPressure(source, code);
    }
    return false;
  }

  private evaluateAutoPressureAndAdapt(
    media: HTMLMediaElement,
    playbackQuality: {
      totalVideoFrames: number;
      droppedVideoFrames: number;
    } | null,
    playRequested: boolean,
    ahead: number,
    now: number,
  ): boolean {
    const player = this.#player;
    const source = this.getSnapshot().source;
    const runtime = this.#runtime;
    if (!player || !source || !runtime) return false;

    const tracksForAudio = variantsForSelectedAudio(
      player.getVariantTracks(),
      player.getAudioTracks(),
    );
    const active = tracksForAudio.find((track) => track.active) ?? null;
    const rate =
      Number.isFinite(media.playbackRate) && media.playbackRate > 0
        ? media.playbackRate
        : this.desiredPlaybackRate;
    if (playRequested && !media.seeking) {
      this.scheduleOneShotVideoLagCheck(media);
      if (
        active &&
        rate > 1 &&
        active.videoCodec?.startsWith(AV1_CODEC_PREFIX)
      ) {
        this.warmStreamCodecCapability(active, rate);
      }
    }

    const availableHeights = tracksForAudio
      .map((track) => track.height)
      .filter(
        (height): height is number => typeof height === "number" && height > 0,
      );
    const isAv1Active = Boolean(
      active?.videoCodec?.startsWith(AV1_CODEC_PREFIX),
    );
    const canSwitchToH264 =
      isAv1Active && !videoCodecOverride() && this.hasH264Variant(player);

    const visible =
      typeof document === "undefined" || document.visibilityState === "visible";
    const videoLagSeconds =
      this.#lastMeasuredVideoLagAt > 0 &&
      now - this.#lastMeasuredVideoLagAt <= 2_500
        ? this.#lastMeasuredVideoLagSec
        : null;

    const action = this.#pressureController.evaluateTick({
      now,
      playing: playRequested && !media.seeking,
      visible,
      currentTime: media.currentTime,
      playbackRate: rate,
      bufferedAhead: ahead,
      readyState: media.readyState,
      bufferingHold: this.getSnapshot().bufferingHold,
      totalVideoFrames: playbackQuality?.totalVideoFrames ?? null,
      droppedVideoFrames: playbackQuality?.droppedVideoFrames ?? null,
      sourceFps: active?.frameRate ?? null,
      videoLagSeconds,
      currentHeight: active?.height ?? null,
      availableHeights,
      autoQuality: this.#autoQuality,
      isAv1Active,
      canSwitchToH264,
      av1Software:
        isAv1Active && deviceVideoCodec().reason === "software-computer",
    });

    if (action.type === "step-down") {
      this.stepDownAutoQuality(
        player,
        source,
        runtime,
        action.toHeight,
        action.reason,
      );
      return true;
    }
    if (action.type === "switch-codec-h264") {
      return this.switchH264OnPressure(source, action.reason);
    }
    if (action.type === "step-up") {
      // No cut: Shaka fetches the taller picture after what is loaded.
      player.configure({ abr: this.abrConfiguration(source, runtime) });
      markPlayback("auto-quality-step-up", { toHeight: action.toHeight });
    }
    if (action.type === "offer-auto" && active?.height) {
      this.#strainedPick = active.height;
      this.emit("pickedqualitystrain", { height: active.height });
    }
    return false;
  }

  /**
   * Whether the connection, as the picture pieces that arrived lately show it,
   * carries the playing quality at normal speed with room to spare. Waits
   * on such a link come from somewhere else (segments the CDN did not hold,
   * a video played at 16x), and a lower quality would not end them: the
   * learner's choice is kept. False when nothing arrived lately.
   */
  private linkCarriesChosenQuality(): boolean {
    const bitrate = this.#player
      ?.getVariantTracks()
      .find((track) => track.active)?.bandwidth;
    if (!bitrate || typeof performance === "undefined") return false;
    return recentDownloadsCarry(
      performance.getEntriesByType("resource") as PerformanceResourceTiming[],
      performance.now(),
      bitrate * CHOSEN_QUALITY_LINK_HEADROOM,
      this.#pictureAddresses,
    );
  }

  /**
   * Whether a chosen quality keeps the video waiting for data (see
   * CHOSEN_QUALITY_WAIT_MS); when it does, the lesson goes to automatic
   * quality and this says so.
   */
  private chosenQualityCannotKeepUp(
    media: HTMLMediaElement,
    playRequested: boolean,
    ahead: number,
    now: number,
  ): boolean {
    // What the loader shows as waiting (Shaka holds a "playing" video at
    // rate 0 without a `waiting` event, so the element alone misses it).
    const waiting =
      !this.#autoQuality &&
      playRequested &&
      !media.seeking &&
      !this.linkCarriesChosenQuality() &&
      (isPlaybackStalled(this.getSnapshot()) ||
        (ahead < BUFFERED_PLAYBACK_GRACE_SECONDS && media.readyState < 3)) &&
      !browserOffline();
    if (!waiting) {
      this.#chosenQualityWaitSince = 0;
      return false;
    }
    if (this.#chosenQualityWaitSince === 0) this.#chosenQualityWaitSince = now;
    this.#chosenQualityWaits = this.#chosenQualityWaits.filter(
      (at) => now - at < 60_000,
    );
    this.#chosenQualityWaits.push(now);
    if (
      now - this.#chosenQualityWaitSince < CHOSEN_QUALITY_WAIT_MS &&
      this.#chosenQualityWaits.length < CHOSEN_QUALITY_WAIT_SECONDS_PER_MINUTE
    ) {
      return false;
    }
    this.#chosenQualityWaits = [];
    this.#chosenQualityWaitSince = 0;
    markPlayback("chosen-quality-fallback", {
      height:
        this.#player?.getVariantTracks().find((track) => track.active)
          ?.height ?? null,
    });
    try {
      this.enableAutoQuality({ fallback: true });
    } catch {
      return false;
    }
    return true;
  }

  /**
   * The first answer to a starved stream: ask Shaka to stream again (it
   * may have stopped after a failure it did not report) and seek to where
   * the playhead stands, which makes it look again at what is missing.
   */
  private nudgeStarvedStream(
    media: HTMLMediaElement,
    ahead: number,
    allowSeekNudge: boolean,
  ): void {
    markPlayback("watchdog", {
      code: "STREAM_STARVED_NUDGE",
      ahead,
      readyState: media.readyState,
      seek: allowSeekNudge,
      attempt: this.#starvedNudgeTracker.attempts,
    });
    try {
      this.#player?.retryStreaming?.(0);
    } catch {
      // Nothing to retry: check whether a seek nudge is permitted below.
    }
    if (!allowSeekNudge) return;
    const time = media.currentTime;
    media.currentTime = time;
  }

  /** A freeze the watchdog found, mended as a decoder failure is. */
  private recoverFromFreeze(
    code: string,
    detail: Record<string, unknown>,
  ): void {
    markPlayback("watchdog", { code, ...detail });
    const error = new VideoEngineError({
      // A missing key is not a fault of the video (see `isKeyFailure`).
      category: code === "WAITING_FOR_KEY" ? "DRM" : "MEDIA",
      code,
      message: `Playback stopped silently (${code}).`,
    });
    if (!this.recoverFromMediaFailure(error)) {
      // Mended as often as allowed already: the failure is the player's.
      this.emitError(error);
    }
  }

  /**
   * Subtitle files are fetched once the video is ready, so a slow or
   * missing file never holds back or fails playback; the captions menu
   * gains each track as it arrives.
   */
  private async addSourceTextTracks(
    player: ShakaPlayerLike,
    source: VideoSource,
    generation: number,
  ): Promise<void> {
    for (const track of source.textTracks ?? []) {
      if (!this.isCurrentOperation(generation)) return;
      try {
        await addExternalTextTrack(player, track);
      } catch {
        continue;
      }
      if (!this.isCurrentOperation(generation)) return;
      this.refreshTracks(true);
    }
  }

  /**
   * Gets a speculative preload (a hovered or next lesson) ready to show:
   * loaded into the hidden standby element, at its start position, with the
   * first frame decoded. A load of that lesson then only has to swap the two
   * elements (see switchToStandby): no teardown, no new media pipeline, no
   * black frame, no seek.
   */
  private async prepareStandby(
    session: EarlyShakaPreloadSession,
  ): Promise<void> {
    const standby = this.#standbyMedia;
    const player = session.player;
    const preloadPromise = session.preloadPromise;
    if (
      !standby ||
      !this.#player ||
      !this.mediaElement ||
      !player ||
      !preloadPromise ||
      session.consumed ||
      session.standby ||
      // The lesson already on screen needs no standby copy.
      this.getSnapshot().source?.src === session.manifestUrl
    ) {
      return;
    }

    let resolveReady: (ready: boolean) => void = () => undefined;
    const ready = new Promise<boolean>((resolve) => {
      resolveReady = resolve;
    });
    const prepared = { media: standby, ready, isReady: false };
    const settle = (isReady: boolean) => {
      prepared.isReady = isReady;
      resolveReady(isReady);
    };
    session.standby = prepared;
    markPlayback("standby-prepare");
    try {
      const manager = await preloadPromise;
      // The player last shown in this element must be gone first.
      await this.#standbyReleased;
      if (!manager || !this.isStandbyCurrent(session, standby)) {
        settle(false);
        return;
      }
      // The preload is spent here; nothing else may load it again.
      session.preloadPromise = null;
      player.configure({
        streaming: { bufferingGoal: STANDBY_BUFFERING_GOAL_SECONDS },
      });
      standby.muted = true;
      player.setVideoContainer?.(subtitleLayerFor(standby));
      await player.attach(standby);
      await player.load(manager, session.startTime ?? 0);
      if (!this.isStandbyCurrent(session, standby)) {
        settle(false);
        return;
      }
      const decoded = await waitForFirstFrame(
        standby,
        STANDBY_FIRST_FRAME_TIMEOUT_MS,
      );
      markPlayback(decoded ? "standby-ready" : "standby-not-ready");
      settle(decoded && this.isStandbyCurrent(session, standby));
    } catch {
      // A newer hover replaced it, or the browser refused; nothing to show.
      settle(false);
    }
  }

  /**
   * The standby never plays: it only holds the next video's first frame. A
   * page script reaching for "the" video element could otherwise start it
   * out of sight, and it would run on and drift from where it should start.
   */
  private readonly keepStandbyPaused = (event: Event): void => {
    const media = event.currentTarget;
    if (media instanceof HTMLMediaElement && media === this.#standbyMedia) {
      media.pause();
    }
  };

  private assignStandbyMedia(media: HTMLMediaElement | null): void {
    this.#standbyMedia?.removeEventListener("play", this.keepStandbyPaused);
    this.#standbyMedia = media;
    media?.addEventListener("play", this.keepStandbyPaused);
  }

  private isStandbyCurrent(
    session: EarlyShakaPreloadSession,
    standby: HTMLMediaElement,
  ): boolean {
    return (
      !session.consumed &&
      getEarlyShakaPreloadSession() === session &&
      this.#standbyMedia === standby
    );
  }

  /** Gives up a standby prepared in `media` (the element is going away). */
  private async dropStandbyPreparedIn(media: HTMLMediaElement): Promise<void> {
    const session = getEarlyShakaPreloadSession();
    if (session && !session.consumed && session.standby?.media === media) {
      await abandonEarlyShakaPreloadSession({ destroyPlayer: true });
    }
  }

  /**
   * The standby prepared for `source`, once its first frame is decoded
   * (waiting a moment for one still getting there), or null. A standby for
   * this source that did not get ready is dropped, so the load starts clean.
   * Not while its key is on its way, nor in the wait in which the key came
   * and its picture is still to come: a fresh load would ask for it again.
   */
  private async readyStandbyFor(
    source: VideoSource,
    generation: number,
  ): Promise<EarlyShakaPreloadSession | null> {
    const session = getEarlyShakaPreloadSession();
    const standby = this.#standbyMedia;
    if (
      !session ||
      !standby ||
      session.consumed ||
      session.standby?.media !== standby ||
      !session.player ||
      session.player === this.#player ||
      !preloadSessionMatchesSource(session, source)
    ) {
      return null;
    }
    let coming = shakaLicenceWait(session.player).askedAt !== 0;
    let before: boolean;
    let ready: boolean | null;
    do {
      before = coming;
      ready = await Promise.race([
        session.standby.ready,
        delay(STANDBY_READY_WAIT_MS).then(() => null),
      ]);
      // A newer load may be waiting for the same standby: it is that one's.
      if (!this.isCurrentOperation(generation)) return null;
      if (ready !== null) break;
      this.watchKeyWait(session.player);
      coming = this.keyRequestUnderWay(Date.now());
    } while (coming || before);
    if (ready && this.isStandbyCurrent(session, standby)) return session;
    markPlayback("standby-not-used", { ready });
    if (getEarlyShakaPreloadSession() === session) {
      await abandonEarlyShakaPreloadSession({ destroyPlayer: true });
    }
    return null;
  }

  /**
   * Makes the standby the element on screen and its player this engine's;
   * the element that was playing becomes the standby. Synchronous, so the
   * swap lands in a single frame. The old player is destroyed afterwards,
   * out of sight, without holding up playback.
   */
  private switchToStandby(
    session: EarlyShakaPreloadSession,
    previousMedia: HTMLMediaElement,
  ): void {
    const player = session.player;
    const standby = session.standby?.media;
    if (!player || !standby) return;

    markPlayback("standby-switched");
    session.licenceWarm?.release();
    noteEarlyShakaPreloadAdopted(session, this);
    consumeEarlyShakaPreloadSession(session);
    this.#adoptedPreloadSession = null;

    const previous = this.playIn(player, standby, previousMedia);
    if (session.networkingFilters) {
      this.#requestFilter = session.networkingFilters.requestFilter;
      this.#responseFilter = session.networkingFilters.responseFilter;
    }
    // The element that was playing is the hidden standby now.
    this.revealVideo();
    // After any teardown of this element, so it is empty before it is used
    // as the standby again.
    this.#standbyReleased = this.#teardown.then(() =>
      previous?.destroy().catch(() => undefined),
    );
  }

  /**
   * The two elements change roles: `standby`, with `player` attached, is
   * the one this engine plays in, and `previousMedia` the standby, paused.
   * Gives back the player that played in it, for the caller to destroy.
   */
  private playIn(
    player: ShakaPlayerLike,
    standby: HTMLMediaElement,
    previousMedia: HTMLMediaElement,
  ): ShakaPlayerLike | null {
    const previous = this.#player;
    this.takeNetworkingFilters();
    if (previous) this.unbindShakaEvents(previous);
    this.#player = player;
    this.bindShakaEvents(player);

    standby.volume = previousMedia.volume;
    standby.muted = previousMedia.muted;
    // The learner's authoritative speed, not the element's: during a stall Shaka holds
    // the element at 0, and reload/standby resets default to 1.
    const desiredRate = this.desiredPlaybackRate;
    standby.defaultPlaybackRate = desiredRate;
    standby.playbackRate = desiredRate;
    previousMedia.pause();
    this.assignStandbyMedia(previousMedia);
    this.replaceMediaElement(standby, previousMedia);
    return previous;
  }

  /**
   * The second element, when the lesson in `media` can be loaded again in
   * it while `media` goes on showing its last picture: that picture is in
   * the page, and the second element holds nothing. Not on Apple's
   * browsers, where a play with sound belongs to the element that was
   * tapped.
   */
  private freeSecondElement(media: HTMLMediaElement): HTMLMediaElement | null {
    const second = this.#standbyMedia;
    if (
      !second ||
      secondElement.refused ||
      !showsPicture(media) ||
      getEarlyShakaPreloadSession()?.standby?.media === second ||
      globalThis.navigator?.vendor?.includes("Apple") ||
      // Phones and tablets: many hardware decoders give out one locked
      // session only, and none has been tried with two yet. Until one has,
      // they reload the old way.
      isHandheldDevice()
    ) {
      return null;
    }
    return second;
  }

  /**
   * Whether `media` is the second element a locked lesson was moved into
   * to load again, still without a frame of it: a failure now may be the
   * browser refusing a second locked decoder, which nothing tells apart
   * from a damaged video.
   */
  private secondElementOnTrial(media: HTMLMediaElement): boolean {
    return this.#secondTrial === media;
  }

  /**
   * The second element let the reload down: the old picture and its player
   * go, and no reload on this page uses the second element again. The
   * caller then loads the lesson once more the old way (that load waits for
   * the old player to be gone, so one decoder is left): no step down in
   * quality or codec, nothing remembered for the lesson.
   */
  private repeatWithoutSecondElement(
    error: VideoEngineError,
    media: HTMLMediaElement,
    source: VideoSource,
  ): void {
    const startTime = this.placeAfterSecondElement(media);
    const wasPlaying = !media.paused;
    const rate = this.desiredPlaybackRate;
    this.leaveSecondElement(error);
    void (async () => {
      const endPreserve = this.beginPreservingPlaybackRate();
      try {
        await this.load(source, { startTime });
        if (this.getSnapshot().source?.src !== source.src) return;
        // What the learner had set, as after any repair.
        const restore = this.#recoveryState.buildRestoreSnapshot({
          startTime,
          fallbackPlaying: wasPlaying,
          currentDesiredRate: this.desiredPlaybackRate,
          fallbackRate: rate,
        });
        if (restore.rate !== this.desiredPlaybackRate) {
          this.setPlaybackRate(restore.rate);
        } else {
          this.applyDesiredPlaybackRate();
        }
        if (restore.qualityMode === "manual" && restore.manualHeight !== null) {
          this.reselectManualQuality(restore.manualHeight);
        }
        if (restore.playing) void this.play().catch(() => undefined);
      } catch {
        // The load showed its own failure.
      } finally {
        endPreserve();
      }
    })();
  }

  /**
   * Where the plain repeat starts: where the learner sought to since the
   * reload began, else where that reload was to start. Never the new
   * element's own time, which is 0 until its video is in.
   */
  private placeAfterSecondElement(media: HTMLMediaElement): number {
    return (
      this.#learnerSeek?.target ??
      this.#lastLoad?.options.startTime ??
      this.#lastGoodTime ??
      media.currentTime
    );
  }

  private leaveSecondElement(error: VideoEngineError): void {
    markPlayback("reload-in-second-element-failed", { code: error.code });
    this.#secondTrial = null;
    secondElement.refused = true;
    this.#still.drop();
  }

  /**
   * Loads a locked lesson again without a black moment: `shown` stays on
   * screen, paused, with the player that holds its picture, and a new
   * player in `second` becomes this engine's. The load then runs as any
   * other, in an element that is hidden; `#still` takes the old element
   * away and shows the new one at its first frame, or at once for every
   * reason a canvas still goes. Gives back the element the load goes into:
   * `shown` itself, hidden as always, when the second one cannot be had.
   */
  private async moveToSecondElement(
    shown: HTMLMediaElement,
    second: HTMLMediaElement,
    runtime: ShakaRuntimeLike,
    generation: number,
  ): Promise<HTMLMediaElement> {
    const give = (): HTMLMediaElement => {
      if (this.isCurrentOperation(generation)) this.hideOutgoingVideo(shown);
      return shown;
    };
    // Taken since this load began (another reload, the next lesson)?
    if (this.freeSecondElement(shown) !== second) return give();
    // Reserved from here on: whoever wants the element next (a reload after
    // this one, the next lesson's preparation) waits for `released`.
    const before = this.#standbyReleased;
    let released: () => void = () => undefined;
    this.#standbyReleased = new Promise<void>((resolve) => {
      released = resolve;
    });
    const player = new runtime.Player();
    player.setVideoContainer?.(subtitleLayerFor(second));
    const attached = await Promise.race([
      before
        .then(() => player.attach(second))
        .then(
          () => true,
          () => false,
        ),
      delay(SECOND_ELEMENT_WAIT_MS).then(() => false),
    ]);
    if (
      !attached ||
      !this.isCurrentOperation(generation) ||
      this.mediaElement !== shown ||
      this.freeSecondElement(shown) !== second
    ) {
      // The element is the next one's only when this player has let go.
      void before
        .then(() => player.destroy())
        .catch(() => undefined)
        .then(released);
      return give();
    }
    markPlayback("reload-in-second-element");
    const previous = this.#player;
    // The host's classes hide whichever element is the standby.
    shown.style.visibility = "visible";
    shown.style.opacity = "1";
    second.style.visibility = "hidden";
    // Before the elements change roles: whatever fails from here on, the
    // old picture has its way out.
    this.#still.keep(
      second,
      () => {
        shown.style.visibility = "";
        shown.style.opacity = "";
        second.style.visibility = "";
        void this.#teardown
          .then(() => previous?.destroy())
          .catch(() => undefined)
          .then(released);
      },
      {
        hidden: true,
        onLimit: () => {
          secondElement.refused = true;
          // Loaded, no key or line waited for, and still no frame and no
          // error: a second decoder that gives nothing. The old way now,
          // not an empty element.
          const source = this.getSnapshot().source;
          if (
            source &&
            this.secondElementOnTrial(second) &&
            this.getSnapshot().lifecycle === "ready" &&
            !this.keyRequestUnderWay(Date.now())
          ) {
            this.repeatWithoutSecondElement(
              new VideoEngineError({
                category: "MEDIA",
                code: "SECOND_ELEMENT_NO_PICTURE",
                message: "No picture in the second element within the limit.",
              }),
              second,
              source,
            );
          }
        },
      },
    );
    this.playIn(player, second, shown);
    this.#secondTrial = second;
    second.addEventListener(
      "loadeddata",
      () => {
        if (this.#secondTrial === second) this.#secondTrial = null;
      },
      { once: true },
    );
    try {
      // It only holds its picture now: nothing more is fetched for it. A
      // request under way ends by itself; Shaka has no way to stop the
      // fetching and keep the picture (unload and detach take it).
      previous?.getNetworkingEngine()?.registerRequestFilter(() => {
        throw new Error("only the picture is kept");
      });
    } catch {
      // It is going away anyway.
    }
    return second;
  }

  /** The rest of a load switched to a standby: its settings and tracks. */
  private async completeStandbyLoad(
    session: EarlyShakaPreloadSession,
    source: VideoSource,
    options: VideoLoadOptions,
    runtime: ShakaRuntimeLike,
    generation: number,
  ): Promise<void> {
    const player = this.requirePlayer();
    // As for any preload: buffering and quality stay as they are until the
    // first frame has played, or the fetched segments are dropped.
    if (
      !configureShakaPlayer(player, source, runtime, {
        reset: false,
        keepPreloadStreaming: true,
      })
    ) {
      throw new VideoEngineError({
        category: "PLAYER",
        code: "INVALID_SHAKA_CONFIGURATION",
        message: "Shaka rejected the supplied playback configuration.",
      });
    }
    this.installNetworkingFilters(source);
    this.restoreLoweredLimit(player, source);
    this.keepPreferredQuality(player, source);
    // The full buffer too (the standby kept only its start).
    this.applyStreamingAfterFirstFrame(player, source, runtime);

    // The learner's place moved since the standby was made: go there.
    const startTime = options.startTime ?? source.startTime;
    if (
      startTime !== undefined &&
      Math.abs((session.startTime ?? 0) - startTime) >
        PRELOAD_START_TOLERANCE_SECONDS
    ) {
      markPlayback("preload-start-mismatch", {
        preloaded: session.startTime ?? 0,
        requested: startTime,
      });
      this.requireMedia().currentTime = startTime;
    }

    await this.finishLoad(player, source, generation);
  }

  /**
   * A lesson hovered or about to come next may have been preloaded on its
   * own Shaka player while this engine kept playing. When this load is for
   * that lesson, the preloaded player (manifest and first segments already
   * fetched) replaces the current one on the media element.
   */
  private async adoptSpeculativePreloadSession(
    source: VideoSource,
    media: HTMLMediaElement,
    generation: number,
  ): Promise<EarlyShakaPreloadSession | null> {
    if (this.#adoptedPreloadSession && !this.#adoptedPreloadSession.consumed) {
      return null;
    }
    const session = getEarlyShakaPreloadSession();
    const preloadedPlayer = session?.player;
    if (
      !session ||
      session.consumed ||
      // Loaded into a standby element: only switchToStandby can use it.
      session.standby ||
      !preloadedPlayer ||
      preloadedPlayer === this.#player ||
      !preloadSessionMatchesSource(session, source)
    ) {
      if (session && !session.consumed) {
        markPlayback("preload-not-adopted", {
          hasPlayer: Boolean(preloadedPlayer),
          samePlayer: preloadedPlayer === this.#player,
          matches: preloadSessionMatchesSource(session, source),
        });
      }
      return null;
    }

    // Claimed before any await, so a newer hover cannot abandon it mid-swap.
    markPlayback("preload-adopted-on-load");
    session.licenceWarm?.release();
    noteEarlyShakaPreloadAdopted(session, this);
    consumeEarlyShakaPreloadSession(session);
    this.#adoptedPreloadSession = null;
    const previous = this.#player;
    this.takeNetworkingFilters();
    if (previous) {
      this.unbindShakaEvents(previous);
      this.#teardown = previous.destroy().catch(() => undefined);
      this.#oldPlayerGone = this.#teardown;
      await this.#teardown;
    }
    // A stop meanwhile put a new player on the element: it is that one's now.
    if (!this.isCurrentOperation(generation) && this.#player !== previous) {
      await discardEarlyShakaPreloadManager(session);
      await preloadedPlayer.destroy().catch(() => undefined);
      return null;
    }
    this.#player = preloadedPlayer;
    if (session.networkingFilters) {
      this.#requestFilter = session.networkingFilters.requestFilter;
      this.#responseFilter = session.networkingFilters.responseFilter;
    }
    this.bindShakaEvents(preloadedPlayer);
    try {
      preloadedPlayer.setVideoContainer?.(subtitleLayerFor(media));
      await this.attachPlayer(preloadedPlayer, media);
    } catch (error) {
      await discardEarlyShakaPreloadManager(session);
      throw error;
    }
    return session;
  }

  private takeMatchingPreloadSession(
    source: VideoSource,
  ): EarlyShakaPreloadSession | null {
    const session = this.#adoptedPreloadSession;
    if (!session || session.consumed) {
      this.#adoptedPreloadSession = null;
      const leftover = getEarlyShakaPreloadSession();
      if (leftover && leftover.player !== this.#player) {
        void abandonEarlyShakaPreloadSession({ destroyPlayer: true });
      }
      return null;
    }

    if (!preloadSessionMatchesSource(session, source)) {
      consumeEarlyShakaPreloadSession(session);
      this.#adoptedPreloadSession = null;
      void discardEarlyShakaPreloadManager(session);
      return null;
    }

    // Adopted with its element, it is this lesson that is opened.
    session.licenceWarm?.release();
    consumeEarlyShakaPreloadSession(session);
    this.#adoptedPreloadSession = null;
    return session;
  }

  private async resolveLoadAsset(
    preloadSession: EarlyShakaPreloadSession | null,
    manifestUrl: string,
  ): Promise<string | ShakaPreloadManagerLike> {
    if (!preloadSession?.preloadPromise) {
      return manifestUrl;
    }

    let manager: ShakaPreloadManagerLike | null = null;
    try {
      manager = await preloadSession.preloadPromise;
    } catch {
      manager = null;
    }

    if (!manager) {
      return manifestUrl;
    }
    return manager;
  }

  private bindShakaEvents(player: ShakaPlayerLike): void {
    notePlayingShakaPlayer(player);
    const listen = (type: string, listener: ShakaListener): void => {
      this.#shakaListeners.set(type, listener);
      player.addEventListener(type, listener);
    };

    listen("error", (event) => {
      const error = this.normalizeShakaError(
        event.detail,
        "SHAKA_ERROR",
        "UNKNOWN",
      );
      if (error.code === "SHAKA_6007") {
        setShakaLicenceAskedAt(shakaLicenceWait(player), 0);
      }
      // The lesson was opened while its warm-up was still on its way: only a
      // real request's failure is the learner's. `load` makes a load that
      // fails with it again; a lesson already loaded is loaded once more.
      if (isWarmLicenceFailure(error)) {
        if (
          this.#player === player &&
          this.getSnapshot().lifecycle !== "loading"
        ) {
          this.reloadAfterInterruption(error);
        }
        return;
      }
      // The failure the second element was left for, told a second time
      // (Shaka rejects the load and sends the event): once is enough.
      if (this.#player === player && this.#leftSecondWith === error.code) {
        this.#leftSecondWith = null;
        return;
      }
      // In the second element, before its first frame: it may be the second
      // locked decoder refused, however Shaka tells of it. Not the
      // network's failure, nor a licence refused, nor a load cut off.
      const onTrial = this.mediaElement;
      const trialSource = this.getSnapshot().source;
      if (
        this.#player === player &&
        onTrial &&
        trialSource &&
        this.secondElementOnTrial(onTrial) &&
        error.fatal &&
        networkFailureKind(error) === null &&
        error.code !== "SHAKA_6007" &&
        !isInterruptedLoadCode(error.code)
      ) {
        this.repeatWithoutSecondElement(error, onTrial, trialSource);
        return;
      }
      if (isKeyFailure(error) && this.#player === player) {
        // The lesson being left, its player still here while the next one
        // is made ready: its key is nobody's error any more.
        if (
          this.getSnapshot().lifecycle === "loading" &&
          !this.#sourceOnPlayer
        ) {
          return;
        }
        this.#keyFailure = error;
      }
      if (this.retryFailedStreaming(player, error)) return;
      if (
        error.fatal &&
        error.category === "MEDIA" &&
        this.recoverFromMediaFailure(error)
      ) {
        return;
      }
      // While a video loads, a network failure is the load's to handle:
      // `load` tries again before showing anything (the same error also
      // rejects Shaka's load promise). Shown here first, the retry found
      // the error already on the player and gave up.
      if (
        this.#player === player &&
        this.getSnapshot().lifecycle === "loading" &&
        error.fatal &&
        networkFailureKind(error) === "transient"
      ) {
        this.emit("error", { error });
        return;
      }
      // A load cut off inside the player is never the learner's error.
      // While loading, `load` makes it again (it also rejects the load
      // promise). From a player this engine no longer uses, it is that
      // player's teardown. Otherwise the video is loaded again where it
      // was, as a recovery.
      if (isInterruptedLoadCode(error.code)) {
        this.emit("error", {
          error: new VideoEngineError({
            category: error.category,
            code: error.code,
            message: error.message,
            fatal: false,
            recoverable: true,
            cause: error.cause,
            details: error.details,
          }),
        });
        if (
          this.#player === player &&
          this.getSnapshot().lifecycle !== "loading"
        ) {
          this.reloadAfterInterruption(error);
        }
        return;
      }
      // One Shaka got over by itself (another quality took over) is told to
      // whoever listens, but is not the player's error: shown as one, the
      // video played on under "Something went wrong" until it was paused.
      if (!error.fatal) {
        this.emit("error", { error });
        return;
      }
      this.emitError(error);
    });
    // A segment in again: the streams are healthy.
    listen("segmentappended", () => {
      this.syncRanges();
      this.#networkTrouble = null;
      if (this.#decodeProbe === "waiting") this.#decodeProbe = "idle";
      const attempts = this.#streamingRetries;
      this.#streamingRetries = 0;
      if (attempts > 0) {
        markPlayback("streaming-recovered", { attempts });
        this.emit("streamingrecovered", { attempts });
      }
    });
    listen("gapjumped", () => this.keepLearnerSeekTarget());
    listen("buffering", (event) => {
      // Shaka's own hold (see `VideoEngineSnapshot.bufferingHold`): the
      // picture is stopped even while a little is still buffered.
      this.setBufferingHold(Boolean(event.buffering));
      this.setBuffering(Boolean(event.buffering));
    });
    listen("trackschanged", () => this.refreshTracks(true));
    listen("audiotrackschanged", () => this.refreshTracks(true));
    listen("audiotrackchanged", () => this.refreshTracks(true));
    listen("textchanged", () => this.refreshTracks(true));
    listen("texttrackvisibilitychanged", () => this.refreshTracks(true));
    listen("adaptation", () => {
      rememberShakaBandwidthEstimate(player);
      this.refreshTracks(false);
      const active =
        this.getQualities().find((quality) => quality.active) ?? null;
      this.emit("qualitychange", { quality: active, auto: true });
    });
    listen("variantchanged", () => {
      this.refreshTracks(false);
      const active =
        this.getQualities().find((quality) => quality.active) ?? null;
      this.emit("qualitychange", { quality: active, auto: this.#autoQuality });
    });
    listen("abrstatuschanged", (event) => {
      if (typeof event.newStatus === "boolean") {
        this.#autoQuality = event.newStatus;
        this.setTrackState({ autoQuality: event.newStatus });
      }
    });
    listen("manifestupdated", () => {
      this.refreshTracks(true);
      this.emit("manifestupdated", undefined);
    });
  }

  /**
   * Asks Shaka to stream again after a segment could not be downloaded
   * (see `STREAMING_RETRY_FIRST_DELAY_SECONDS`), waiting longer each time,
   * for as long as the failure is one that passes. True when it will: the
   * error is then not the player's, and the loader shows while playback
   * waits for the segment. Offline, it waits for the line (`waitForLine`).
   */
  private retryFailedStreaming(
    player: ShakaPlayerLike,
    error: VideoEngineError,
  ): boolean {
    if (
      !error.fatal ||
      this.#player !== player ||
      this.getSnapshot().lifecycle !== "ready" ||
      !player.retryStreaming
    ) {
      return false;
    }
    const kind = networkFailureKind(error);
    if (kind === null || error.category === "DRM") return false;
    if (kind === "transient") this.#networkTrouble = error;
    if (
      kind === "missing" &&
      this.#streamingRetries >= STREAMING_MISSING_RETRY_LIMIT
    ) {
      return false;
    }
    const offline = browserOffline();
    const delay = offline
      ? STREAMING_RETRY_MAX_DELAY_SECONDS
      : Math.min(
          STREAMING_RETRY_MAX_DELAY_SECONDS,
          STREAMING_RETRY_FIRST_DELAY_SECONDS * 2 ** this.#streamingRetries,
        );
    if (offline) this.waitForLine();
    else if (!player.retryStreaming(delay)) return false;
    this.#streamingRetries += 1;
    const httpStatus = networkFailureHttpStatus(error);
    markPlayback("streaming-retry", {
      attempt: this.#streamingRetries,
      delay,
      code: error.code,
      status: httpStatus,
      offline,
    });
    this.emit("streamingretry", {
      attempt: this.#streamingRetries,
      delaySeconds: delay,
      code: error.code,
      httpStatus,
      offline,
    });
    return true;
  }

  private unbindShakaEvents(player: ShakaPlayerLike): void {
    forgetPlayingShakaPlayer(player);
    for (const [type, listener] of this.#shakaListeners) {
      player.removeEventListener(type, listener);
    }
    this.#shakaListeners.clear();
  }

  private refreshTracks(emitChange: boolean): void {
    const player = this.#player;
    if (!player) {
      return;
    }

    try {
      const manifestVariants = player.getManifest?.()?.variants;
      if (manifestVariants) {
        for (const variant of manifestVariants) {
          if (
            typeof variant.disabledUntilTime === "number" &&
            variant.disabledUntilTime > 0
          ) {
            variant.disabledUntilTime = 0;
          }
        }
      }
    } catch {
      // Manifest inspection is best-effort.
    }

    this.clearTrackMaps();
    const qualities: VideoQuality[] = [];
    const audioTrackCandidates = player.getAudioTracks();
    for (const track of variantsForSelectedAudio(
      player.getVariantTracks(),
      audioTrackCandidates,
    )) {
      const normalized = normalizeShakaQuality(track);
      qualities.push(normalized);
      this.#qualityTracks.set(normalized.id, track);
    }
    if (this.#decodeCap !== null) {
      for (const height of this.#decodeLimited) {
        if (qualities.some((quality) => quality.height === height)) continue;
        qualities.push({
          ...normalizeShakaQuality({ id: `limited:${height}`, height }),
          limited: true,
        });
      }
    }

    const audioTracks: VideoAudioTrack[] = [];
    for (const [index, track] of audioTrackCandidates.entries()) {
      const normalized = normalizeShakaAudioTrack(track, index);
      audioTracks.push(normalized);
      this.#audioTracks.set(normalized.id, track);
    }

    const isVisible = player.isTextTrackVisible
      ? player.isTextTrackVisible()
      : Boolean(this.#selectedTextTrackId);

    const textTracks: VideoTextTrack[] = [];
    for (const track of player.getTextTracks()) {
      const normalized = normalizeShakaTextTrack(track);
      if (!isVisible) {
        normalized.active = false;
      } else if (this.#selectedTextTrackId) {
        normalized.active = normalized.id === this.#selectedTextTrackId;
      }
      textTracks.push(normalized);
      this.#textTracks.set(normalized.id, track);
    }

    const activeQuality = qualities.find((track) => track.active) ?? null;
    const activeAudio = audioTracks.find((track) => track.active) ?? null;
    const activeText = isVisible
      ? (textTracks.find((track) => track.id === this.#selectedTextTrackId) ??
        textTracks.find((track) => track.active) ??
        null)
      : null;

    this.setTrackState({
      qualities,
      audioTracks,
      textTracks,
      autoQuality: this.#autoQuality,
      selectedQualityId: activeQuality?.id ?? null,
      selectedAudioTrackId: activeAudio?.id ?? null,
      selectedTextTrackId: activeText?.id ?? null,
    });

    if (emitChange) {
      this.emit("qualitieschange", {
        qualities: this.getQualities(),
        auto: this.#autoQuality,
      });
      this.emit("trackschanged", {
        qualities: this.getQualities(),
        audioTracks: this.getAudioTracks(),
        textTracks: this.getTextTracks(),
      });
    }
  }

  private clearTrackMaps(): void {
    this.#qualityTracks.clear();
    this.#audioTracks.clear();
    this.#textTracks.clear();
  }

  private installNetworkingFilters(source: VideoSource): void {
    const player = this.requirePlayer();
    const runtime = this.requireRuntime();
    const filters = createShakaNetworkingFilters(source, runtime);
    registerShakaNetworkingFilters(player, filters);
    this.watchKeyWait(player);
    this.#keyFailure = null;
    this.#sourceOnPlayer = true;
    this.#requestFilter = filters.requestFilter;
    this.#responseFilter = filters.responseFilter;
    if (this.#heldHeight !== null && this.#qualityChoice === null) {
      this.watchForHoldRelease(player, source, runtime);
    }
  }

  private clearNetworkingFilters(): void {
    unregisterShakaNetworkingFilters(
      this.#player,
      this.takeNetworkingFilters(),
    );
  }

  /**
   * Lets go of the current source's filters but leaves them on the player:
   * it (and a preload it adopted) goes on asking for segments until it is
   * destroyed, detached or unloaded, and a request without its filter
   * leaves without the playback token and is refused. Shaka drops a
   * player's filters at the end of its `destroy`.
   */
  private takeNetworkingFilters(): ShakaNetworkingFilters {
    this.stopWatchingForHoldRelease();
    this.forgetKeyWait();
    const filters = {
      requestFilter: this.#requestFilter,
      responseFilter: this.#responseFilter,
    };
    this.#requestFilter = null;
    this.#responseFilter = null;
    return filters;
  }

  private normalizeShakaError(
    error: unknown,
    fallbackCode: string,
    fallbackCategory: import("../../core/types").VideoEngineErrorCategory,
  ): VideoEngineError {
    if (error instanceof VideoEngineError) {
      return error;
    }

    const shakaError = error as ShakaErrorLike | null;
    if (!shakaError || typeof shakaError !== "object") {
      return normalizeUnknownError(error, {
        category: fallbackCategory,
        code: fallbackCode,
      });
    }

    const categories = this.#runtime?.util?.Error?.Category;
    const categoryEntries: Array<
      [string, import("../../core/types").VideoEngineErrorCategory]
    > = [
      ["NETWORK", "NETWORK"],
      ["TEXT", "TEXT"],
      ["MEDIA", "MEDIA"],
      ["MANIFEST", "MANIFEST"],
      ["STREAMING", "STREAMING"],
      ["DRM", "DRM"],
      ["PLAYER", "PLAYER"],
    ];
    const category =
      categoryEntries.find(
        ([name]) => categories?.[name] === shakaError.category,
      )?.[1] ?? fallbackCategory;
    const critical = this.#runtime?.util?.Error?.Severity?.CRITICAL;
    const recoverable = this.#runtime?.util?.Error?.Severity?.RECOVERABLE;
    const isRecoverable =
      recoverable !== undefined && shakaError.severity === recoverable;
    const isFatal =
      critical !== undefined
        ? shakaError.severity === critical
        : !isRecoverable;

    return new VideoEngineError({
      category,
      code:
        shakaError.code === undefined
          ? fallbackCode
          : `SHAKA_${String(shakaError.code)}`,
      message:
        shakaError.message ||
        `Shaka Player failed with code ${String(shakaError.code ?? fallbackCode)}.`,
      fatal: isFatal,
      recoverable: isRecoverable,
      details: shakaError.data ?? [],
      cause: error,
    });
  }
}
