/**
 * Helpers for answering the HLS master playlist request from text the page
 * already holds (the playback bootstrap carries it), so playback starts one
 * round trip sooner.
 *
 * A playlist served from a `data:` URI has no base URL, so every relative
 * URI in it is first made absolute against the URL it was published at.
 */

const URI_ATTRIBUTE = /URI="([^"]*)"/gu;
const URI_SCHEME = /^[a-z][a-z\d+.-]*:/iu;
const HLS_PLAYLIST_DATA_URI_PREFIX =
  "data:application/vnd.apple.mpegurl;charset=utf-8,";

/** The query parameter the CDN reads a playback token from. */
export function playbackTokenQueryParameter(token: string): "t" | "veo_token" {
  return token.length === 40 ? "t" : "veo_token";
}

/** A Veo Media playback token in a URL path: `/t/<kid>.<exp>.<folder>[.<viewer>].<sig>/`. */
const PATH_TOKEN = /\/t\/[\w-]+(?:\.[\w-]+){3,4}\//u;

/**
 * `uri` with the playback token in its path swapped for `token` (a renewed
 * one); a URI without one is returned unchanged.
 */
export function withPathToken(uri: string, token: string): string {
  return uri.replace(PATH_TOKEN, () => `/t/${token}/`);
}

/**
 * `uri` with its path token (`<kid>.<exp>.<folder>[.<viewer>].<sig>`) cut
 * to the folder and viewer, for a cache key that a renewed token keeps.
 * The viewer stays: a watermarked video's segments differ per viewer.
 * A URI without one is returned unchanged.
 */
export function pathTokenCacheKey(uri: string): string {
  return uri.replace(
    PATH_TOKEN,
    (match) => `/t/${match.slice(3, -1).split(".").slice(2, -1).join(".")}/`,
  );
}

/**
 * `uri` with its path token cut to the folder, which says what video it is:
 * the same for every token of one video, whoever it was given to. A URI
 * without one is returned unchanged.
 */
export function withoutPathToken(uri: string): string {
  return uri.replace(PATH_TOKEN, (match) => `/t/${match.split(".")[2]}/`);
}

/** A folder of kept pieces, and the lesson it was last played for. */
export interface KeptFolder {
  lessonKey: string;
  lessonId?: string;
  /** When a page last began to use it. */
  usedAt: number;
}

/** `…/t/<folder>.<viewer>/`: one video, kept apart for each viewer. */
const withoutViewer = (lessonKey: string) =>
  lessonKey.replace(/(\/t\/[^/.]+)\.[^/]+\/$/u, "$1/");

/**
 * The folders a lesson's video was in before it was published again into
 * `current`. By the lesson's id: its number moves when another lesson goes.
 * A folder used since the server was asked (`askedAt`) may be the newer one:
 * a page can sleep, or hold an answer fetched ahead, while it is published.
 */
export function replacedFolders(
  kept: readonly KeptFolder[],
  lessonId: string,
  current: string,
  askedAt: number,
): string[] {
  return kept
    .filter(
      (folder) =>
        folder.lessonId === lessonId &&
        folder.usedAt < askedAt &&
        withoutViewer(folder.lessonKey) !== withoutViewer(current),
    )
    .map((folder) => folder.lessonKey);
}

function resolvePlaylistUri(
  uri: string,
  manifestUrl: string,
  segmentToken: string | undefined,
): string {
  const trimmed = uri.trim();
  if (!trimmed) return uri;
  // skd:, data:, blob: and other non-HTTP URIs are identifiers, not paths.
  if (URI_SCHEME.test(trimmed) && !/^https?:/iu.test(trimmed)) return uri;
  let resolved: URL;
  try {
    resolved = new URL(trimmed, manifestUrl);
  } catch {
    return uri;
  }
  if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
    return uri;
  }
  if (segmentToken) {
    resolved.searchParams.set(
      playbackTokenQueryParameter(segmentToken),
      segmentToken,
    );
  }
  return resolved.toString();
}

/**
 * Rewrites a master playlist so every variant, rendition and I-frame URI is
 * absolute against `manifestUrl`, optionally carrying `segmentToken`. Tags
 * and their order are kept as they are.
 */
export function resolveInlinedMasterManifest(
  rawM3u8: string,
  manifestUrl: string,
  segmentToken?: string,
): string {
  return rawM3u8
    .split(/\r?\n/u)
    .map((line) => {
      if (!line.trim()) return line;
      if (line.startsWith("#")) {
        return line.includes('URI="')
          ? line.replace(
              URI_ATTRIBUTE,
              (_match, uri: string) =>
                `URI="${resolvePlaylistUri(uri, manifestUrl, segmentToken)}"`,
            )
          : line;
      }
      return resolvePlaylistUri(line, manifestUrl, segmentToken);
    })
    .join("\n");
}

