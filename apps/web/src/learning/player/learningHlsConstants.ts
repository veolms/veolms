import type {
  VideoNetworkFailure,
  VideoNetworkingConfiguration,
  VideoNetworkRequest,
  VideoStreamingConfiguration,
} from "@veolms/video-player";
import {
  playerSwitchSettings,
  type PlayerSwitch,
} from "@veolms/contracts/player-switches";
import { withPathToken } from "@veolms/video-player/hls-inline-manifest";
import { isLowMemoryDevice } from "./deviceTier";
import { installSegmentCache } from "./segmentCache";
import { cachedStartHeight } from "./segmentCacheStart";

export const LEARNING_HLS_MIME_TYPE = "application/x-mpegurl";

// HLS segments are served with long-lived immutable browser caching. Bump this
// value whenever the CDN CORS contract changes so tabs with an older cached
// response do not keep replaying the previous CORS failure.
export const LEARNING_HLS_CACHE_VERSION = "cors-v2";

// Shaka's NetworkingEngine can hand a same-origin path to a scheme resolver as
// a malformed one-slash URL. Repair that shape before applying CDN queries so
// the player never drops the configured media path prefix.
const SHAKA_MALFORMED_SCHEME_PREFIX = /^(https?:)\/(?!\/)/i;

export function getLearningMediaOrigin(): string | null {
  try {
    if (
      typeof window === "undefined" ||
      !/^https?:$/i.test(window.location.protocol)
    ) {
      return null;
    }
    return window.location.origin;
  } catch {
    return null;
  }
}

/**
 * Resolve a same-origin media path to an absolute URL before handing it to
 * Shaka. Absolute http(s) URLs are returned unchanged.
 */
export function toAbsoluteLearningMediaUrl(src: string): string {
  if (!src || /^(https?:|blob:|data:)/i.test(src)) return src;
  const origin = getLearningMediaOrigin();
  if (!origin) return src;
  try {
    return new URL(src, origin).toString();
  } catch {
    return src;
  }
}

function repairShakaSetSchemeUri(uri: string, origin: string | null): string {
  if (!SHAKA_MALFORMED_SCHEME_PREFIX.test(uri)) return uri;
  const pathAndRest = uri.replace(/^(https?:)/i, "");
  if (!origin) return pathAndRest;
  try {
    return new URL(pathAndRest, origin).toString();
  } catch {
    return pathAndRest;
  }
}

function appendHlsCacheQuery(uri: string, origin: string | null): string {
  const hashIndex = uri.indexOf("#");
  const hash = hashIndex === -1 ? "" : uri.slice(hashIndex);
  const withoutHash = hashIndex === -1 ? uri : uri.slice(0, hashIndex);

  if (origin && withoutHash.startsWith("/") && !withoutHash.startsWith("//")) {
    try {
      const absolute = new URL(withoutHash, origin);
      absolute.searchParams.set("veo_hls_cache", LEARNING_HLS_CACHE_VERSION);
      return `${absolute.toString()}${hash}`;
    } catch {
      // Fall through to the query-append path below.
    }
  }

  if (/^https?:\/\//i.test(withoutHash)) {
    try {
      const parsed = new URL(withoutHash);
      parsed.searchParams.set("veo_hls_cache", LEARNING_HLS_CACHE_VERSION);
      return `${parsed.toString()}${hash}`;
    } catch {
      // Fall through.
    }
  }

  const queryIndex = withoutHash.indexOf("?");
  const path =
    queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);
  const params = new URLSearchParams(
    queryIndex === -1 ? "" : withoutHash.slice(queryIndex + 1),
  );
  params.set("veo_hls_cache", LEARNING_HLS_CACHE_VERSION);
  return `${path}?${params.toString()}${hash}`;
}

// An inlined playlist is served from a data: URI; a query appended to one
// would become part of its content. `veo-offline:` is a file kept on the
// device by offline downloads. None of these goes to the CDN: no cache
// query, no playback token, no waiting for one.
const IN_MEMORY_URI = /^(?:data|blob|veo-offline):/i;

