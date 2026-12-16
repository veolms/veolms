import { z } from "zod";
import { publicProfileUsernameParamsSchema } from "./auth/user.ts";

/**
 * A learner's history, day by day: the time they learned, the goal they had
 * that day, and the courses the time went to.
 *
 * It is the learner's own. An admin can read anyone's. Other members can
 * read it only when the learner has turned sharing on (`shared`), and the
 * list of members who have is what the Progress page shows beside one's own.
 *
 * Days are the learner's local calendar days (their stored time zone), as
 * `YYYY-MM-DD`. Only days with something recorded are listed: a day that is
 * not there is a day without learning.
 */

const localDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Dates are written YYYY-MM-DD");

/** The longest span one request may ask for, in days. */
export const LEARNING_HISTORY_MAX_DAYS = 400;

export const learningHistoryQuerySchema = z.object({
  /** First and last day wanted, both included. */
  from: localDateSchema,
  to: localDateSchema,
  /** Whose history, by username. The viewer's own when left out. */
  username: publicProfileUsernameParamsSchema.shape.username.optional(),
});
export type LearningHistoryQuery = z.infer<typeof learningHistoryQuerySchema>;

/** Who a history belongs to, as shown at its head and in the list. */
export const learningHistoryLearnerSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  /** Their public profile is at `/<username>`. */
  username: z.string(),
  avatarUrl: z.string().nullable(),
});
export type LearningHistoryLearner = z.infer<
  typeof learningHistoryLearnerSchema
>;

export const learningHistoryCourseShareSchema = z.strictObject({
  /** A course in the answer's `courses`. */
  courseId: z.uuid(),
  seconds: z.number().int().nonnegative(),
  /** Lessons and quizzes finished in this course that day. */
  completions: z.number().int().nonnegative(),
});

export const learningHistoryDaySchema = z.strictObject({
  date: localDateSchema,
  seconds: z.number().int().nonnegative(),
  /** Lessons and quizzes finished that day. */
  completions: z.number().int().nonnegative(),
  /** The learner's goal as it stood that day, in minutes. */
  goalMinutes: z.number().int().positive(),
  /** Whether the day counted towards the streak. */
  qualified: z.boolean(),
  /** What the day had to reach; null for a legacy day. */
  requiredSeconds: z.number().int().nonnegative().nullable(),
  /** The threshold the day was judged by; null for a legacy day. */
  thresholdPercent: z.number().int().min(1).max(100).nullable(),
  /** When the day first qualified; null for legacy days. */
  qualifiedAt: z.string().nullable(),
  /** Which rule decided the day. */
  qualificationRule: z.enum(["legacy_v1", "percentage_v1"]),
  /**
   * What the day went to, longest first. Empty for a day recorded before
   * courses were kept (only its total is known).
   */
  courses: z.array(learningHistoryCourseShareSchema),
});
export type LearningHistoryDay = z.infer<typeof learningHistoryDaySchema>;

/** How many weeks of days the public contribution graph shows. */
export const PUBLIC_LEARNING_GRAPH_WEEKS = 53;

/**
 * One day in the public contribution graph: enough to draw its square and
 * tell a visitor how much was learned, without the day's courses.
 */
export const publicLearningDaySchema = z.strictObject({
  date: localDateSchema,
  seconds: z.number().int().nonnegative(),
  completions: z.number().int().nonnegative(),
  /** The learner's goal as it stood that day, in minutes. */
  goalMinutes: z.number().int().positive(),
  /** Whether the day counted towards the streak. */
  qualified: z.boolean(),
});
export type PublicLearningDay = z.infer<typeof publicLearningDaySchema>;

/**
 * What a visitor sees of a member's learning on their public profile: a year
 * of days and the all-time streaks that came out of them.
 *
 * The profile's showcase is public, so the answer is the same for every
 * visitor. The member's choice to share in the community (the Progress page)
 * is separate.
 */
export const publicLearningGraphResponseSchema = z.strictObject({
  /** Today in the learner's calendar. */
  today: localDateSchema,
  /** The learner's goal now, in minutes. */
  goalMinutes: z.number().int().positive(),
  /** The run ending today or yesterday, from the durable streak. */
  currentStreakDays: z.number().int().nonnegative(),
  /** The longest run ever, not only in the last 12 months. */
  bestStreakDays: z.number().int().nonnegative(),
  /** The days with something recorded, oldest first. */
  days: z.array(publicLearningDaySchema),
});
export type PublicLearningGraphResponse = z.infer<
  typeof publicLearningGraphResponseSchema
>;

export const learningHistoryCourseSchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  slug: z.string(),
  thumbnailUrl: z.string().nullable(),
});
export type LearningHistoryCourse = z.infer<typeof learningHistoryCourseSchema>;

export const learningHistoryResponseSchema = z.strictObject({
  learner: learningHistoryLearnerSchema,
  /** Whether the history is the viewer's own. */
  isOwn: z.boolean(),
  /** Whether the learner lets other members see it. */
  shared: z.boolean(),
  /** Today in the learner's calendar; no day after it can have a record. */
  today: localDateSchema,
  /** The learner's goal now, in minutes: what a day without a record had. */
  goalMinutes: z.number().int().positive(),
  days: z.array(learningHistoryDaySchema),
  /** Every course named in `days`. */
  courses: z.array(learningHistoryCourseSchema),
});
export type LearningHistoryResponse = z.infer<
  typeof learningHistoryResponseSchema
>;

/** One member who shares their progress, with their current week so far. */
export const learningCommunityLearnerSchema = z.strictObject({
  learner: learningHistoryLearnerSchema,
  /** The viewer themself: they are listed with the others when they share. */
  isYou: z.boolean(),
  goalMinutes: z.number().int().positive(),
  todaySeconds: z.number().int().nonnegative(),
  /** This calendar week (Monday to Sunday so far), today included. */
  weekSeconds: z.number().int().nonnegative(),
  /** How many of this week's days so far met the goal of the day. */
  weekGoalsMet: z.number().int().min(0).max(7),
});
export type LearningCommunityLearner = z.infer<
  typeof learningCommunityLearnerSchema
>;

export const learningCommunityResponseSchema = z.strictObject({
  /** Most time this week first. */
  learners: z.array(learningCommunityLearnerSchema),
});
export type LearningCommunityResponse = z.infer<
  typeof learningCommunityResponseSchema
>;

export const updateProgressSharingRequestSchema = z.strictObject({
  shared: z.boolean(),
  /**
   * The device's IANA time zone. Used only when nothing is stored for the
   * learner yet, so that turning sharing on does not fix their days to UTC.
   */
  timeZone: z.string().min(1).max(64).optional(),
});
export type UpdateProgressSharingRequest = z.infer<
  typeof updateProgressSharingRequestSchema
>;

export const progressSharingResponseSchema = z.strictObject({
  shared: z.boolean(),
});
export type ProgressSharingResponse = z.infer<
  typeof progressSharingResponseSchema
>;

z.globalRegistry.add(learningHistoryResponseSchema, {
  id: "LearningHistoryResponse",
  description:
    "A learner's days of learning in a range, with the goal of each day and its courses.",
});
z.globalRegistry.add(publicLearningGraphResponseSchema, {
  id: "PublicLearningGraphResponse",
  description:
    "A member's learning for their public profile: a year of days and the all-time streaks.",
});
z.globalRegistry.add(learningCommunityResponseSchema, {
  id: "LearningCommunityResponse",
  description:
    "Members who share their progress, with their current week so far.",
});
z.globalRegistry.add(progressSharingResponseSchema, {
  id: "ProgressSharingResponse",
  description: "Whether the learner shares their progress with other members.",
});
