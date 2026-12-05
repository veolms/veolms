/**
 * The image files a course or a lesson may show as its picture (thumbnail,
 * banner): ones the variant pipeline turns into public CDN copies.
 */
export const ALLOWED_THUMBNAIL_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
]);

/** Whether a media asset may be shown as a picture. */
export function isPictureAsset(
  media: { type: string; mime_type: string } | null | undefined,
): boolean {
  return Boolean(
    media &&
    media.type === "image" &&
    ALLOWED_THUMBNAIL_MIME_TYPES.has(media.mime_type),
  );
}
