import {
  calendarEndsAt,
  formatMoney,
  googleCalendarUrl,
} from "@veolms/contracts";
import {
  discussionMentionEmail,
  discussionReplyEmail,
  type EmailContent,
} from "@veolms/services/email";

import { config } from "../../config.ts";
import { clampText } from "../../lib/text.ts";
import { noticeEmailHtml } from "./notice-email-layout.ts";

/** Limits of `notificationSchema` in @veolms/contracts. */
export const NOTIFICATION_TITLE_MAX = 255;
export const NOTIFICATION_BODY_MAX = 2000;
import type {
  NotificationTemplateData,
  NotificationTemplateKey,
} from "./notifications.types.ts";

/** The academy as its emails show it: its name, and its logo when set. */
export interface NotificationEmailBrand {
  name: string;
  logoUrl: string | null;
}

export interface RenderedNotificationTemplate {
  inApp: { title: string; body: string };
  email: EmailContent;
}

function stringValue(data: NotificationTemplateData, key: string): string {
  const value = data[key];
  if (typeof value !== "string") {
    throw new Error(`Notification template data is missing string "${key}".`);
  }
  return value;
}

function numberValue(data: NotificationTemplateData, key: string): number {
  const value = data[key];
  if (typeof value !== "number") {
    throw new Error(`Notification template data is missing number "${key}".`);
  }
  return value;
}

function stringListValue(
  data: NotificationTemplateData,
  key: string,
): readonly string[] {
  const value = data[key];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(
      `Notification template data is missing string list "${key}".`,
    );
  }
  return value;
}

function optionalString(
  data: NotificationTemplateData,
  key: string,
): string | null {
  const value = data[key];
  return typeof value === "string" && value.trim() ? value : null;
}

function absoluteUrl(path: string | null): string | null {
  return path ? new URL(path, config.WEB_URL).toString() : null;
}

// Every email says where its notifications are controlled; none did, so
// the only way to stop them was to find the settings page unprompted.
function settingsPageUrl(): string {
  return new URL("/settings/notifications", config.WEB_URL).toString();
}

/**
 * The lecture link of a discussion email, marked as opened from an email:
 * the page then says so above the highlighted comment, with a way to clear
 * the highlight.
 */
function discussionEmailUrl(deepLink: string | null): string | null {
  const url = absoluteUrl(deepLink);
  if (!url) return null;
  const parsed = new URL(url);
  if (parsed.searchParams.get("focus") === "comment") {
    parsed.searchParams.set("via", "email");
  }
  return parsed.toString();
}

/** "Nov 2, 2026", for when a comment was posted, or null when unknown. */
function postedDateLabel(data: NotificationTemplateData): string | null {
  const value = optionalString(data, "occurredAt");
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function emailContent(
  subject: string,
  body: string,
  deepLink: string | null,
  brand: NotificationEmailBrand,
): EmailContent {
  const actionUrl = absoluteUrl(deepLink);
  const actionLabel = `Open ${brand.name}`;
  const action = actionUrl ? `\n\n${actionLabel}: ${actionUrl}` : "";
  const settingsUrl = settingsPageUrl();
  const footer = `\n\nManage which emails you receive: ${settingsUrl}`;
  return {
    subject,
    text: `${body}${action}${footer}`,
    html: noticeEmailHtml({
      brand,
      subject,
      lines: [body],
      action: actionUrl ? { url: actionUrl, label: actionLabel } : null,
      settingsUrl,
    }),
  };
}

/** "hide" → "hidden": the notice read "Your thread was hide". */
function moderationActionPhrase(action: string): string {
  const phrases: Record<string, string> = {
    hide: "hidden",
    delete: "deleted",
    lock: "locked",
    make_private: "made private",
  };
  return phrases[action] ?? action;
}

/**
 * The mention and reply emails show the comment itself, where it is, and a
 * button that opens the lecture with it highlighted.
 */
function discussionEmail(
  templateKey: "user.mentioned" | "discussion.reply_created",
  data: NotificationTemplateData,
  deepLink: string | null,
  brand: NotificationEmailBrand,
): EmailContent {
  const common = {
    academyName: brand.name,
    logoUrl: brand.logoUrl,
    actorName: stringValue(data, "actorName"),
    lessonTitle: optionalString(data, "lessonTitle"),
    courseTitle: optionalString(data, "courseTitle"),
    timeLabel: postedDateLabel(data),
    actionUrl: discussionEmailUrl(deepLink),
    settingsUrl: settingsPageUrl(),
  };
  if (templateKey === "user.mentioned") {
    return discussionMentionEmail({
      ...common,
      commentText: stringValue(data, "context"),
    });
  }
  return discussionReplyEmail({
    ...common,
    replyText: stringValue(data, "replySnippet"),
    originalText: optionalString(data, "originalSnippet"),
    recipientRole:
      optionalString(data, "recipientRole") === "follower"
        ? "follower"
        : "author",
  });
}

/** "Wed, 12 Nov 2026, 7:00 PM IST", in the session's own time zone. */
function workshopWhenLabel(data: NotificationTemplateData): string | null {
  const startsAt = optionalString(data, "startsAt");
  const timeZone = optionalString(data, "timeZone") ?? "Asia/Kolkata";
  if (!startsAt) return null;
  const date = new Date(startsAt);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat("en-IN", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone,
      timeZoneName: "short",
    }).format(date);
  } catch {
    return date.toUTCString();
  }
}

