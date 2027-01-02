import { z } from "zod";

/**
 * Dynamic learning goals & streaks (approved PRD, 2026-10).
 *
 * Settings: one record per user. Every learner has a daily goal: one who
 * has not chosen their own has `DEFAULT_DAILY_GOAL_MINUTES`. `timeZone` is
 * an IANA id — it buckets activity into the learner's local calendar days;
 * the API validates it against Intl.
 */

export { DEFAULT_DAILY_GOAL_MINUTES } from "./learning-goal-defaults.ts";

export const LEARNING_REMINDER_DAY_IDS = [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
] as const;

export const learningReminderDaySchema = z.enum(LEARNING_REMINDER_DAY_IDS);
export type LearningReminderDay = z.infer<typeof learningReminderDaySchema>;

const reminderTimeSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Reminder time must be HH:MM (24h)");

/** An IANA zone id, as a browser names it. */
export const timeZoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine(
    (zone) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: zone });
        return true;
      } catch {
        return false;
      }
    },
    { message: "timeZone must be a valid IANA time zone identifier" },
  );

export const learningGoalSettingsSchema = z.strictObject({
  /**
   * The API never answers with null: a learner who has not chosen a goal
   * is given `DEFAULT_DAILY_GOAL_MINUTES`. Null is still accepted on a
   * save, and means "go back to the default".
   */
  dailyGoalMinutes: z.number().int().min(15).max(720).nullable(),
  remindersEnabled: z.boolean(),
  reminderDays: z.array(learningReminderDaySchema).max(7),
  /** 24h local wall-clock time, e.g. "19:00". */
  reminderTime: reminderTimeSchema,
  /** IANA id, e.g. "Asia/Kolkata". */
  timeZone: timeZoneSchema,
});
export type LearningGoalSettings = z.infer<typeof learningGoalSettingsSchema>;

export const updateLearningGoalSettingsRequestSchema =
  learningGoalSettingsSchema;
export type UpdateLearningGoalSettingsRequest = z.infer<
  typeof updateLearningGoalSettingsRequestSchema
>;

export const learningGoalSettingsResponseSchema = z.strictObject({
  /**
   * False when nothing is stored for the learner yet and `settings` are
   * defaults — the time zone in particular is then a placeholder, not a
   * choice, and the client should offer the device zone instead.
   */
  hasSavedSettings: z.boolean(),
  settings: learningGoalSettingsSchema,
});
export type LearningGoalSettingsResponse = z.infer<
  typeof learningGoalSettingsResponseSchema
>;

/**
 * What the home goal/streak widget shows, in one call.
 *
 * A learning day is a local-timezone calendar day whose credited time reached
 * the admin's percentage of the goal that was in force when the day began.
 * Days recorded before this rule keep their original ">= 60 seconds or >= 1
 * completion" result. The streak is independent of a later goal change, so
 * changing the goal never rewrites history.
 */
export const learningSummaryResponseSchema = z.strictObject({
  /** Whether the goal is one the learner chose, rather than the default. */
  configured: z.boolean(),
  /** The learner's goal, or `DEFAULT_DAILY_GOAL_MINUTES`; never null now. */
  dailyGoalMinutes: z.number().int().nullable(),
  todaySeconds: z.number().int().nonnegative(),
  /** Lessons and quizzes the learner finished today. */
  todayCompletions: z.number().int().nonnegative(),
  /** 0-100, capped; 0 when no goal is configured. */
  todayPct: z.number().int().min(0).max(100),
  /** Seconds still needed to hit today's goal; 0 when done or no goal. */
  remainingSeconds: z.number().int().nonnegative(),
  goalCompletedToday: z.boolean(),
  weekSeconds: z.number().int().nonnegative(),
  /** dailyGoal x 7, in seconds; 0 when no goal is configured. */
  weekTargetSeconds: z.number().int().nonnegative(),
  /** The current run, with today's in-progress day given until local midnight. */
  currentStreakDays: z.number().int().nonnegative(),
  bestStreakDays: z.number().int().nonnegative(),
  /** The first day of the current run. */
  currentStreakStartDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  /** The first and last days of the best run. */
  bestStreakStartDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  bestStreakEndDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  /** The last day that qualified; null when none ever has. */
  lastQualifiedDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  /** The last day with anything recorded; null when none ever has. */
  lastActivityDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable(),
  /** Every second ever credited, all time. */
  totalSeconds: z.number().int().nonnegative(),
  /** Every day that qualified under its own rule. */
  totalQualifiedDays: z.number().int().nonnegative(),
  /** Today's preserved goal, or the current goal when today has no row. */
  todayGoalMinutes: z.number().int().positive(),
  /** What today must reach to qualify; null for a legacy day. */
  todayRequiredSeconds: z.number().int().nonnegative().nullable(),
  /** Whether today has qualified yet. */
  todayQualified: z.boolean(),
  /** The threshold today is judged by; null for a legacy day. */
  streakThresholdPercent: z.number().int().min(1).max(100).nullable(),
});
export type LearningSummaryResponse = z.infer<
  typeof learningSummaryResponseSchema
>;

z.globalRegistry.add(learningGoalSettingsSchema, {
  id: "LearningGoalSettings",
  description: "A learner's daily goal and reminder configuration.",
});
z.globalRegistry.add(learningGoalSettingsResponseSchema, {
  id: "LearningGoalSettingsResponse",
  description: "Learning goal settings and whether any have been saved.",
});
z.globalRegistry.add(learningSummaryResponseSchema, {
  id: "LearningSummaryResponse",
  description:
    "Today's learning progress against the goal, weekly totals, and streaks.",
});
