import type {
  GamificationLeaderboardPeriod,
  GamificationPointsRules,
} from "@veolms/contracts";

/** The streak lengths the learning module already announces. */
export const GAMIFICATION_STREAK_MILESTONES = [7, 30, 100, 365] as const;
export type GamificationStreakMilestone =
  (typeof GAMIFICATION_STREAK_MILESTONES)[number];

/**
 * The latest UTC offset any learner's local day can have. A period closes on
 * the same calendar boundary in every zone, so the last learner's day only
 * ends this many hours after the UTC boundary.
 */
export const MAX_UTC_OFFSET_HOURS = 14;

export interface ExtraStudyBlock {
  blockIndex: number;
  /** Points this block is worth under the rules given. */
  points: number;
  /** Cumulative seconds beyond the day's goal this block ends at. */
  thresholdSeconds: number;
}

/**
 * The extra-study blocks a day has earned.
 *
 * Extra time is measured against the goal recorded for that day, never a
 * goal the learner has since changed. Blocks are counted from one and are
 * each rewarded once; a day that reaches 100 minutes against a 60-minute
 * goal earns three first-tier blocks and one second-tier block.
 */
export function extraStudyBlocks({
  seconds,
  goalMinutes,
  rules,
}: {
  seconds: number;
  goalMinutes: number | null;
  rules: GamificationPointsRules;
}): ExtraStudyBlock[] {
  if (!rules.extraStudy.enabled || goalMinutes === null) return [];

  const blockSeconds = rules.extraStudy.blockMinutes * 60;
  const extraSeconds = Math.max(0, seconds - goalMinutes * 60);
  const blockCount = Math.floor(extraSeconds / blockSeconds);
  const blocks: ExtraStudyBlock[] = [];

  for (let blockIndex = 1; blockIndex <= blockCount; blockIndex += 1) {
    const extraMinutes = blockIndex * rules.extraStudy.blockMinutes;
    const tier = rules.extraStudy.tiers.find(
      (candidate) => extraMinutes <= candidate.upToExtraMinutes,
    );
    if (!tier) break;
    blocks.push({
      blockIndex,
      points: tier.pointsPerBlock,
      thresholdSeconds: goalMinutes * 60 + blockIndex * blockSeconds,
    });
  }

  return blocks;
}

/** `YYYY-MM-DD` for the Monday that starts the date's ISO week. */
export function weekStart(date: string): string {
  const value = new Date(`${date}T00:00:00Z`);
  const day = value.getUTCDay();
  const daysSinceMonday = day === 0 ? 6 : day - 1;
  value.setUTCDate(value.getUTCDate() - daysSinceMonday);
  return value.toISOString().slice(0, 10);
}

/** `YYYY-MM-01` for the date's month. */
export function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/** Number of days in the month containing `date`. */
function daysInMonth(date: string): number {
  const value = new Date(`${monthStart(date)}T00:00:00Z`);
  value.setUTCMonth(value.getUTCMonth() + 1, 0);
  return value.getUTCDate();
}

/** The last day of the month containing `date`. */
export function monthEnd(date: string): string {
  return `${date.slice(0, 7)}-${String(daysInMonth(date)).padStart(2, "0")}`;
}

