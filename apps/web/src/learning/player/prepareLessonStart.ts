import type { VideoNetworkRequest } from "@veolms/video-player";
import { videoCodecSettled } from "@veolms/video-player/codec-choice";
import {
  getEarlyShakaPreloadSession,
  getShakaMeasuredBandwidth,
  getShakaStartupBandwidthEstimate,
} from "@veolms/video-player/shaka-preload";
import { isSlowOrMeteredConnection } from "../../lib/scheduleWarmUp";
import { getVideoPlaybackBootstrap } from "../videoPlaybackBootstrap";
import { planFiles } from "./cdnWarm";
import {
  createLearningHlsNetworking,
  toAbsoluteLearningMediaUrl,
} from "./learningHlsConstants";
import { cannotStreamLesson } from "./mediaSourceSupport";
import { prepareSegment } from "./segmentCache";
import { hasRoomForSegment } from "./segmentCacheBudget";

/**
 * Prepares a lesson about to be opened by fetching alone, where a second,
 * hidden player is too much (see `canAffordSecondPlayer`) or there is no hover
 * to start one: its start answer, playlist and the pieces the player asks for
 * first, kept on the device (segmentCache.ts). No player is made and no key
 * is asked for. Every failure is silent; the lesson then opens as always.
 */

/** The most one preparation downloads of a lesson's picture and sound. */
const MAX_BYTES = 1_500_000;
/** The most time a guess takes. */
const GUESS_LIMIT_MS = 10_000;
/**
 * A piece is given up when its answer has not begun, or no bytes have come,
 * for this long: as the player does with its own
 * (`SHAKA_SEGMENT_RETRY_DEFAULTS`). Sooner would throw away what had come on a
 * line that only pauses, and start slower than without.
 */
const ANSWER_MS = 10_000;
const STALL_MS = 8_000;
/** What a playing video must hold for a guess to start, and to go on. */
const START_IN_HAND_SECONDS = 20;
const GO_ON_IN_HAND_SECONDS = 10;
/** What the player has to hold before it plays (its `rebufferingGoal`). */
const START_SECONDS = 1.5;
/** The least measured speed for the piece a learner waits for. */
const SLOW_LINE_BITS_PER_SECOND = 1_200_000;
/** And for a guess: `MAX_BYTES` then takes half of `GUESS_LIMIT_MS`. */
const GUESS_LINE_BITS_PER_SECOND = 2_400_000;

interface Preparation {
  lesson: string;
  /** The learner has opened the lesson: no longer a guess to be dropped. */
  opened: boolean;
  stop: AbortController;
}

let current: Preparation | undefined;

const lessonKey = (courseSlug: string, lessonNumber: number) =>
  `${courseSlug}\u0000${lessonNumber}`;

const LESSON_PLAYER = "[data-learning-persistent-player]";

function holds(video: HTMLVideoElement, seconds: number): boolean {
  if (video.ended || video.networkState === video.NETWORK_EMPTY) return true;
  // A paused video elsewhere on the page (a chat's) waits for nothing; the
  // lesson's may be on its way to its first picture.
  if (video.paused && !video.closest(LESSON_PLAYER)) return true;
  const { buffered, currentTime, duration, playbackRate } = video;
  for (let index = 0; index < buffered.length; index += 1) {
    const end = buffered.end(index);
    if (buffered.start(index) > currentTime + 0.1 || end <= currentTime) {
      continue;
    }
    return (
      end >= duration - 0.5 ||
      end - currentTime >= seconds * Math.max(1, playbackRate)
    );
  }
  return false;
}

function mayPrepare(
  opened: boolean,
  inHandSeconds = START_IN_HAND_SECONDS,
): boolean {
  if (document.visibilityState !== "visible" || !navigator.onLine) return false;
  if (isSlowOrMeteredConnection()) return false;
  const measured = getShakaMeasuredBandwidth();
  const least = opened ? SLOW_LINE_BITS_PER_SECOND : GUESS_LINE_BITS_PER_SECOND;
  if (measured !== null && measured < least) return false;
  // A lesson just opened takes the place of the video on screen.
  return (
    opened ||
    [...document.querySelectorAll("video")].every((video) =>
      holds(video, inHandSeconds),
    )
  );
}

