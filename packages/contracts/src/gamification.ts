import { z } from "zod";
import { publicProfileUsernameParamsSchema } from "./auth/user.ts";

/**
 * Points, achievements and leaderboards.
 *
 * Points are written only by the API's own worker or by an admin adjustment:
 * no learner endpoint accepts points. Every ledger row names the rule
 * version it was earned under, so changing the rules later never rewrites
 * what was already earned.
 */

export const gamificationPointCategorySchema = z.enum([
  "DAILY_LEARNING",
  "EXTRA_STUDY",
  "QUIZ_PARTICIPATION",
  "QUIZ_ACCURACY",
  "STREAK_REWARD",
  "ACHIEVEMENT_REWARD",
  "ADMIN_ADJUSTMENT",
]);
export type GamificationPointCategory = z.infer<
  typeof gamificationPointCategorySchema
>;

export const gamificationPointEntryKindSchema = z.enum(["award", "adjustment"]);

export const gamificationRuleStatusSchema = z.enum([
  "draft",
  "active",
  "retired",
]);

export const gamificationLeaderboardPeriodSchema = z.enum([
  "weekly",
  "monthly",
  "all_time",
]);
export type GamificationLeaderboardPeriod = z.infer<
  typeof gamificationLeaderboardPeriodSchema
>;

/** A local calendar date, as the learning ledger stores it. */
const localDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Dates are written YYYY-MM-DD")
  .refine((value) => {
    // The regex accepts 2026-02-30; make sure PostgreSQL would not have to
    // normalise it to another day. A leap day must still be accepted.
    const date = new Date(`${value}T00:00:00Z`);
    return (
      !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
    );
  }, "That calendar date does not exist");

/** An IANA zone id, validated the same way the learning settings are. */
const timeZoneSchema = z
  .string()
  .trim()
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

const pointsValueSchema = z.number().int().min(0).max(1_000_000);

/**
 * One extra-study tier. `upToExtraMinutes` is the cumulative number of
 * minutes beyond the day's goal at which this tier ends, so tiers are read
 * top to bottom: the first 30 extra minutes, the next 30, and so on.
 */
export const gamificationExtraStudyTierSchema = z.strictObject({
  upToExtraMinutes: z.number().int().min(1).max(1_440),
  pointsPerBlock: pointsValueSchema,
});
export type GamificationExtraStudyTier = z.infer<
  typeof gamificationExtraStudyTierSchema
>;

export const gamificationCategoryCapSchema = z.strictObject({
  category: gamificationPointCategorySchema,
  points: pointsValueSchema,
});

export const gamificationPointsRulesSchema = z
  .strictObject({
    /** The day counted towards the streak, under its frozen rule. */
    dailyQualification: z.strictObject({
      enabled: z.boolean(),
      points: pointsValueSchema,
    }),
    /** The day reached 100% of the goal recorded for it. */
    dailyGoalCompletion: z.strictObject({
      enabled: z.boolean(),
      points: pointsValueSchema,
    }),
    extraStudy: z.strictObject({
      enabled: z.boolean(),
      /** The size of one reward block. */
      blockMinutes: z.number().int().min(1).max(60),
      tiers: z.array(gamificationExtraStudyTierSchema).min(1).max(12),
    }),
    quizParticipation: z.strictObject({
      enabled: z.boolean(),
      points: pointsValueSchema,
    }),
    /**
     * Correct answers on the first attempt. Only server-graded answers
     * (`key` or `rule`) count; AI-scored written answers are a separate
     * product decision.
     */
    quizAccuracy: z.strictObject({
      enabled: z.boolean(),
      pointsPerCorrectAnswer: pointsValueSchema,
    }),
    streakMilestones: z.strictObject({
      enabled: z.boolean(),
      rewards: z.strictObject({
        "7": pointsValueSchema,
        "30": pointsValueSchema,
        "100": pointsValueSchema,
        "365": pointsValueSchema,
      }),
    }),
    dailyPointsCap: z.strictObject({
      enabled: z.boolean(),
      points: pointsValueSchema,
    }),
    categoryCaps: z.array(gamificationCategoryCapSchema).max(20),
    leaderboard: z.strictObject({
      /** Zero keeps the period's winners disabled. */
      weeklyWinnerCount: z.number().int().min(0).max(1_000),
      monthlyWinnerCount: z.number().int().min(0).max(1_000),
      /** How long after a period ends the worker waits for late events. */
      finalizeGraceHours: z.number().int().min(0).max(168),
    }),
  })
  .superRefine((rules, context) => {
    const seen = new Set<string>();
    for (const [index, cap] of rules.categoryCaps.entries()) {
      if (seen.has(cap.category)) {
        context.addIssue({
          code: "custom",
          path: ["categoryCaps", index, "category"],
          message: "A category can have only one cap.",
        });
      }
      seen.add(cap.category);
    }

    let previous = 0;
    for (const [index, tier] of rules.extraStudy.tiers.entries()) {
      if (tier.upToExtraMinutes <= previous) {
        context.addIssue({
          code: "custom",
          path: ["extraStudy", "tiers", index, "upToExtraMinutes"],
          message: "Tiers must be listed in strictly increasing order.",
        });
      }
      previous = tier.upToExtraMinutes;
    }
  });
