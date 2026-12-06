/**
 * Bytes of documents and voice messages this page has just sent, kept only
 * in memory, so the saved message opens, plays or downloads from them
 * instead of reading the file back from the server. Photos and videos are
 * handled by chat/chatMediaSource.ts, which also keeps them on the device.
 *
 * A file is remembered under the API path the server gives it
 * (`/v1/chat/uploads/:id`), which is what chat.service.ts is asked about
 * when it shows, reads or downloads one. Anything not kept here (another
 * person's file, an older message, a file too large) is read from the
 * network as before.
 *
 * Older files are let go so a long chat does not grow without bound, and
 * everything goes when the session ends: lib/chatMediaCacheForget.ts
 * announces it, as it does for kept photos and videos.
 */

import { CHAT_MEDIA_CHANNEL } from "./chatMediaCacheForget";

/** Files remembered at once (oldest let go first). */
const MAX_FILES = 40;
/** Their bytes together. */
const MAX_BYTES = 96 * 1024 * 1024;
/** A single file larger than this is read back from the server as before. */
const ITEM_MAX_BYTES = 64 * 1024 * 1024;

interface SentFile {
  url: string;
  blob: Blob;
}

const sent = new Map<string, SentFile>();
let totalBytes = 0;

/** Bubble pictures this page just made (small; a separate budget). */
const previews = new Map<string, { url: string; blob: Blob }>();
const MAX_PREVIEWS = 80;
const MAX_PREVIEW_BYTES = 16 * 1024 * 1024;
let previewBytes = 0;

function forgetPreview(path: string, entry: { url: string; blob: Blob }) {
  previews.delete(path);
  previewBytes -= entry.blob.size;
  URL.revokeObjectURL(entry.url);
}

function trimPreviews() {
  while (previews.size > MAX_PREVIEWS || previewBytes > MAX_PREVIEW_BYTES) {
    const oldest = previews.keys().next().value;
    if (oldest === undefined) return;
    const entry = previews.get(oldest);
    if (!entry) return;
    forgetPreview(oldest, entry);
  }
}

function forget(path: string, entry: SentFile) {
  sent.delete(path);
  totalBytes -= entry.blob.size;
  URL.revokeObjectURL(entry.url);
}

/** Lets go of the oldest files until the count and bytes fit again. */
function trim() {
  while (sent.size > MAX_FILES || totalBytes > MAX_BYTES) {
    const oldest = sent.keys().next().value;
    if (oldest === undefined) return;
    const entry = sent.get(oldest);
    if (!entry) return;
    forget(oldest, entry);
  }
}

/** Remembers a just-sent file's bytes. */
export function rememberSentFile(path: string, blob: Blob): void {
  if (typeof window === "undefined" || blob.size === 0) return;
  if (blob.size > ITEM_MAX_BYTES) return;
  const existing = sent.get(path);
  // A retry sends the same bytes: keep the address the message may be using.
  if (existing && existing.blob === blob) return;
  if (existing) forget(path, existing);
  let url: string;
  try {
    url = URL.createObjectURL(blob);
  } catch {
    return;
  }
  sent.set(path, { url, blob });
  totalBytes += blob.size;
  trim();
}

/** Remembers the bubble picture just made, so the sender loads no copy. */
export function rememberSentPreview(path: string, blob: Blob): void {
  if (typeof window === "undefined" || blob.size === 0) return;
  const existing = previews.get(path);
  if (existing && existing.blob === blob) return;
  if (existing) forgetPreview(path, existing);
  let url: string;
  try {
    url = URL.createObjectURL(blob);
  } catch {
    return;
  }
  previews.set(path, { url, blob });
  previewBytes += blob.size;
  trimPreviews();
}

/** The address of a just-made bubble picture still in this page, or null. */
export function sentPreviewUrl(path: string): string | null {
  const entry = previews.get(path);
  if (!entry) return null;
  previews.delete(path);
  previews.set(path, entry);
  return entry.url;
}

/** The address of a just-sent file still in this page, or null. */
export function sentFileUrl(path: string): string | null {
  const entry = sent.get(path);
  if (!entry) return null;
  // Most recently used goes last: eviction takes the oldest first.
  sent.delete(path);
  sent.set(path, entry);
  return entry.url;
}

/** Forgets every file kept (the session ended, or the cache was cleared). */
export function forgetSentFiles(): void {
  for (const [path, entry] of sent) forget(path, entry);
  sent.clear();
  totalBytes = 0;
  for (const [path, entry] of previews) forgetPreview(path, entry);
  previews.clear();
  previewBytes = 0;
}

if (typeof window !== "undefined" && typeof BroadcastChannel !== "undefined") {
  try {
    const channel = new BroadcastChannel(CHAT_MEDIA_CHANNEL);
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (event.data === "cleared") forgetSentFiles();
    };
  } catch {
    // No broadcast: the files go with the page.
  }
}
