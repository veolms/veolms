/** When a message that failed is tried again. */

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
