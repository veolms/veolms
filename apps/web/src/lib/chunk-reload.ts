/**
 * Recovery for a tab left open across a deploy.
 *
 * Screens are loaded on demand from hashed files. After a deploy the files
 * an old tab knows about no longer exist, so opening a lazy screen fails
 * and — with nothing handling it — the whole app was replaced by the
 * router's default error page until the user thought to reload.
 *
 * One reload fetches the new build. It is attempted once per short window
 * so a file that is genuinely missing cannot put the tab in a reload loop.
 *
 * It never reloads while something would be lost by it (see
 * `isPageReloadSafe`): the new build then waits for the next harmless
 * moment, a change of page (`takeWaitingBuild`).
 */
import {
  hasActiveLessonVideoUpload,
  noteNewBuildWaiting,
} from "../store/lessonVideoUploads";
import { answeredLately, isOffline, testConnection } from "./connection";
import { LESSON_PLAYERS, lessonVideoPlaying } from "./lesson-playing";

const RELOAD_MARK_KEY = "veolms-chunk-reload-at";
const RELOAD_WINDOW_MS = 60_000;

const CHUNK_ERROR_PATTERN =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/iu;

export function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && CHUNK_ERROR_PATTERN.test(error.message);
}

/** Each hold, with whether it gives way to a player whose files are gone. */
const holds = new Map<symbol, () => boolean>();

/**
 * Keeps the page from being reloaded by itself until the returned function
 * is called: for what a reload would cut off and the page cannot tell from
 * its document (a meeting, a recording, a quiz being answered, files or
 * changes not yet saved). `givesWay` says when the hold does not count
 * against `ownPartMissing` (see reloadOnceForNewBuild).
 */
export function holdPageReload(
  givesWay: () => boolean = () => false,
): () => void {
  const hold = Symbol();
  holds.set(hold, givesWay);
  return () => {
    holds.delete(hold);
  };
}

const unsavedWork = new Set<() => boolean>();

/**
 * The same for work that waits in memory with nothing on screen to show for
 * it (a draft put aside, a message not kept yet). `waiting` is asked before
 * every reload, so there is nothing to release: it holds while it says so.
 */
export function holdPageReloadWhile(waiting: () => boolean): void {
  unsavedWork.add(waiting);
}

/** The fields the person typed into since the page loaded. */
const typedInto = new Set<Element>();
const NOT_TYPED =
  /^(?:button|checkbox|color|file|hidden|image|radio|range|reset|submit)$/u;

function rememberTyping(event: Event): void {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target instanceof HTMLInputElement && NOT_TYPED.test(target.type)) return;
  typedInto.add(target);
}

function typedTextWaiting(): boolean {
  for (const element of typedInto) {
    if (!element.isConnected) {
      typedInto.delete(element);
      continue;
    }
    const text =
      element instanceof HTMLInputElement ||
      element instanceof HTMLTextAreaElement
        ? element.value
        : element.textContent;
    if (text?.trim()) return true;
  }
  return false;
}

/** The videos of the lessons that are open (the mini player counts). */
function openLessonVideos(): HTMLVideoElement[] {
  return [
    ...document.querySelectorAll<HTMLVideoElement>(`${LESSON_PLAYERS} video`),
  ].filter((video) => Boolean(video.currentSrc));
}

/** A lesson that is open, playing or paused. */
function lessonOpen(): boolean {
  return openLessonVideos().length > 0;
}

/**
 * A lesson opened and not played yet: one reached by a link to a comment
 * stays paused on purpose, and one still loading is being waited for. A
 * reload there is a reload of the page just opened.
 */
function lessonNotPlayedYet(): boolean {
  return openLessonVideos().some(
    // Not the second element, which holds the next lesson in readiness.
    (video) =>
      !video.hasAttribute("data-player-standby") && video.played.length === 0,
  );
}

/** Anything heard playing: a muted loop (the home page's hero) is decoration. */
function somethingHeard(): boolean {
  return [...document.querySelectorAll<HTMLMediaElement>("video, audio")].some(
    (media) => !media.paused && !media.ended && !media.muted,
  );
}

/** Paused this long, a lesson is one the learner will come back to. */
const LEFT_AFTER_MS = 60_000;
/** When the lesson video last came to rest; 0 while it plays. */
let stillSince = 0;
/** The tab was out of sight with the lesson at rest, and it has not played since. */
let leftWhileStill = false;

function followLesson(event: Event): void {
  const video = event.target;
  if (!(video instanceof HTMLVideoElement)) return;
  if (!video.closest(LESSON_PLAYERS)) return;
  if (event.type === "playing") {
    stillSince = 0;
    leftWhileStill = false;
    return;
  }
  stillSince = Date.now();
  // A phone pauses the video only after the screen has gone.
  if (document.visibilityState === "hidden") leftWhileStill = true;
}

function followTab(): void {
  if (document.visibilityState === "hidden" && !lessonVideoPlaying()) {
    leftWhileStill = true;
  }
}

