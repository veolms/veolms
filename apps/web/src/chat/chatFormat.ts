/** Time and label helpers for chat, shaped like WhatsApp's. */
import { chatPreviewText } from "@veolms/contracts";

// A 12-hour clock with am/pm everywhere in chat (last seen, messages, the
// list), as WhatsApp shows it in India: left to the device, a phone set to
// a 24-hour clock read "last seen 13 Nov at 12:15" with no am or pm.
const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const dateFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

function startOfDay(date: Date) {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
}

/** "7:09 PM" inside a bubble. */
export function messageTime(iso: string): string {
  return timeFormat.format(new Date(iso));
}

/** The chat list's time column: today's time, "Yesterday", a weekday, or a date. */
export function listTime(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  const days = Math.round(
    (startOfDay(new Date()) - startOfDay(date)) / 86_400_000,
  );
  if (days <= 0) return timeFormat.format(date);
  if (days === 1) return "Yesterday";
  if (days < 7) return weekdayFormat.format(date);
  return dateFormat.format(date);
}

/** The date between days: "Today", "Yesterday", a weekday or a date. */
export function dayLabel(iso: string): string {
  const date = new Date(iso);
  const days = Math.round(
    (startOfDay(new Date()) - startOfDay(date)) / 86_400_000,
  );
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return weekdayFormat.format(date);
  return dateFormat.format(date);
}

export function sameDay(a: string, b: string) {
  return startOfDay(new Date(a)) === startOfDay(new Date(b));
}

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Sender names in groups get a stable colour from their id (as in
 * WhatsApp), from a set readable on both light and dark bubbles.
 */
const NAME_TONES = [
  "text-[#e5427a] [:root[data-theme=dark]_&]:text-[#f472b6]",
  "text-[#0f8f6b] [:root[data-theme=dark]_&]:text-[#34d399]",
  "text-[#b45309] [:root[data-theme=dark]_&]:text-[#fbbf24]",
  "text-[#2563eb] [:root[data-theme=dark]_&]:text-[#60a5fa]",
  "text-[#7c3aed] [:root[data-theme=dark]_&]:text-[#a78bfa]",
  "text-[#c2410c] [:root[data-theme=dark]_&]:text-[#fb923c]",
  "text-[#0e7490] [:root[data-theme=dark]_&]:text-[#22d3ee]",
  "text-[#be123c] [:root[data-theme=dark]_&]:text-[#fb7185]",
];

export function nameTone(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1)
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  return NAME_TONES[Math.abs(hash) % NAME_TONES.length]!;
}

/**
 * Two letters for an avatar without a picture: first and last name's
 * initials ("Bhupesh Kumar" → "BK"), or a one-word name's first two letters.
 */
export function initials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  const first = [...(parts[0] ?? "")];
  const last = [...(parts.at(-1) ?? "")];
  const letters =
    parts.length > 1 ? `${first[0]}${last[0]}` : first.slice(0, 2).join("");
  return letters.toUpperCase() || "?";
}

const dayMonthFormat = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
});

/**
 * WhatsApp's "last seen today at 10:02" / "yesterday at" / a date. The
 * year is left out within this year, so the line fits a phone's header.
 */
export function lastSeenLabel(
  iso: string | null,
  now: Date = new Date(),
): string {
  if (!iso) return "";
  const date = new Date(iso);
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  const time = timeFormat.format(date);
  if (days <= 0) return `last seen today at ${time}`;
  if (days === 1) return `last seen yesterday at ${time}`;
  const day =
    date.getFullYear() === now.getFullYear()
      ? dayMonthFormat.format(date)
      : dateFormat.format(date);
  return `last seen ${day} at ${time}`;
}

// "25/11/2026" (the device's own order of day, month and year).
const copyDateFormat = new Intl.DateTimeFormat(undefined, {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** A chat message as copying needs it. */
export interface CopiedMessage {
  kind: string;
  body: string;
  createdAt: string;
  sender: { name: string } | null;
  deleted?: unknown;
}

/**
 * The text Copy puts on the clipboard, as WhatsApp does: one message's
 * text as it is; several messages one per line, oldest first, each with
 * its date, time and sender ("[25/11/2026, 9:38 pm] Kaushik: ok Sir").
 * Messages with no text (a photo alone, a deleted message, "X joined")
 * are left out. Empty when none has text.
 */
export function copiedMessagesText(messages: readonly CopiedMessage[]): string {
  const withText = messages.filter(
    (m) => m.kind !== "system" && !m.deleted && m.body.trim() !== "",
  );
  if (withText.length === 0) return "";
  if (withText.length === 1 && messages.length === 1) return withText[0]!.body;
  return [...withText]
    .sort(
      (a, b) =>
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    )
    .map((m) => {
      const at = new Date(m.createdAt);
      const stamp = `[${copyDateFormat.format(at)}, ${timeFormat.format(at)}]`;
      return `${stamp} ${m.sender?.name ?? "Unknown"}: ${m.body}`;
    })
    .join("\n");
}

/** Single-line plain text for chat list rows, quotes, and desktop alerts. */
export function plainPreview(text: string): string {
  return chatPreviewText(text);
}

export function formatPersonSubline(
  username: string | null | undefined,
  roleLabel: string,
): string {
  return [username ? `@${username}` : null, roleLabel]
    .filter(Boolean)
    .join(" · ");
}
