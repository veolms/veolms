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
  /** For you, Updates, or Done (archived). Omitted: everything not archived. */
  group: z.enum(["for-you", "updates", "done"]).optional(),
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
  forYouUnreadCount: z.number().int().nonnegative(),
  updatesUnreadCount: z.number().int().nonnegative(),
});

export const notificationIdParamsSchema = z.strictObject({
  id: z.uuid(),
});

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
