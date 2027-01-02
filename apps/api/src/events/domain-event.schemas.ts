import { challengeCompletedEventSchema } from "@veolms/contracts";
import { z } from "zod";

export const coursePublishedEventSchema = z.strictObject({
  courseId: z.uuid(),
  courseSlug: z.string().min(1).max(160),
  courseTitle: z.string().min(1).max(255),
  creatorUserId: z.uuid(),
  /**
   * The admin chose to notify the course's learners (the publish popup's
   * box, or "Send notification" later). Absent (events from before): no.
   */
  notifyLearners: z.boolean().optional(),
});

export const paymentCompletedEventSchema = z.strictObject({
  paymentId: z.uuid(),
  orderId: z.uuid(),
  orderNumber: z.string().min(1).max(100),
  recipientUserId: z.uuid(),
  totalAmount: z.number().int().nonnegative(),
  currency: z.string().length(3),
  itemTitles: z.array(z.string().min(1).max(255)).min(1).max(100),
});

export const paymentFailedEventSchema = z.strictObject({
  paymentId: z.uuid(),
  orderId: z.uuid(),
  orderNumber: z.string().min(1).max(100),
  recipientUserId: z.uuid(),
  reason: z.string().min(1).max(1000),
});

export const refundCompletedEventSchema = z.strictObject({
  refundId: z.uuid(),
  orderId: z.uuid(),
  orderNumber: z.string().min(1).max(100),
  recipientUserId: z.uuid(),
  amount: z.number().int().positive(),
  currency: z.string().length(3),
});

/** An EMI whose month has come and that is not paid yet. */
export const emiDueEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  courseSlug: z.string().min(1),
  courseTitle: z.string().min(1),
  /** The EMI to pay next, of `of`. */
  number: z.number().int().positive(),
  of: z.number().int().positive(),
  /** In paise. */
  amount: z.number().int().positive(),
});

export const videoProcessingEventSchema = z.strictObject({
  mediaId: z.uuid(),
  recipientUserId: z.uuid(),
  filename: z.string().min(1).max(255),
  error: z.string().min(1).max(2000).optional(),
});

export const authMfaEnabledEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
});

export const authPasskeyAddedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  passkeyId: z.uuid(),
});

export const authAiAppConnectedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  connectionId: z.uuid(),
  appName: z.string(),
  returnHost: z.string().nullable(),
});

export const aiConfirmAskedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  confirmId: z.uuid(),
  appName: z.string().nullable(),
  summary: z.string(),
});

export const authSessionRevokedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  sessionId: z.uuid(),
});

export const authAccountDeactivatedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
});

/**
 * Where a discussion comment is, for the mention and reply emails. Optional:
 * events written before they were added are still delivered, as before.
 */
const discussionEmailContext = {
  lessonTitle: z.string().min(1).max(255).optional(),
  courseTitle: z.string().min(1).max(255).optional(),
  /** When the comment or reply was posted (ISO 8601). */
  occurredAt: z.string().min(1).max(40).optional(),
};

export const userMentionedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  actorName: z.string().min(1).max(255),
  context: z.string().min(1).max(1000),
  deepLink: z
    .string()
    .min(1)
    .max(1000)
    .regex(/^\/(?!\/)/u, "Deep links must be internal application paths."),
  ...discussionEmailContext,
  /** The mention is in a reply, not in the comment itself. */
  inReply: z.boolean().optional(),
});

export const certificateGeneratedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  courseTitle: z.string().min(1).max(255),
  certificateId: z.uuid(),
  /** The code of the certificate page, `/verify/<code>`. */
  certificateCode: z
    .string()
    .regex(/^[0-9A-Z]{16,32}$/u)
    .optional(),
});

/** A learner finished a lesson (once per learner and lesson). */
export const learningLessonCompletedEventSchema = z.strictObject({
  userId: z.uuid(),
  courseId: z.uuid(),
  lessonId: z.uuid(),
});

export const discussionReplyCreatedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  actorName: z.string().min(1).max(255),
  threadTitle: z.string().min(1).max(255),
  replySnippet: z.string().min(1).max(1000),
  deepLink: z
    .string()
    .min(1)
    .max(1000)
    .regex(/^\/(?!\/)/u, "Deep links must be internal application paths."),
  ...discussionEmailContext,
  /**
   * Whose comment was replied to: the recipient's own ("author"), or one
   * they follow ("follower").
   */
  recipientRole: z.enum(["author", "follower"]).optional(),
  /** The comment that was replied to, as the recipient will recognise it. */
  originalSnippet: z.string().min(1).max(1000).optional(),
});

