import type {
  NotificationCategory,
  NotificationChannel,
} from "@veolms/contracts";
import type { NotificationDeliveryLane } from "@veolms/database";
import type { EmailAttachment } from "@veolms/services/email";

export type NotificationTemplateKey =
  | "course.published"
  | "purchase.completed"
  | "payment.failed"
  | "refund.completed"
  | "emi.due"
  | "video.processing_completed"
  | "video.processing_failed"
  | "auth.mfa_enabled"
  | "auth.passkey_added"
  | "auth.ai_app_connected"
  | "ai.confirm_asked"
  | "auth.session_revoked"
  | "auth.account_deactivated"
  | "user.mentioned"
  | "certificate.generated"
  | "discussion.reply_created"
  | "discussion.answer_accepted"
  | "moderation.content_moderated"
  | "moderation.user_suspended"
  | "moderation.user_unsuspended"
  | "moderation.report_resolved"
  | "support.reply_posted"
  | "support.ticket_created"
  | "support.learner_replied"
  | "whatsapp.message_received"
  | "webhook.held"
  | "veo_agent.failing"
  | "veo_agent.takeover"
  | "access.validity_extended"
  | "support.assigned"
  | "support.task_done"
  | "chat.mentioned"
  | "chat.platform_restriction"
  | "chat.task_reminder"
  | "chat.task_assigned"
  | "task.assigned"
  | "task.commented"
  | "task.done"
  | "task.reminder"
  | "task.unassigned"
  | "quiz.attempt_passed"
  | "quiz.attempt_failed_final"
  | "quiz.assigned"
  | "learning.goal_completed"
  | "learning.streak_milestone"
  | "learning.reminder"
  | "workshop.registered"
  | "workshop.reminder"
  | "workshop.recording_ready"
  | "workshop.updated"
  | "workshop.announced"
  | "email.unsubscribed"
  | "drm.watch_warning";

export type NotificationTemplateData = Record<
  string,
  string | number | readonly string[]
>;

/**
 * A file to send with a notification's email, named by what it is rather
 * than carried as bytes: the queued email stays small, and the file is
 * fetched when the email goes out (see NotificationAttachmentResolver).
 */
export type NotificationEmailAttachment =
  | { kind: "order-invoice"; orderId: string }
  /** A course certificate's PDF, drawn when the email goes out. */
  | { kind: "certificate-pdf"; certificateId: string };

export interface NotificationIntent {
  recipientUserId: string;
  type: string;
  category: NotificationCategory;
  templateKey: NotificationTemplateKey;
  templateData: NotificationTemplateData;
  channels: readonly NotificationChannel[];
  mandatory: boolean;
  deepLink: string | null;
  /** Files sent with the email, if it is sent. */
  emailAttachments?: readonly NotificationEmailAttachment[];
  /**
   * A workshop calendar invitation sent as part of the email: built for the
   * recipient when the email goes out.
   */
  emailCalendar?: {
    workshopId: string;
    method: "REQUEST" | "CANCEL";
    /** Attach even if the person never said yes to calendar invites. */
    always?: boolean;
  };
  /**
   * False keeps it off phones even when the type is pushed (a course-wide
   * event with NOTIFICATION_COURSE_WIDE_PUSH off). Which types are pushed at
   * all is PUSH_ROUTES in the contracts, not the handlers.
   */
  push?: boolean;
  /**
   * Which email queue it waits in. `bulk` for notices sent to everyone in a
   * course or to many people at once: they go out a few at a time behind
   * `transactional` mail, which one person's own action caused.
   */
  lane?: NotificationDeliveryLane;
}

/**
 * Turns an attachment reference into the file to send. Throws when the file
 * cannot be had right now; the email is then tried again later.
 */
/** Builds a workshop's calendar invitation for one recipient. */
export interface NotificationCalendarInviteBuilder {
  build(input: {
    workshopId: string;
    method: "REQUEST" | "CANCEL";
    attendeeEmail: string;
  }): Promise<{ method: "REQUEST" | "CANCEL"; content: string } | null>;
}

export interface NotificationAttachmentResolver {
  resolve(attachment: NotificationEmailAttachment): Promise<EmailAttachment>;
}