/** The last day (Sunday) of the week containing `date`. */
export function weekEnd(date: string): string {
  const start = new Date(`${weekStart(date)}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() + 6);
  return start.toISOString().slice(0, 10);
}

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function periodKey(
  period: GamificationLeaderboardPeriod,
  activityDate: string,
): string {
  if (period === "weekly") return weekStart(activityDate);
  if (period === "monthly") return monthStart(activityDate);
  return "all";
}

export function periodWindow(
  period: GamificationLeaderboardPeriod,
  label: string,
): { start: string | null; end: string | null } {
  if (period === "weekly") {
    return { start: weekStart(label), end: weekEnd(label) };
  }
  if (period === "monthly") {
    return { start: monthStart(label), end: monthEnd(label) };
  }
  return { start: null, end: null };
}

/**
 * The previous complete period, or null when the current time is still
 * inside the period. Periods are calendar periods in the learner's local
 * day terms; the worker uses UTC dates for finalization labels because a
 * leaderboard period spans many learners' zones.
 */
export function previousPeriod(
  period: "week" | "month",
  today: string,
  graceHours: number,
): { key: string; start: string; end: string; graceEndsAt: Date } | null {
  // The period closes on its calendar boundary in the learner's own zone.
  // The latest such close is UTC+14, so grace starts from there, not from
  // the UTC boundary: a learner in Kiritimati may still be finishing Sunday
  // when UTC Monday has already begun.
  const latestClose = (boundary: string) => {
    const close = new Date(`${boundary}T00:00:00Z`);
    close.setUTCHours(close.getUTCHours() + MAX_UTC_OFFSET_HOURS);
    return close;
  };

  if (period === "week") {
    const currentStart = weekStart(today);
    const start = addDays(currentStart, -7);
    const end = addDays(currentStart, -1);
    const graceEndsAt = latestClose(currentStart);
    graceEndsAt.setUTCHours(graceEndsAt.getUTCHours() + graceHours);
    return { key: start, start, end, graceEndsAt };
  }

  const currentStart = monthStart(today);
  const previousMonthDate = addDays(currentStart, -1);
  const start = monthStart(previousMonthDate);
  const end = monthEnd(previousMonthDate);
  const graceEndsAt = latestClose(currentStart);
  graceEndsAt.setUTCHours(graceEndsAt.getUTCHours() + graceHours);
  return { key: start, start, end, graceEndsAt };
}

/**
 * When a weekly badge expires.
 *
 * `weekKey` is the Monday of the week being rewarded, and the worker awards
 * it during the following week (after the grace window). The badge stays
 * visible for that whole award week and expires when the week after it
 * begins, so an award made on Monday is never already expired.
 *
 * A late award — a long grace window, a slow worker, a replays after an
 * outage — can be made after the natural expiry. It then gets a full week
 * from the moment it is actually awarded instead of being born expired.
 */
export function weeklyAwardExpiry(weekKey: string, awardedAt: Date): Date {
  const natural = new Date(`${addDays(weekKey, 14)}T00:00:00Z`);
  if (awardedAt < natural) return natural;
  return new Date(awardedAt.getTime() + 7 * 24 * 60 * 60 * 1000);
}

/** Leave a qualifying award within the remaining daily/category headroom. */
export function truncatedPoints(
  requested: number,
  remainingDaily: number,
  remainingCategory: number,
): number {
  return Math.max(0, Math.min(requested, remainingDaily, remainingCategory));
}

export function milestoneReward(
  rules: GamificationPointsRules,
  milestone: number,
): number {
  if (!rules.streakMilestones.enabled) return 0;
  const rewards = rules.streakMilestones.rewards as Record<string, number>;
  return rewards[String(milestone)] ?? 0;
}

export const DAILY_LEARNING_DEDUPE = {
  qualification: (userId: string, date: string) =>
    `points:daily_qualification:${userId}:${date}`,
  goal: (userId: string, date: string) => `points:daily_goal:${userId}:${date}`,
  extraStudy: (userId: string, date: string, blockIndex: number) =>
    `points:extra_study:${userId}:${date}:${blockIndex}`,
  quizParticipation: (userId: string, assignmentId: string) =>
    `points:quiz_participation:${userId}:${assignmentId}`,
  quizAccuracy: (userId: string, assignmentId: string, questionId: string) =>
    `points:quiz_accuracy:${userId}:${assignmentId}:${questionId}`,
  streak: (userId: string, milestone: number) =>
    `points:streak:${userId}:${milestone}`,
  achievement: (awardId: string) => `points:achievement:${awardId}`,
} as const;