export function appendLearningHlsCacheVersion(
  request: VideoNetworkRequest,
): void {
  if (
    request.type !== "manifest" &&
    request.type !== "segment" &&
    request.type !== "text"
  )
    return;
  const origin = getLearningMediaOrigin();

  request.uris = request.uris.map((uri) =>
    IN_MEMORY_URI.test(uri)
      ? uri
      : appendHlsCacheQuery(repairShakaSetSchemeUri(uri, origin), origin),
  );
}

/**
 * Requests that carry the CDN playback token: playlists (.m3u8/.mpd),
 * segments (.ts today, .m4s and init.mp4 with CMAF), captions, AES-128
 * keys (key.bin), and the seek-preview storyboard (index and sheets).
 */
function carriesPlaybackToken(type: VideoNetworkRequest["type"]): boolean {
  return (
    type === "manifest" ||
    type === "segment" ||
    type === "text" ||
    type === "key" ||
    type === "thumbnail"
  );
}

type LearningHlsRequestOptions = {
  protectedPlayback?: boolean;
  segmentToken?: string;
  segmentTokenExpiresAt?: number;
  /** The token sits in the URL path (`/t/<token>/`, Veo Media), not a query. */
  pathToken?: boolean;
  refreshSegmentToken?: () => Promise<{
    token: string;
    expiresAt?: number;
    pathToken?: boolean;
  } | null>;
};

/**
 * The CDN token lives 11 to 15 minutes (CDN_HLS_TOKEN_TTL_SECONDS, less a
 * random part), so a lesson longer than that renews it as it plays. The
 * renewal is started this long before the token runs out, in the
 * background: the requests passing meanwhile go out with the token they
 * have, and only a request with less than TOKEN_WAIT_FOR_RENEWAL_SECONDS
 * left on its token waits for the answer. Renewing in the request's own
 * path, as before, held every segment behind one API round trip, and a
 * renewal that failed failed the segment with it.
 */
const TOKEN_RENEW_AHEAD_SECONDS = 120;
/**
 * A Veo Media token lives 2 hours and is renewed 10 minutes ahead: its
 * delivery server has no grace past expiry to lean on.
 */
const PATH_TOKEN_RENEW_AHEAD_SECONDS = 600;
const TOKEN_WAIT_FOR_RENEWAL_SECONDS = 20;
/**
 * The CDN accepts a token this long past its expiry (its clock skew
 * allowance), so a request may still go out with one that has just run out
 * while a renewal is on its way or being retried.
 */
const TOKEN_GRACE_SECONDS = 25;
/**
 * A token the API has just made has at least this long left (the shortest
 * allowed lifetime, 60 s, less its random part). One that, by this device's
 * clock, has less, or more than the longest lifetime (a day), says the
 * clock is wrong: a learner's computer some 10 hours ahead (3 Dec 2026) saw
 * every new token as long expired, refused to send it (SHAKA_1006), asked
 * for another, over and over, and the lesson never started.
 */
const FRESH_TOKEN_MIN_SECONDS = 45;
const FRESH_TOKEN_MAX_SECONDS = 86_400;
/**
 * How long a fresh token is taken to have left when the clock cannot be
 * trusted: past TOKEN_RENEW_AHEAD_SECONDS, so it is not renewed at once,
 * and short of the usual lifetime, so it is renewed before the CDN refuses
 * it (and a refusal renews it anyway).
 */
const FRESH_TOKEN_ASSUMED_SECONDS = 240;
/** The same for a Veo Media token: past PATH_TOKEN_RENEW_AHEAD_SECONDS. */
const FRESH_PATH_TOKEN_ASSUMED_SECONDS = 1_800;
/**
 * This device's clock less the API's, in seconds, learned from the tokens
 * the API hands out. Shared by every player on the page: once learned, the
 * next lesson starts with it.
 */
let deviceClockAheadSeconds = 0;

/** The time by the API's clock, as far as its tokens tell. */
function tokenClockSeconds(): number {
  return Date.now() / 1000 - deviceClockAheadSeconds;
}