export interface NotificationHandlerDependencies {
  listActiveCourseRecipientUserIds(courseId: string): Promise<string[]>;
  /**
   * The course's admin lets its learners hear about its quizzes (course
   * settings). Missing: no quiz notifications.
   */
  quizNotificationsEnabled?(courseId: string): Promise<boolean>;
  /** False keeps course-wide notifications in-app only (no email). */
  courseWideEmail?: boolean;
  /**
   * Issues (and so emails) a learner's course certificate if the academy
   * issues them automatically and the learner has reached the share. From
   * the certificates module.
   */
  autoIssueCertificate?(userId: string, courseId: string): Promise<void>;
  /**
   * Notes that a learner finished the whole course, if they now have. From
   * the learning progress module.
   */
  noteCourseCompletion?(userId: string, courseId: string): Promise<void>;
  /** False keeps course-wide notifications off phones. */
  courseWidePush?: boolean;
  /** Everyone registered for a workshop, for its reminders. */
  listWorkshopRegistrantUserIds?(
    workshopId: string,
    before?: { courseId: string | null; priceMinor: number | null },
  ): Promise<string[]>;
  /** False once a session was moved, cancelled or taken off the site. */
  isWorkshopReminderCurrent?(reminder: {
    workshopId: string;
    sessionId: string;
    startsAt: string;
  }): Promise<boolean>;
  /** The queued event being handled, as this worker claimed it. */
  claim?: { eventId: string; lockedUntil: Date };
  /**
   * Lets a reminder that was not sent be queued again for the same start.
   * False when it was not this worker's to drop, or is true again.
   */
  forgetWorkshopReminder?(claim: {
    eventId: string;
    lockedUntil: Date;
  }): Promise<boolean>;
  /** True once a meeting was called off: nobody is invited to it any more. */
  isCancelledMeeting?(workshopId: string): Promise<boolean>;
  /** Every learner on the platform, for a workshop announced to everyone. */
  listAllLearnerUserIds?(): Promise<string[]>;
  /** Team members whose roles grant this permission across the platform. */
  listPermissionHolderUserIds?(permissionKey: string): Promise<string[]>;
  /** False once the team has read a WhatsApp chat: no notice is needed. */
  isWhatsAppChatUnread?(chatId: string): Promise<boolean>;
}

/** A chat message to push, with who should get it (from the chat module). */
export interface ChatMessagePush {
  roomId: string;
  roomKind: "course" | "team" | "direct";
  /** The group's name; for a private chat, the sender's name. */
  roomTitle: string;
  messageId: string;
  seq: number;
  senderId: string;
  senderName: string;
  /**
   * Pictures for the Android notification: public, static PNG/JPEG/WebP
   * URLs, or null/absent for none. The sender's (for a reaction, the
   * reactor's) photo, and the group's picture (never for a private chat).
   */
  senderAvatarUrl?: string | null;
  roomIconUrl?: string | null;
  /** One line: the text, or what was attached ("Photo", "Voice message"). */
  text: string;
  sentAt: Date;
  /** A first message from someone not yet accepted. */
  isRequest: boolean;
  recipients: readonly {
    userId: string;
    isMention: boolean;
    /** Unread messages in this chat for them, capped at 99. */
    unreadCount: number;
  }[];
}

/**
 * Turns a `chat.message_sent` event into the message and its recipients,
 * applying the chat's own rules (muted chats, already read, blocks, large
 * groups). Null: nothing to push (deleted, system message, nobody left).
 */
export interface ChatPushSource {
  resolveMessagePush(payload: unknown): Promise<ChatMessagePush | null>;
  /**
   * Of one chat's pushes held through a person's quiet hours, the one still
   * worth sending: the newest they have not read and may still see, or null.
   */
  pickHeldPush(input: {
    userId: string;
    roomId: string;
    pushes: readonly {
      deliveryId: string;
      messageId: string;
      senderId: string;
    }[];
  }): Promise<HeldChatPick | null>;
}

export interface HeldChatPick {
  deliveryId: string;
  /** The message as it is now, for this one person. */
  message: ChatMessagePush;
}

export const CHAT_MESSAGE_SENT_EVENT = "chat.message_sent";

export interface NotificationRecipient {
  id: string;
  email: string | null;
  /**
   * Deactivated accounts are still resolved (the deactivation notice itself
   * must reach them) but receive nothing optional.
   */
  isDeleted?: boolean;
  /**
   * Said yes to "add classes and meetings to my calendar": only then does
   * a workshop email carry the calendar invitation. Null: not asked yet.
   */
  calendarInvites?: boolean | null;
}

export interface NotificationRecipientDirectory {
  findRecipient(userId: string): Promise<NotificationRecipient | undefined>;
  /**
   * Optional bulk variant — fan-out events resolve every recipient of a
   * course; one-query-per-recipient dominates their processing time.
   * Implementations may return fewer rows than requested ids (unknown ids
   * are simply absent).
   */
  findRecipients?(userIds: readonly string[]): Promise<NotificationRecipient[]>;
}
