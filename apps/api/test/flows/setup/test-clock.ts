/**
 * A clock the flow tests move themselves. The API reads the current instant
 * from an injected `Clock` (see `apps/api/src/lib/clock.ts`), so a test can
 * put a learner's local day on any date without touching the machine's
 * clock, the database's `now()`, or `Date` anywhere else.
 *
 * Only the learning modules read this clock. Sign-in codes, sessions and
 * rate limits keep using the real time they run in, so moving this clock
 * never expires a session or a sign-in code.
 */
export interface TestClock {
  now(): Date;
  /** Puts the clock at an instant (a `Date`, ISO string, or epoch millis). */
  set(instant: Date | string | number): void;
  /** Moves the clock forward by a number of seconds. */
  advance(seconds: number): void;
  /** Moves the clock forward by a number of whole days. */
  advanceDays(days: number): void;
}

export function createTestClock(
  start: Date | string | number = new Date(),
): TestClock {
  let current = new Date(start);
  return {
    now: () => new Date(current),
    set(instant) {
      current = new Date(instant);
    },
    advance(seconds) {
      current = new Date(current.getTime() + seconds * 1000);
    },
    advanceDays(days) {
      current = new Date(current.getTime() + days * 24 * 60 * 60 * 1000);
    },
  };
}
