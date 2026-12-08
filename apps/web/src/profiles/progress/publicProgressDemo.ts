import type { LearningHistoryDay } from "@veolms/contracts";

import {
  addDays,
  daysBetween,
  deviceToday,
  weekStart,
} from "../../progress/progressDates";
import {
  publicProgressGraphStart,
  publicProgressMetrics,
} from "./publicProgressData";

/**
 * What the showcase draws until the public history is connected. The shape
 * is the one the API returns, so the only change later is where it is
 * filled from.
 */
export interface PublicProgressShowcase {
  today: string;
  goalMinutes: number;
  currentStreak: number;
  longestStreak: number;
  bestDay: LearningHistoryDay | null;
  totalSeconds: number;
  qualifiedDays: number;
  weekDates: readonly string[];
  dayByDate: ReadonlyMap<string, LearningHistoryDay>;
  weekGoals: number;
  weekSeconds: number;
  nextMilestone: number | null;
  daysToNextMilestone: number;
}

const DEMO_GOAL_MINUTES = 60;
const DEMO_PERCENT_THRESHOLD = 80;

function hashDate(date: string) {
  let hash = 0;
  for (let index = 0; index < date.length; index += 1) {
    hash = (hash * 31 + date.charCodeAt(index)) >>> 0;
  }
  return hash;
}

function demoDay(
  date: string,
  seconds: number,
  qualified: boolean,
): LearningHistoryDay {
  return {
    date,
    seconds,
    completions: Math.floor(seconds / 900),
    goalMinutes: DEMO_GOAL_MINUTES,
    qualified,
    requiredSeconds: Math.round(
      DEMO_GOAL_MINUTES * 60 * (DEMO_PERCENT_THRESHOLD / 100),
    ),
    thresholdPercent: DEMO_PERCENT_THRESHOLD,
    qualifiedAt: qualified ? `${date}T18:30:00.000Z` : null,
    qualificationRule: "percentage_v1",
    courses: [],
  };
}

/**
 * A full-looking showcase: a recent 49-day run, an 82-day best run, a dense
 * recent graph and seven qualifying days this week, with today's 1h 40m.
 */
export function createPublicProgressDemo(
  today: string = deviceToday(),
): PublicProgressShowcase {
  const graphStart = publicProgressGraphStart(today);
  const dayByDate = new Map<string, LearningHistoryDay>();

  // The current run: today and the 48 days before it.
  for (let offset = 0; offset < 49; offset += 1) {
    const date = addDays(today, -offset);
    const seconds = 3600 + (hashDate(date) % 3600);
    dayByDate.set(date, demoDay(date, seconds, true));
  }

  // The best run: 82 days, with quiet days either side so it stays 82.
  for (let offset = 200; offset >= 119; offset -= 1) {
    const date = addDays(today, -offset);
    const seconds = 3300 + (hashDate(date) % 4200);
    dayByDate.set(date, demoDay(date, seconds, true));
  }

  // This week, Monday to Sunday. Days after today are left empty: they have
  // not happened yet, just as they would in the real history.
  const startOfWeek = weekStart(today);
  const weekDates = daysBetween(startOfWeek, addDays(startOfWeek, 6));
  const weekSeconds = [4200, 3060, 4440, 5160, 3960, 3780, 6000] as const;
  weekDates.forEach((date, index) => {
    if (date > today) return;
    dayByDate.set(date, demoDay(date, weekSeconds[index] ?? 0, true));
  });

  // Today is the showcase's 1h 40m, past the 60-minute goal so the ring's
  // overflow arc is shown while it is reviewed.
  dayByDate.set(today, demoDay(today, 100 * 60, true));

  // The best study day, 8h 42m, six days back. Set after the week so the
  // total-study-day card has a figure of its own.
  const bestDate = addDays(today, -6);
  dayByDate.set(bestDate, demoDay(bestDate, 8 * 3600 + 42 * 60, true));

  // The rest of the year: a deterministic mix of busy, quiet and empty days.
  for (const date of daysBetween(graphStart, today)) {
    if (dayByDate.has(date)) continue;
    const hash = hashDate(date);
    if (hash % 10 < 4) {
      dayByDate.set(date, demoDay(date, 1800 + (hash % 3600), true));
    } else if (hash % 10 < 7) {
      dayByDate.set(date, demoDay(date, 600 + (hash % 2400), false));
    }
  }

  // Keep the demo's runs the length the copy says they are.
  for (const boundary of [
    addDays(today, -49),
    addDays(today, -118),
    addDays(today, -201),
  ]) {
    dayByDate.delete(boundary);
  }

  const metrics = publicProgressMetrics({
    days: [...dayByDate.values()],
    today,
    graphStart,
  });

  return {
    today,
    goalMinutes: DEMO_GOAL_MINUTES,
    // These two totals are the reference's, so the preview copy matches it.
    currentStreak: metrics.currentStreak,
    longestStreak: metrics.longestStreak,
    bestDay: metrics.bestDay,
    totalSeconds: 249 * 60 * 60,
    qualifiedDays: 175,
    weekDates,
    dayByDate,
    weekGoals: metrics.weekGoals,
    weekSeconds: metrics.weekSeconds,
    nextMilestone: 50,
    daysToNextMilestone: 50 - metrics.currentStreak,
  };
}