export type GamificationPointsRules = z.infer<
  typeof gamificationPointsRulesSchema
>;

export const gamificationRuleVersionSchema = z.strictObject({
  id: z.uuid(),
  version: z.number().int().positive(),
  status: gamificationRuleStatusSchema,
  rules: gamificationPointsRulesSchema,
  effectiveFrom: z.iso.datetime(),
  effectiveTo: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type GamificationRuleVersion = z.infer<
  typeof gamificationRuleVersionSchema
>;

export const gamificationRuleVersionListResponseSchema = z.strictObject({
  versions: z.array(gamificationRuleVersionSchema),
});

export const gamificationCreateRuleVersionRequestSchema = z.strictObject({
  rules: gamificationPointsRulesSchema,
  /** Defaults to now when the version is activated. */
  effectiveFrom: z.iso.datetime().optional(),
  /** A draft stays inactive until an admin activates it. */
  activate: z.boolean().default(false),
});
export type GamificationCreateRuleVersionRequest = z.infer<
  typeof gamificationCreateRuleVersionRequestSchema
>;

export const gamificationPointsSummarySchema = z.strictObject({
  allTimePoints: z.number().int(),
  weeklyPoints: z.number().int(),
  monthlyPoints: z.number().int(),
  todayPoints: z.number().int(),
  breakdown: z.array(
    z.strictObject({
      category: gamificationPointCategorySchema,
      points: z.number().int(),
    }),
  ),
  leaderboardVisible: z.boolean(),
  showAchievements: z.boolean(),
});
export type GamificationPointsSummary = z.infer<
  typeof gamificationPointsSummarySchema
>;

export const gamificationPointsHistoryQuerySchema = z.strictObject({
  category: gamificationPointCategorySchema.optional(),
  from: localDateSchema.optional(),
  to: localDateSchema.optional(),
  /** Keyset cursor returned by the previous page. */
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type GamificationPointsHistoryQuery = z.infer<
  typeof gamificationPointsHistoryQuerySchema
>;

export const gamificationPointsHistoryEntrySchema = z.strictObject({
  id: z.uuid(),
  points: z.number().int(),
  category: gamificationPointCategorySchema,
  entryKind: gamificationPointEntryKindSchema,
  reason: z.string(),
  sourceType: z.string().nullable(),
  sourceId: z.string().nullable(),
  activityDate: localDateSchema,
  ruleVersion: z.number().int().positive().nullable(),
  createdAt: z.iso.datetime(),
});
export type GamificationPointsHistoryEntry = z.infer<
  typeof gamificationPointsHistoryEntrySchema
>;

export const gamificationPointsHistoryResponseSchema = z.strictObject({
  entries: z.array(gamificationPointsHistoryEntrySchema),
  nextCursor: z.string().nullable(),
});

export const gamificationLeaderboardQuerySchema = z.strictObject({
  period: gamificationLeaderboardPeriodSchema.default("weekly"),
  /** Keyset cursor returned by the previous page. */
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type GamificationLeaderboardQuery = z.infer<
  typeof gamificationLeaderboardQuerySchema
>;

export const gamificationLeaderboardEntrySchema = z.strictObject({
  rank: z.number().int().positive(),
  userId: z.uuid(),
  username: z.string(),
  displayName: z.string(),
  avatarDataUrl: z.string().nullable(),
  points: z.number().int(),
  achievements: z.array(
    z.strictObject({
      key: z.string(),
      name: z.string(),
    }),
  ),
});
export type GamificationLeaderboardEntry = z.infer<
  typeof gamificationLeaderboardEntrySchema
>;

export const gamificationLeaderboardResponseSchema = z.strictObject({
  period: gamificationLeaderboardPeriodSchema,
  /** The period's calendar label: week start, month start, or "all". */
  periodKey: z.string(),
  periodStart: localDateSchema.nullable(),
  periodEnd: localDateSchema.nullable(),
  entries: z.array(gamificationLeaderboardEntrySchema),
  nextCursor: z.string().nullable(),
  /** Present when the viewer participates; null when they do not. */
  me: z
    .strictObject({
      rank: z.number().int().positive(),
      points: z.number().int(),
      above: gamificationLeaderboardEntrySchema.nullable(),
      below: gamificationLeaderboardEntrySchema.nullable(),
    })
    .nullable(),
});
export type GamificationLeaderboardResponse = z.infer<
  typeof gamificationLeaderboardResponseSchema
>;

export const gamificationAchievementAwardModeSchema = z.enum([
  "once",
  "per_period",
  "manual",
]);

export const gamificationAchievementDefinitionSchema = z.strictObject({
  id: z.uuid(),
  key: z.string(),
  family: z.string(),
  name: z.string(),
  description: z.string(),
  awardMode: gamificationAchievementAwardModeSchema,
  isPermanent: z.boolean(),
  isStackable: z.boolean(),
  isActive: z.boolean(),
  isPublic: z.boolean(),
});
export type GamificationAchievementDefinition = z.infer<
  typeof gamificationAchievementDefinitionSchema
>;

export const gamificationAchievementCatalogResponseSchema = z.strictObject({
  achievements: z.array(gamificationAchievementDefinitionSchema),
});

export const gamificationAchievementAwardSchema = z.strictObject({
  id: z.uuid(),
  achievementKey: z.string(),
  family: z.string(),
  name: z.string(),
  description: z.string(),
  awardedAt: z.iso.datetime(),
  expiresAt: z.iso.datetime().nullable(),
  periodStart: localDateSchema.nullable(),
  periodEnd: localDateSchema.nullable(),
  metadata: z.record(z.string(), z.unknown()),
});
export type GamificationAchievementAward = z.infer<
  typeof gamificationAchievementAwardSchema
>;

export const gamificationAchievementsResponseSchema = z.strictObject({
  active: z.array(gamificationAchievementAwardSchema),
  history: z.array(gamificationAchievementAwardSchema),
  counts: z.array(
    z.strictObject({
      achievementKey: z.string(),
      name: z.string(),
      count: z.number().int().positive(),
    }),
  ),
});

export const gamificationSettingsSchema = z.strictObject({
  leaderboardVisible: z.boolean(),
  showAchievements: z.boolean(),
});
export type GamificationSettings = z.infer<typeof gamificationSettingsSchema>;

export const gamificationUpdateSettingsRequestSchema =
  gamificationSettingsSchema;
export type GamificationUpdateSettingsRequest = z.infer<
  typeof gamificationUpdateSettingsRequestSchema
>;

export const gamificationPublicProfileResponseSchema = z.strictObject({
  id: z.uuid(),
  username: z.string(),
  displayName: z.string(),
  avatarDataUrl: z.string().nullable(),
  avatarSrcSet: z.array(
    z.strictObject({
      url: z.string(),
      descriptor: z.string(),
    }),
  ),
  totalPoints: z.number().int(),
  rank: z.number().int().positive().nullable(),
  monthlyChampionCount: z.number().int().nonnegative(),
  weeklyEliteActive: z.boolean(),
  achievements: z.array(gamificationAchievementAwardSchema),
});

export const gamificationPublicProfileParamsSchema = z.strictObject({
  username: publicProfileUsernameParamsSchema.shape.username,
});
export type GamificationPublicProfileParams = z.infer<
  typeof gamificationPublicProfileParamsSchema
>;

/* ------------------------------------------------------------------ */
/* Administrative contracts                                            */
/* ------------------------------------------------------------------ */

export const gamificationAdminRuleVersionListResponseSchema = z.strictObject({
  versions: z.array(gamificationRuleVersionSchema),
  activeVersionId: z.uuid().nullable(),
});

export const gamificationAdminActivateRuleVersionRequestSchema = z.strictObject(
  {
    effectiveFrom: z.iso.datetime().optional(),
  },
);

export const gamificationAdminAdjustmentRequestSchema = z.strictObject({
  userId: z.uuid(),
  points: z.number().int().min(-1_000_000).max(1_000_000),
  reason: z.string().trim().min(3).max(500),
  /** Defaults to the learner's local today. */
  activityDate: localDateSchema.optional(),
  timeZone: timeZoneSchema.optional(),
  /** Admin-supplied, so a retried request cannot award twice. */
  idempotencyKey: z.string().trim().min(8).max(200),
});
export type GamificationAdminAdjustmentRequest = z.infer<
  typeof gamificationAdminAdjustmentRequestSchema
>;

export const gamificationAdminUpdateAchievementRequestSchema = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().min(1).max(1_000).optional(),
  criteria: z.record(z.string(), z.unknown()).optional(),
  isActive: z.boolean().optional(),
  isPublic: z.boolean().optional(),
});
export type GamificationAdminUpdateAchievementRequest = z.infer<
  typeof gamificationAdminUpdateAchievementRequestSchema
>;

export const gamificationAdminGrantAchievementRequestSchema = z
  .strictObject({
    userId: z.uuid(),
    achievementKey: z.string().trim().min(1).max(80),
    periodStart: localDateSchema.optional(),
    periodEnd: localDateSchema.optional(),
    expiresAt: z.iso.datetime().optional(),
    evidence: z.record(z.string(), z.unknown()).optional(),
    idempotencyKey: z.string().trim().min(8).max(200),
  })
  .superRefine((value, context) => {
    if (
      value.periodStart !== undefined &&
      value.periodEnd !== undefined &&
      value.periodStart > value.periodEnd
    ) {
      context.addIssue({
        code: "custom",
        path: ["periodEnd"],
        message: "periodEnd must not be earlier than periodStart",
      });
    }
  });
export type GamificationAdminGrantAchievementRequest = z.infer<
  typeof gamificationAdminGrantAchievementRequestSchema
>;

export const gamificationAdminAwardQuerySchema = z.strictObject({
  userId: z.uuid().optional(),
  achievementKey: z.string().trim().min(1).max(80).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
export type GamificationAdminAwardQuery = z.infer<
  typeof gamificationAdminAwardQuerySchema
>;

export const gamificationAdminAwardHistoryResponseSchema = z.strictObject({
  awards: z.array(
    z.strictObject({
      id: z.uuid(),
      userId: z.uuid(),
      achievementKey: z.string(),
      name: z.string(),
      awardedAt: z.iso.datetime(),
      expiresAt: z.iso.datetime().nullable(),
      periodStart: localDateSchema.nullable(),
      periodEnd: localDateSchema.nullable(),
    }),
  ),
  total: z.number().int().nonnegative(),
});

export const gamificationAdminRebuildRequestSchema = z.strictObject({
  /**
   * Rebuilds the read models from the authoritative ledger. No ledger row is
   * created, changed or removed.
   */
  confirm: z.literal(true),
});

export const gamificationAdminProcessRequestSchema = z.strictObject({
  /**
   * Runs the reward scan now: recent learning days, quizzes and streaks, plus
   * period finalization. Idempotent; running it twice awards nothing twice.
   */
  confirm: z.literal(true),
});

export const gamificationAdminAdjustmentResponseSchema = z.strictObject({
  awarded: z.boolean(),
  ledgerEntryId: z.uuid().nullable(),
});

export const gamificationAdminGrantResponseSchema = z.strictObject({
  awarded: z.boolean(),
});

export const gamificationAdminRebuildResponseSchema = z.strictObject({
  rebuilt: z.boolean(),
});

export const gamificationAdminProcessResponseSchema = z.strictObject({
  learningDays: z.number().int().nonnegative(),
  points: z.number().int().nonnegative(),
  quizAttempts: z.number().int().nonnegative(),
  quizAnswers: z.number().int().nonnegative(),
  streaks: z.number().int().nonnegative(),
  users: z.number().int().nonnegative(),
  awards: z.number().int().nonnegative(),
  finalized: z.number().int().nonnegative(),
});

export const gamificationRuleVersionParamsSchema = z.strictObject({
  id: z.uuid(),
});
export type GamificationRuleVersionParams = z.infer<
  typeof gamificationRuleVersionParamsSchema
>;

export const gamificationAchievementKeyParamsSchema = z.strictObject({
  key: z.string().trim().min(1).max(80),
});
export type GamificationAchievementKeyParams = z.infer<
  typeof gamificationAchievementKeyParamsSchema
>;
