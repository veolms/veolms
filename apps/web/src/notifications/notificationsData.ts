import type { Notification, NotificationCategory } from "@veolms/contracts";
import { readableTone } from "../lib/tone";
import { getCourseThumbnailCdnUrl } from "../courses/courseMedia";

export type NotificationDateGroup = "today" | "week" | "earlier";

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
    | "graduation"
    | "chat"
    | "clipboard"
    | "calendar"
    | "at"
    | "book"
    | "bell"
    | "trophy"
    | "wallet"
    | "shield";
  iconColor: string;
  iconTextColor: string;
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

function visualFor(notification: Notification) {
  if (notification.type === "user.mentioned") {
    return {
      iconType: "at" as const,
      iconColor: "rgba(168, 85, 247, 0.16)",
      iconTextColor: readableTone("#c084fc"),
    };
  }
  if (notification.type.startsWith("workshop.")) {
    return {
      iconType: "calendar" as const,
      iconColor: "rgba(244, 63, 94, 0.16)",
      iconTextColor: readableTone("#fb7185"),
    };
  }
  if (notification.type === "certificate.generated") {
    return {
      iconType: "trophy" as const,
      iconColor: "rgba(234, 179, 8, 0.16)",
      iconTextColor: readableTone("#facc15"),
    };
  }
  if (notification.category === "transactional") {
    return {
      iconType: "wallet" as const,
      iconColor: "rgba(2, 132, 199, 0.16)",
      iconTextColor: readableTone("#38bdf8"),
    };
  }
  if (notification.category === "social") {
    return {
      iconType: "chat" as const,
      iconColor: "rgba(34, 197, 94, 0.16)",
      iconTextColor: readableTone("#4ade80"),
    };
  }
  if (notification.category === "learning") {
    return {
      iconType: notification.type.includes("assignment")
        ? ("clipboard" as const)
        : ("graduation" as const),
      iconColor: "rgba(139, 92, 246, 0.16)",
      iconTextColor: readableTone("#a78bfa"),
    };
  }
  return {
    iconType: "shield" as const,
    iconColor: "rgba(148, 163, 184, 0.16)",
    iconTextColor: readableTone("#94a3b8"),
  };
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
    body: notification.body,
    timestamp: timestamp(createdAt, now),
    fullTimestamp: fullTimestampFormat.format(createdAt),
    isRead: notification.readAt !== null,
    ...visualFor(notification),
    ...(notification.deepLink ? { actionUrl: notification.deepLink } : {}),
    ...thumbnailFor(notification),
  };
}
