import path from "node:path";

/**
 * Storage key layout, matching what the API reads:
 * - HLS under `<video_jobs.output_prefix>/a<attempt><claim time>/` (the
 *   prefix is `<public|protected>/transcoded/<mediaId>/j-<jobId>`);
 * - `video_outputs.master_playlist_path` = `<key>?v=<jobId>-<revision>`, as
 *   the MediaConvert completion path stores it;
 * - the video poster at `public/thumbnails/<mediaId>/original.webp`;
 * - chapter frames at `public/chapter-thumbnails/<mediaId>/<second>.webp`
 *   (`chapterThumbnailKeyPrefix` in the API records these keys);
 * - image variants at `<visibility>/thumbnails/<mediaId>/<width>.webp` and
 *   `.../full.webp` (`getImageVariantStream`, the course thumbnail URL).
 */

export function normalizePrefix(prefix: string): string {
  return prefix.replace(/^\/+|\/+$/g, "");
}

export function visibilityOf(storageKey: string): "public" | "protected" {
  return storageKey.replace(/^\/+/, "").startsWith("public/")
    ? "public"
    : "protected";
}

/**
 * The folder name of one claim of a job. The attempt number alone repeats
 * (a released attempt is not counted, and the API's retry starts again at
 * 0), so the claim time is appended: an output already published from an
 * earlier claim is never written over. It stays `a<digits>`, which is what
 * the API's cleanup recognises.
 */
export function claimFolderName(attempt: number, claimedAt?: Date): string {
  return `a${attempt}${claimedAt ? claimedAt.getTime() : ""}`;
}

/** Where one claim of a job writes its HLS output. */
export function attemptOutputPrefix(
  outputPrefix: string,
  attempt: number,
  claimedAt?: Date,
): string {
  const prefix = normalizePrefix(outputPrefix);
  if (!prefix.startsWith("public/") && !prefix.startsWith("protected/")) {
    throw new Error(
      `The job's output prefix must start with public/ or protected/: ${outputPrefix}`,
    );
  }
  return `${prefix}/${claimFolderName(attempt, claimedAt)}`;
}

/** Storage key of a file under a local output folder. */
export function storageKeyFor(
  prefix: string,
  localRoot: string,
  localFile: string,
): string {
  const relative = path.relative(localRoot, localFile);
  if (
    relative === "" ||
    relative.startsWith("..") ||
    path.isAbsolute(relative)
  ) {
    throw new Error(`${localFile} is not inside ${localRoot}`);
  }
  return `${normalizePrefix(prefix)}/${relative.split(path.sep).join("/")}`;
}

/**
 * The manifest path stored in `video_outputs` (versioned for caches). `dash`
 * says an MPD lies beside the master (`dashManifestKeyFor` in the contracts).
 */
export function versionedManifestPath(
  masterKey: string,
  jobId: string,
  revision: number,
  options: { dash?: boolean } = {},
): string {
  return `${masterKey}?v=${jobId}-${revision}${options.dash ? "&dash=1" : ""}`;
}

export function videoPosterKey(mediaId: string): string {
  return `public/thumbnails/${mediaId}/original.webp`;
}

export function chapterThumbnailPrefix(mediaId: string): string {
  return `public/chapter-thumbnails/${mediaId}/`;
}

export function chapterThumbnailKey(mediaId: string, second: number): string {
  return `${chapterThumbnailPrefix(mediaId)}${second}.webp`;
}

export function imageVariantPrefix(
  storageKey: string,
  mediaId: string,
): string {
  return `${visibilityOf(storageKey)}/thumbnails/${mediaId}`;
}

export function imageVariantKey(
  storageKey: string,
  mediaId: string,
  width: number,
): string {
  return `${imageVariantPrefix(storageKey, mediaId)}/${width}.webp`;
}

export function imageFullKey(storageKey: string, mediaId: string): string {
  return `${imageVariantPrefix(storageKey, mediaId)}/full.webp`;
}

/** Variant widths to make: configured ones not wider than the source. */
export function variantWidthsFor(
  configured: readonly number[],
  sourceWidth: number,
): number[] {
  return [...new Set(configured)]
    .filter((width) => width > 0 && width <= sourceWidth)
    .sort((a, b) => a - b);
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".m3u8": "application/vnd.apple.mpegurl",
  ".mpd": "application/dash+xml",
  ".m4s": "video/iso.segment",
  ".mp4": "video/mp4",
  ".ts": "video/mp2t",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".vtt": "text/vtt",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".json": "application/json",
};

export function contentTypeFor(fileName: string): string {
  return (
    CONTENT_TYPES[path.extname(fileName).toLowerCase()] ??
    "application/octet-stream"
  );
}
