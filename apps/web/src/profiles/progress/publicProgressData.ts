import type {
  LearningHistoryDay,
  PublicLearningGraphResponse,
} from "@veolms/contracts";
import { PUBLIC_LEARNING_GRAPH_WEEKS } from "@veolms/contracts";

import { addDays, daysBetween, weekStart } from "../../progress/progressDates";

/** The milestones the public streak card looks forward to. */
export const PUBLIC_PROGRESS_MILESTONES = [50, 100, 365] as const;

export type PublicProgressMilestone =
  (typeof PUBLIC_PROGRESS_MILESTONES)[number];

/** The weekly activity bar has seven days. */
export const PUBLIC_PROGRESS_WEEK_DAYS = 7;

/**
 * The part of a day the public showcase draws: its square and the figures
 * that come from it. The public answer leaves out the courses.
 */
export type PublicProgressDay = Pick<
  LearningHistoryDay,
  "date" | "seconds" | "completions" | "goalMinutes" | "qualified"
>;

/** The first day of the graph: the Monday 52 weeks before this week. */
export function publicProgressGraphStart(today: string) {
  return addDays(weekStart(today), -(PUBLIC_LEARNING_GRAPH_WEEKS - 1) * 7);
}

export interface PublicProgressMetrics {
  dayByDate: ReadonlyMap<string, PublicProgressDay>;
  /** The run ending today, or yesterday while today is still in progress. */
  currentStreak: number;
  longestStreak: number;
  bestDay: PublicProgressDay | null;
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
  days: readonly PublicProgressDay[];
  today: string;
  graphStart: string;
}): PublicProgressMetrics {
  const dayByDate = new Map<string, PublicProgressDay>();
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
  let bestDay: PublicProgressDay | null = null;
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
  day: PublicProgressDay | undefined,
  fallbackGoalMinutes: number,
): PublicActivityLevel {
  if (!day) return "none";
  // A finished lesson with no watch time (a quiz, say) is still learning.
  if (day.seconds <= 0) return day.completions > 0 ? "low" : "none";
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

/** Everything the public showcase draws, filled from the member's answer. */
export interface PublicProgressShowcase extends PublicProgressMetrics {
  today: string;
  goalMinutes: number;
}

/**
 * The public answer, as the showcase reads it.
 *
 * The streaks are the member's all-time ones, kept by the API beyond the
 * twelve months the graph shows; the rest of the figures come from the days
 * themselves. The graph is aligned so today's week is the last column.
 */
export function publicProgressShowcase(
  graph: PublicLearningGraphResponse,
): PublicProgressShowcase {
  const graphStart = publicProgressGraphStart(graph.today);
  const metrics = publicProgressMetrics({
    days: graph.days,
    today: graph.today,
    graphStart,
  });
  const currentStreak = graph.currentStreakDays;
  const nextMilestone =
    PUBLIC_PROGRESS_MILESTONES.find((milestone) => milestone > currentStreak) ??
    null;
  return {
    ...metrics,
    today: graph.today,
    goalMinutes: graph.goalMinutes,
    currentStreak,
    longestStreak: graph.bestStreakDays,
    nextMilestone,
    daysToNextMilestone: nextMilestone ? nextMilestone - currentStreak : 0,
  };
}
