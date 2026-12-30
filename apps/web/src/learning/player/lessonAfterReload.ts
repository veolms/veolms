/**
 * A page that reloads itself (a release took one of its files, its app did
 * not start) brings a lesson that was playing back playing. Its place is kept
 * already (`writeResumePosition`); here only which lesson it was, for a short
 * time, read once by the next lesson page. A lesson that was paused leaves no
 * note and comes back paused.
 *
 * The browser tells the two kinds of reload apart: `location.reload()` is
 * announced by a `navigate` event, the learner's own reload is not. Without
 * the Navigation API (Safari before 26.2) the lesson comes back paused.
 */
const STORAGE_KEY = "veolms-lesson-playing-at-reload";
/** Long enough for a start that hangs and is reloaded by the boot watchdog. */
const NOTE_LIFETIME_MS = 60_000;
/**
 * A lost file can replace the whole page, player included, with the error
 * screen, which reloads at once. Later than this, it is a press on Reload.
 */
const JUST_REMOVED_MS = 1_000;

let readPlayingLesson: (() => string | null) | null = null;
let removed: { lessonId: string | null; at: number } | null = null;
let listening = false;
/** The lesson to note if the page is really left by its own reload. */
let playingAtReload: string | null = null;
let ownLeaveAhead = false;

/**
 * Each try to leave is announced once: first the one of the page's own
 * reload. Another one means that reload was cancelled in a leave warning.
 */
function onLeaveAnnounced(): void {
  if (ownLeaveAhead) ownLeaveAhead = false;
  else playingAtReload = null;
}

/** Only now is the page going, however long the reload took to get here. */
function writeNote(): void {
  if (!playingAtReload) return;
  try {
    window.sessionStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ lessonId: playingAtReload, at: Date.now() }),
    );
  } catch {
    // Without session storage the lesson comes back paused.
  }
}

function noteBeforeReload(event: NavigateEvent): void {
  if (event.navigationType !== "reload") return;
  // Elsewhere the lesson is in the mini player, which keeps itself.
  if (!window.location.pathname.startsWith("/learn/")) return;
  playingAtReload = readPlayingLesson
    ? readPlayingLesson()
    : removed && Date.now() - removed.at < JUST_REMOVED_MS
      ? removed.lessonId
      : null;
  ownLeaveAhead = true;
  window.addEventListener("beforeunload", onLeaveAnnounced);
  window.addEventListener("pagehide", writeNote);
}

/**
 * `read` gives the id of the lesson playing now, or null. Call the returned
 * function while the player can still answer (a layout effect's cleanup).
 */
export function followLessonForReload(read: () => string | null): () => void {
  if (!listening) {
    listening = true;
    (window.navigation as Navigation | undefined)?.addEventListener(
      "navigate",
      noteBeforeReload,
    );
  }
  readPlayingLesson = read;
  return () => {
    removed = { lessonId: read(), at: Date.now() };
    if (readPlayingLesson === read) readPlayingLesson = null;
  };
}

/** The lesson that was playing when the page reloaded itself. Read once. */
export function takeLessonPlayingAtReload(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const value = window.sessionStorage.getItem(STORAGE_KEY);
    if (!value) return null;
    window.sessionStorage.removeItem(STORAGE_KEY);
    const note = JSON.parse(value) as { lessonId?: unknown; at?: unknown };
    return typeof note.lessonId === "string" &&
      typeof note.at === "number" &&
      Date.now() - note.at < NOTE_LIFETIME_MS
      ? note.lessonId
      : null;
  } catch {
    return null;
  }
}