/** Learns how far off this device's clock is from a token just made. */
function learnClockFromFreshToken(
  expiresAt: number,
  assumedSeconds: number,
): void {
  const deviceSecondsLeft = expiresAt - Date.now() / 1000;
  const secondsLeft = deviceSecondsLeft + deviceClockAheadSeconds;
  if (
    secondsLeft >= FRESH_TOKEN_MIN_SECONDS &&
    secondsLeft <= FRESH_TOKEN_MAX_SECONDS
  ) {
    return;
  }
  deviceClockAheadSeconds = assumedSeconds - deviceSecondsLeft;
  markToken("device-clock-off", {
    aheadSeconds: Math.round(deviceClockAheadSeconds),
  });
}
/**
 * A renewal that has not answered in this long is given up and tried
 * again. One that hung for good (a connection that went quiet) used to hang
 * every segment request behind it: the video froze with no error, and only
 * a reload of the page got it going.
 */
const TOKEN_REFRESH_TIMEOUT_MS = 10_000;
/** After a failed renewal, the next try waits this long, then twice as long... */
const TOKEN_REFRESH_RETRY_MIN_MS = 2_000;
/** ...up to this: a learner waits no longer once the API is back. */
const TOKEN_REFRESH_RETRY_MAX_MS = 10_000;
/**
 * A token refused this soon after it came is not renewed again: another new
 * one would be refused too (access is gone, or the CDN limits this learner).
 */
const REFUSED_NEW_TOKEN_WAIT_MS = 10_000;
/**
 * A piece still failing without a status this long after its first try may be
 * a refusal the browser hides; before that it is most likely the line. Shaka
 * runs the request filter before every try, so the next one has the new token.
 */
const HIDDEN_REFUSAL_AFTER_MS = 2_000;
/** A failure older than this belongs to an earlier trouble, long over. */
const HIDDEN_REFUSAL_FORGET_MS = 60_000;

/** What the renewals did since the page loaded (for the playback summary). */
export interface TokenRefreshStats {
  attempts: number;
  failures: number;
  timeouts: number;
  /** Renewals after a request that failed (see `onRequestFailed`). */
  afterRejection: number;
}

const tokenRefreshStats: TokenRefreshStats = {
  attempts: 0,
  failures: 0,
  timeouts: 0,
  afterRejection: 0,
};

export function getTokenRefreshStats(): TokenRefreshStats {
  return { ...tokenRefreshStats };
}

