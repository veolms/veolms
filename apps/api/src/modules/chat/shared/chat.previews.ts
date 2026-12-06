import type { ChatUploadKind } from "@veolms/contracts";

const PREVIEW_EXTENSIONS: Record<string, string> = {
  "image/webp": ".webp",
  "image/jpeg": ".jpg",
  "image/png": ".png",
};

/**
 * Where a preview lives: next to the file it belongs to, with the same name
 * and a `-preview` suffix, so a forwarded copy (sharing the file's
 * `storage_key`) shares its preview too.
 */
export function chatPreviewKey(storageKey: string, mimeType: string): string {
  const slash = storageKey.lastIndexOf("/");
  const dot = storageKey.lastIndexOf(".");
  const base = dot > slash ? storageKey.slice(0, dot) : storageKey;
  return `${base}-preview${PREVIEW_EXTENSIONS[mimeType] ?? ".webp"}`;
}

/** Photos, videos and PDFs have a bubble picture; others do not. */
export function canHaveChatPreview(
  kind: ChatUploadKind,
  mimeType: string,
): boolean {
  return (
    kind === "image" ||
    kind === "video" ||
    (kind === "file" && mimeType === "application/pdf")
  );
}
