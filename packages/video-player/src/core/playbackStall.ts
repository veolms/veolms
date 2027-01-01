import type { VideoEngineSnapshot } from "./snapshot";

/** How much must lie buffered ahead of the playhead to count as playable. */
export const BUFFERED_PLAYBACK_GRACE_SECONDS = 0.25;

/** Whether the playhead has at least a little buffered media ahead of it. */
export function isCurrentPositionBuffered(
  media: Pick<VideoEngineSnapshot, "buffered" | "currentTime">,
): boolean {
  return media.buffered.some(
    (range) =>
      media.currentTime >= range.start &&
      range.end - media.currentTime >= BUFFERED_PLAYBACK_GRACE_SECONDS,
  );
}

/**
 * Whether playback is truly held up for data. Two cases:
 *
 * - The streaming engine holds a playing video itself (`bufferingHold`):
 *   Shaka stops the picture with up to 0.5 s still buffered and waits for
 *   its rebuffering goal. Checking the buffer alone missed nearly every
 *   such freeze at 1x: a still "playing" picture with no loader. A paused
 *   video is not held up, whatever Shaka still reports.
 * - The engine says it is buffering AND nothing is buffered at the
 *   playhead. The flag alone is not enough: Safari on iPhone reports
 *   `waiting` and `stalled` for a video that has plenty buffered (a held or
 *   paused one, a native HLS stream between segments) and never a
 *   `canplay` after, so anything that hides while "buffering" went missing
 *   there for good. The native engine never sets the hold.
 */
export function isPlaybackStalled(
  media: Pick<
    VideoEngineSnapshot,
    "buffered" | "buffering" | "bufferingHold" | "currentTime" | "paused"
  >,
): boolean {
  if (media.bufferingHold && !media.paused) return true;
  return media.buffering && !isCurrentPositionBuffered(media);
}

/** A video on its way in or out: nothing of it can be shown yet. */
export function isInitialLoadingLifecycle(
  lifecycle: VideoEngineSnapshot["lifecycle"],
): boolean {
  return (
    lifecycle === "idle" ||
    lifecycle === "attached" ||
    lifecycle === "loading" ||
    lifecycle === "unloading"
  );
}

/**
 * Whether the loader has something to wait for. It is drawn only once the
 * wait has lasted its delay, so a short one shows nothing.
 */
export function isWaitingForMedia(
  media: Pick<
    VideoEngineSnapshot,
    | "awaitingPicture"
    | "buffered"
    | "buffering"
    | "bufferingHold"
    | "currentTime"
    | "ended"
    | "error"
    | "frozen"
    | "lifecycle"
    | "paused"
    | "playing"
    | "seeking"
  >,
  scrubbing: boolean,
): boolean {
  // A player that has failed is not waiting for anything: it says so, and
  // a spinner turning over that message would say it is still trying.
  if (media.error !== null || scrubbing) return false;
  const playWanted = !media.paused && !media.ended;
  return (
    isInitialLoadingLifecycle(media.lifecycle) ||
    (playWanted && !media.playing && !media.seeking) ||
    // A seek waits out the delay like any other pause, so a short one
    // shows no loader.
    media.seeking ||
    isPlaybackStalled(media) ||
    // A video that plays with nothing drawn yet is a black picture, however
    // much is buffered: on a slow computer the first frame came seconds
    // after the data. A paused one keeps its poster and its play button.
    (playWanted && (media.awaitingPicture || media.frozen))
  );
}

/**
 * With `loaderUntilPicture` off: play has been asked for and nothing is
 * buffered to play from, which the loader of a newly opened video waited for
 * before it waited for the picture.
 */
export function isStartPending(
  media: VideoEngineSnapshot,
  scrubbing: boolean,
): boolean {
  return (
    media.source?.streaming?.loaderUntilPicture === false &&
    media.error === null &&
    !scrubbing &&
    !media.paused &&
    !media.ended &&
    !isCurrentPositionBuffered(media)
  );
}

/**
 * A seek to a place not yet fetched: the picture there is still to come.
 * The play button in the middle is away for it from the moment the finger
 * leaves the timeline; the loader follows if it takes longer than its delay.
 */
export function isSeekAwaitingData(
  media: Pick<
    VideoEngineSnapshot,
    "buffered" | "currentTime" | "ended" | "seeking"
  >,
): boolean {
  return media.seeking && !media.ended && !isCurrentPositionBuffered(media);
}

/**
 * Whether the loader is (or is about to be) up, so the play and lesson
 * buttons in the middle must not be: never both at once. A play asked for
 * and not begun counts too, and one begun with no picture drawn yet. Only an unbuffered playhead counts as stalled
 * (see isPlaybackStalled).
 */
export function isLoaderUp(
  media: Pick<
    VideoEngineSnapshot,
    | "buffered"
    | "buffering"
    | "bufferingHold"
    | "currentTime"
    | "ended"
    | "lifecycle"
    | "paused"
    | "playing"
    | "seeking"
  > &
    Partial<Pick<VideoEngineSnapshot, "awaitingPicture">>,
): boolean {
  return (
    media.lifecycle !== "ready" ||
    isPlaybackStalled(media) ||
    isSeekAwaitingData(media) ||
    (!media.paused &&
      !media.ended &&
      (!media.playing || media.awaitingPicture === true))
  );
}

/** A playhead standing this long while it should move is a freeze. */
export const PLAYBACK_FREEZE_MS = 500;
const FREEZE_LOOK_GAP_MS = 5_000;

/**
 * Notices a video that should be playing and stands still, whatever the
 * browser says about it: a decoder that cannot keep up stops the picture
 * with data at the playhead, and Safari on iPhone sends no `waiting` that
 * can be trusted (see isPlaybackStalled).
 *
 * Judged by the playhead, not by the frames drawn: a still slide recorded
 * with a variable frame rate draws no frame for seconds while it plays, and
 * a slow one at 0.25x draws fewer than two a second.
 *
 * Fed a sample a few times a second, it says whether the playhead has stood
 * for `PLAYBACK_FREEZE_MS` while play was wanted all along.
 */
export class PlaybackFreezeDetector {
  #time: number | null = null;
  #since = 0;
  #graceUntil = Number.NEGATIVE_INFINITY;
  #lookedAt = Number.NEGATIVE_INFINITY;

  /** Starts over, and looks away for `graceMs` (the picture being set up again). */
  reset(now: number, graceMs = 0): void {
    this.#time = null;
    this.#lookedAt = now;
    this.#graceUntil = Math.max(this.#graceUntil, now + graceMs);
  }

  sample(sample: {
    /** A clock in milliseconds (`performance.now()`). */
    now: number;
    /** Where the video is, in seconds. */
    currentTime: number;
    /** It should be moving: not paused, ended, seeking or out of view. */
    wanted: boolean;
  }): boolean {
    // Looks far apart (the computer slept) say nothing about the time between.
    const apart = sample.now - this.#lookedAt > FREEZE_LOOK_GAP_MS;
    this.#lookedAt = sample.now;
    if (!sample.wanted || apart || sample.now < this.#graceUntil) {
      this.#time = null;
      return false;
    }
    if (sample.currentTime !== this.#time) {
      this.#time = sample.currentTime;
      this.#since = sample.now;
      return false;
    }
    return sample.now - this.#since >= PLAYBACK_FREEZE_MS;
  }
}
