import {
  authMfaEnabledEventSchema,
  authAccountDeactivatedEventSchema,
  aiConfirmAskedEventSchema,
  authAiAppConnectedEventSchema,
  authPasskeyAddedEventSchema,
  authSessionRevokedEventSchema,
  certificateGeneratedEventSchema,
  learningLessonCompletedEventSchema,
  codingChallengePhaseCompletedEventSchema,
  chatMentionedEventSchema,
  chatTaskAssignedEventSchema,
  taskAssignedEventSchema,
  taskCommentedEventSchema,
  taskDoneEventSchema,
  taskUnassignedEventSchema,
  taskReminderEventSchema,
  chatTaskReminderEventSchema,
  chatPlatformRestrictionEventSchema,
  coursePublishedEventSchema,
  discussionAnswerAcceptedEventSchema,
  discussionReplyCreatedEventSchema,
  learningGoalCompletedEventSchema,
  learningReminderEventSchema,
  learningStreakMilestoneEventSchema,
  moderationContentModeratedEventSchema,
  moderationReportResolvedEventSchema,
  supportAssignedEventSchema,
  supportTaskDoneEventSchema,
  supportLearnerRepliedEventSchema,
  supportReplyPostedEventSchema,
  supportTicketCreatedEventSchema,
  whatsAppMessageReceivedEventSchema,
  accessValidityExtendedEventSchema,
  drmWatchWarningEventSchema,
  moderationUserSuspendedEventSchema,
  moderationUserUnsuspendedEventSchema,
  paymentCompletedEventSchema,
  paymentFailedEventSchema,
  quizAssignedEventSchema,
  quizAttemptFailedFinalEventSchema,
  quizAttemptPassedEventSchema,
  refundCompletedEventSchema,
  emiDueEventSchema,
  userMentionedEventSchema,
  videoProcessingEventSchema,
  workshopRegisteredEventSchema,
  workshopReminderEventSchema,
  workshopRecordingReadyEventSchema,
  workshopUpdatedEventSchema,
  workshopAnnouncedEventSchema,
  emailUnsubscribedEventSchema,
  veoAgentFailingEventSchema,
  veoAgentTakeoverEventSchema,
  webhookHeldEventSchema,
} from "../../events/domain-event.schemas.ts";
import type { Json } from "@veolms/database";

import type {
  NotificationHandlerDependencies,
  NotificationIntent,
} from "./notifications.types.ts";

/** The course's admin turned quiz notifications on (course settings). */
async function quizNotificationsOn(
  dependencies: NotificationHandlerDependencies,
  courseId: string,
): Promise<boolean> {
  return (await dependencies.quizNotificationsEnabled?.(courseId)) === true;
}

export class UnknownNotificationEventError extends Error {
  constructor(eventType: string) {
    super(`No notification handler is registered for event "${eventType}".`);
    this.name = "UnknownNotificationEventError";
  }
}

type NotificationHandler = (
  payload: Json,
  dependencies: NotificationHandlerDependencies,
) => Promise<NotificationIntent[]>;

const commonChannels = ["in_app", "email"] as const;

// Notifications sent to everyone in a course can be kept off email
// (NOTIFICATION_COURSE_WIDE_EMAIL), so one event cannot mail thousands at once.
function courseWideChannels(dependencies: NotificationHandlerDependencies) {
  return dependencies.courseWideEmail === false
    ? (["in_app"] as const)
    : commonChannels;
}

/**
 * The lecture, course and time a discussion email shows, where the event
 * has them (events from before they were added do not).
 */
function discussionEmailData(event: {
  lessonTitle?: string | undefined;
  courseTitle?: string | undefined;
  occurredAt?: string | undefined;
}): Record<string, string> {
  const data: Record<string, string> = {};
  if (event.lessonTitle) data.lessonTitle = event.lessonTitle;
  if (event.courseTitle) data.courseTitle = event.courseTitle;
  if (event.occurredAt) data.occurredAt = event.occurredAt;
  return data;
}

