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
import { LESSON_PLAYERS, lessonVideoPlaying } from "./lesson-playing";

const RELOAD_MARK_KEY = "veolms-chunk-reload-at";
const RELOAD_WINDOW_MS = 60_000;

const CHUNK_ERROR_PATTERN =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/iu;

export function isChunkLoadError(error: unknown): boolean {
  return error instanceof Error && CHUNK_ERROR_PATTERN.test(error.message);
}

const holds = new Set<symbol>();

/**
 * Keeps the page from being reloaded by itself until the returned function
 * is called: for what a reload would cut off and the page cannot tell from
 * its document (a meeting, a recording, a quiz being answered, files or
 * changes not yet saved).
 */
export function holdPageReload(): () => void {
  const hold = Symbol();
  holds.add(hold);
  return () => {
    holds.delete(hold);
  };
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

/** A lesson that is open, playing or paused, or anything heard playing. */
function mediaOpen(): boolean {
  for (const media of document.querySelectorAll<HTMLMediaElement>(
    "video, audio",
  )) {
    if (media.currentSrc && media.closest(LESSON_PLAYERS)) return true;
    // A muted loop (the home page's hero) is decoration.
    if (!media.paused && !media.ended && !media.muted) return true;
  }
  return false;
}

/** Whether the page can be reloaded by itself without anyone losing anything. */
export function isPageReloadSafe(): boolean {
  return (
    // A live class on the call, or its recording.
    !document.querySelector("[data-live-class]") &&
    holds.size === 0 &&
    !hasActiveLessonVideoUpload() &&
    !mediaOpen() &&
    !typedTextWaiting()
  );
}

let buildWaiting = false;

/** A newer build is out; it is taken at the next harmless change of page. */
export function noteNewBuild(): void {
  buildWaiting = true;
}

/** Called when the page changes: loads the build that was waiting, if safe. */
export function takeWaitingBuild(): void {
  if (buildWaiting) reloadOnceForNewBuild();
}

/**
 * Reloads the page unless something would be lost by it, or it was already
 * reloaded for this a moment ago.
 */
export function reloadOnceForNewBuild(): boolean {
  if (typeof window === "undefined") return false;
  // The upload tray says a new version is ready instead.
  if (hasActiveLessonVideoUpload()) noteNewBuildWaiting();
  if (!isPageReloadSafe()) {
    noteNewBuild();
    return false;
  }
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_MARK_KEY) ?? 0);
    if (Date.now() - last < RELOAD_WINDOW_MS) return false;
    window.sessionStorage.setItem(RELOAD_MARK_KEY, String(Date.now()));
  } catch {
    // Without session storage the attempt cannot be remembered, and an
    // unremembered reload could loop. Leave the error screen up instead.
    return false;
  }
  // A service worker that opens pages from the device (an extension's, as
  // cloud's offline-sw.js) must ask the network for the reload.
  navigator.serviceWorker?.controller?.postMessage({
    type: "veolms:build-gone",
  });
  window.location.reload();
  return true;
}

/** Vite reports a failed preload of a lazy chunk with this event. */
export function installChunkReloadHandler(): () => void {
  const onPreloadError = (event: Event) => {
    // Most of these are files fetched ahead of need: never cut off a lesson,
    // a live class or its recording for one. A screen really opened still
    // fails into the error screen.
    if (lessonVideoPlaying()) return;
    if (document.querySelector("[data-live-class]")) return;
    if (reloadOnceForNewBuild()) event.preventDefault();
  };
  window.addEventListener("vite:preloadError", onPreloadError);
  document.addEventListener("input", rememberTyping, true);
  return () => {
    window.removeEventListener("vite:preloadError", onPreloadError);
    document.removeEventListener("input", rememberTyping, true);
  };
}
