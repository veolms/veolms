const COURSE_MEDIA_CDN_BASE_URL = String(
  import.meta.env.VITE_COURSE_MEDIA_BASE_URL ||
    import.meta.env.VITE_CDN_URL ||
    (typeof process !== "undefined" ? process.env.VITE_CDN_URL : undefined) ||
    (typeof process !== "undefined" ? process.env.CDN_URL : undefined) ||
    "",
).replace(/\/+$/, "");

export const COURSE_THUMBNAIL_WIDTHS = [
  160, 240, 320, 480, 640, 960, 1280,
] as const;
export type CourseThumbnailWidth = (typeof COURSE_THUMBNAIL_WIDTHS)[number];

const SIZED_THUMBNAIL_URL =
  /^([^?#]*\/public\/thumbnails\/[^/?#]+)\/\d+\.webp(?=$|[?#])/;

/**
 * For an <img> whose picture failed to load: when that was a resized copy,
 * loads the original instead (no copy can be made for some older videos) and
 * returns true. The element is changed, not React's `src`, so a re-render
 * keeps the original and another `src` starts over.
 */
export function showOriginalThumbnail(image: HTMLImageElement): boolean {
  const original = image.src.replace(SIZED_THUMBNAIL_URL, "$1/original.webp");
  if (original === image.src) return false;
  image.src = original;
  return true;
}

export function getCourseThumbnailCdnUrl(
  mediaId: string | null | undefined,
  width: number | "full" = "full",
): string | undefined {
  if (!mediaId || !COURSE_MEDIA_CDN_BASE_URL) return undefined;
  return `${COURSE_MEDIA_CDN_BASE_URL}/public/thumbnails/${encodeURIComponent(mediaId)}/${width}.webp`;
}

/**
 * The picture a phone's media controls show for a course's lessons: its
 * cover art, else its thumbnail (the phone crops that to a square). A
 * protected thumbnail is left out: its address runs out and is another one
 * in every answer. It is the one that lists no copies.
 */
export function getCourseCoverArtUrl(
  course:
    | {
        coverArtUrl?: string;
        thumbnailSrcSet?: readonly { url: string; width: number }[];
      }
    | null
    | undefined,
): string | undefined {
  // The widest copy listed (1280 for most): the original can be many MB.
  const widestCopy = course?.thumbnailSrcSet?.reduce<
    { url: string; width: number } | undefined
  >(
    (widest, copy) => (copy.width > (widest?.width ?? 0) ? copy : widest),
    undefined,
  );
  return course?.coverArtUrl || widestCopy?.url;
}

export function getCourseThumbnailCdnSrcSet(
  mediaId: string | null | undefined,
) {
  return COURSE_THUMBNAIL_WIDTHS.flatMap((width) => {
    const url = getCourseThumbnailCdnUrl(mediaId, width);
    return url ? [{ url, width, height: Math.round((width * 9) / 16) }] : [];
  });
}

export async function waitForCourseThumbnailCdnUrl(
  mediaId: string,
  options: {
    signal?: AbortSignal;
    timeoutMs?: number;
    pollIntervalMs?: number;
    /** The copy to wait for: the one that will be shown. */
    width?: CourseThumbnailWidth | "full";
  } = {},
): Promise<string> {
  const url = getCourseThumbnailCdnUrl(mediaId, options.width);
  if (!url) {
    throw new Error("Course thumbnail CDN URL is not configured.");
  }

  const timeoutMs = options.timeoutMs ?? 5 * 60_000;
  const pollIntervalMs = options.pollIntervalMs ?? 1_000;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (options.signal?.aborted) {
      throw createAbortError();
    }

    try {
      const response = await fetch(url, {
        method: "HEAD",
        cache: "no-store",
        signal: options.signal,
      });
      if (response.ok) return url;
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw error;
      }
    }

    await waitForNextThumbnailPoll(pollIntervalMs, options.signal);
  }

  throw new Error(
    "Thumbnail processing did not finish in time. Please try again.",
  );
}

function createAbortError(): Error {
  const error = new Error("The thumbnail upload was cancelled.");
  error.name = "AbortError";
  return error;
}

function waitForNextThumbnailPoll(
  delayMs: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return Promise.reject(createAbortError());

  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      cleanup();
      reject(createAbortError());
    };

    timer = setTimeout(() => {
      cleanup();
      resolve();
    }, delayMs);
    signal?.addEventListener("abort", abort, { once: true });
  });
}
