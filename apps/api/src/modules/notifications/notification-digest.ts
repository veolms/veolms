import {
  ANDROID_FALLBACK_CHANNEL_ID,
  androidChannel,
  optionalNotificationGroupOf,
  pushRouteFor,
} from "@veolms/contracts";
import { escapeHtml, type EmailContent } from "@veolms/services/email";

import { config } from "../../config.ts";
import { clampText } from "../../lib/text.ts";
import { unsubscribeHeaders, unsubscribeUrlFor } from "./email-unsubscribe.ts";
import type { NewPushDelivery } from "./push/push-deliveries.repository.ts";
import type { PushPayload } from "./push/push-message.ts";
import type { NotificationEmailBrand } from "./notifications.templates.ts";

export interface DigestNotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  deepLink: string | null;
  createdAt: Date;
}

/** A digest push is worth keeping for a week if a phone is offline. */
export const NOTIFICATION_DIGEST_PUSH_TTL_SECONDS = 7 * 24 * 60 * 60;

function clip(text: string, max: number): string {
  return clampText(text.replace(/\s+/gu, " ").trim(), max);
}

function absoluteWebUrl(path: string | null): string | null {
  if (!path) return null;
  try {
    return new URL(path, config.WEB_URL).toString();
  } catch {
    return null;
  }
}

function settingsUrl(): string {
  return new URL("/settings/notifications", config.WEB_URL).toString();
}

function plural(count: number): string {
  return count === 1 ? "notification" : "notifications";
}

function digestSubject(count: number): string {
  return `Your notification digest (${count} ${plural(count)})`;
}

/**
 * When every digest item belongs to the same optional notification group,
 * the digest carries that group's one-click unsubscribe token (RFC 8058),
 * so a mail client can still turn that kind of mail off from the digest.
 * When the items span groups or include mandatory notices, the digest links
 * to notification settings instead (a single message can name only one
 * List-Unsubscribe action).
 */
function digestUnsubscribe(
  items: readonly DigestNotificationItem[],
  userId: string,
  now: Date,
): { url: string; headers: Record<string, string> } | null {
  const groups = new Set<string>();
  for (const item of items) {
    const group = optionalNotificationGroupOf(item.type);
    if (!group) return null;
    groups.add(group);
  }
  if (groups.size !== 1) return null;
  const url = unsubscribeUrlFor(userId, items[0]!.type, now);
  if (!url) return null;
  return { url, headers: unsubscribeHeaders(url) };
}

/**
 * The email half of one quiet-hours window's digest. It lists every eligible
 * unread notification (title and body), linking each to its page and the
 * footer to notification settings (or a one-click unsubscribe when every
 * item belongs to one optional group). Callers must not pass an empty list.
 */