export const discussionAnswerAcceptedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  actorName: z.string().min(1).max(255),
  threadTitle: z.string().min(1).max(255),
  deepLink: z
    .string()
    .min(1)
    .max(1000)
    .regex(/^\/(?!\/)/u, "Deep links must be internal application paths."),
});

export const moderationContentModeratedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  contentType: z.enum(["thread", "reply", "note"]),
  action: z.string().min(1).max(50),
  reason: z.string().max(1000).optional().nullable(),
});

export const moderationUserSuspendedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  scope: z.string().min(1).max(50),
  reason: z.string().min(1).max(1000),
  expiresAt: z.string().optional().nullable(),
});

/**
 * The key server's warning to a learner who took more video than anyone can
 * watch in an hour (cloud plugin-drm). Level 1 is the warning; level 2 and
 * above also pause the learner's video until `blockedUntil`.
 */
export const drmWatchWarningEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  level: z.number().int().min(1).max(99),
  usedMinutes: z.number().int().min(0).max(100000),
  budgetMinutes: z.number().int().min(1).max(100000),
  blockedUntil: z.string().optional().nullable(),
});

export const moderationUserUnsuspendedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  reason: z.string().max(1000).optional().nullable(),
});

export const moderationReportResolvedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  targetType: z.string().min(1).max(50),
  status: z.string().min(1).max(50),
  actionTaken: z.string().max(500).optional().nullable(),
});

/** Support staff answered a learner's report or feedback. */
const internalDeepLink = z
  .string()
  .min(1)
  .max(1000)
  .regex(/^\/(?!\/)/u, "Deep links must be internal application paths.");

/** Someone @mentioned the recipient in a chat group (in the app only). */
export const chatMentionedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  actorName: z.string().min(1).max(255),
  roomTitle: z.string().min(1).max(255),
  snippet: z.string().min(1).max(500),
  deepLink: internalDeepLink,
});

/**
 * The daily 10:00 note. For unassigned tasks: this many open tasks in one
 * chat (`roomTitle`). For an assignee: this many tasks to do, across their
 * chats, `overdueCount` of them late (no `roomTitle`).
 */
export const chatTaskReminderEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  roomTitle: z.string().min(1).max(255).optional(),
  openCount: z.number().int().min(1),
  overdueCount: z.number().int().min(0).optional(),
  deepLink: internalDeepLink,
});

/** Someone gave the recipient a chat task. */
export const chatTaskAssignedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  actorName: z.string().min(1).max(255),
  roomTitle: z.string().min(1).max(255),
  taskTitle: z.string().min(1).max(255),
  deepLink: internalDeepLink,
});

/** Someone gave the recipient a task, or forwarded one to them. */
export const taskAssignedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  actorName: z.string().min(1).max(255),
  taskTitle: z.string().min(1).max(255),
  forwarded: z.boolean(),
  deepLink: internalDeepLink,
});

/** A comment on a task the recipient owns, made or gave. */
export const taskCommentedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  actorName: z.string().min(1).max(255),
  taskTitle: z.string().min(1).max(255),
  snippet: z.string().max(255),
  deepLink: internalDeepLink,
});

/** A task the recipient made or gave was finished. */
export const taskDoneEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  actorName: z.string().min(1).max(255),
  taskTitle: z.string().min(1).max(255),
  deepLink: internalDeepLink,
});

/** A task was for the owner of an area, and nobody is there to take it. */
export const taskUnassignedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  taskTitle: z.string().min(1).max(255),
  deepLink: internalDeepLink,
});

/** The daily 10:00 note: tasks to do, and how many are late. */
export const taskReminderEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  openCount: z.number().int().min(1),
  overdueCount: z.number().int().min(0),
  deepLink: internalDeepLink,
});

/** A learner was restricted across all chats by someone who is not a chat manager. */
export const chatPlatformRestrictionEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  actorName: z.string().min(1).max(255),
  targetName: z.string().min(1).max(255),
  restriction: z.enum(["mute", "ban", "no_direct"]),
  reason: z.string().min(1).max(40),
  deepLink: internalDeepLink,
});

export const supportReplyPostedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  ticketId: z.uuid(),
  ticketNumber: z.number().int(),
  ticketKind: z.enum(["problem", "feedback"]),
  replySnippet: z.string().max(300),
  /** False for feedback sent with "don't contact me": in the app only. */
  emailAllowed: z.boolean().optional(),
});

/** Staff extended a learner's access to a course. */
export const accessValidityExtendedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  courseId: z.uuid(),
  courseTitle: z.string().min(1).max(255),
  courseSlug: z.string().min(1).max(160),
  /** The new end; null for lifetime. */
  validUntil: z.string().nullable(),
});