/**
 * The registration email: when it is, where to open it, and one-click
 * "Add to Google Calendar". The .ics file is on the workshop page, where
 * the download can check that the reader is the registrant.
 */
function workshopRegisteredEmail(
  data: NotificationTemplateData,
  deepLink: string | null,
  brand: NotificationEmailBrand,
): EmailContent {
  const title = stringValue(data, "workshopTitle");
  const when = workshopWhenLabel(data);
  const startsAt = optionalString(data, "startsAt");
  const endsAt = optionalString(data, "endsAt");
  const sessionCount = numberValue(data, "sessionCount");
  const pageUrl = absoluteUrl(deepLink);
  const calendarUrl =
    startsAt && endsAt
      ? googleCalendarUrl({
          title,
          startsAt,
          endsAt: calendarEndsAt(startsAt, endsAt),
          ...(pageUrl
            ? { details: `Join from ${pageUrl}`, location: pageUrl }
            : {}),
        })
      : null;
  const meeting = Boolean(optionalString(data, "meeting"));
  const inviter = optionalString(data, "inviterName") ?? "The team";
  const startsNow = Boolean(optionalString(data, "startsNow"));
  const subject = meeting
    ? startsNow
      ? `Join now: ${title}`
      : `Meeting invite: ${title}`
    : `You're registered: ${title}`;
  const lines = meeting
    ? [
        `${inviter} invited you to ${title}.`,
        startsNow ? "It is starting now." : when ? `When: ${when}.` : null,
        "Open the link to join from your browser or the app.",
      ].filter((line): line is string => Boolean(line))
    : [
        `You're registered for ${title}.`,
        when
          ? sessionCount > 1
            ? `First session: ${when} (${sessionCount} sessions in all).`
            : `When: ${when}.`
          : null,
        "The Join button appears on the workshop page 15 minutes before the start. We'll remind you a day before and an hour before.",
      ].filter((line): line is string => Boolean(line));
  const openLabel = meeting ? "Join the meeting" : "Open the workshop";
  const settingsUrl = settingsPageUrl();
  const text = [
    ...lines,
    pageUrl ? `\n${openLabel}: ${pageUrl}` : null,
    calendarUrl ? `Add to Google Calendar: ${calendarUrl}` : null,
    `\nManage which emails you receive: ${settingsUrl}`,
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");
  const html = noticeEmailHtml({
    brand,
    subject,
    lines,
    action: pageUrl ? { url: pageUrl, label: openLabel } : null,
    link: calendarUrl
      ? { url: calendarUrl, label: "Add to Google Calendar" }
      : null,
    settingsUrl,
  });
  return { subject, text, html };
}

/**
 * A workshop announced (on publish) or sent again by staff: what it is,
 * when, how to join, and "Add to Google Calendar".
 */
function workshopAnnouncedEmail(
  data: NotificationTemplateData,
  deepLink: string | null,
  brand: NotificationEmailBrand,
): EmailContent {
  const title = stringValue(data, "workshopTitle");
  const summary = optionalString(data, "summary");
  const when = workshopWhenLabel(data);
  const startsAt = optionalString(data, "startsAt");
  const endsAt = optionalString(data, "endsAt");
  const sessionCount = numberValue(data, "sessionCount");
  const viaCourse = optionalString(data, "audience") === "course";
  const courseTitle = optionalString(data, "courseTitle");
  const live = optionalString(data, "delivery") === "live";
  const resend = optionalString(data, "resend") === "yes";
  const pageUrl = absoluteUrl(deepLink);
  const calendarUrl =
    startsAt && endsAt
      ? googleCalendarUrl({
          title,
          startsAt,
          endsAt: calendarEndsAt(startsAt, endsAt),
          ...(pageUrl
            ? { details: `Join from ${pageUrl}`, location: pageUrl }
            : {}),
        })
      : null;
  const subject = resend
    ? `Workshop details: ${title}`
    : `New workshop: ${title}`;
  const lines = [
    summary,
    when
      ? sessionCount > 1
        ? `First session: ${when} (${sessionCount} sessions in all).`
        : `When: ${when}.`
      : null,
    viaCourse
      ? `It is included with ${courseTitle || "your course"}: no sign-up needed.`
      : optionalString(data, "free") === "yes"
        ? "It is free."
        : "Get your seat on the workshop page.",
    live
      ? "How to join: open the workshop page and press Join. The class runs right in your browser, in a new tab; no app to install. Your camera and mic stay off until you turn them on. If the call is full you watch it live and can raise your hand to join."
      : "How to join: the Join button appears on the workshop page 15 minutes before the start.",
    "We'll remind you a day before and an hour before.",
  ].filter((line): line is string => Boolean(line));
  const settingsUrl = settingsPageUrl();
  const text = [
    ...lines,
    pageUrl ? `\nOpen the workshop: ${pageUrl}` : null,
    calendarUrl ? `Add to Google Calendar: ${calendarUrl}` : null,
    `\nManage which emails you receive: ${settingsUrl}`,
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");
  const html = noticeEmailHtml({
    brand,
    subject,
    lines,
    action: pageUrl ? { url: pageUrl, label: "Open the workshop" } : null,
    link: calendarUrl
      ? { url: calendarUrl, label: "Add to Google Calendar" }
      : null,
    settingsUrl,
  });
  return { subject, text, html };
}

/** The three reminders: a day before, an hour before, and when it starts. */
function workshopReminderEmail(
  data: NotificationTemplateData,
  deepLink: string | null,
  brand: NotificationEmailBrand,
): EmailContent {
  const title = stringValue(data, "workshopTitle");
  const sessionTitle = optionalString(data, "sessionTitle");
  const when = workshopWhenLabel(data);
  const window = optionalString(data, "window");
  const pageUrl = absoluteUrl(deepLink);
  const what = sessionTitle ? `${title} — ${sessionTitle}` : title;
  const subject =
    window === "now"
      ? `Live now: ${title}`
      : window === "hour"
        ? `Starting in an hour: ${title}`
        : `Tomorrow: ${title}`;
  const lines = [
    window === "now"
      ? `${what} has started. Open the workshop page and press Join.`
      : window === "hour"
        ? `${what} starts in about an hour${when ? ` (${when})` : ""}. The Join button appears on the workshop page 15 minutes before the start.`
        : `${what} is tomorrow${when ? `: ${when}` : ""}.`,
  ];
  const settingsUrl = settingsPageUrl();
  const text = [
    ...lines,
    pageUrl ? `\nOpen the workshop: ${pageUrl}` : null,
    `\nManage which emails you receive: ${settingsUrl}`,
  ]
    .filter((line): line is string => Boolean(line))
    .join("\n");
  const html = noticeEmailHtml({
    brand,
    subject,
    lines,
    action: pageUrl
      ? {
          url: pageUrl,
          label: window === "now" ? "Join now" : "Open the workshop",
        }
      : null,
    settingsUrl,
  });
  return { subject, text, html };
}

export function renderNotificationTemplate(
  templateKey: NotificationTemplateKey,
  data: NotificationTemplateData,
  deepLink: string | null,
  brand: NotificationEmailBrand = {
    name: config.ACADEMY_NAME,
    logoUrl: null,
  },
): RenderedNotificationTemplate {
  let inApp: RenderedNotificationTemplate["inApp"];

  switch (templateKey) {
    case "course.published": {
      const courseTitle = stringValue(data, "courseTitle");
      inApp = {
        title: "New course available",
        body: `${courseTitle} is now available.`,
      };
      break;
    }
    case "purchase.completed": {
      const orderNumber = stringValue(data, "orderNumber");
      // payment.completed carries the stored order total, in minor units
      // like every transacted amount.
      const total = formatMoney(numberValue(data, "totalAmount"), {
        currency: stringValue(data, "currency"),
      });
      const itemTitles = stringListValue(data, "itemTitles");
      inApp = {
        title: "Purchase completed",
        body: `Order ${orderNumber} for ${itemTitles.join(", ")} was completed (${total}).`,
      };
      break;
    }
    case "payment.failed":
      inApp = {
        title: "Payment failed",
        body: `Payment for order ${stringValue(data, "orderNumber")} failed: ${stringValue(data, "reason")}`,
      };
      break;
    case "refund.completed":
      inApp = {
        title: "Refund completed",
        body: `${formatMoney(numberValue(data, "amount"), { currency: stringValue(data, "currency") })} was refunded for order ${stringValue(data, "orderNumber")}.`,
      };
      break;
    case "emi.due":
      inApp = {
        title: `EMI ${numberValue(data, "number")} of ${numberValue(data, "of")} is due`,
        body: `Pay ${formatMoney(numberValue(data, "amount"), { currency: "INR" })} for ${stringValue(data, "courseTitle")} to open your next lessons. What you have already opened stays open.`,
      };
      break;
    case "video.processing_completed":
      inApp = {
        title: "Video processing completed",
        body: `${stringValue(data, "filename")} is ready to use.`,
      };
      break;
    case "video.processing_failed":
      inApp = {
        title: "Video processing failed",
        body: `${stringValue(data, "filename")} could not be processed. ${stringValue(data, "error")}`,
      };
      break;
    case "auth.mfa_enabled":
      inApp = {
        title: "Multi-factor authentication enabled",
        body: "Multi-factor authentication was enabled for your account.",
      };
      break;
    case "auth.passkey_added":
      inApp = {
        title: "Passkey added",
        body: `A new passkey was added to your ${config.ACADEMY_NAME} account.`,
      };
      break;
    case "auth.ai_app_connected": {
      const host = stringValue(data, "returnHost");
      inApp = {
        title: "An AI app was connected",
        body: `${host ? `An app that calls itself "${stringValue(data, "appName")}" (${host})` : `A personal key named "${stringValue(data, "appName")}"`} was connected to your ${config.ACADEMY_NAME} account. If this was not you, sign out everywhere: that disconnects it.`,
      };
      break;
    }
    case "ai.confirm_asked":
      inApp = {
        title: `${stringValue(data, "appName") || "Your AI"} asks you to confirm`,
        body: stringValue(data, "summary"),
      };
      break;
    case "auth.session_revoked":
      inApp = {
        title: "Session revoked",
        body: "A signed-in session was revoked from your account.",
      };
      break;
    case "auth.account_deactivated":
      inApp = {
        title: "Account deactivated",
        body: `Your ${config.ACADEMY_NAME} account has been deactivated and all active sessions were signed out. If you did not request this change, contact support immediately.`,
      };
      break;
    case "user.mentioned":
      inApp = {
        title: `${stringValue(data, "actorName")} mentioned you`,
        body: stringValue(data, "context"),
      };
      break;
    case "certificate.generated":
      inApp = {
        title: "Certificate ready",
        body: `Your certificate for ${stringValue(data, "courseTitle")} is ready. Download it, share it, or add it to your LinkedIn profile.`,
      };
      break;
    case "discussion.reply_created": {
      // Says who replied. Older events (without `recipientRole`) keep their
      // title, which named the discussion.
      const role = optionalString(data, "recipientRole");
      const actorName = stringValue(data, "actorName");
      inApp = {
        title:
          role === "author"
            ? `${actorName} replied to your comment`
            : role === "follower"
              ? `${actorName} replied in a discussion you follow`
              : `New reply on ${stringValue(data, "threadTitle")}`,
        body: `${actorName}: ${stringValue(data, "replySnippet")}`,
      };
      break;
    }
    case "discussion.answer_accepted":
      inApp = {
        title: "Your answer was accepted!",
        body: `${stringValue(data, "actorName")} accepted your answer on "${stringValue(data, "threadTitle")}".`,
      };
      break;
    case "moderation.content_moderated":
      inApp = {
        title: "Content moderation update",
        body: `Your ${stringValue(data, "contentType")} was ${moderationActionPhrase(stringValue(data, "action"))}${data.reason ? `: ${stringValue(data, "reason")}` : "."}`,
      };
      break;
    case "moderation.user_suspended":
      inApp = {
        title: "Discussion participation suspended",
        body: `Your participation for ${stringValue(data, "scope")} has been suspended. Reason: ${stringValue(data, "reason")}`,
      };
      break;
    case "drm.watch_warning": {
      const budget = numberValue(data, "budgetMinutes");
      const used = numberValue(data, "usedMinutes");
      const blockedUntil = optionalString(data, "blockedUntil");
      const until = blockedUntil
        ? new Date(blockedUntil).toLocaleString("en-GB", {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone: "UTC",
          }) + " UTC"
        : null;
      const facts = `In the last hour your account took about ${used} minutes of video. No one can watch more than ${budget} minutes of video in an hour, so this looks like downloading or copying the videos, not studying. Copying, recording or sharing course videos is not allowed.`;
      inApp =
        numberValue(data, "level") <= 1
          ? {
              title: "Warning: unusual video activity on your account",
              body: `${facts} This is a warning. If it happens again your account will be blocked and we may take legal action. If you think this is a mistake, please contact support.`,
            }
          : {
              title: "Your video access is paused",
              body: `${facts} This has happened before, so video is paused on your account${until ? ` until ${until}` : ""}. Our team is reviewing your account: it may be blocked for good and we may take legal action. If you think this is a mistake, please contact support.`,
            };
      break;
    }
    case "moderation.user_unsuspended":
      inApp = {
        title: "Discussion suspension lifted",
        body: "Your participation suspension has been lifted.",
      };
      break;
    case "moderation.report_resolved":
      inApp = {
        title: "Update on your report",
        body: `Your report regarding a ${stringValue(data, "targetType")} has been ${stringValue(data, "status")}${data.actionTaken ? ` (action: ${stringValue(data, "actionTaken")})` : "."}`,
      };
      break;
    case "chat.mentioned":
      inApp = {
        title: `${stringValue(data, "actorName")} mentioned you in ${stringValue(data, "roomTitle")}`,
        body: stringValue(data, "snippet"),
      };
      break;
    case "chat.task_reminder": {
      const count = Number(data.openCount);
      const late = Number(data.overdueCount ?? 0);
      inApp =
        typeof data.roomTitle === "string"
          ? {
              title: `${count} open ${count === 1 ? "task" : "tasks"} in ${data.roomTitle}`,
              body: "Open the chat to see them.",
            }
          : {
              title: `You have ${count} ${count === 1 ? "task" : "tasks"} to do${late > 0 ? ` (${late} overdue)` : ""}`,
              body: "Open your tasks to see them.",
            };
      break;
    }
    case "chat.task_assigned":
      inApp = {
        title: `${stringValue(data, "actorName")} gave you a task in ${stringValue(data, "roomTitle")}`,
        body: stringValue(data, "taskTitle"),
      };
      break;
    case "task.assigned":
      inApp = {
        title: `${stringValue(data, "actorName")} ${Number(data.forwarded) === 1 ? "forwarded you a task" : "gave you a task"}`,
        body: stringValue(data, "taskTitle"),
      };
      break;
    case "task.commented":
      inApp = {
        title: `${stringValue(data, "actorName")} commented on ${stringValue(data, "taskTitle")}`,
        body: stringValue(data, "snippet"),
      };
      break;
    case "task.done":
      inApp = {
        title: `${stringValue(data, "actorName")} finished a task`,
        body: stringValue(data, "taskTitle"),
      };
      break;
    case "task.unassigned":
      inApp = {
        title: "A new task has nobody to do it",
        body: `${stringValue(data, "taskTitle")}. Its area has no owner or backup who is there now.`,
      };
      break;
    case "task.reminder": {
      const count = Number(data.openCount);
      const late = Number(data.overdueCount ?? 0);
      inApp = {
        title: `You have ${count} ${count === 1 ? "task" : "tasks"} to do${late > 0 ? ` (${late} overdue)` : ""}`,
        body: "Open your tasks to see them.",
      };
      break;
    }
    case "chat.platform_restriction": {
      const restriction = stringValue(data, "restriction");
      const action =
        restriction === "ban"
          ? "removed"
          : restriction === "no_direct"
            ? "turned off private chats for"
            : "muted";
      inApp = {
        title: `${stringValue(data, "actorName")} ${action} ${stringValue(data, "targetName")} in all chats`,
        body: `Reason: ${stringValue(data, "reason")}. Review or lift it in chat restrictions.`,
      };
      break;
    }
    case "support.ticket_created": {
      const label =
        stringValue(data, "ticketKind") === "feedback"
          ? "feedback"
          : "support report";
      const number = stringValue(data, "ticketNumber");
      inApp = {
        title: data["reports"]
          ? `${numberValue(data, "reports")} people report the same, #${number} is the latest`
          : optionalString(data, "nobodyThere")
            ? `New ${label} #${number} has no owner: they are away`
            : `New ${label} #${number}`,
        body: optionalString(data, "outside")
          ? "Set who gets these under Platform, AI."
          : stringValue(data, "ticketTitle"),
      };
      break;
    }
    case "whatsapp.message_received":
      inApp = {
        title: `${stringValue(data, "name")} on WhatsApp`,
        body: stringValue(data, "preview"),
      };
      break;
    case "support.reply_posted":
      inApp = {
        title: `Reply to your ${stringValue(data, "ticketKind") === "feedback" ? "feedback" : "report"} #${stringValue(data, "ticketNumber")}`,
        body: stringValue(data, "replySnippet"),
      };
      break;
    case "support.learner_replied":
      inApp = {
        title: `${stringValue(data, "learnerName")} replied on ${stringValue(data, "ticketKind") === "feedback" ? "feedback" : "report"} #${stringValue(data, "ticketNumber")}`,
        body: stringValue(data, "replySnippet"),
      };
      break;
    case "access.validity_extended": {
      const until = stringValue(data, "validUntil");
      inApp = {
        title: `Your access to ${stringValue(data, "courseTitle")} was extended`,
        body: until
          ? `You can keep learning until ${until}.`
          : "You now have lifetime access to it.",
      };
      break;
    }
    case "support.assigned":
      inApp = {
        title: data["reports"]
          ? `${numberValue(data, "reports")} people report the same, all assigned to you`
          : `${stringValue(data, "assignedByName")} assigned ${stringValue(data, "ticketKind") === "feedback" ? "feedback" : "report"} #${stringValue(data, "ticketNumber")} to you`,
        body: stringValue(data, "ticketTitle"),
      };
      break;
    case "support.task_done":
      inApp = {
        title: `The developer task of ticket #${stringValue(data, "ticketNumber")} is done`,
        body: `${stringValue(data, "actorName")} finished it. The learner was not told: answer them when you have checked.`,
      };
      break;
    case "quiz.attempt_passed":
      inApp = {
        title: "Quiz Passed! 🎉",
        body: `You scored ${numberValue(data, "scorePercentage")}% on "${stringValue(data, "quizTitle")}" in ${stringValue(data, "courseTitle")}.`,
      };
      break;
    case "quiz.attempt_failed_final":
      inApp = {
        title: "Quiz Attempt Limit Reached",
        body: `You scored ${numberValue(data, "scorePercentage")}% on "${stringValue(data, "quizTitle")}". All ${numberValue(data, "maxAttempts")} attempts have been used.`,
      };
      break;
    case "quiz.assigned":
      inApp = {
        title: "New Quiz Available",
        body: `"${stringValue(data, "quizTitle")}" has been assigned to ${stringValue(data, "lessonTitle")} in ${stringValue(data, "courseTitle")}.`,
      };
      break;
    case "learning.goal_completed":
      inApp = {
        title: "Daily goal completed",
        body: `You hit your ${stringValue(data, "goalLabel")} learning goal today. Nice work!`,
      };
      break;
    case "workshop.registered": {
      const workshopTitle = stringValue(data, "workshopTitle");
      const when = workshopWhenLabel(data);
      if (optionalString(data, "meeting")) {
        const inviter = optionalString(data, "inviterName") ?? "The team";
        inApp = optionalString(data, "startsNow")
          ? {
              title: `${inviter} invited you to a meeting`,
              body: `${workshopTitle} is starting now. Tap to join.`,
            }
          : {
              title: `${inviter} invited you to a meeting`,
              body: when ? `${workshopTitle} · ${when}` : workshopTitle,
            };
        break;
      }
      inApp = {
        title: "You're registered",
        body: when
          ? `${workshopTitle} · ${when}. We'll remind you before it starts.`
          : `${workshopTitle}. We'll remind you before it starts.`,
      };
      break;
    }
    case "workshop.reminder": {
      const workshopTitle = stringValue(data, "workshopTitle");
      const when = workshopWhenLabel(data);
      const window = optionalString(data, "window");
      inApp =
        window === "now"
          ? {
              title: "Live now",
              body: `${workshopTitle} has started. Open the workshop page and press Join.`,
            }
          : window === "hour"
            ? {
                title: "Starting in an hour",
                body: when
                  ? `${workshopTitle} starts at ${when}. The Join button appears 15 minutes before.`
                  : `${workshopTitle} starts in about an hour.`,
              }
            : {
                title: "Tomorrow: your workshop",
                body: when
                  ? `${workshopTitle} is on ${when}.`
                  : `${workshopTitle} is tomorrow.`,
              };
      break;
    }
    case "workshop.recording_ready": {
      const workshopTitle = stringValue(data, "workshopTitle");
      const sessionTitle = optionalString(data, "sessionTitle");
      inApp = {
        title: "Recording is ready",
        body: sessionTitle
          ? `${workshopTitle} — ${sessionTitle}: watch the recording on the workshop page.`
          : `${workshopTitle}: watch the recording on the workshop page.`,
      };
      break;
    }
    case "workshop.announced": {
      const workshopTitle = stringValue(data, "workshopTitle");
      const when = workshopWhenLabel(data);
      const viaCourse = optionalString(data, "audience") === "course";
      const courseTitle = optionalString(data, "courseTitle");
      inApp = {
        title:
          optionalString(data, "resend") === "yes"
            ? "Workshop details"
            : "New workshop",
        body: [
          when ? `${workshopTitle} · ${when}.` : `${workshopTitle}.`,
          viaCourse
            ? `It is included with ${courseTitle || "your course"}; the Join button appears on its page.`
            : optionalString(data, "free") === "yes"
              ? "Free for you; the Join button appears on its page."
              : "Get a seat on its page.",
        ].join(" "),
      };
      break;
    }
    case "workshop.updated": {
      const workshopTitle = stringValue(data, "workshopTitle");
      const change = optionalString(data, "change");
      const noun = optionalString(data, "meeting") ? "Meeting" : "Workshop";
      if (change === "cancelled") {
        const reason = optionalString(data, "reason");
        const refunding = optionalString(data, "refunding") === "yes";
        inApp = {
          title: `${noun} cancelled`,
          body: [
            reason
              ? `${workshopTitle} was cancelled: ${reason}`
              : `${workshopTitle} was cancelled.`,
            refunding ? "Your payment is being refunded." : null,
          ]
            .filter(Boolean)
            .join(" "),
        };
      } else {
        const when = workshopWhenLabel(data);
        inApp = {
          title: `${noun} time changed`,
          // A meeting's length can change alone, so it is said too.
          body: optionalString(data, "meeting")
            ? `${workshopTitle} now starts ${when} and lasts ${Math.round((Date.parse(stringValue(data, "endsAt")) - Date.parse(stringValue(data, "startsAt"))) / 60_000)} minutes. Your calendar entry may need updating.`
            : when
              ? `${workshopTitle} now starts ${when}. Your calendar entry may need updating.`
              : `${workshopTitle} has a new schedule. See the workshop page.`,
        };
      }
      break;
    }
    case "email.unsubscribed": {
      const name = stringValue(data, "name");
      const email = optionalString(data, "email");
      inApp = {
        title: "A learner unsubscribed",
        body: `${name}${email ? ` (${email})` : ""} unsubscribed from "${stringValue(data, "groupLabel")}" emails. They will not get these emails again; in-app notices continue.`,
      };
      break;
    }
    case "veo_agent.failing":
      inApp = {
        title: "Veo can't read some messages",
        body: `${numberValue(data, "failed")} of ${numberValue(data, "total")} messages failed in the last ${numberValue(data, "minutes")} minutes. People can still use the support form. Check the AI settings.`,
      };
      break;
    case "veo_agent.takeover": {
      const learner = stringValue(data, "learnerName");
      const reason = stringValue(data, "reason");
      inApp =
        reason === "message"
          ? {
              title: `${learner} wrote in Veo's chat`,
              body: "You took over this chat, so Veo does not answer. Open it to reply.",
            }
          : {
              title: `${learner}'s chat with Veo is still taken over`,
              body:
                reason === "idle"
                  ? "Nobody has written there for 30 minutes and Veo stays quiet. Reply, or hand it back."
                  : "Nobody from the team has written there for 2 hours and Veo stays quiet. Reply, or hand it back.",
            };
      break;
    }
    case "webhook.held": {
      const why = {
        failing: "it has not accepted a message for 5 days",
        gone: "it says this address is no longer in use",
        secret_unreadable:
          "its saved address or secret can no longer be read on this server",
      }[stringValue(data, "reason")];
      inApp = {
        title: `Webhook "${stringValue(data, "name")}" stopped`,
        body: `We stopped sending to ${stringValue(data, "host")}: ${why}. New events are kept for 30 days. Check the connection, then turn the webhook on again.`,
      };
      break;
    }
    case "learning.reminder": {
      const streakDays = numberValue(data, "streakDays");
      inApp =
        streakDays > 0
          ? {
              title: "Keep your streak alive",
              body: `You haven't hit today's goal yet — your ${streakDays}-day streak is on the line. A quick session hits your ${stringValue(data, "goalLabel")} goal.`,
            }
          : {
              title: "Time to learn",
              body: `A quick session today keeps you on track for your ${stringValue(data, "goalLabel")} learning goal.`,
            };
      break;
    }
    case "learning.streak_milestone": {
      const streakDays = numberValue(data, "streakDays");
      inApp = {
        title: `${streakDays}-day learning streak!`,
        body: `You've learned ${streakDays} days in a row. Keep it going!`,
      };
      break;
    }
  }

  // Templates embed user-written text (a 255-character thread title, a list
  // of item titles), so the rendered strings can exceed what the
  // notification response schema allows — and one such row made every page
  // of that user's feed return 500.
  inApp = {
    title: clampText(inApp.title, NOTIFICATION_TITLE_MAX),
    body: clampText(inApp.body, NOTIFICATION_BODY_MAX),
  };

  return {
    inApp,
    email:
      templateKey === "user.mentioned" ||
      templateKey === "discussion.reply_created"
        ? discussionEmail(templateKey, data, deepLink, brand)
        : templateKey === "workshop.registered"
          ? workshopRegisteredEmail(data, deepLink, brand)
          : templateKey === "workshop.reminder"
            ? workshopReminderEmail(data, deepLink, brand)
            : templateKey === "workshop.announced"
              ? workshopAnnouncedEmail(data, deepLink, brand)
              : emailContent(inApp.title, inApp.body, deepLink, brand),
  };
}
