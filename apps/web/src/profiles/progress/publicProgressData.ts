import type { LearningHistoryDay } from "@veolms/contracts";

import { addDays, daysBetween, weekStart } from "../../progress/progressDates";

/** The milestones the public streak card looks forward to. */
export const PUBLIC_PROGRESS_MILESTONES = [50, 100, 365] as const;

export type PublicProgressMilestone =
  (typeof PUBLIC_PROGRESS_MILESTONES)[number];

/** The weekly activity bar has seven days. */
export const PUBLIC_PROGRESS_WEEK_DAYS = 7;

/** The public graph shows twelve months, ending with the current week. */
const PUBLIC_PROGRESS_GRAPH_WEEKS = 53;

/**
 * The history the public card asks for. The API allows at most 400 days, and
 * a learner can be a day ahead of or behind this device, so the range keeps a
 * day of room at either end.
 */
export function publicProgressHistoryRange(deviceDay: string) {
  return {
    from: addDays(deviceDay, -398),
    to: addDays(deviceDay, 1),
  };
}

/** The first day of the graph: the Monday 52 weeks before this week. */
export function publicProgressGraphStart(today: string) {
  return addDays(weekStart(today), -(PUBLIC_PROGRESS_GRAPH_WEEKS - 1) * 7);
}

export interface PublicProgressMetrics {
  dayByDate: ReadonlyMap<string, LearningHistoryDay>;
  /** The run ending today, or yesterday while today is still in progress. */
  currentStreak: number;
  longestStreak: number;
  bestDay: LearningHistoryDay | null;
  totalSeconds: number;
  qualifiedDays: number;
  weekDates: readonly string[];
  weekSeconds: number;
  weekGoals: number;
  nextMilestone: PublicProgressMilestone | null;
  daysToNextMilestone: number;
}

/**
 * Turns the history the API returned into what the public showcase shows.
 * Days without a record are absent from the answer and are read as days
 * without learning.
 */
export function publicProgressMetrics({
  days,
  today,
  graphStart,
}: {
  days: readonly LearningHistoryDay[];
  today: string;
  graphStart: string;
}): PublicProgressMetrics {
  const dayByDate = new Map<string, LearningHistoryDay>();
  for (const day of days) {
    if (day.date >= graphStart && day.date <= today) {
      dayByDate.set(day.date, day);
    }
  }

  let currentStreak = 0;
  let cursor = dayByDate.get(today)?.qualified ? today : addDays(today, -1);
  while (dayByDate.get(cursor)?.qualified) {
    currentStreak += 1;
    cursor = addDays(cursor, -1);
  }

  let longestStreak = 0;
  let run = 0;
  let totalSeconds = 0;
  let qualifiedDays = 0;
  let bestDay: LearningHistoryDay | null = null;
  for (const date of daysBetween(graphStart, today)) {
    const day = dayByDate.get(date);
    if (!day) {
      run = 0;
      continue;
    }
    totalSeconds += day.seconds;
    if (day.qualified) qualifiedDays += 1;
    run = day.qualified ? run + 1 : 0;
    longestStreak = Math.max(longestStreak, run);
    if (!bestDay || day.seconds >= bestDay.seconds) bestDay = day;
  }

  const startOfWeek = weekStart(today);
  const weekDates = daysBetween(
    startOfWeek,
    addDays(startOfWeek, PUBLIC_PROGRESS_WEEK_DAYS - 1),
  );
  let weekSeconds = 0;
  let weekGoals = 0;
  for (const date of weekDates) {
    const day = dayByDate.get(date);
    weekSeconds += day?.seconds ?? 0;
    if (day?.qualified) weekGoals += 1;
  }

  const nextMilestone =
    PUBLIC_PROGRESS_MILESTONES.find((milestone) => milestone > currentStreak) ??
    null;

  return {
    dayByDate,
    currentStreak,
    longestStreak,
    bestDay,
    totalSeconds,
    qualifiedDays,
    weekDates,
    weekSeconds,
    weekGoals,
    nextMilestone,
    daysToNextMilestone: nextMilestone ? nextMilestone - currentStreak : 0,
  };
}

export type PublicActivityLevel =
  "none" | "low" | "medium" | "high" | "complete" | "over";

/** How a day's time sits against the goal it was judged by. */
export function publicActivityLevel(
  day: LearningHistoryDay | undefined,
  fallbackGoalMinutes: number,
): PublicActivityLevel {
  if (!day || day.seconds <= 0) return "none";
  const goalSeconds = (day.goalMinutes || fallbackGoalMinutes) * 60;
  const share = day.seconds / goalSeconds;
  if (share > 1) return "over";
  if (share >= 1) return "complete";
  if (share >= 0.75) return "high";
  if (share >= 0.5) return "medium";
  return "low";
}

/** The graph as columns of seven days, Monday first; future days are null. */
export function publicProgressWeeks(graphStart: string, today: string) {
  const weeks: Array<Array<string | null>> = [];
  let date = graphStart;
  while (date <= today) {
    const week: Array<string | null> = [];
    for (let index = 0; index < 7; index += 1) {
      week.push(date <= today ? date : null);
      date = addDays(date, 1);
    }
    weeks.push(week);
  }
  return weeks;
}
