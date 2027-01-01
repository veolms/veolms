import { z } from "zod";

export const notificationChannelSchema = z.enum(["in_app", "email", "push"]);
export const notificationCategorySchema = z.enum([
  "transactional",
  "social",
  "learning",
  "system",
]);

export const notificationSchema = z.strictObject({
  id: z.uuid(),
  type: z.string().min(1).max(100),
  category: notificationCategorySchema,
  title: z.string().min(1).max(255),
  body: z.string().min(1).max(2000),
  deepLink: z.string().min(1).max(1000).nullable(),
  /**
   * The picture of the course or workshop the notification links to, shown
   * beside it like a video thumbnail. Null when it links elsewhere.
   */
  thumbnail: z
    .strictObject({
      url: z.string().max(2048).nullable(),
      /** A course thumbnail's media id: the web picks a small CDN variant. */
      mediaId: z.string().max(200).nullable(),
    })
    .nullable(),
  readAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

/** The read state of one notification after it was marked read or unread. */
export const notificationReadStateSchema = z.strictObject({
  id: z.uuid(),
  readAt: z.iso.datetime().nullable(),
});

const queryBooleanSchema = z
  .enum(["true", "false"])
  .transform((value) => value === "true");

export const notificationListQuerySchema = z.strictObject({
  type: z.string().min(1).max(100).optional(),
  category: notificationCategorySchema.optional(),
  unread: queryBooleanSchema.optional(),
  search: z.string().trim().min(1).max(200).optional(),
  /** Only notifications whose link is to this course (its slug). */
  course: z.string().trim().min(1).max(200).optional(),
  cursor: z.string().min(1).max(500).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const notificationListResponseSchema = z.strictObject({
  items: z.array(notificationSchema),
  nextCursor: z.string().nullable(),
});

export const notificationSummarySchema = z.strictObject({
  totalCount: z.number().int().nonnegative(),
  unreadCount: z.number().int().nonnegative(),
  mentionCount: z.number().int().nonnegative(),
  learningCount: z.number().int().nonnegative(),
  announcementCount: z.number().int().nonnegative(),
});

export const notificationIdParamsSchema = z.strictObject({
  id: z.uuid(),
});

/**
 * How long ago it was asked, when it waited on the device for a connection:
 * what came after that has not been seen, and stays unread.
 */
export const markAllNotificationsReadRequestSchema = z
  .strictObject({ ageMs: z.number().int().nonnegative().optional() })
  .nullish();
export type MarkAllNotificationsReadRequest = z.infer<
  typeof markAllNotificationsReadRequestSchema
>;

export const markAllNotificationsReadResponseSchema = z.strictObject({
  updatedCount: z.number().int().nonnegative(),
});

export const archiveNotificationResponseSchema = z.strictObject({
  archived: z.literal(true),
});

export const notificationPreferenceSchema = z.strictObject({
  notificationType: z.string().min(1).max(100),
  channel: notificationChannelSchema,
  enabled: z.boolean(),
});

export const notificationPreferencesResponseSchema = z.strictObject({
  preferences: z.array(notificationPreferenceSchema),
});

export const updateNotificationPreferencesSchema = z.strictObject({
  preferences: z
    .array(notificationPreferenceSchema)
    .min(1)
    .max(100)
    .refine(
      (preferences) =>
        new Set(
          preferences.map(
            (preference) =>
              `${preference.notificationType}:${preference.channel}`,
          ),
        ).size === preferences.length,
      { message: "Each notification type and channel may appear only once." },
    ),
});

export type NotificationChannel = z.infer<typeof notificationChannelSchema>;
export type NotificationCategory = z.infer<typeof notificationCategorySchema>;
export type Notification = z.infer<typeof notificationSchema>;
export type NotificationReadState = z.infer<typeof notificationReadStateSchema>;
export type NotificationListQuery = z.output<
  typeof notificationListQuerySchema
>;
export type NotificationListResponse = z.infer<
  typeof notificationListResponseSchema
>;
export type NotificationSummary = z.infer<typeof notificationSummarySchema>;
export type NotificationPreference = z.infer<
  typeof notificationPreferenceSchema
>;
export type NotificationPreferencesResponse = z.infer<
  typeof notificationPreferencesResponseSchema
>;
export type UpdateNotificationPreferences = z.infer<
  typeof updateNotificationPreferencesSchema
>;

/**
 * Built-in lengths for a "disable quiet hours for a while" override, in
 * minutes. The student picks one of these, or skips quiet hours for their
 * whole local calendar day ("today").
 */
export const NOTIFICATION_QUIET_HOURS_DURATION_MINUTES = [
  30, 60, 120, 240,
] as const;

/** A local wall-clock time as `HH:mm`, the hours and minutes of the day. */
export const notificationQuietHoursTimeSchema = z.iso
  .time()
  .refine((value) => /^\d{2}:\d{2}$/u.test(value), {
    message: "Time must be HH:mm.",
  });

/** An IANA timezone name, validated against PostgreSQL's zone table. */
export const notificationQuietHoursTimezoneSchema = z
  .string()
  .trim()
  .min(1)
  .max(100);

/** The recurring daily quiet-hours schedule the student configures. */
export const notificationQuietHoursScheduleSchema = z.strictObject({
  /** Off keeps the saved times and timezone but suppresses nothing. */
  enabled: z.boolean(),
  /** IANA id (for example "Asia/Kolkata"), not a UTC offset. */
  timezone: notificationQuietHoursTimezoneSchema,
  /** Local wall-clock start. May cross midnight: start after end means
   * quiet hours run from start tonight until end tomorrow morning. */
  startTime: notificationQuietHoursTimeSchema,
  endTime: notificationQuietHoursTimeSchema,
});

/**
 * Create or update the signed-in user's recurring schedule. One row per
 * user: updating never creates a second configuration.
 */
export const upsertNotificationQuietHoursSchema = z.strictObject({
  timezone: notificationQuietHoursTimezoneSchema,
  startTime: notificationQuietHoursTimeSchema,
  endTime: notificationQuietHoursTimeSchema,
  /** Omit to keep the current enabled state; put `false` to turn it off. */
  enabled: z.boolean().optional(),
});

/** The two kinds of temporary override. */
export const notificationQuietHoursOverrideKindSchema = z.enum([
  "today",
  "duration",
]);

/**
 * Skip quiet hours for the student's current local calendar day ("today"),
 * or for one of the preset lengths ("duration"). A `today` override also
 * ends suppression for a quiet-hours window that started yesterday and
 * continues into today; its digest is still generated at that window's
 * original end.
 */
export const notificationQuietHoursOverrideSchema = z.discriminatedUnion(
  "kind",
  [
    z.strictObject({ kind: z.literal("today") }),
    z.strictObject({
      kind: z.literal("duration"),
      durationMinutes: z.union([
        z.literal(NOTIFICATION_QUIET_HOURS_DURATION_MINUTES[0]),
        z.literal(NOTIFICATION_QUIET_HOURS_DURATION_MINUTES[1]),
        z.literal(NOTIFICATION_QUIET_HOURS_DURATION_MINUTES[2]),
        z.literal(NOTIFICATION_QUIET_HOURS_DURATION_MINUTES[3]),
      ]),
    }),
  ],
);

/** The active override as the API reports it. */
export const notificationQuietHoursOverrideStateSchema = z.strictObject({
  kind: notificationQuietHoursOverrideKindSchema,
  /** When the override began. */
  startsAt: z.iso.datetime(),
  /** Absolute expiry of the override. */
  expiresAt: z.iso.datetime(),
  /** The student's local calendar day a "today" override covers (YYYY-MM-DD);
   * null for a timed "duration" override. */
  localDate: z.string().nullable(),
});

/** The schedule and what it means right now for the signed-in user. */
export const notificationQuietHoursStateSchema = z.strictObject({
  schedule: notificationQuietHoursScheduleSchema.nullable(),
  /** Whether external delivery is suppressed at this instant. */
  active: z.boolean(),
  /** The open window's scheduled end when quiet hours are active, else null. */
  windowEndsAt: z.iso.datetime().nullable(),
  /** The temporary override in force, if any. */
  override: notificationQuietHoursOverrideStateSchema.nullable(),
});

export type NotificationQuietHoursSchedule = z.infer<
  typeof notificationQuietHoursScheduleSchema
>;
export type UpsertNotificationQuietHours = z.infer<
  typeof upsertNotificationQuietHoursSchema
>;
export type NotificationQuietHoursOverride = z.infer<
  typeof notificationQuietHoursOverrideSchema
>;
export type NotificationQuietHoursOverrideState = z.infer<
  typeof notificationQuietHoursOverrideStateSchema
>;
export type NotificationQuietHoursState = z.infer<
  typeof notificationQuietHoursStateSchema
>;

/** The signed token in an email's unsubscribe link (`/email/unsubscribe/:token`). */
export const emailUnsubscribeParamsSchema = z.strictObject({
  token: z.string().min(16).max(1024),
});

export const emailUnsubscribeResponseSchema = z.strictObject({
  unsubscribed: z.literal(true),
  /** The group of emails turned off (see OPTIONAL_NOTIFICATION_GROUPS). */
  group: z.string().min(1).max(50),
});

export type EmailUnsubscribeParams = z.infer<
  typeof emailUnsubscribeParamsSchema
>;
export type EmailUnsubscribeResponse = z.infer<
  typeof emailUnsubscribeResponseSchema
>;
