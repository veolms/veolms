/**
 * What an uploaded file may be stored and served as. Uploads declare a type,
 * and later checks (a thumbnail, a lesson's PDF) trust it, but a protected
 * upload's link does not bind the type it is sent with, so the stored type
 * and the file itself are compared with it when the upload is confirmed, and
 * signed links answer with the declared type whatever was stored.
 */

/** How much of a file is read to tell what it is. */
export const UPLOAD_SNIFF_BYTES = 1024;

const OCTET_STREAM_TYPES: ReadonlySet<string> = new Set([
  "application/octet-stream",
  "binary/octet-stream",
]);

export function baseMimeType(contentType: string): string {
  return contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

/** A type a browser runs as a page or a script rather than shows. */
export function isActiveContentType(contentType: string): boolean {
  const type = baseMimeType(contentType);
  return (
    /^(?:text|application)\/(?:html|xml|(?:x-)?(?:java|ecma)script)$/u.test(
      type,
    ) ||
    type.endsWith("+xml") ||
    type === "multipart/x-mixed-replace"
  );
}

/** Audio and video share containers (a WebM or MP4 of either). */
function family(mimeType: string): string {
  const kind = mimeType.split("/", 1)[0] ?? "";
  return kind === "audio" || kind === "video" ? "audio-video" : kind;
}

/**
 * Whether a file declared as `declared` may be stored as `stored`. Browsers
 * name one format differently (audio/mp3, audio/mpeg) and the upload may
 * send no type at all, so within a kind they may differ; but nothing other
 * than a document attached as such may be stored as a page or a script.
 */
export function isAcceptableStoredType(
  type: string,
  declared: string,
  stored: string,
): boolean {
  const declaredType = baseMimeType(declared);
  const storedType = baseMimeType(stored);
  if (isActiveContentType(storedType) || isActiveContentType(declaredType)) {
    return (
      type === "document" &&
      (storedType === declaredType || OCTET_STREAM_TYPES.has(storedType))
    );
  }
  return (
    storedType === declaredType ||
    OCTET_STREAM_TYPES.has(storedType) ||
    type === "document" ||
    family(storedType) === family(`${type}/`)
  );
}

/**
 * Whether the file's first bytes contradict its declared type: a picture,
 * sound or PDF that is markup, or a PDF without its header.
 */
export function contradictsDeclaredType(
  type: string,
  declared: string,
  head: Buffer,
): boolean {
  const isPdf = baseMimeType(declared) === "application/pdf";
  if (type === "document" && !isPdf) return false;
  const text = head.toString("latin1");
  if (/^(?:\xef\xbb\xbf)?\s*</u.test(text)) return true;
  return isPdf && !text.includes("%PDF-");
}

/** How a signed link shows a file whose declared type is `mimeType`. */
export function inlineLinkOptions(mimeType: string): {
  responseContentDisposition: string;
  responseContentType: string;
} {
  return {
    responseContentDisposition: isActiveContentType(mimeType)
      ? "attachment"
      : "inline",
    responseContentType: downloadContentType(mimeType),
  };
}

/** The type a signed download answers with. */
export function downloadContentType(mimeType: string): string {
  return isActiveContentType(mimeType) ? "application/octet-stream" : mimeType;
}