/** A report or feedback given to a team member by someone else. */
export const supportAssignedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  ticketId: z.uuid(),
  ticketNumber: z.number().int(),
  ticketKind: z.enum(["problem", "feedback"]),
  ticketTitle: z.string().max(200),
  assignedByName: z.string().min(1).max(255),
  /** This many people reported it in a few minutes: told of once. */
  reports: z.number().int().positive().optional(),
});

/** The developer task made from a ticket is done. */
export const supportTaskDoneEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  ticketNumber: z.number().int(),
  taskTitle: z.string().min(1).max(255),
  actorName: z.string().min(1).max(255),
  deepLink: internalDeepLink,
});

/** A new report or feedback item was sent to the support team. */
export const supportTicketCreatedEventSchema = z.strictObject({
  recipientUserIds: z.array(z.uuid()).min(1).max(200),
  ticketId: z.uuid(),
  ticketNumber: z.number().int(),
  ticketKind: z.enum(["problem", "feedback"]),
  ticketTitle: z.string().max(200),
  reports: z.number().int().positive().optional(),
  /** Its owner and backup are away or left the team. */
  nobodyThere: z.boolean().optional(),
  /** For admins who may not read tickets: they set who has the area. */
  outside: z.boolean().optional(),
});

/** A learner answered on a ticket through the Veo Agent. */
export const supportLearnerRepliedEventSchema = z.strictObject({
  recipientUserIds: z.array(z.uuid()).min(1).max(200),
  ticketId: z.uuid(),
  ticketNumber: z.number().int(),
  ticketKind: z.enum(["problem", "feedback"]),
  learnerName: z.string().min(1).max(255),
  replySnippet: z.string().max(300),
});

/** Someone wrote to our WhatsApp number in a chat that was read. */
export const whatsAppMessageReceivedEventSchema = z.strictObject({
  recipientUserIds: z.array(z.uuid()).min(1).max(200),
  chatId: z.uuid(),
  name: z.string().min(1).max(255),
  preview: z.string().min(1).max(120),
});

export const quizAttemptPassedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  courseId: z.uuid(),
  courseTitle: z.string().min(1).max(255),
  courseSlug: z.string().min(1).max(160),
  quizId: z.uuid(),
  quizTitle: z.string().min(1).max(255),
  score: z.number().nonnegative(),
  maxScore: z.number().positive(),
  scorePercentage: z.number().min(0).max(100),
  deepLink: z
    .string()
    .min(1)
    .max(1000)
    .regex(/^\/(?!\/)/u, "Deep links must be internal application paths."),
});

export const quizAttemptFailedFinalEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  courseId: z.uuid(),
  courseTitle: z.string().min(1).max(255),
  courseSlug: z.string().min(1).max(160),
  quizId: z.uuid(),
  quizTitle: z.string().min(1).max(255),
  maxAttempts: z.number().int().positive(),
  scorePercentage: z.number().min(0).max(100),
  deepLink: z
    .string()
    .min(1)
    .max(1000)
    .regex(/^\/(?!\/)/u, "Deep links must be internal application paths."),
});

export const quizAssignedEventSchema = z.strictObject({
  courseId: z.uuid(),
  courseTitle: z.string().min(1).max(255),
  courseSlug: z.string().min(1).max(160),
  quizId: z.uuid(),
  quizTitle: z.string().min(1).max(255),
  lessonId: z.uuid(),
  lessonTitle: z.string().min(1).max(255),
  deepLink: z
    .string()
    .min(1)
    .max(1000)
    .regex(/^\/(?!\/)/u, "Deep links must be internal application paths."),
});

export const learningGoalCompletedEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  dailyGoalMinutes: z.number().int().positive(),
  /** Learner-local calendar date (YYYY-MM-DD) the goal was completed on. */
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
});

export const learningStreakMilestoneEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  streakDays: z.number().int().positive(),
});

export const learningReminderEventSchema = z.strictObject({
  recipientUserId: z.uuid(),
  dailyGoalMinutes: z.number().int().positive(),
  /** Current streak that tonight's inactivity would break (0 = none). */
  streakDays: z.number().int().nonnegative(),
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
});

export const workshopRegisteredEventSchema = z.strictObject({
  workshopId: z.uuid(),
  workshopSlug: z.string().min(1),
  workshopTitle: z.string().min(1),
  recipientUserId: z.uuid(),
  /** The next session; null when every session is already over. */
  startsAt: z.iso.datetime().nullable(),
  endsAt: z.iso.datetime().nullable(),
  timeZone: z.string().nullable(),
  sessionCount: z.number().int().nonnegative(),
  /** Set for a meeting invitation: who invited them and the room. */
  meeting: z
    .strictObject({
      inviterName: z.string(),
      sessionId: z.uuid(),
      startsNow: z.boolean(),
      /** calendar: invite by email; email: link only; app: no email. */
      notify: z.enum(["calendar", "email", "app"]).optional(),
    })
    .optional(),
});

