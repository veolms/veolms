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
/** The most time one preparation takes. */
const LIMIT_MS = 10_000;
/** Twice that: a video with this much in hand never waits for a preparation. */
const VIDEO_IN_HAND_SECONDS = 20;
/** What the player has to hold before it plays (its `rebufferingGoal`). */
const START_SECONDS = 1.5;
/** Below this measured speed `MAX_BYTES` would not arrive in `LIMIT_MS`. */
const SLOW_LINE_BITS_PER_SECOND = 1_200_000;

interface Preparation {
  lesson: string;
  /** The learner has opened the lesson: no longer a guess to be dropped. */
  opened: boolean;
  stop: AbortController;
}

let current: Preparation | undefined;

const LESSON_PLAYER = "[data-learning-persistent-player]";

function hasEnoughInHand(video: HTMLVideoElement): boolean {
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
      end - currentTime >= VIDEO_IN_HAND_SECONDS * Math.max(1, playbackRate)
    );
  }
  return false;
}

function mayPrepare(opened: boolean): boolean {
  if (document.visibilityState !== "visible" || !navigator.onLine) return false;
  if (isSlowOrMeteredConnection()) return false;
  const measured = getShakaMeasuredBandwidth();
  if (measured !== null && measured < SLOW_LINE_BITS_PER_SECOND) return false;
  // A lesson just opened takes the place of the video on screen.
  return (
    opened || [...document.querySelectorAll("video")].every(hasEnoughInHand)
  );
}

async function download(
  uri: string,
  preparation: Preparation,
  budget: { left: number },
): Promise<ArrayBuffer | null> {
  const response = await fetch(uri, {
    credentials: "omit",
    // Kept in the segment cache only: a piece the player got from the
    // browser's own cache would count as a very fast line.
    cache: "no-store",
    priority: preparation.opened ? "auto" : "low",
    signal: preparation.stop.signal,
  });
  const reader = response.body?.getReader();
  if (!reader) return null;
  const size = Number(response.headers.get("content-length"));
  if (response.status !== 200 || size > budget.left) {
    await reader.cancel();
    return null;
  }
  const parts: Uint8Array<ArrayBuffer>[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(parts).arrayBuffer();
    budget.left -= value.byteLength;
    if (budget.left < 0) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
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
    { bandwidthEstimate: measured ?? getShakaStartupBandwidthEstimate() },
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
      await prepareSegment(uri, () => download(uri, preparation, budget));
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
  const lesson = `${courseSlug}\u0000${lessonNumber}`;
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
    const limit = window.setTimeout(end, LIMIT_MS);
    document.addEventListener("visibilitychange", end, { signal });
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
