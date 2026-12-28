/** When a message that failed is tried again, and a failing webhook rests. */

const MINUTE = 60;
const HOUR = 60 * MINUTE;

/** After the first failed try, the second, and so on. */
const RETRY_SECONDS = [
  MINUTE,
  5 * MINUTE,
  30 * MINUTE,
  2 * HOUR,
  6 * HOUR,
  12 * HOUR,
  24 * HOUR,
];

/**
 * Seconds until the next try, or null when there was the last one. Up to
 * 10% longer at random, so messages that failed together do not come back
 * together. A receiver that asked for longer gets it.
 */
export function secondsUntilRetry(
  failedTries: number,
  retryAfterSeconds = 0,
  random = Math.random(),
): number | null {
  const seconds = RETRY_SECONDS[failedTries - 1];
  if (seconds === undefined) return null;
  return Math.round(Math.max(seconds * (1 + random * 0.1), retryAfterSeconds));
}

/** Failures in a row after which a webhook rests. */
export const REST_AFTER_FAILURES = 5;

const REST_SECONDS = [MINUTE, 2 * MINUTE, 5 * MINUTE, 15 * MINUTE, 30 * MINUTE];

/** The rest after `step` (0: it was not resting): a longer one each time. */
export function nextRest(
  step: number,
  retryAfterSeconds = 0,
): { step: number; seconds: number } {
  const next = Math.min(step + 1, REST_SECONDS.length);
  return {
    step: next,
    seconds: Math.max(REST_SECONDS[next - 1]!, retryAfterSeconds),
  };
}

/** Held after 5 days without a success, and never on a handful of tries. */
export function hasFailedTooLong(
  failingSince: Date,
  failuresInARow: number,
  now = new Date(),
): boolean {
  return (
    failuresInARow >= 10 &&
    now.getTime() - failingSince.getTime() >= 5 * 24 * HOUR * 1000
  );
}
