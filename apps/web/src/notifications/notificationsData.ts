import type { Notification, NotificationCategory } from "@veolms/contracts";
import { getCourseThumbnailCdnUrl } from "../courses/courseMedia";

export type NotificationDateGroup = "today" | "week" | "earlier";

/** The colour family of a notification's icon: one hue per kind. */
export type NotificationTone =
  "people" | "mention" | "live" | "learn" | "win" | "money" | "quiet";

export interface NotificationItem {
  id: string;
  type: string;
  category: NotificationCategory;
  dateGroup: NotificationDateGroup;
  title: string;
  body: string;
  /** Short, as in the list: "now", "5m", "2h", "Yesterday", "Mon", "Oct 11". */
  timestamp: string;
  /** Full date and time, for the hover title and screen readers. */
  fullTimestamp: string;
  isRead: boolean;
  iconType:
    | "at"
    | "calendar"
    | "lifebuoy"
    | "tasks"
    | "exam"
    | "trophy"
    | "fire"
    | "book"
    | "wallet"
    | "chat"
    | "whatsapp"
    | "shield";
  tone: NotificationTone;
  actionUrl?: string;
  /** The linked course's or workshop's picture, shown like a video thumbnail. */
  thumbnail?: { src: string; srcSet?: string };
}

function startOfLocalDay(value: Date): number {
  return new Date(
    value.getFullYear(),
    value.getMonth(),
    value.getDate(),
  ).getTime();
}

function daysAgo(createdAt: Date, now: Date): number {
  return Math.round(
    (startOfLocalDay(now) - startOfLocalDay(createdAt)) / 86_400_000,
  );
}

function dateGroup(createdAt: Date, now: Date): NotificationDateGroup {
  const days = daysAgo(createdAt, now);
  if (days <= 0) return "today";
  if (days < 7) return "week";
  return "earlier";
}

function timestamp(createdAt: Date, now: Date): string {
  const days = daysAgo(createdAt, now);
  if (days <= 0) {
    const minutes = Math.floor((now.getTime() - createdAt.getTime()) / 60_000);
    if (minutes < 1) return "now";
    if (minutes < 60) return `${minutes}m`;
    return `${Math.floor(minutes / 60)}h`;
  }
  if (days === 1) return "Yesterday";
  if (days < 7) {
    return new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(
      createdAt,
    );
  }
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    ...(createdAt.getFullYear() === now.getFullYear()
      ? {}
      : { year: "numeric" }),
  }).format(createdAt);
}

const fullTimestampFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

/** A small CDN variant when the course has one, else the stored picture. */
function thumbnailFor(notification: Notification) {
  const mediaId = notification.thumbnail?.mediaId;
  const small = getCourseThumbnailCdnUrl(mediaId, 320);
  if (small) {
    return {
      thumbnail: {
        src: small,
        srcSet: [160, 240, 320, 480]
          .map(
            (width) => `${getCourseThumbnailCdnUrl(mediaId, width)} ${width}w`,
          )
          .join(", "),
      },
    };
  }
  const url = notification.thumbnail?.url;
  return url ? { thumbnail: { src: url } } : {};
}

/** The icon that says what a notification is about, and its hue. */
function visualFor(type: string): Pick<NotificationItem, "iconType" | "tone"> {
  if (type.endsWith(".mentioned")) return { iconType: "at", tone: "mention" };
  if (type.startsWith("workshop."))
    return { iconType: "calendar", tone: "live" };
  if (type.startsWith("whatsapp."))
    return { iconType: "whatsapp", tone: "people" };
  if (type.startsWith("support."))
    return { iconType: "lifebuoy", tone: "people" };
  if (type.includes("task")) return { iconType: "tasks", tone: "learn" };
  if (type.startsWith("quiz.")) return { iconType: "exam", tone: "learn" };
  if (type === "certificate.generated")
    return { iconType: "trophy", tone: "win" };
  if (type.startsWith("learning.")) return { iconType: "fire", tone: "win" };
  if (type.startsWith("course.") || type.startsWith("access."))
    return { iconType: "book", tone: "learn" };
  if (/^(purchase|payment|refund)\./u.test(type))
    return { iconType: "wallet", tone: "money" };
  if (type.startsWith("discussion."))
    return { iconType: "chat", tone: "people" };
  return { iconType: "shield", tone: "quiet" };
}

/** "Anurag replied to your comment" already names Anurag, not "Anurag: ..." too. */
function withoutRepeatedName(title: string, body: string): string {
  const name = /^(.+?) (replied|commented)/u.exec(title)?.[1];
  return name && body.startsWith(`${name}: `)
    ? body.slice(name.length + 2)
    : body;
}

export function toNotificationItem(
  notification: Notification,
  now = new Date(),
): NotificationItem {
  const createdAt = new Date(notification.createdAt);
  return {
    id: notification.id,
    type: notification.type,
    category: notification.category,
    dateGroup: dateGroup(createdAt, now),
    title: notification.title,
    body: withoutRepeatedName(notification.title, notification.body),
    timestamp: timestamp(createdAt, now),
    fullTimestamp: fullTimestampFormat.format(createdAt),
    isRead: notification.readAt !== null,
    ...visualFor(notification.type),
    ...(notification.deepLink ? { actionUrl: notification.deepLink } : {}),
    ...thumbnailFor(notification),
  };
}
