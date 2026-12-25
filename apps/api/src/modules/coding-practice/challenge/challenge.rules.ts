/**
 * The challenge's rules, with no I/O. Dates are "YYYY-MM-DD" strings, so the
 * arithmetic on them never meets a clock change.
 */

/** The date in a time zone; UTC when the zone is unknown. */
export function localDate(at: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(at);
  } catch {
    return at.toISOString().slice(0, 10);
  }
}

const DAY_MS = 86_400_000;

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}

/** The moment a date begins in the time zone. */
export function dayStart(date: string, timeZone: string): Date {
  // No zone is further than 15 hours from UTC. Halving finds the minute, and
  // is right where clocks change at midnight.
  const minute = 60_000;
  let before = Date.parse(date) / minute - 15 * 60;
  let after = Date.parse(date) / minute + 15 * 60;
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2);
    if (localDate(new Date(middle * minute), timeZone) < date) before = middle;
    else after = middle;
  }
  return new Date(after * minute);
}

/** The Monday of the date's week. */
export function weekStart(date: string): string {
  return addDays(date, -((new Date(date).getUTCDay() + 6) % 7));
}

/** 0 before the phase starts; stays on its last day afterwards. */
export function challengeDayNumber(
  phase: { startedOn: string; fromDay: number; toDay: number },
  today: string,
): number {
  const since = (Date.parse(today) - Date.parse(phase.startedOn)) / DAY_MS;
  return since < 0 ? 0 : Math.min(phase.toDay, phase.fromDay + since);
}

export function challengeDayDate(
  phase: { startedOn: string; fromDay: number },
  day: number,
): string {
  return addDays(phase.startedOn, day - phase.fromDay);
}

export function phaseUnlock(input: {
  earlierComplete: boolean;
  foundInEarlier: number;
  minPatternsFound: number;
}): { canStart: boolean; missing: ("complete" | "patterns")[] } {
  const missing: ("complete" | "patterns")[] = [];
  if (!input.earlierComplete) missing.push("complete");
  if (input.foundInEarlier < input.minPatternsFound) missing.push("patterns");
  return { canStart: missing.length === 0, missing };
}

/** `items` are one phase's. Pattern checks are not needed; Part 2s are. */
export function phaseComplete(
  items: { assignmentId: string; isCheck: boolean }[],
  counted: ReadonlySet<string>,
): boolean {
  return items.every((item) => item.isCheck || counted.has(item.assignmentId));
}

/** The smallest number of passed labs that meets the share. */
export function prerequisiteNeeded(total: number, percent: number): number {
  return Math.ceil((total * percent) / 100);
}

/** Nothing to pass is a mistake in the course, so it counts as not passed. */
export function prerequisiteMet(
  passed: number,
  total: number,
  minPassedPercent: number,
): boolean {
  return total > 0 && passed >= prerequisiteNeeded(total, minPassedPercent);
}

export interface ChallengeSection {
  phaseKey: string;
  /** Null: the last days, after every part, or a phase without parts. */
  partKey: string | null;
  fromDay: number;
  toDay: number;
}

/**
 * Which days belong together. A part owns every problem from its first day
 * until the next part starts, review days too; the last part ends with its own
 * last problem. The list, the climb and the counts all use these ranges.
 */
export function sectionsOf(def: {
  phases: { key: string; fromDay: number; toDay: number }[];
  items: { day: number; partKey?: string }[];
}): ChallengeSection[] {
  return def.phases.flatMap(({ key: phaseKey, fromDay, toDay }) => {
    const spans = new Map<string, { first: number; last: number }>();
    for (const { day, partKey } of def.items) {
      if (partKey === undefined || day < fromDay || day > toDay) continue;
      const span = spans.get(partKey);
      spans.set(partKey, {
        first: Math.min(day, span?.first ?? day),
        last: Math.max(day, span?.last ?? day),
      });
    }
    const parts = [...spans].sort(([, a], [, b]) => a.first - b.first);
    const sections: ChallengeSection[] = parts.map(([partKey, span], i) => ({
      phaseKey,
      partKey,
      fromDay: i === 0 ? fromDay : span.first,
      toDay: (parts[i + 1]?.[1].first ?? span.last + 1) - 1,
    }));
    const next = (sections.at(-1)?.toDay ?? fromDay - 1) + 1;
    if (next <= toDay)
      sections.push({ phaseKey, partKey: null, fromDay: next, toDay });
    return sections;
  });
}