/**
 * A paused lesson the learner left and is coming back to: it goes on where it
 * is. One played and paused this moment, on a tab still in sight, is still
 * reloaded into a new build, so that the screen asking for a missing file
 * works.
 */
function lessonLeftPaused(): boolean {
  if (!lessonOpen()) return false;
  return (
    leftWhileStill ||
    (stillSince > 0 && Date.now() - stillSince >= LEFT_AFTER_MS)
  );
}

export interface ReloadRequest {
  /**
   * Asked by a class stream or recording whose own player files a release
   * took: there is nothing of it on screen to cut off, and only a reload
   * brings it back.
   */
  ownPartMissing?: boolean;
}

/** Whether the page can be reloaded by itself without anyone losing anything. */
export function isPageReloadSafe({
  ownPartMissing = false,
}: ReloadRequest = {}): boolean {
  return (
    // A live class on the call, or its recording.
    (ownPartMissing || !document.querySelector("[data-live-class]")) &&
    [...holds.values()].every((givesWay) => ownPartMissing && givesWay()) &&
    ![...unsavedWork].some((waiting) => waiting()) &&
    !hasActiveLessonVideoUpload() &&
    !lessonVideoPlaying() &&
    !lessonNotPlayedYet() &&
    !lessonLeftPaused() &&
    !somethingHeard() &&
    !typedTextWaiting()
  );
}

/** Sent right before the page is loaded again for a newer build. */
export const RELEASE_RELOAD_EVENT = "veolms:release-reload";

let buildWaiting = false;

/** A newer build is out; it is taken at the next harmless change of page. */
export function noteNewBuild(): void {
  buildWaiting = true;
}

/**
 * Called when the page changes: loads the build that was waiting, unless a
 * lesson is open (in its mini player, say) or something would be lost.
 */
export function takeWaitingBuild(): void {
  // Its player, not its video: a lesson still loading is minimized with no
  // video yet (and a YouTube lesson has none).
  if (buildWaiting && !document.querySelector(LESSON_PLAYERS)) {
    reloadOnceForNewBuild();
  }
}

/**
 * Reloads the page unless the browser is offline, something would be lost by
 * it, or it was already reloaded for this a moment ago.
 */
export function reloadOnceForNewBuild(request?: ReloadRequest): void {
  if (typeof window === "undefined") return;
  if (isOffline()) {
    reloadIfHarmless(request);
    return;
  }
  // Asked every time: the browser can say online with no internet behind it,
  // and files fail at once when the internet goes, just after something still
  // answered. A reload would then trade the app for the browser's own error
  // page.
  void testConnection().then(() => {
    if (isOffline() || answeredLately()) reloadIfHarmless(request);
  });
}

function reloadIfHarmless(request?: ReloadRequest): void {
  // The upload tray says a new version is ready instead.
  if (hasActiveLessonVideoUpload()) noteNewBuildWaiting();
  // Offline, a file fails for want of a connection, and a reload can lose the
  // app: the build waits for a change of page once back online.
  if (isOffline() || !isPageReloadSafe(request)) {
    noteNewBuild();
    return;
  }
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_MARK_KEY) ?? 0);
    if (Date.now() - last < RELOAD_WINDOW_MS) return;
    window.sessionStorage.setItem(RELOAD_MARK_KEY, String(Date.now()));
  } catch {
    // Without session storage the attempt cannot be remembered, and an
    // unremembered reload could loop. Leave the error screen up instead.
    return;
  }
  // A service worker that opens pages from the device (an extension's, as
  // cloud's offline-sw.js) must ask the network for the reload.
  navigator.serviceWorker?.controller?.postMessage({
    type: "veolms:build-gone",
  });
  window.dispatchEvent(new Event(RELEASE_RELOAD_EVENT));
  window.location.reload();
}

/** Vite reports a failed preload of a lazy chunk with this event. */
export function installChunkReloadHandler(): () => void {
  const onPreloadError = () => {
    // Most of these are files fetched ahead of need: never cut off a lesson,
    // a live class or its recording for one. A screen really opened still
    // fails into the error screen. The new build is remembered all the same:
    // most releases are first noticed while a lesson plays.
    if (lessonVideoPlaying() || document.querySelector("[data-live-class]")) {
      noteNewBuild();
      return;
    }
    reloadOnceForNewBuild();
  };
  window.addEventListener("vite:preloadError", onPreloadError);
  document.addEventListener("input", rememberTyping, true);
  // Media events do not bubble; they reach a capturing listener.
  const rest = ["playing", "pause", "loadstart"] as const;
  for (const name of rest) document.addEventListener(name, followLesson, true);
  document.addEventListener("visibilitychange", followTab);
  return () => {
    window.removeEventListener("vite:preloadError", onPreloadError);
    document.removeEventListener("input", rememberTyping, true);
    for (const name of rest) {
      document.removeEventListener(name, followLesson, true);
    }
    document.removeEventListener("visibilitychange", followTab);
  };
}
