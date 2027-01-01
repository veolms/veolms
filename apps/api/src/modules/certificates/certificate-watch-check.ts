import type { CourseWatchEvidence } from "../learning-progress/index.ts";

/**
 * Progress is what the page reports, so a certificate asks one thing more:
 * that the learner could have watched the videos of the lessons they
 * finished. It stops a course being "finished" by one request; it does not
 * measure learning, and errs on the learner's side.
 *
 * - Time: from the first the server saw of them in the course, a quarter of
 *   the finished videos' length must have passed (the player's fastest speed
 *   is 3x), and never more than a day, so skipping through is only a wait.
 * - Watching: the server handed out the video of half of those lessons, or
 *   credited playing time for a tenth of their length (a lesson downloaded
 *   and watched offline is reported later, and is credited then).
 *
 * A course whose finished lessons have no video asks neither.
 */
export const MAX_PLAUSIBLE_WATCH_SPEED = 4;
export const MAX_REQUIRED_SECONDS = 24 * 60 * 60;
export const MIN_OPENED_SHARE = 0.5;
export const MIN_CREDITED_SHARE = 0.1;

export type CertificateWatchHold =
  /** Too little time has passed; it opens by itself at `readyAt`. */
  | { reason: "too_soon"; readyAt: Date }
  /** Finished lessons whose videos the server never saw opened. */
  | { reason: "not_watched"; readyAt: null };

/** Why the certificate waits, or null when the watching is plausible. */
export function certificateWatchHold(
  evidence: CourseWatchEvidence,
  now: Date,
): CertificateWatchHold | null {
  if (evidence.finishedVideoLessons === 0) return null;

  const opened =
    evidence.openedVideoLessons >=
    evidence.finishedVideoLessons * MIN_OPENED_SHARE;
  const credited =
    evidence.creditedSeconds >=
    evidence.finishedVideoSeconds * MIN_CREDITED_SHARE;
  if (!opened && !credited) return { reason: "not_watched", readyAt: null };

  const requiredSeconds = Math.min(
    evidence.finishedVideoSeconds / MAX_PLAUSIBLE_WATCH_SPEED,
    MAX_REQUIRED_SECONDS,
  );
  const readyAt = new Date(
    (evidence.firstSeenAt ?? now).getTime() + requiredSeconds * 1000,
  );
  return readyAt > now ? { reason: "too_soon", readyAt } : null;
}