export const workshopReminderEventSchema = z.strictObject({
  workshopId: z.uuid(),
  workshopSlug: z.string().min(1),
  workshopTitle: z.string().min(1),
  sessionId: z.uuid(),
  sessionTitle: z.string().nullable(),
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  timeZone: z.string().min(1),
  /** A day before, an hour before, or at the start. */
  window: z.enum(["day", "hour", "now"]),
  /** Who the workshop is for; "everyone" is reminded in the app only. */
  audience: z.enum(["everyone", "course", "paid", "invited"]).optional(),
});

export const workshopRecordingReadyEventSchema = z.strictObject({
  workshopId: z.uuid(),
  workshopSlug: z.string().min(1),
  workshopTitle: z.string().min(1),
  sessionId: z.uuid(),
  sessionTitle: z.string().nullable(),
  mediaId: z.uuid(),
  /** For a course workshop: the course lesson to watch it in. */
  lessonPath: z.string().nullable().optional(),
});

/** A change registrants must hear about: the workshop was cancelled or moved. */
export const workshopUpdatedEventSchema = z.strictObject({
  workshopId: z.uuid(),
  workshopSlug: z.string().min(1),
  workshopTitle: z.string().min(1),
  change: z.enum(["cancelled", "rescheduled"]),
  reason: z.string().nullable(),
  /** Paid registrations are being refunded (cancellations only). */
  refunding: z.boolean(),
  /** The next session after the change, if any. */
  startsAt: z.iso.datetime().nullable(),
  endsAt: z.iso.datetime().nullable(),
  timeZone: z.string().nullable(),
  /** Whom it was for before the change: they planned around the old time. */
  audienceBefore: z
    .strictObject({
      courseId: z.uuid().nullable(),
      priceMinor: z.number().int().nullable(),
    })
    .optional(),
  /** Set for a meeting: worded as one, not as a workshop. */
  meeting: z.boolean().optional(),
});

/** An outgoing webhook was stopped, and waits for someone to look at it. */
export const webhookHeldEventSchema = z.strictObject({
  webhookId: z.uuid(),
  name: z.string().min(1),
  host: z.string().min(1),
  reason: z.enum(["failing", "gone", "secret_unreadable"]),
});

/** Veo could not read too many of the messages it was sent lately. */
export const veoAgentFailingEventSchema = z.strictObject({
  failed: z.number().int().positive(),
  total: z.number().int().positive(),
  minutes: z.number().int().positive(),
});

/** A chat with Veo that a team member answers waits for them. */
export const veoAgentTakeoverEventSchema = z.strictObject({
  reason: z.enum(["message", "idle", "idle_admins"]),
  roomId: z.uuid(),
  takenBy: z.uuid().nullable(),
  learnerName: z.string(),
});

/** Someone turned off a group of emails from an email's unsubscribe link. */
export const emailUnsubscribedEventSchema = z.strictObject({
  userId: z.uuid(),
  username: z.string().nullable(),
  name: z.string(),
  email: z.string().nullable(),
  group: z.string().min(1),
  groupLabel: z.string().min(1),
});

/** A workshop was published: tell its course's learners, or everyone. */
export const workshopAnnouncedEventSchema = z.strictObject({
  workshopId: z.uuid(),
  workshopSlug: z.string().min(1),
  workshopTitle: z.string().min(1),
  /** course: its learners; registered: everyone in it; all: every learner. */
  audience: z.enum(["course", "registered", "all"]),
  courseTitle: z.string().nullable(),
  priceMinor: z.number().int().nonnegative().nullable(),
  currency: z.string().length(3),
  startsAt: z.iso.datetime().nullable(),
  endsAt: z.iso.datetime().nullable(),
  timeZone: z.string().nullable(),
  /** Added 9 Dec 2026 for the fuller email; older events lack them. */
  summary: z.string().nullable().optional(),
  sessionCount: z.number().int().nonnegative().optional(),
  delivery: z.enum(["external", "live"]).optional(),
  /** Sent again by staff (not the first publish). */
  resend: z.boolean().optional(),
});

/** A learner finished a phase of a coding challenge (once per phase). */
export const codingChallengePhaseCompletedEventSchema =
  challengeCompletedEventSchema;