class TokenRefreshTimeout extends Error {
  constructor() {
    super("The playback token renewal took too long.");
    this.name = "TokenRefreshTimeout";
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TokenRefreshTimeout()), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Whether a request went out with `token`, in its path or its query. */
function carriesToken(uri: string, token: string): boolean {
  if (uri.includes(`/t/${token}/`)) return true;
  try {
    const query = new URL(uri).searchParams;
    return query.get("t") === token || query.get("veo_token") === token;
  } catch {
    return false;
  }
}

/** A `veo:` performance mark; diagnostic only. */
function markToken(name: string, detail?: Record<string, unknown>): void {
  try {
    performance.mark(`veo:${name}`, detail ? { detail } : undefined);
  } catch {
    // Marks are never in the way of a request.
  }
}

/**
 * The lesson player's networking hooks: the cache version and the playback
 * token on every request that needs them, and a new token when the CDN
 * refused the one it was sent. Segments the browser already keeps are
 * answered from there (see segmentCache.ts, set up here: this is made
 * before the player's runtime is loaded).
 */
export function createLearningHlsNetworking(
  options?: LearningHlsRequestOptions,
): VideoNetworkingConfiguration {
  installSegmentCache();
  if (!options?.segmentToken && !options?.refreshSegmentToken) {
    return { requestFilter: appendLearningHlsCacheVersion };
  }
  const refreshSegmentToken = options.refreshSegmentToken;
  let currentToken = options.segmentToken;
  let currentTokenExpiresAt = options.segmentTokenExpiresAt;
  let pathToken = options.pathToken === true;
  let refreshInFlight: Promise<void> | undefined;
  // After a failed renewal: when the next may start, and how long the one
  // after that waits.
  let nextRefreshAllowedAt = 0;
  let refreshRetryDelayMs = TOKEN_REFRESH_RETRY_MIN_MS;
  /** When the API last answered a renewal. */
  let lastRenewalAt = -Infinity;
  /** The token the CDN answered 401 or 403 to last. */
  let refusedToken: string | undefined;
  /** Pieces that failed without a status under this token, and since when. */
  const unanswered = new Map<string, number>();

  /**
   * Renews the token unless a renewal is under way or a failed one is
   * waiting out its delay. Never rejects: a failure leaves the token as it
   * was, for the caller to judge.
   */
  const renew = (): Promise<void> => {
    if (!refreshSegmentToken) return Promise.resolve();
    if (refreshInFlight) return refreshInFlight;
    if (Date.now() < nextRefreshAllowedAt) return Promise.resolve();
    tokenRefreshStats.attempts += 1;
    const attempt = withTimeout(refreshSegmentToken(), TOKEN_REFRESH_TIMEOUT_MS)
      .then((refreshed) => {
        lastRenewalAt = Date.now();
        unanswered.clear();
        if (!refreshed) return;
        currentToken = refreshed.token;
        currentTokenExpiresAt = refreshed.expiresAt;
        if (refreshed.pathToken) pathToken = true;
        if (refreshed.expiresAt !== undefined) {
          learnClockFromFreshToken(
            refreshed.expiresAt,
            pathToken
              ? FRESH_PATH_TOKEN_ASSUMED_SECONDS
              : FRESH_TOKEN_ASSUMED_SECONDS,
          );
        }
        refreshRetryDelayMs = TOKEN_REFRESH_RETRY_MIN_MS;
        nextRefreshAllowedAt = 0;
        markToken("token-renewed", {
          expiresInSeconds:
            refreshed.expiresAt === undefined
              ? null
              : Math.round(refreshed.expiresAt - tokenClockSeconds()),
        });
      })
      .catch((error: unknown) => {
        tokenRefreshStats.failures += 1;
        if (error instanceof TokenRefreshTimeout) {
          tokenRefreshStats.timeouts += 1;
        }
        nextRefreshAllowedAt = Date.now() + refreshRetryDelayMs;
        refreshRetryDelayMs = Math.min(
          TOKEN_REFRESH_RETRY_MAX_MS,
          refreshRetryDelayMs * 2,
        );
        markToken("token-renewal-failed", {
          timeout: error instanceof TokenRefreshTimeout,
          status: (error as { status?: unknown } | null)?.status ?? null,
        });
      })
      .finally(() => {
        refreshInFlight = undefined;
      });
    refreshInFlight = attempt;
    return attempt;
  };

  /**
   * Renews a token the CDN refused, at once: the retry, a second or more
   * later, then has the new one. A refusal of an older token changes nothing,
   * so many pieces refused together make one renewal. A piece only asked for
   * twice says nothing: a reload does that, and so does a cut download.
   *
   * A refusal without CORS headers reaches the page as a failure with no
   * status, just as a dropped line does. A dropped line passes: the token is
   * renewed only when the same piece goes on failing that way, with the
   * browser online. Nothing waits for that renewal, as it is a guess.
   */
  const onRequestFailed = ({ uris, status }: VideoNetworkFailure): void => {
    const token = currentToken;
    const uri = token && uris.find((sent) => carriesToken(sent, token));
    if (!uri || !refreshSegmentToken) return;
    if (status === null) {
      if (navigator.onLine === false) return;
      const now = Date.now();
      const first = unanswered.get(uri) ?? now;
      const since = now - first < HIDDEN_REFUSAL_FORGET_MS ? first : now;
      unanswered.set(uri, since);
      if (now - since < HIDDEN_REFUSAL_AFTER_MS) return;
    } else if (status === 401 || status === 403) {
      refusedToken = token;
    } else {
      return;
    }
    if (
      refreshInFlight ||
      Date.now() < nextRefreshAllowedAt ||
      Date.now() - lastRenewalAt < REFUSED_NEW_TOKEN_WAIT_MS
    ) {
      return;
    }
    tokenRefreshStats.afterRejection += 1;
    markToken("token-renewal-after-rejection", { status });
    void renew();
  };

  const requestFilter = async (request: VideoNetworkRequest): Promise<void> => {
    appendLearningHlsCacheVersion(request);
    if (!carriesPlaybackToken(request.type)) return;
    if (request.uris.every((uri) => IN_MEMORY_URI.test(uri))) return;

    const nowSeconds = tokenClockSeconds();
    const secondsLeft =
      currentTokenExpiresAt === undefined
        ? Infinity
        : currentTokenExpiresAt - nowSeconds;
    const waitForRenewal =
      !currentToken || secondsLeft <= TOKEN_WAIT_FOR_RENEWAL_SECONDS;
    if (
      refreshSegmentToken &&
      (waitForRenewal ||
        secondsLeft <=
          (pathToken
            ? PATH_TOKEN_RENEW_AHEAD_SECONDS
            : TOKEN_RENEW_AHEAD_SECONDS))
    ) {
      const renewal = renew();
      if (waitForRenewal) await renewal;
    }
    // Refused: sent again as it is, it would only be refused again.
    if (currentToken === refusedToken) await refreshInFlight;

    if (!currentToken) {
      // Nothing to send the request with: the engine tries the stream
      // again after a moment, and the renewal with it.
      throw new Error("The video's playback token is not available yet.");
    }
    if (
      currentTokenExpiresAt !== undefined &&
      currentTokenExpiresAt + TOKEN_GRACE_SECONDS < tokenClockSeconds()
    ) {
      // Past what the CDN accepts and not renewed: the request would only
      // be refused. Failing it here keeps the engine retrying (and the
      // renewal with it) until a token comes.
      throw new Error("The video's playback token has expired.");
    }
    const token = currentToken;
    const queryParam = token.length === 40 ? "t" : "veo_token";
    request.uris = request.uris.map((uri) =>
      IN_MEMORY_URI.test(uri)
        ? uri
        : pathToken
          ? withPathToken(uri, token)
          : appendLearningHlsQueryParameter(uri, queryParam, token),
    );
  };
  return { requestFilter, onRequestFailed };
}

function appendLearningHlsQueryParameter(
  uri: string,
  key: string,
  value: string,
): string {
  const hashIndex = uri.indexOf("#");
  const hash = hashIndex === -1 ? "" : uri.slice(hashIndex);
  const withoutHash = hashIndex === -1 ? uri : uri.slice(0, hashIndex);
  const origin = getLearningMediaOrigin();
  try {
    if (!origin && !/^https?:\/\//i.test(withoutHash)) throw new Error();
    const parsed = origin ? new URL(withoutHash, origin) : new URL(withoutHash);
    parsed.searchParams.set(key, value);
    return `${parsed.toString()}${hash}`;
  } catch {
    const separator = withoutHash.includes("?") ? "&" : "?";
    return `${withoutHash}${separator}${encodeURIComponent(key)}=${encodeURIComponent(value)}${hash}`;
  }
}

/**
 * Played video kept in memory: 3 minutes, so going back that far needs no
 * download at all. With the 60s ahead that is ~80MB of 1080p, inside every
 * browser's per-video buffer cap (Chrome 150MB, Firefox 100MB) with room
 * for bitrate peaks. Further back is still on this device, in the segment
 * cache (segmentCache.ts), so it costs no network either.
 */
const LEARNING_BUFFER_BEHIND_SECONDS = 180;
const LEARNING_BUFFER_AHEAD_SECONDS = 60;
/**
 * A device with little memory (see deviceTier.ts) keeps half a minute each
 * way: a minute of 720p is some 12MB, where four minutes of 1080p were
 * 80MB and more in the browser's own copies. On a laptop with 4GB that
 * was the difference between a page that kept up and one that swapped,
 * with every scroll and click lagging while a lesson played.
 */
const LEARNING_LEAN_BUFFER_SECONDS = 30;
/** Automatic quality goes no higher than this there; a choice still may. */
const LEARNING_LEAN_MAX_AUTO_HEIGHT = 720;

/** How much played video this device keeps in memory. */
export function learningBufferBehindSeconds(): number {
  return isLowMemoryDevice()
    ? LEARNING_LEAN_BUFFER_SECONDS
    : LEARNING_BUFFER_BEHIND_SECONDS;
}

/** How much video ahead of the playhead this device downloads. */
export function learningBufferAheadSeconds(): number {
  return isLowMemoryDevice()
    ? LEARNING_LEAN_BUFFER_SECONDS
    : LEARNING_BUFFER_AHEAD_SECONDS;
}

/**
 * The picture height the learner picked in the player's quality menu, kept
 * with the learning settings as `videoQuality` ("1080", or "auto"), or
 * undefined for auto. Read from storage directly, as the preload's resume
 * setting is (learningHlsPreloadSource.ts): this module is in the early
 * preload chunk, which the settings module would weigh down.
 */
export function readPreferredVideoHeight(): number | undefined {
  try {
    const stored = JSON.parse(
      globalThis.localStorage?.getItem("veolms-learning-preferences") || "{}",
    ) as { videoQuality?: unknown };
    const height = Number(stored.videoQuality);
    return Number.isInteger(height) && height > 0 ? height : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Start as soon as one 2s segment is in (1.5s), then build a 60s cushion so
 * a phone losing signal for half a minute keeps playing; more ahead is
 * downloaded for nothing when a learner skips or leaves. Played video is
 * kept as above. The buffer sits in MSE SourceBuffers, which the page
 * cannot read back. A video starts at the quality the learner picked, if
 * any (else ABR starts low and climbs); a lesson the device keeps at a
 * taller rendition plays that rendition. Read per source, and the live and
 * preload sources share it, so a preload is made at the quality playback
 * starts at and is not cleared by a config mismatch. On auto, a lesson
 * the device keeps at some quality plays at that one for as long as its
 * segments come from the device (segmentCacheStart.ts): a replay fetches
 * nothing. The first video segment from the network hands over to ABR.
 */
export function learningHlsStreaming(
  manifestUrl?: string,
  /** The start answer's `playerSwitchesOff`. */
  playerSwitchesOff?: readonly string[],
) {
  const chosenVideoHeight = readPreferredVideoHeight();
  const cachedVideoHeight = manifestUrl
    ? cachedStartHeight(manifestUrl)
    : undefined;
  // A chosen quality applies to every lesson on this device. One the
  // device keeps at a taller rendition plays that one (there is nothing to
  // fetch for it; the quality menu shows what plays); the chosen quality
  // stays what the next lessons start at. A shorter kept rendition does not
  // lower the chosen quality.
  const preferredVideoHeight =
    chosenVideoHeight &&
    cachedVideoHeight &&
    cachedVideoHeight > chosenVideoHeight
      ? cachedVideoHeight
      : chosenVideoHeight;
  const holdVideoHeight = chosenVideoHeight ? undefined : cachedVideoHeight;
  // Typed so that a switch the player has no setting for does not compile.
  const switches: Pick<VideoStreamingConfiguration, PlayerSwitch> =
    playerSwitchSettings(playerSwitchesOff);
  return {
    ...switches,
    abrEnabled: true,
    ...(preferredVideoHeight ? { preferredVideoHeight } : {}),
    ...(holdVideoHeight ? { holdVideoHeight } : {}),
    // Automatic quality on a small device stops at 720p: these limits
    // bind ABR only, and the quality menu still offers every rendition.
    ...(isLowMemoryDevice() && !chosenVideoHeight
      ? { abrRestrictions: { maxHeight: LEARNING_LEAN_MAX_AUTO_HEIGHT } }
      : {}),
    // Static VOD courses carry availabilityTimeOffset in manifest-ll.mpd for legacy
    // chunked startup, but whole-segment appends avoid partial-chunk buffer gaps
    // during ABR switches, rate changes, and parallel prefetches, and old bytes
    // joined to new ones when a segment is cut off and asked again.
    lowLatencyMode: false,
    rebufferingGoal: 1.5,
    bufferingGoal: learningBufferAheadSeconds(),
    bufferBehind: learningBufferBehindSeconds(),
  } as const;
}
