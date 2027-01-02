/**
 * The notification types a user can switch off, grouped the way the settings
 * page presents them. Dependency-free: the web imports it from
 * `@veolms/contracts/notification-types` without pulling in zod.
 *
 * This list is the single source for both sides. The settings page used to
 * keep its own copy, which toggled names the server never sent
 * ("comment.replied", "qa.answered", "assignment.reminder") and omitted the
 * ones it did send — so turning off "Discussion replies" or all email
 * changed nothing. A type the server emits as non-mandatory MUST be listed
 * here (notification-types.test.ts in the API checks that).
 *
 * Mandatory notifications (security events, moderation actions against the
 * recipient) are deliberately absent: they cannot be turned off.
 */
export const OPTIONAL_NOTIFICATION_GROUPS = {
  courseUpdates: [
    "course.published",
    "video.processing_completed",
    "video.processing_failed",
  ],
  discussions: [
    "user.mentioned",
    "discussion.reply_created",
    "discussion.answer_accepted",
    "moderation.report_resolved",
  ],
  reminders: ["learning.reminder", "quiz.assigned"],
  // Live workshops: your registration, reminders, the recording.
  workshops: [
    "workshop.registered",
    "workshop.reminder",
    "workshop.recording_ready",
    "workshop.announced",
  ],
  achievements: [
    "certificate.generated",
    "learning.goal_completed",
    "learning.streak_milestone",
    "quiz.attempt.passed",
    "quiz.attempt.failed_final",
  ],
  purchases: [
    "purchase.completed",
    "payment.failed",
    "refund.completed",
    "emi.due",
  ],
  // In the app only: someone @mentioned you in a chat group.
  // "chat.message": a new chat message, sent as a phone push only (the
  // chat itself is the in-app view). Turning it off for `push` silences
  // chat pushes everywhere; each chat can also be muted on its own.
  // "chat.task_reminder": the daily 10:00 note about open chat tasks.
  // "chat.task_assigned": someone gave you a chat task.
  chat: [
    "chat.mentioned",
    "chat.message",
    "chat.task_reminder",
    "chat.task_assigned",
  ],
  // The tasks module: given or forwarded a task, a comment on one of yours,
  // a task you gave was finished, and the daily 10:00 note.
  tasks: ["task.assigned", "task.commented", "task.done", "task.reminder"],
  // The academy's own emails: offers, launches, newsletters, automations.
  marketing: ["marketing.email"],
} as const;

/**
 * The only notifications sent during quiet hours: someone may be in the
 * account, or the account was shut. Everything else waits for the morning.
 */
export const QUIET_HOURS_URGENT_TYPES: readonly string[] = [
  "auth.account_deactivated",
  "auth.ai_app_connected",
  "auth.mfa_enabled",
  "auth.passkey_added",
  "auth.session_revoked",
  "drm.watch_warning",
  "moderation.user_suspended",
];

export type OptionalNotificationGroup =
  keyof typeof OPTIONAL_NOTIFICATION_GROUPS;

export const OPTIONAL_NOTIFICATION_TYPES: readonly string[] = Object.values(
  OPTIONAL_NOTIFICATION_GROUPS,
).flat();

/**
 * Names the settings page saved before it shared this list, mapped to the
 * type they were meant to control. A stored opt-out under an old name still
 * applies to the real type, so nobody has to redo their settings.
 */
export const LEGACY_NOTIFICATION_TYPE_ALIASES: Readonly<
  Record<string, string>
> = {
  "discussion.reply_created": "comment.replied",
  "discussion.answer_accepted": "qa.answered",
  "quiz.assigned": "assignment.reminder",
};

/** Every type name a preference may be stored under. */
export function isKnownNotificationPreferenceType(type: string): boolean {
  return (
    OPTIONAL_NOTIFICATION_TYPES.includes(type) ||
    Object.values(LEGACY_NOTIFICATION_TYPE_ALIASES).includes(type)
  );
}

/** The group each optional type belongs to, for one-click unsubscribe. */
export const OPTIONAL_NOTIFICATION_GROUP_OF_TYPE: Readonly<
  Record<string, OptionalNotificationGroup>
> = Object.fromEntries(
  (
    Object.entries(OPTIONAL_NOTIFICATION_GROUPS) as [
      OptionalNotificationGroup,
      readonly string[],
    ][]
  ).flatMap(([group, types]) => types.map((type) => [type, group] as const)),
);

export function optionalNotificationGroupOf(
  type: string,
): OptionalNotificationGroup | null {
  return OPTIONAL_NOTIFICATION_GROUP_OF_TYPE[type] ?? null;
}

export function isOptionalNotificationGroup(
  value: string,
): value is OptionalNotificationGroup {
  return Object.hasOwn(OPTIONAL_NOTIFICATION_GROUPS, value);
}

/** How the settings page and the unsubscribe page name each group. */
export const OPTIONAL_NOTIFICATION_GROUP_LABELS: Readonly<
  Record<OptionalNotificationGroup, string>
> = {
  courseUpdates: "Course updates",
  discussions: "Discussion replies and mentions",
  reminders: "Learning reminders",
  achievements: "Achievements",
  purchases: "Purchase and payment emails",
  chat: "Chat",
  tasks: "Tasks",
  marketing: "Offers and announcements",
  workshops: "Workshop invitations and reminders",
};
