/**
 * The API refusing a new token for a lesson that is open: the learner's
 * access ended while it played. The players on the page are told, so the
 * lesson says so instead of asking the CDN again and again behind a loader.
 *
 * Light on purpose: it loads with the root shell.
 */
export interface RefusedLesson {
  courseSlug: string;
  lessonNumber: number;
}

type RefusedListener = (lesson: RefusedLesson) => void;
const listeners = new Set<RefusedListener>();

/** The code of an answer to a token request that had none of the API's own. */
export const PLAYBACK_TOKEN_FAILED = "PLAYBACK_TOKEN_FAILED";

/**
 * Whether a failed renewal is the API saying no. A slow or missing line, a
 * server in trouble, and a 403 without the API's code (a network's own
 * sign-in page, a firewall) are not: those pass.
 */
export function isPlaybackAccessRefusal(error: unknown): boolean {
  const { status, code } = (error ?? {}) as {
    status?: unknown;
    code?: unknown;
  };
  return (
    (status === 401 || status === 403) &&
    typeof code === "string" &&
    code !== PLAYBACK_TOKEN_FAILED
  );
}

export function tellPlaybackAccessRefused(lesson: RefusedLesson): void {
  for (const listener of [...listeners]) listener(lesson);
}

/** Returns the unsubscribe function. */
export function onPlaybackAccessRefused(listener: RefusedListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