const notificationHandlers: Record<string, NotificationHandler> = {
  "course.published": async (payload, dependencies) => {
    const event = coursePublishedEventSchema.parse(payload);
    // Only when the admin asked for it (publish popup, or "Send
    // notification" later): every republish used to notify every learner.
    if (event.notifyLearners !== true) return [];
    const recipientUserIds =
      await dependencies.listActiveCourseRecipientUserIds(event.courseId);
    return recipientUserIds.map((recipientUserId) => ({
      recipientUserId,
      type: "course.published",
      category: "learning",
      templateKey: "course.published",
      templateData: { courseTitle: event.courseTitle },
      channels: courseWideChannels(dependencies),
      push: dependencies.courseWidePush !== false,
      lane: "bulk",
      mandatory: false,
      deepLink: `/courses/${event.courseSlug}`,
    }));
  },
  "payment.completed": async (payload) => {
    const event = paymentCompletedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "purchase.completed",
        category: "transactional",
        templateKey: "purchase.completed",
        templateData: {
          orderNumber: event.orderNumber,
          totalAmount: event.totalAmount,
          currency: event.currency,
          itemTitles: event.itemTitles,
        },
        channels: commonChannels,
        mandatory: false,
        deepLink: "/orders",
        // The purchase email carries the order's invoice.
        emailAttachments: [{ kind: "order-invoice", orderId: event.orderId }],
      },
    ];
  },
  "payment.failed": async (payload) => {
    const event = paymentFailedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "payment.failed",
        category: "transactional",
        templateKey: "payment.failed",
        templateData: {
          orderNumber: event.orderNumber,
          reason: event.reason,
        },
        channels: commonChannels,
        mandatory: false,
        deepLink: "/orders",
      },
    ];
  },
  "refund.completed": async (payload) => {
    const event = refundCompletedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "refund.completed",
        category: "transactional",
        templateKey: "refund.completed",
        templateData: {
          orderNumber: event.orderNumber,
          amount: event.amount,
          currency: event.currency,
        },
        channels: commonChannels,
        mandatory: false,
        deepLink: "/orders",
      },
    ];
  },
  "emi.due": async (payload) => {
    const event = emiDueEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "emi.due",
        category: "transactional",
        templateKey: "emi.due",
        templateData: {
          courseTitle: event.courseTitle,
          number: event.number,
          of: event.of,
          amount: event.amount,
        },
        channels: commonChannels,
        mandatory: false,
        deepLink: `/courses/${event.courseSlug}`,
      },
    ];
  },
  "video.processing_completed": async (payload) => {
    const event = videoProcessingEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "video.processing_completed",
        category: "system",
        templateKey: "video.processing_completed",
        templateData: { filename: event.filename },
        channels: commonChannels,
        mandatory: false,
        deepLink: "/courses",
      },
    ];
  },
  "video.processing_failed": async (payload) => {
    const event = videoProcessingEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "video.processing_failed",
        category: "system",
        templateKey: "video.processing_failed",
        templateData: {
          filename: event.filename,
          error: event.error ?? "Please try again.",
        },
        channels: commonChannels,
        mandatory: false,
        deepLink: "/courses",
      },
    ];
  },
  "auth.mfa_enabled": async (payload) => {
    const event = authMfaEnabledEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "auth.mfa_enabled",
        category: "system",
        templateKey: "auth.mfa_enabled",
        templateData: {},
        channels: commonChannels,
        mandatory: true,
        deepLink: "/settings/security",
      },
    ];
  },
  "auth.passkey_added": async (payload) => {
    const event = authPasskeyAddedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "auth.passkey_added",
        category: "system",
        templateKey: "auth.passkey_added",
        templateData: {},
        channels: commonChannels,
        mandatory: true,
        deepLink: "/settings/security",
      },
    ];
  },
  "auth.ai_app_connected": async (payload) => {
    const event = authAiAppConnectedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "auth.ai_app_connected",
        category: "system",
        templateKey: "auth.ai_app_connected",
        templateData: {
          // The app's own claim, and as long as it likes.
          appName: event.appName.slice(0, 60).replace(/\p{Cs}$/u, ""),
          returnHost: event.returnHost ?? "",
        },
        channels: commonChannels,
        mandatory: true,
        // shortcut: the Connected apps page is not built yet, point there
        // once its screens are.
        deepLink: "/settings/security",
      },
    ];
  },
  "ai.confirm_asked": async (payload) => {
    const event = aiConfirmAskedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "ai.confirm_asked",
        category: "system",
        templateKey: "ai.confirm_asked",
        templateData: {
          // The app's own claim, and as long as it likes.
          appName: event.appName?.slice(0, 60) ?? "",
          summary: event.summary,
        },
        channels: ["in_app"] as const,
        mandatory: true,
        deepLink: `/confirm/${event.confirmId}`,
      },
    ];
  },
  "auth.session_revoked": async (payload) => {
    const event = authSessionRevokedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "auth.session_revoked",
        category: "system",
        templateKey: "auth.session_revoked",
        templateData: {},
        channels: commonChannels,
        mandatory: true,
        deepLink: "/settings/security",
      },
    ];
  },
  "auth.account_deactivated": async (payload) => {
    const event = authAccountDeactivatedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "auth.account_deactivated",
        category: "system",
        templateKey: "auth.account_deactivated",
        templateData: {},
        channels: ["email"],
        mandatory: true,
        deepLink: null,
      },
    ];
  },
  "user.mentioned": async (payload) => {
    const event = userMentionedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "user.mentioned",
        category: "social",
        templateKey: "user.mentioned",
        templateData: {
          actorName: event.actorName,
          context: event.context,
          ...discussionEmailData(event),
          ...(event.inReply ? { inReply: "true" } : {}),
        },
        channels: commonChannels,
        mandatory: false,
        deepLink: event.deepLink,
      },
    ];
  },
  "certificate.generated": async (payload) => {
    const event = certificateGeneratedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "certificate.generated",
        category: "learning",
        templateKey: "certificate.generated",
        templateData: { courseTitle: event.courseTitle },
        channels: commonChannels,
        mandatory: false,
        // The certificate itself, drawn when the email goes out.
        emailAttachments: [
          { kind: "certificate-pdf", certificateId: event.certificateId },
        ],
        deepLink: event.certificateCode
          ? `/verify/${event.certificateCode}`
          : "/certificates",
      },
    ];
  },
  // Not a notification: a finished lesson may complete the share a course's
  // certificate asks for; the certificate is then issued, and its own
  // event (certificate.generated) tells the learner. It may also be the
  // course's last. Neither stops the other, and what failed is tried again.
  "learning.lesson_completed": async (payload, dependencies) => {
    const event = learningLessonCompletedEventSchema.parse(payload);
    const [issued] = await Promise.allSettled([
      dependencies.autoIssueCertificate?.(event.userId, event.courseId),
    ]);
    await dependencies.noteCourseCompletion?.(event.userId, event.courseId);
    if (issued.status === "rejected") throw issued.reason;
    return [];
  },
  // Not a notification: the learner sees the finished phase on the challenge.
  // An event with no handler is marked failed for good, so it has this one.
  "coding_challenge.phase_completed": async (payload) => {
    codingChallengePhaseCompletedEventSchema.parse(payload);
    return [];
  },
  "discussion.reply_created": async (payload) => {
    const event = discussionReplyCreatedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "discussion.reply_created",
        category: "social",
        templateKey: "discussion.reply_created",
        templateData: {
          actorName: event.actorName,
          threadTitle: event.threadTitle,
          replySnippet: event.replySnippet,
          ...discussionEmailData(event),
          ...(event.recipientRole
            ? { recipientRole: event.recipientRole }
            : {}),
          ...(event.originalSnippet
            ? { originalSnippet: event.originalSnippet }
            : {}),
        },
        channels: commonChannels,
        mandatory: false,
        deepLink: event.deepLink,
      },
    ];
  },
  "discussion.answer_accepted": async (payload) => {
    const event = discussionAnswerAcceptedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "discussion.answer_accepted",
        category: "social",
        templateKey: "discussion.answer_accepted",
        templateData: {
          actorName: event.actorName,
          threadTitle: event.threadTitle,
        },
        channels: commonChannels,
        mandatory: false,
        deepLink: event.deepLink,
      },
    ];
  },
  "moderation.content_moderated": async (payload) => {
    const event = moderationContentModeratedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "moderation.content_moderated",
        category: "system",
        templateKey: "moderation.content_moderated",
        templateData: {
          contentType: event.contentType,
          action: event.action,
          ...(event.reason ? { reason: event.reason } : {}),
        },
        channels: commonChannels,
        mandatory: true,
        deepLink: "/discussions",
      },
    ];
  },
  "moderation.user_suspended": async (payload) => {
    const event = moderationUserSuspendedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "moderation.user_suspended",
        category: "system",
        templateKey: "moderation.user_suspended",
        templateData: {
          scope: event.scope,
          reason: event.reason,
          ...(event.expiresAt ? { expiresAt: event.expiresAt } : {}),
        },
        channels: commonChannels,
        mandatory: true,
        deepLink: "/discussions",
      },
    ];
  },
  "drm.watch_warning": async (payload) => {
    const event = drmWatchWarningEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "drm.watch_warning",
        category: "system",
        templateKey: "drm.watch_warning",
        templateData: {
          level: event.level,
          usedMinutes: event.usedMinutes,
          budgetMinutes: event.budgetMinutes,
          ...(event.blockedUntil ? { blockedUntil: event.blockedUntil } : {}),
        },
        // A security notice: it cannot be switched off.
        channels: commonChannels,
        mandatory: true,
        deepLink: null,
      },
    ];
  },
  "moderation.user_unsuspended": async (payload) => {
    const event = moderationUserUnsuspendedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "moderation.user_unsuspended",
        category: "system",
        templateKey: "moderation.user_unsuspended",
        templateData: {
          ...(event.reason ? { reason: event.reason } : {}),
        },
        channels: commonChannels,
        mandatory: true,
        deepLink: "/discussions",
      },
    ];
  },
  "moderation.report_resolved": async (payload) => {
    const event = moderationReportResolvedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "moderation.report_resolved",
        category: "system",
        templateKey: "moderation.report_resolved",
        templateData: {
          targetType: event.targetType,
          status: event.status,
          ...(event.actionTaken ? { actionTaken: event.actionTaken } : {}),
        },
        channels: commonChannels,
        mandatory: false,
        deepLink: "/discussions",
      },
    ];
  },
  "chat.mentioned": async (payload) => {
    const event = chatMentionedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "chat.mentioned",
        category: "social",
        templateKey: "chat.mentioned",
        templateData: {
          actorName: event.actorName,
          roomTitle: event.roomTitle,
          snippet: event.snippet,
        },
        // Chat is live already; email for every mention would be noise.
        channels: ["in_app"] as const,
        mandatory: false,
        deepLink: event.deepLink,
      },
    ];
  },
  "chat.task_reminder": async (payload) => {
    const event = chatTaskReminderEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "chat.task_reminder",
        category: "social",
        templateKey: "chat.task_reminder",
        templateData: {
          ...(event.roomTitle ? { roomTitle: event.roomTitle } : {}),
          openCount: event.openCount,
          overdueCount: event.overdueCount ?? 0,
        },
        // In the app, and a phone push (PUSH_ROUTES); never email.
        channels: ["in_app"] as const,
        mandatory: false,
        deepLink: event.deepLink,
      },
    ];
  },
  "chat.task_assigned": async (payload) => {
    const event = chatTaskAssignedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "chat.task_assigned",
        category: "social",
        templateKey: "chat.task_assigned",
        templateData: {
          actorName: event.actorName,
          roomTitle: event.roomTitle,
          taskTitle: event.taskTitle,
        },
        channels: ["in_app"] as const,
        mandatory: false,
        deepLink: event.deepLink,
      },
    ];
  },
  "task.assigned": async (payload) => {
    const event = taskAssignedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "task.assigned",
        category: "social",
        templateKey: "task.assigned",
        templateData: {
          actorName: event.actorName,
          taskTitle: event.taskTitle,
          forwarded: event.forwarded ? 1 : 0,
        },
        channels: ["in_app"] as const,
        mandatory: false,
        deepLink: event.deepLink,
      },
    ];
  },
  "task.commented": async (payload) => {
    const event = taskCommentedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "task.commented",
        category: "social",
        templateKey: "task.commented",
        templateData: {
          actorName: event.actorName,
          taskTitle: event.taskTitle,
          snippet: event.snippet,
        },
        channels: ["in_app"] as const,
        mandatory: false,
        deepLink: event.deepLink,
      },
    ];
  },
  "task.done": async (payload) => {
    const event = taskDoneEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "task.done",
        category: "social",
        templateKey: "task.done",
        templateData: {
          actorName: event.actorName,
          taskTitle: event.taskTitle,
        },
        channels: ["in_app"] as const,
        mandatory: false,
        deepLink: event.deepLink,
      },
    ];
  },
  "task.unassigned": async (payload) => {
    const event = taskUnassignedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "task.unassigned",
        category: "transactional",
        templateKey: "task.unassigned",
        templateData: { taskTitle: event.taskTitle },
        channels: ["in_app"] as const,
        // Work that waits for somebody; not a preference.
        mandatory: true,
        deepLink: event.deepLink,
      },
    ];
  },
  "task.reminder": async (payload) => {
    const event = taskReminderEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "task.reminder",
        category: "social",
        templateKey: "task.reminder",
        templateData: {
          openCount: event.openCount,
          overdueCount: event.overdueCount,
        },
        // In the app, and a phone push (PUSH_ROUTES); never email.
        channels: ["in_app"] as const,
        mandatory: false,
        deepLink: event.deepLink,
      },
    ];
  },
  "chat.platform_restriction": async (payload) => {
    const event = chatPlatformRestrictionEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "chat.platform_restriction",
        category: "transactional",
        templateKey: "chat.platform_restriction",
        templateData: {
          actorName: event.actorName,
          targetName: event.targetName,
          restriction: event.restriction,
          reason: event.reason,
        },
        channels: ["in_app"] as const,
        // A staff alert (decision 5), not a preference.
        mandatory: true,
        deepLink: event.deepLink,
      },
    ];
  },
  "support.reply_posted": async (payload) => {
    const event = supportReplyPostedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "support.reply_posted",
        category: "transactional",
        templateKey: "support.reply_posted",
        templateData: {
          ticketNumber: String(event.ticketNumber),
          ticketKind: event.ticketKind,
          replySnippet: event.replySnippet,
        },
        channels:
          event.emailAllowed === false ? (["in_app"] as const) : commonChannels,
        // An answer to something the learner asked us; not a preference.
        mandatory: true,
        deepLink: `/support/${event.ticketId}`,
      },
    ];
  },
  "support.ticket_created": async (payload) => {
    const event = supportTicketCreatedEventSchema.parse(payload);
    return event.recipientUserIds.map((recipientUserId) => ({
      recipientUserId,
      type: "support.ticket_created",
      category: "transactional",
      templateKey: "support.ticket_created",
      templateData: {
        ticketNumber: String(event.ticketNumber),
        ticketKind: event.ticketKind,
        ticketTitle: event.ticketTitle,
        ...(event.reports ? { reports: event.reports } : {}),
        ...(event.nobodyThere ? { nobodyThere: "true" } : {}),
        ...(event.outside ? { outside: "true" } : {}),
      },
      channels: commonChannels,
      // Every support team member should know when new work arrives.
      mandatory: true,
      deepLink: event.outside
        ? "/platform/ai"
        : event.ticketKind === "feedback"
          ? "/support-inbox/feedback?ticket=" + event.ticketId
          : "/support-inbox?ticket=" + event.ticketId,
    }));
  },
  "support.learner_replied": async (payload) => {
    const event = supportLearnerRepliedEventSchema.parse(payload);
    return event.recipientUserIds.map((recipientUserId) => ({
      recipientUserId,
      type: "support.learner_replied",
      category: "transactional",
      templateKey: "support.learner_replied",
      templateData: {
        learnerName: event.learnerName,
        ticketNumber: String(event.ticketNumber),
        ticketKind: event.ticketKind,
        replySnippet: event.replySnippet,
      },
      channels: ["in_app"] as const,
      // Work of theirs that waits for them; not a preference.
      mandatory: true,
      deepLink:
        event.ticketKind === "feedback"
          ? `/support-inbox/feedback?ticket=${event.ticketId}`
          : `/support-inbox?ticket=${event.ticketId}`,
    }));
  },
  "whatsapp.message_received": async (payload, dependencies) => {
    const event = whatsAppMessageReceivedEventSchema.parse(payload);
    // Somebody had the chat open and has seen it already.
    if ((await dependencies.isWhatsAppChatUnread?.(event.chatId)) === false)
      return [];
    return event.recipientUserIds.map((recipientUserId) => ({
      recipientUserId,
      type: "whatsapp.message_received",
      category: "transactional",
      templateKey: "whatsapp.message_received",
      templateData: { name: event.name, preview: event.preview },
      // Never email; the phone push follows by itself.
      channels: ["in_app"] as const,
      mandatory: true,
      deepLink: `/chat/whatsapp/${event.chatId}`,
    }));
  },
  "access.validity_extended": async (payload) => {
    const event = accessValidityExtendedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "access.validity_extended",
        category: "transactional",
        templateKey: "access.validity_extended",
        templateData: {
          courseTitle: event.courseTitle,
          // Written out here: the email has no other way to show a date.
          validUntil: event.validUntil
            ? new Intl.DateTimeFormat("en-IN", {
                day: "numeric",
                month: "long",
                year: "numeric",
                timeZone: "Asia/Kolkata",
              }).format(new Date(event.validUntil))
            : "",
        },
        channels: commonChannels,
        // About the learner's own purchase; not a preference.
        mandatory: true,
        deepLink: `/courses/${event.courseSlug}/overview`,
      },
    ];
  },
  "support.assigned": async (payload) => {
    const event = supportAssignedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "support.assigned",
        category: "transactional",
        templateKey: "support.assigned",
        templateData: {
          ticketNumber: String(event.ticketNumber),
          ticketKind: event.ticketKind,
          ticketTitle: event.ticketTitle,
          assignedByName: event.assignedByName,
          ...(event.reports ? { reports: event.reports } : {}),
        },
        channels: commonChannels,
        // Work handed to a team member; not a preference.
        mandatory: true,
        deepLink:
          event.ticketKind === "feedback"
            ? `/support-inbox/feedback?ticket=${event.ticketId}`
            : `/support-inbox?ticket=${event.ticketId}`,
      },
    ];
  },
  "support.task_done": async (payload) => {
    const event = supportTaskDoneEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "support.task_done",
        category: "transactional",
        templateKey: "support.task_done",
        templateData: {
          ticketNumber: String(event.ticketNumber),
          taskTitle: event.taskTitle,
          actorName: event.actorName,
        },
        channels: ["in_app"] as const,
        // Their ticket waits for an answer; not a preference.
        mandatory: true,
        deepLink: event.deepLink,
      },
    ];
  },
  "quiz.attempt.passed": async (payload, dependencies) => {
    const event = quizAttemptPassedEventSchema.parse(payload);
    if (!(await quizNotificationsOn(dependencies, event.courseId))) return [];
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "quiz.attempt.passed",
        category: "learning",
        templateKey: "quiz.attempt_passed",
        templateData: {
          courseTitle: event.courseTitle,
          quizTitle: event.quizTitle,
          scorePercentage: event.scorePercentage,
        },
        channels: commonChannels,
        mandatory: false,
        deepLink: event.deepLink,
      },
    ];
  },
  "quiz.attempt.failed_final": async (payload, dependencies) => {
    const event = quizAttemptFailedFinalEventSchema.parse(payload);
    if (!(await quizNotificationsOn(dependencies, event.courseId))) return [];
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "quiz.attempt.failed_final",
        category: "learning",
        templateKey: "quiz.attempt_failed_final",
        templateData: {
          courseTitle: event.courseTitle,
          quizTitle: event.quizTitle,
          maxAttempts: event.maxAttempts,
          scorePercentage: event.scorePercentage,
        },
        channels: commonChannels,
        mandatory: false,
        deepLink: event.deepLink,
      },
    ];
  },
  "quiz.assigned": async (payload, dependencies) => {
    const event = quizAssignedEventSchema.parse(payload);
    // Only for a course whose admin turned quiz notifications on.
    if (!(await quizNotificationsOn(dependencies, event.courseId))) return [];
    const recipientUserIds =
      await dependencies.listActiveCourseRecipientUserIds(event.courseId);
    return recipientUserIds.map((recipientUserId) => ({
      recipientUserId,
      type: "quiz.assigned",
      category: "learning",
      templateKey: "quiz.assigned",
      templateData: {
        courseTitle: event.courseTitle,
        quizTitle: event.quizTitle,
        lessonTitle: event.lessonTitle,
      },
      channels: courseWideChannels(dependencies),
      push: dependencies.courseWidePush !== false,
      lane: "bulk",
      mandatory: false,
      deepLink: event.deepLink,
    }));
  },
  "learning.goal_completed": async (payload) => {
    const event = learningGoalCompletedEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "learning.goal_completed",
        category: "learning",
        templateKey: "learning.goal_completed",
        templateData: { goalLabel: formatGoalLabel(event.dailyGoalMinutes) },
        channels: commonChannels,
        mandatory: false,
        deepLink: "/",
      },
    ];
  },
  "workshop.registered": async (payload, dependencies) => {
    const event = workshopRegisteredEventSchema.parse(payload);
    // It may have been called off while the invitation waited.
    if (await dependencies.isCancelledMeeting?.(event.workshopId)) return [];
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "workshop.registered",
        category: "learning",
        templateKey: "workshop.registered",
        templateData: {
          workshopTitle: event.workshopTitle,
          workshopSlug: event.workshopSlug,
          startsAt: event.startsAt ?? "",
          endsAt: event.endsAt ?? "",
          timeZone: event.timeZone ?? "",
          sessionCount: event.sessionCount,
          ...(event.meeting
            ? {
                meeting: "yes",
                inviterName: event.meeting.inviterName,
                startsNow: event.meeting.startsNow ? "yes" : "",
              }
            : {}),
        },
        // The host chose how a meeting's people hear of it: in the app only,
        // or also by email (with a calendar invitation, or just the link).
        channels:
          event.meeting?.notify === "app"
            ? (["in_app"] as const)
            : commonChannels,
        mandatory: false,
        // A meeting opens straight in its room.
        deepLink: event.meeting
          ? `/workshops/${event.workshopSlug}/live/${event.meeting.sessionId}`
          : `/workshops/${event.workshopSlug}`,
        ...(event.meeting?.notify === "email"
          ? {}
          : {
              emailCalendar: {
                workshopId: event.workshopId,
                method: "REQUEST" as const,
                // The host asked for it to land in their calendars.
                ...(event.meeting?.notify === "calendar"
                  ? { always: true }
                  : {}),
              },
            }),
      },
    ];
  },
  "workshop.reminder": async (payload, dependencies) => {
    const event = workshopReminderEventSchema.parse(payload);
    // It may have been moved or cancelled while the reminder waited.
    if ((await dependencies.isWorkshopReminderCurrent?.(event)) === false) {
      const dropped =
        dependencies.claim &&
        (await dependencies.forgetWorkshopReminder?.(dependencies.claim));
      // Kept: its start time may have come back that moment. Then it is sent.
      if (dropped || !(await dependencies.isWorkshopReminderCurrent?.(event))) {
        return [];
      }
    }
    const recipientUserIds =
      (await dependencies.listWorkshopRegistrantUserIds?.(event.workshopId)) ??
      [];
    return recipientUserIds.map((recipientUserId) => ({
      recipientUserId,
      type: "workshop.reminder",
      category: "learning",
      templateKey: "workshop.reminder",
      templateData: {
        workshopTitle: event.workshopTitle,
        workshopSlug: event.workshopSlug,
        sessionTitle: event.sessionTitle ?? "",
        startsAt: event.startsAt,
        endsAt: event.endsAt,
        timeZone: event.timeZone,
        window: event.window,
      },
      channels:
        event.audience === "everyone" ? (["in_app"] as const) : commonChannels,
      mandatory: false,
      deepLink: `/workshops/${event.workshopSlug}`,
      // One notice to many learners: after sign-in codes and receipts.
      lane: "bulk" as const,
    }));
  },
  "workshop.recording_ready": async (payload, dependencies) => {
    const event = workshopRecordingReadyEventSchema.parse(payload);
    const recipientUserIds =
      (await dependencies.listWorkshopRegistrantUserIds?.(event.workshopId)) ??
      [];
    return recipientUserIds.map((recipientUserId) => ({
      recipientUserId,
      type: "workshop.recording_ready",
      category: "learning",
      templateKey: "workshop.recording_ready",
      templateData: {
        workshopTitle: event.workshopTitle,
        workshopSlug: event.workshopSlug,
        sessionTitle: event.sessionTitle ?? "",
      },
      channels: commonChannels,
      mandatory: false,
      deepLink: event.lessonPath ?? `/workshops/${event.workshopSlug}`,
      // One notice to many learners: after sign-in codes and receipts.
      lane: "bulk" as const,
    }));
  },
  "workshop.updated": async (payload, dependencies) => {
    const event = workshopUpdatedEventSchema.parse(payload);
    const recipientUserIds =
      (await dependencies.listWorkshopRegistrantUserIds?.(
        event.workshopId,
        event.audienceBefore,
      )) ?? [];
    return recipientUserIds.map((recipientUserId) => ({
      recipientUserId,
      type: "workshop.updated",
      category: "learning",
      templateKey: "workshop.updated",
      templateData: {
        workshopTitle: event.workshopTitle,
        workshopSlug: event.workshopSlug,
        change: event.change,
        reason: event.reason ?? "",
        refunding: event.refunding ? "yes" : "",
        startsAt: event.startsAt ?? "",
        endsAt: event.endsAt ?? "",
        timeZone: event.timeZone ?? "",
        meeting: event.meeting ? "yes" : "",
      },
      channels: commonChannels,
      // A cancellation or a new time is about something they signed up for.
      mandatory: true,
      emailCalendar: {
        workshopId: event.workshopId,
        method: event.change === "cancelled" ? "CANCEL" : "REQUEST",
      } as const,
      deepLink: `/workshops/${event.workshopSlug}`,
      // One notice to many learners: after sign-in codes and receipts.
      lane: "bulk" as const,
    }));
  },
  "workshop.announced": async (payload, dependencies) => {
    const event = workshopAnnouncedEventSchema.parse(payload);
    const recipientUserIds =
      event.audience === "all"
        ? ((await dependencies.listAllLearnerUserIds?.()) ?? [])
        : ((await dependencies.listWorkshopRegistrantUserIds?.(
            event.workshopId,
          )) ?? []);
    return recipientUserIds.map((recipientUserId) => ({
      recipientUserId,
      type: "workshop.announced",
      category: "learning",
      templateKey: "workshop.announced",
      templateData: {
        workshopTitle: event.workshopTitle,
        workshopSlug: event.workshopSlug,
        audience: event.audience,
        courseTitle: event.courseTitle ?? "",
        free: event.priceMinor ? "" : "yes",
        startsAt: event.startsAt ?? "",
        endsAt: event.endsAt ?? "",
        timeZone: event.timeZone ?? "",
        summary: event.summary ?? "",
        sessionCount: event.sessionCount ?? 1,
        delivery: event.delivery ?? "",
        resend: event.resend ? "yes" : "",
      },
      channels: commonChannels,
      mandatory: false,
      ...(event.audience !== "all" || !event.priceMinor
        ? {
            emailCalendar: {
              workshopId: event.workshopId,
              method: "REQUEST" as const,
            },
          }
        : {}),
      deepLink: `/workshops/${event.workshopSlug}`,
      // One notice to many learners: after sign-in codes and receipts.
      lane: "bulk" as const,
    }));
  },
  "email.unsubscribed": async (payload, dependencies) => {
    const event = emailUnsubscribedEventSchema.parse(payload);
    // Workshop emails are the workshop team's to know about; any other
    // group goes to whoever looks after learners.
    const permission =
      event.group === "workshops" ? "workshop.manage" : "student.read";
    const recipientUserIds =
      (await dependencies.listPermissionHolderUserIds?.(permission)) ?? [];
    return recipientUserIds
      .filter((recipientUserId) => recipientUserId !== event.userId)
      .map((recipientUserId) => ({
        recipientUserId,
        type: "email.unsubscribed",
        category: "system" as const,
        templateKey: "email.unsubscribed" as const,
        templateData: {
          name: event.name,
          email: event.email ?? "",
          groupLabel: event.groupLabel,
        },
        // A note for the team, not mail: in the app only.
        channels: ["in_app"] as const,
        mandatory: true,
        deepLink: event.username
          ? `/students/${encodeURIComponent(event.username)}`
          : "/students",
      }));
  },
  "webhook.held": async (payload, dependencies) => {
    const event = webhookHeldEventSchema.parse(payload);
    const recipientUserIds =
      (await dependencies.listPermissionHolderUserIds?.("webhook.manage")) ??
      [];
    return recipientUserIds.map((recipientUserId) => ({
      recipientUserId,
      type: "webhook.held",
      category: "system" as const,
      templateKey: "webhook.held" as const,
      templateData: {
        name: event.name,
        host: event.host,
        reason: event.reason,
      },
      channels: commonChannels,
      // Messages wait until somebody acts; not a preference.
      mandatory: true,
      deepLink: "/platform/webhooks",
    }));
  },
  "veo_agent.failing": async (payload, dependencies) => {
    const event = veoAgentFailingEventSchema.parse(payload);
    const recipientUserIds =
      (await dependencies.listPermissionHolderUserIds?.(
        "platform.settings.update",
      )) ?? [];
    return recipientUserIds.map((recipientUserId) => ({
      recipientUserId,
      type: "veo_agent.failing",
      category: "system" as const,
      templateKey: "veo_agent.failing" as const,
      templateData: {
        failed: event.failed,
        total: event.total,
        minutes: event.minutes,
      },
      channels: commonChannels,
      // Learners wait until somebody acts; not a preference.
      mandatory: true,
      deepLink: "/platform/ai",
    }));
  },
  "veo_agent.takeover": async (payload, dependencies) => {
    const event = veoAgentTakeoverEventSchema.parse(payload);
    const holders = async (permission: string) =>
      (await dependencies.listPermissionHolderUserIds?.(permission)) ?? [];
    const [admins, managers] = await Promise.all([
      holders("platform.settings.update"),
      holders("support.manage"),
    ]);
    // Whoever may no longer read these chats is told nothing of them: the
    // learner still waits, so the admins are.
    const recipientUserIds =
      event.reason !== "idle_admins" &&
      event.takenBy &&
      [...admins, ...managers].includes(event.takenBy)
        ? [event.takenBy]
        : admins;
    return recipientUserIds.map((recipientUserId) => ({
      recipientUserId,
      type: "veo_agent.takeover",
      category: "system" as const,
      templateKey: "veo_agent.takeover" as const,
      templateData: { reason: event.reason, learnerName: event.learnerName },
      // A learner waits for them now; an email would come too late.
      channels: ["in_app" as const],
      mandatory: true,
      deepLink: `/support-inbox/veo?chat=${event.roomId}`,
    }));
  },
  "learning.reminder": async (payload) => {
    const event = learningReminderEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "learning.reminder",
        category: "learning",
        templateKey: "learning.reminder",
        templateData: {
          goalLabel: formatGoalLabel(event.dailyGoalMinutes),
          streakDays: event.streakDays,
        },
        channels: commonChannels,
        mandatory: false,
        deepLink: "/",
        lane: "bulk",
      },
    ];
  },
  "learning.streak_milestone": async (payload) => {
    const event = learningStreakMilestoneEventSchema.parse(payload);
    return [
      {
        recipientUserId: event.recipientUserId,
        type: "learning.streak_milestone",
        category: "learning",
        templateKey: "learning.streak_milestone",
        templateData: { streakDays: event.streakDays },
        channels: commonChannels,
        mandatory: false,
        deepLink: "/",
      },
    ];
  },
};

function formatGoalLabel(minutes: number): string {
  if (minutes < 60) return `${minutes}-minute`;
  const hours = minutes / 60;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)}-hour`;
}

export async function createNotificationIntents(
  eventType: string,
  payload: Json,
  dependencies: NotificationHandlerDependencies,
): Promise<NotificationIntent[]> {
  // Team events are kept for the audit trail; the team module emails the
  // people concerned itself, so they raise no notifications.
  if (eventType.startsWith("team.")) return [];
  const handler = notificationHandlers[eventType];
  if (!handler) throw new UnknownNotificationEventError(eventType);
  return await handler(payload, dependencies);
}

export const registeredNotificationEventTypes = Object.freeze(
  Object.keys(notificationHandlers),
);