export function buildNotificationDigestEmail(
  items: readonly DigestNotificationItem[],
  brand?: NotificationEmailBrand,
  input: { userId: string; now: Date } = { userId: "", now: new Date() },
): EmailContent & { headers: Record<string, string> | null } {
  if (items.length === 0) {
    throw new Error("A notification digest needs at least one item.");
  }
  const subject = digestSubject(items.length);
  const settings = settingsUrl();
  const academy = brand?.name ?? config.ACADEMY_NAME;
  const unsubscribe = input.userId
    ? digestUnsubscribe(items, input.userId, input.now)
    : null;
  const textLines = [
    `You set quiet hours and ${items.length === 1 ? "1 notification arrived" : `${items.length} notifications arrived`} while quiet hours were on.`,
    "",
    ...items.flatMap((item, index) => {
      const link = absoluteWebUrl(item.deepLink);
      return [
        `${index + 1}. ${item.title}`,
        item.body,
        ...(link ? [`Open: ${link}`] : []),
        "",
      ];
    }),
    unsubscribe
      ? `Unsubscribe from these emails: ${unsubscribe.url}`
      : `Manage which notifications you receive: ${settings}`,
  ];

  const itemHtml = items
    .map((item, index) => {
      const link = absoluteWebUrl(item.deepLink);
      const title = escapeHtml(item.title);
      const heading = link
        ? `<a href="${escapeHtml(link)}" style="color:#111;text-decoration:none;">${title}</a>`
        : title;
      return `<li style="margin:0 0 18px;"><p style="margin:0 0 4px;font-weight:700;font-size:15px;line-height:22px;">${heading}</p><p style="margin:0;font-size:14px;line-height:21px;color:#444;white-space:pre-line;">${escapeHtml(item.body)}</p></li>`;
    })
    .join("");
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:24px;background:#f6f7f9;color:#222;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif;">
<main style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px 24px;">
<p style="margin:0 0 6px;font-size:13px;color:#666;">${escapeHtml(academy)}</p>
<h1 style="margin:0 0 16px;font-size:22px;line-height:28px;">${escapeHtml(subject)}</h1>
<p style="margin:0 0 20px;font-size:15px;line-height:22px;color:#444;">You set quiet hours. Here is what arrived while they were on.</p>
<ol style="margin:0;padding-left:20px;">${itemHtml}</ol>
${unsubscribe ? `<p style="margin:24px 0 0;font-size:12px;line-height:18px;color:#777;"><a href="${escapeHtml(unsubscribe.url)}" style="color:#777;">Unsubscribe from these emails</a></p>` : `<p style="margin:24px 0 0;font-size:12px;line-height:18px;color:#777;">Manage which notifications you receive in your <a href="${escapeHtml(settings)}" style="color:#777;">notification settings</a>.</p>`}
</main>
</body></html>`;

  return {
    subject,
    text: textLines.join("\n").trim(),
    html,
    headers: unsubscribe?.headers ?? null,
  };
}

/**
 * A digest whose held items all belong to one Android notification channel
 * uses that channel, so its importance and the learner's per-channel settings
 * still apply. Mixed-channel items land on the general fallback because one
 * push can name only one channel.
 */
function digestPushChannel(items: readonly DigestNotificationItem[]) {
  const fallback =
    androidChannel(ANDROID_FALLBACK_CHANNEL_ID) ?? androidChannel("general")!;
  let sharedChannelId: string | undefined;
  for (const item of items) {
    const itemChannelId = pushRouteFor(item.type)?.androidChannelId;
    if (!itemChannelId) return fallback;
    if (sharedChannelId === undefined) sharedChannelId = itemChannelId;
    else if (sharedChannelId !== itemChannelId) return fallback;
  }
  return androidChannel(sharedChannelId ?? "") ?? fallback;
}

/** The phone push half of one quiet-hours window's digest. */
export function buildNotificationDigestPush(input: {
  digestId: string;
  userId: string;
  items: readonly DigestNotificationItem[];
  now: Date;
}): NewPushDelivery {
  if (input.items.length === 0) {
    throw new Error("A notification digest needs at least one item.");
  }
  const count = input.items.length;
  const channel = digestPushChannel(input.items);
  const title = clip(`Your notification digest (${count})`, 200);
  const preview = input.items
    .slice(0, 3)
    .map((item) => item.title)
    .join("; ");
  const body = clip(
    `${count} ${plural(count)} while quiet hours were on: ${preview}`,
    1000,
  );
  const payload: PushPayload = {
    v: 1,
    kind: "notification",
    title: title || "Notification digest",
    body: body || " ",
    androidChannelId: channel.id,
    importance: channel.importance,
    collapseKey: null,
    threadId: "notifications",
    androidDataOnly: false,
    data: {
      digestId: input.digestId,
      type: "notification.digest",
      category: "system",
      deepLink: "/notifications",
      notificationCount: String(count),
    },
  };
  return {
    userId: input.userId,
    source: "digest",
    notificationId: null,
    dedupeKey: `notification-digest:${input.digestId}`,
    payload: payload as unknown as import("@veolms/database").Json,
    expiresAt: new Date(
      input.now.getTime() + NOTIFICATION_DIGEST_PUSH_TTL_SECONDS * 1000,
    ),
  };
}