/** Whether `text` looks like an HLS playlist that can be served inline. */
export function isInlinableHlsPlaylist(text: string | undefined): boolean {
  return typeof text === "string" && text.trimStart().startsWith("#EXTM3U");
}

/** A `data:` URI that Shaka's data scheme plugin reads as an HLS playlist. */
export function createHlsPlaylistDataUri(playlist: string): string {
  return `${HLS_PLAYLIST_DATA_URI_PREFIX}${encodeURIComponent(playlist)}`;
}

const MPD_OPENING_TAG = /<MPD\b[^>]*>/u;
// A BaseURL directly under <MPD>: one before the first <Period>.
const MPD_LEVEL_BASE_URL = /<BaseURL\b([^>]*)>([^<]*)<\/BaseURL>/u;

/** Whether `text` looks like a DASH MPD that can be served inline. */
export function isInlinableDashManifest(text: string | undefined): boolean {
  return typeof text === "string" && MPD_OPENING_TAG.test(text);
}

const SEGMENT_TEMPLATE_TAG = /<SegmentTemplate\b[^>]*>/gu;
const AVAILABILITY_TIME_OFFSET = /\bavailabilityTimeOffset="([^"]*)"/u;

/**
 * Whether a DASH manifest is marked for chunk streaming on every track: each
 * of its `SegmentTemplate`s carries an `availabilityTimeOffset` above zero
 * (the mark Shaka reads as low-latency). False for anything it cannot tell:
 * no text, HLS, no `SegmentTemplate`, the mark missing on one track or given
 * some other way. Such a lesson is then handled as every lesson always was.
 */
export function isChunkStreamedDashManifest(text: string | undefined): boolean {
  if (!isInlinableDashManifest(text)) return false;
  const templates = (text as string).match(SEGMENT_TEMPLATE_TAG);
  if (!templates?.length) return false;
  return templates.every((tag) => {
    const offset = Number(AVAILABILITY_TIME_OFFSET.exec(tag)?.[1]);
    return Number.isFinite(offset) && offset > 0;
  });
}

function escapeXmlText(value: string): string {
  return value
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;");
}

function unescapeXmlText(value: string): string {
  return value
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&quot;/gu, '"')
    .replace(/&apos;/gu, "'")
    .replace(/&amp;/gu, "&");
}

/**
 * Gives an MPD an absolute MPD-level `<BaseURL>`, so that its segment
 * templates (`360/seg-p000-$Number%05d$.m4s`, `360/init-p000.m4s`) resolve
 * against the CDN rather than the `data:` URI it is served from. An existing
 * MPD-level BaseURL is resolved against `manifestUrl` in place; Period,
 * AdaptationSet and Representation BaseURLs then resolve against it as the
 * DASH spec says.
 */
export function resolveInlinedDashManifest(
  mpd: string,
  manifestUrl: string,
): string {
  const opening = MPD_OPENING_TAG.exec(mpd);
  if (!opening) return mpd;
  const bodyStart = opening.index + opening[0].length;
  const firstPeriod = mpd.indexOf("<Period", bodyStart);
  const head = mpd.slice(
    bodyStart,
    firstPeriod === -1 ? undefined : firstPeriod,
  );

  const existing = MPD_LEVEL_BASE_URL.exec(head);
  if (existing) {
    const absolute = new URL(
      unescapeXmlText((existing[2] ?? "").trim()),
      manifestUrl,
    ).toString();
    const start = bodyStart + existing.index;
    return `${mpd.slice(0, start)}<BaseURL${existing[1]}>${escapeXmlText(absolute)}</BaseURL>${mpd.slice(start + existing[0].length)}`;
  }

  const base = new URL(".", manifestUrl);
  base.search = "";
  base.hash = "";
  return `${mpd.slice(0, bodyStart)}\n  <BaseURL>${escapeXmlText(base.toString())}</BaseURL>${mpd.slice(bodyStart)}`;
}

/** A `data:` URI that Shaka's data scheme plugin reads as a DASH MPD. */
export function createDashManifestDataUri(mpd: string): string {
  return `data:application/dash+xml;charset=utf-8,${encodeURIComponent(mpd)}`;
}

/** Origin and path only: what identifies a manifest regardless of tokens. */
export function manifestIdentity(uri: string): string | null {
  try {
    const url = new URL(uri);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return `${url.origin}${url.pathname}`;
  } catch {
    return null;
  }
}