export interface QuickCheckCandidate {
  groupKey: string;
  assignmentId: string;
  /** In an earlier check of this learner. */
  drawn: boolean;
  passed: boolean;
}

/**
 * One question for each group, or null when a group has none. `pick(n)` gives
 * a number below n.
 */
export function drawQuickCheck(
  groupKeys: readonly string[],
  pool: readonly QuickCheckCandidate[],
  pick: (n: number) => number,
): { groupKey: string; assignmentId: string }[] | null {
  const drawn = groupKeys.flatMap((groupKey) => {
    const own = pool.filter((row) => row.groupKey === groupKey);
    const fresh = own.filter((row) => !row.drawn);
    const from = fresh.length > 0 ? fresh : own;
    const open = from.filter((row) => !row.passed);
    const choice = open.length > 0 ? open : from;
    if (choice.length === 0) return [];
    return [
      { groupKey, assignmentId: choice[pick(choice.length)]!.assignmentId },
    ];
  });
  return drawn.length === groupKeys.length ? drawn : null;
}

export function patternProgress(
  finds: { rightKey: string }[],
  keys: string[],
  solvesToFind: number,
): Map<string, { finds: number; found: boolean }> {
  return new Map(
    keys.map((key) => {
      const count = finds.filter((find) => find.rightKey === key).length;
      return [key, { finds: count, found: count >= solvesToFind }];
    }),
  );
}

/** The days where everything but the Part 2s has a server-confirmed pass. */
export function daysDone(
  items: {
    assignmentId: string;
    day: number;
    partOneAssignmentId: string | null;
  }[],
  serverPassed: ReadonlySet<string>,
): Set<number> {
  const needed = items.filter((item) => item.partOneAssignmentId === null);
  const done = new Set(needed.map((item) => item.day));
  for (const item of needed) {
    if (!serverPassed.has(item.assignmentId)) done.delete(item.day);
  }
  return done;
}

export function withinMock(receivedAt: Date, endsAt: Date): boolean {
  return receivedAt <= endsAt;
}

/**
 * Which items of a challenge a learner may open. `passed` holds the gate
 * passes; `unavailable` items never block and are never waited for.
 */
export function openStates(
  items: {
    assignmentId: string;
    phaseKey: string;
    isCheck: boolean;
    day: number | null;
    position: number;
    partOneAssignmentId: string | null;
  }[],
  {
    passed,
    unavailable,
    startedPhases,
  }: {
    passed: ReadonlySet<string>;
    unavailable: ReadonlySet<string>;
    startedPhases: ReadonlySet<string>;
  },
): Map<
  string,
  { open: boolean; waitingFor: string | null; phaseLocked: boolean }
> {
  const plan = items.toSorted(
    (a, b) =>
      (a.day ?? Infinity) - (b.day ?? Infinity) || a.position - b.position,
  );
  const blocks = (id: string) => !passed.has(id) && !unavailable.has(id);
  const listed = new Set(items.map((item) => item.assignmentId));
  return new Map(
    plan.map((item, index) => {
      const done = passed.has(item.assignmentId);
      const phaseLocked = !done && !startedPhases.has(item.phaseKey);
      let waitingFor: string | null = null;
      if (!done && !phaseLocked) {
        const partOne = item.partOneAssignmentId;
        if (partOne !== null && passed.has(partOne)) {
          waitingFor = null;
        } else if (
          partOne !== null &&
          listed.has(partOne) &&
          !unavailable.has(partOne)
        ) {
          waitingFor = partOne;
        } else {
          // Also a Part 2 whose Part 1 cannot be opened: it waits its turn.
          // A check waits for its whole phase; others for what comes before.
          const first = (item.isCheck ? plan : plan.slice(0, index)).find(
            (other) =>
              other.phaseKey === item.phaseKey &&
              !other.isCheck &&
              (item.isCheck || other.partOneAssignmentId === null) &&
              blocks(other.assignmentId),
          );
          waitingFor = first?.assignmentId ?? null;
        }
      }
      const open = !phaseLocked && waitingFor === null;
      return [item.assignmentId, { open, waitingFor, phaseLocked }];
    }),
  );
}