async function download(
  uri: string,
  preparation: Preparation,
  piece: AbortController,
  budget: { left: number },
): Promise<ArrayBuffer | null> {
  const giveUp = () => piece.abort();
  let stalled = window.setTimeout(giveUp, ANSWER_MS);
  const heard = () => {
    window.clearTimeout(stalled);
    stalled = window.setTimeout(giveUp, STALL_MS);
  };
  try {
    const response = await fetch(uri, {
      credentials: "omit",
      // Kept in the segment cache only: a piece the player got from the
      // browser's own cache would count as a very fast line.
      cache: "no-store",
      priority: preparation.opened ? "auto" : "low",
      signal: piece.signal,
    });
    heard();
    // Set aside whole at the headers, so that two pieces which do not both
    // fit do not each use up what the other needed.
    const size = Number(response.headers.get("content-length"));
    if (response.status !== 200 || size > budget.left || !response.body) {
      giveUp();
      return null;
    }
    budget.left -= size;
    const reader = response.body.getReader();
    const parts: Uint8Array<ArrayBuffer>[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return await new Blob(parts).arrayBuffer();
      heard();
      if (!size) budget.left -= value.byteLength;
      if (
        budget.left < 0 ||
        (!preparation.opened && !mayPrepare(false, GO_ON_IN_HAND_SECONDS))
      ) {
        giveUp();
        return null;
      }
      parts.push(value);
    }
  } finally {
    window.clearTimeout(stalled);
  }
}

async function prepare(
  courseSlug: string,
  lessonNumber: number,
  preparation: Preparation,
): Promise<void> {
  const bootstrap = await getVideoPlaybackBootstrap({
    courseSlug,
    lessonNumber,
  });
  const { manifestUrl, segmentToken, segmentTokenExpiresAt } = bootstrap;
  // As the CDN's warm-up: the planner does not know Veo Media's playlists.
  if (!segmentToken || bootstrap.pathToken) return;
  if (cannotStreamLesson(manifestUrl)) return;
  const session = getEarlyShakaPreloadSession();
  if (
    session &&
    !session.consumed &&
    session.manifestUrl === toAbsoluteLearningMediaUrl(manifestUrl)
  ) {
    return;
  }
  await videoCodecSettled();
  // A player already on the page keeps the speed it measured for its next
  // lesson; a new one starts from the planner's own, careful share of it.
  const player = document.querySelector<HTMLVideoElement>(
    `${LESSON_PLAYER} video`,
  );
  const measured = player?.readyState ? getShakaMeasuredBandwidth() : null;
  const files = await planFiles(
    bootstrap,
    segmentToken,
    START_SECONDS,
    undefined,
    measured ?? getShakaStartupBandwidthEstimate(),
  );
  if (!(await hasRoomForSegment(MAX_BYTES))) return;
  if (preparation.stop.signal.aborted || !mayPrepare(preparation.opened)) {
    return;
  }
  const { requestFilter } = createLearningHlsNetworking({
    segmentToken,
    segmentTokenExpiresAt,
  });
  const budget = { left: MAX_BYTES };
  await Promise.all(
    files.map(async (file) => {
      const request = { type: "segment" as const, uris: [file] };
      await requestFilter?.(request as VideoNetworkRequest);
      const uri = request.uris[0] ?? file;
      const piece = new AbortController();
      const end = () => piece.abort();
      preparation.stop.signal.addEventListener("abort", end, { once: true });
      if (preparation.stop.signal.aborted) end();
      await prepareSegment(uri, piece, () =>
        download(uri, preparation, piece, budget),
      );
    }),
  );
}

/**
 * Prepares a lesson; one at a time, a new one ends the last. `opened`: the
 * learner has just opened it. Returns a function that drops it, which does
 * nothing once the lesson has been opened: its player takes the pieces over.
 */
export function prepareLessonStart(
  courseSlug: string,
  lessonNumber: number,
  opened = false,
): () => void {
  const lesson = lessonKey(courseSlug, lessonNumber);
  let preparation = current;
  if (preparation?.lesson === lesson) {
    preparation.opened ||= opened;
  } else {
    if (preparation?.opened && !opened) return () => undefined;
    preparation?.stop.abort();
    current = undefined;
    if (!mayPrepare(opened)) return () => undefined;
    const started = { lesson, opened, stop: new AbortController() };
    const { signal } = started.stop;
    const end = () => {
      if (current === started) current = undefined;
      started.stop.abort();
    };
    current = preparation = started;
    // The player waits for an opened lesson's pieces: those end when they stall.
    const endGuess = () => {
      if (!started.opened) end();
    };
    const limit = window.setTimeout(endGuess, GUESS_LIMIT_MS);
    document.addEventListener("visibilitychange", endGuess, { signal });
    void prepare(courseSlug, lessonNumber, started)
      .catch(() => undefined)
      .finally(() => {
        window.clearTimeout(limit);
        end();
      });
  }
  const mine = preparation;
  return () => {
    if (mine.opened) return;
    if (current === mine) current = undefined;
    mine.stop.abort();
  };
}

/**
 * Told of every lesson opened, whichever way: ends what is being prepared for
 * another one. For this one it is no longer a guess.
 */
export function endOtherPreparations(
  courseSlug: string,
  lessonNumber: number,
): void {
  if (!current) return;
  if (current.lesson === lessonKey(courseSlug, lessonNumber)) {
    current.opened = true;
    return;
  }
  current.stop.abort();
  current = undefined;
}
