/**
 * Work a page does ahead of need (another page's code, a dialog, data for
 * where the visitor may go next) once the browser is idle, but never while a
 * lesson's video is still waiting for its first frame.
 *
 * "Idle" came with a timeout of 2–6 s, so on a slow connection these
 * warm-ups ran while the learner looked at a black player: on a lesson at
 * 3 Mbps, 0.9 MB of Settings, Discussions, the course catalogue, the guest
 * home page and the login dialog downloaded alongside the video's first
 * segment, about 2.4 s of it (3.9 s at 1.5 Mbps; measured 12 Nov 2026).
 */

/** The longest a warm-up waits for a video to start. */
const VIDEO_START_WAIT_CAP_MS = 30_000;

let videoStart: Promise<void> | null = null;

/** A media segment (not an init segment): the first one ends the wait. */
const MEDIA_SEGMENT = /\.(?:m4s|ts|mp4)(?:[?#]|$)/u;
const INIT_SEGMENT = /init[^/]*\.(?:m4s|mp4)(?:[?#]|$)/u;

/**
 * Says a lesson's video is being started (its preload has begun): warm-ups
 * wait until its first media segment has arrived or some video can play (or
 * failed), or for at most 30 s.
 *
 * Not only until a video can play: a lesson that does not play by itself
 * only preloads until the learner presses Play, and no video plays until
 * then. Holding the page's warm-ups that long left a lesson page bought a
 * moment before without its curriculum list (the buying journey's
 * "closing the payment window" test). The first segment is what the
 * warm-ups were competing with.
 */
export function noteVideoStartPending(): void {
  if (videoStart || typeof document === "undefined") return;
  videoStart = new Promise<void>((resolve) => {
    let observer: PerformanceObserver | null = null;
    const done = () => {
      for (const type of EVENTS) document.removeEventListener(type, done, true);
      window.clearTimeout(cap);
      observer?.disconnect();
      videoStart = null;
      resolve();
    };
    // Media events do not bubble, but a capturing listener on the document
    // sees them for every video on the page.
    const EVENTS = ["canplay", "playing", "error"] as const;
    for (const type of EVENTS) document.addEventListener(type, done, true);
    const cap = window.setTimeout(done, VIDEO_START_WAIT_CAP_MS);
    if (typeof PerformanceObserver === "function") {
      try {
        observer = new PerformanceObserver((list) => {
          const arrived = list
            .getEntries()
            .some(
              (entry) =>
                MEDIA_SEGMENT.test(entry.name) &&
                !INIT_SEGMENT.test(entry.name),
            );
          if (arrived) done();
        });
        observer.observe({ type: "resource" });
      } catch {
        observer = null;
      }
    }
  });
}

/**
 * Whether the visitor's connection is one where work ahead of need should
 * wait for the visitor: they asked the browser to save data, or the browser
 * reports a 2G or 3G link. On such a link the warm-ups (about 570 KB within
 * the first 8 s) took bandwidth from the page being opened. Browsers that
 * do not report a connection (Safari, Firefox) count as fast.
 */
export function isSlowOrMeteredConnection(): boolean {
  if (typeof navigator === "undefined") return false;
  const connection = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  if (!connection) return false;
  return (
    connection.saveData === true ||
    connection.effectiveType === "slow-2g" ||
    connection.effectiveType === "2g" ||
    connection.effectiveType === "3g"
  );
}

/** Nothing touched for this long: the visitor is looking, not doing. */
const UNTOUCHED_MS = 800;
/** Warm-ups that become idle this close together are run together. */
const TOGETHER_MS = 300;
/** Never put off longer than this past when it could have run. */
const PUT_OFF_CAP_MS = 8_000;
const TOUCHES = [
  "pointerdown",
  "touchmove",
  "wheel",
  "scroll",
  "keydown",
] as const;

const ready = new Map<() => void, number>();
let touchedAt = -Infinity;
let readyTimer = 0;

function touched() {
  touchedAt = performance.now();
}

/**
 * What is warmed brings its stylesheets with it, and each one added has the
 * whole page styled again (20 to 55 ms on a laptop, a tenth of a second and
 * more on a budget phone, some ten of them). One by one in the first idle
 * moments, that fell on the visitor's first scroll. So they wait until the
 * page has loaded and nothing is being touched, and go together, their
 * stylesheets in as few passes as may be.
 */
function runReady() {
  readyTimer = 0;
  const now = performance.now();
  const quiet =
    document.readyState === "complete" && now - touchedAt >= UNTOUCHED_MS;
  const due = [...ready].filter(([, latest]) => quiet || now >= latest);
  for (const [warm] of due) ready.delete(warm);
  for (const [warm] of due) warm();
  if (ready.size > 0) {
    readyTimer = window.setTimeout(runReady, TOGETHER_MS);
    return;
  }
  for (const type of TOUCHES) {
    window.removeEventListener(type, touched, true);
  }
}

function runWhenUntouched(warm: () => void) {
  ready.set(warm, performance.now() + PUT_OFF_CAP_MS);
  if (readyTimer) return;
  for (const type of TOUCHES) {
    window.addEventListener(type, touched, { capture: true, passive: true });
  }
  readyTimer = window.setTimeout(runReady, TOGETHER_MS);
}

/**
 * Runs `warm` once the browser is idle (or after `timeoutMs`), no lesson
 * video is waiting to start and nothing is being touched (see
 * `runReady`). Returns a function that cancels it.
 *
 * Never runs on a slow or data-saving connection: there each page's code is
 * fetched when the visitor heads for it (pointer or focus on its link).
 */
export function scheduleWarmUp(
  warm: () => void,
  timeoutMs: number,
): () => void {
  if (isSlowOrMeteredConnection()) return () => {};
  let cancelled = false;
  let idleHandle = 0;
  let timerHandle = 0;
  const run = () => {
    if (!cancelled) warm();
  };
  const whenIdle = () => {
    if (cancelled) return;
    if (typeof window.requestIdleCallback === "function") {
      idleHandle = window.requestIdleCallback(() => runWhenUntouched(run), {
        timeout: timeoutMs,
      });
    } else {
      timerHandle = window.setTimeout(
        () => runWhenUntouched(run),
        Math.round(timeoutMs / 2),
      );
    }
  };
  if (videoStart) void videoStart.then(whenIdle);
  else whenIdle();
  return () => {
    cancelled = true;
    if (idleHandle) window.cancelIdleCallback?.(idleHandle);
    if (timerHandle) window.clearTimeout(timerHandle);
  };
}
