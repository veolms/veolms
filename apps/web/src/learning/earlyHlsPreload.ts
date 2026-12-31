import {
  getEarlyShakaPreloadSession,
  startEarlyShakaPreload,
} from "@veolms/video-player/shaka-preload";
import {
  isRememberedWithoutVideo,
  LEARNING_LESSON_NO_VIDEO_META_NAME,
  readLearningHlsBootstrapFromDocument,
  readLearningPlaybackRequestMetadataFromDocument,
  readLearningPlaybackRequestMetadataFromPath,
  type LearningHlsBootstrap,
  type LearningPlaybackRequestMetadata,
} from "./learningHlsBootstrap";
import { createLearningHlsPreloadSource } from "./player/learningHlsPreloadSource";
import { noteVideoStartPending } from "../lib/scheduleWarmUp";
import { toAbsoluteLearningMediaUrl } from "./player/learningHlsConstants";
import {
  getVideoPlaybackBootstrap,
  refreshVideoPlaybackToken,
} from "./videoPlaybackBootstrap";
import { prefersReducedData } from "../lib/reduced-data";
import { installSegmentCache } from "./player/segmentCache";
import { prepareCachedStartHeight } from "./player/segmentCacheStart";
import { canAffordSpeculativePlayback } from "./player/playbackHeadroom";
import { cannotStreamLesson } from "./player/mediaSourceSupport";
import { warmLikelyLesson, warmOpenedLesson } from "./player/cdnWarm";
import { prepareLessonStart } from "./player/prepareLessonStart";
import { currentPlayerSwitches } from "./player/playerSwitches";

// Before this module loads the player's runtime (see segmentCache.ts).
installSegmentCache();

let inFlight:
  | {
      key: string;
      promise: ReturnType<typeof startEarlyShakaPreload>;
    }
  | undefined;
let latestRequestKey: string | undefined;

function getRequestKey(
  bootstrap: LearningHlsBootstrap | null,
  requestMetadata: LearningPlaybackRequestMetadata | null,
): string | undefined {
  if (requestMetadata) {
    return `${requestMetadata.courseSlug}\u0000${requestMetadata.lessonNumber}`;
  }
  if (bootstrap) {
    return `manifest\u0000${bootstrap.mediaKey}\u0000${bootstrap.manifestUrl}`;
  }
  return undefined;
}

function mark(name: string): void {
  try {
    performance.mark(`veo:${name}`);
  } catch {
    // Performance marks are diagnostic only.
  }
}

const preconnectedOrigins = new Set<string>();

/**
 * Opens the connection to the media CDN as soon as the bootstrap names it,
 * so its DNS and TLS handshake happen while Shaka and the licence load
 * instead of in front of the first segment. The build-time preconnect in the
 * document head only exists when the web build knows the CDN address.
 */
function preconnectToMediaOrigin(manifestUrl: string): void {
  if (typeof document === "undefined") return;
  let origin: string;
  try {
    const url = new URL(manifestUrl, window.location.href);
    if (url.origin === window.location.origin) return;
    origin = url.origin;
  } catch {
    return;
  }
  if (preconnectedOrigins.has(origin)) return;
  preconnectedOrigins.add(origin);
  const link = document.createElement("link");
  link.rel = "preconnect";
  link.href = origin;
  // Segment requests carry no cookies: warm the same (anonymous) connection.
  link.crossOrigin = "anonymous";
  document.head.appendChild(link);
}

function startPreloadForBootstrap(
  bootstrap: LearningHlsBootstrap,
  protectedPlayback: boolean,
  refreshSegmentToken?: () => Promise<{
    token: string;
    expiresAt?: number;
    pathToken?: boolean;
  } | null>,
  speculative = false,
  segmentPrefetchLimit?: number,
  warmLicence = false,
) {
  // Nothing to warm up where the video cannot stream (an iPhone before iOS
  // 17.1): the lesson says so instead of playing (mediaSourceSupport.ts).
  if (cannotStreamLesson(bootstrap.manifestUrl)) return Promise.resolve(null);
  const key = `${bootstrap.mediaKey}\u0000${bootstrap.manifestUrl}`;
  if (inFlight?.key === key) return inFlight.promise;
  // The lesson being opened: the page's warm-ups wait for its first frame
  // (see lib/scheduleWarmUp.ts). A lesson merely hovered does not hold them.
  if (!speculative) noteVideoStartPending();

  preconnectToMediaOrigin(bootstrap.manifestUrl);
  mark("learning-bootstrap-ready");
  const promise = startEarlyShakaPreload(
    createLearningHlsPreloadSource({
      manifestUrl: bootstrap.manifestUrl,
      mediaKey: bootstrap.mediaKey || undefined,
      protectedPlayback,
      segmentToken: bootstrap.segmentToken,
      segmentTokenExpiresAt: bootstrap.segmentTokenExpiresAt,
      pathToken: bootstrap.pathToken,
      inlinedMasterManifest: bootstrap.inlinedMasterManifest,
      refreshSegmentToken,
      segmentPrefetchLimit,
    }),
    { speculative, warmLicence },
  );
  inFlight = { key, promise };
  mark("shaka-preload-started");
  void promise.then(
    () => {
      if (inFlight?.promise === promise) inFlight = undefined;
    },
    () => {
      if (inFlight?.promise === promise) inFlight = undefined;
    },
  );
  return promise;
}

/** The page was built for this lesson and marks it as having no video. */
function builtPageShowsNoVideo(
  request: LearningPlaybackRequestMetadata,
): boolean {
  if (typeof document === "undefined") return false;
  const built = readLearningPlaybackRequestMetadataFromDocument();
  return (
    built?.courseSlug === request.courseSlug &&
    built.lessonNumber === request.lessonNumber &&
    document
      .querySelector(`meta[name="${LEARNING_LESSON_NO_VIDEO_META_NAME}"]`)
      ?.getAttribute("content") === "1"
  );
}

export async function startEarlyHlsPreload(
  bootstrap: LearningHlsBootstrap | null = readLearningHlsBootstrapFromDocument(),
  requestMetadata: LearningPlaybackRequestMetadata | null = readLearningPlaybackRequestMetadataFromDocument(),
) {
  const requestKey = getRequestKey(bootstrap, requestMetadata);
  if (requestKey) latestRequestKey = requestKey;

  if (bootstrap) {
    // The quality kept on this device, for the preload to start at.
    await prepareCachedStartHeight(bootstrap);
    return startPreloadForBootstrap(bootstrap, false);
  }

  if (!requestMetadata) {
    // A lesson page without meta tags (the SPA fallback): only ask for its
    // bootstrap now, so it is ready when the page asks. The player itself is
    // left to the page, which creates it after extensions (such as DRM) have
    // set Shaka up; a player made this early would miss their settings.
    const fromAddress =
      typeof location === "undefined"
        ? null
        : readLearningPlaybackRequestMetadataFromPath(location.pathname);
    if (
      fromAddress &&
      !isRememberedWithoutVideo(
        fromAddress.courseSlug,
        fromAddress.lessonNumber,
      )
    ) {
      void getVideoPlaybackBootstrap(fromAddress)
        .then((early) => {
          preconnectToMediaOrigin(early.manifestUrl);
          void warmOpenedLesson(early);
        })
        .catch(() => undefined);
    }
    return null;
  }

  // A lesson without a video (a reading, a quiz): nothing to start early,
  // and asking would only bring the API's 404. Known from the built page
  // (its meta, for the lesson it names) or from this browser's last visit.
  if (
    builtPageShowsNoVideo(requestMetadata) ||
    isRememberedWithoutVideo(
      requestMetadata.courseSlug,
      requestMetadata.lessonNumber,
    )
  ) {
    return null;
  }

  try {
    const playbackBootstrap = await getVideoPlaybackBootstrap({
      courseSlug: requestMetadata.courseSlug,
      lessonNumber: requestMetadata.lessonNumber,
    });
    if (requestKey !== latestRequestKey) return null;
    mark("playback-bootstrap-ready");
    void warmOpenedLesson(playbackBootstrap);
    const refreshSegmentToken = playbackBootstrap.segmentToken
      ? async () => {
          const token = await refreshVideoPlaybackToken({
            ...requestMetadata,
            lessonId: playbackBootstrap.lessonId,
          });
          return {
            token: token.token,
            expiresAt: token.expiresAt,
            pathToken: token.pathToken,
          };
        }
      : undefined;
    return startPreloadForBootstrap(
      playbackBootstrap,
      playbackBootstrap.source === "paid-bootstrap-api",
      refreshSegmentToken,
    );
  } catch {
    mark("playback-bootstrap-failed");
    return null;
  }
}

/**
 * Has the CDN get a lesson's start ready (see cdnWarm.ts) without fetching
 * any video here: for a lesson likely to be opened, on any device. The
 * playback bootstrap is kept for the click that may follow. `playingHeight`:
 * the quality on screen now, which the next lesson soon steps up to.
 */
export async function warmLessonPlayback(
  courseSlug: string,
  lessonNumber: number,
  playingHeight?: number,
): Promise<void> {
  try {
    await warmLikelyLesson(
      await getVideoPlaybackBootstrap({ courseSlug, lessonNumber }),
      playingHeight,
    );
  } catch {
    // Opening the lesson then works as it always has.
  }
}

/** How long the pointer rests on a lesson before it is preloaded. */
export const LESSON_HOVER_PRELOAD_DELAY_MS = 120;

/** The lesson preloaded speculatively (hover or next-up), by manifest URL. */
let speculativeManifestUrl: string | undefined;

/**
 * A speculative preload replaces the page's single preload session. That is
 * fine when the session is another speculative one, but never when it is
 * the open lesson's own preload still waiting for its player to mount.
 */
function mayReplacePreloadSession(): boolean {
  const session = getEarlyShakaPreloadSession();
  if (!session || session.consumed) return true;
  // The player is opening this one: a hover elsewhere must not destroy it.
  if (session.speculative === false) return false;
  return session.manifestUrl === speculativeManifestUrl;
}

/**
 * Gets a lesson ready to start the moment it is opened: its playback
 * bootstrap (kept for the click that follows) and, unless the connection is
 * asking to save data, a Shaka preload of its manifest and first segments,
 * from where the learner left off. `segments`: how many to fetch past the
 * start (one by default). `lessonId`: the lesson meant, whose number may be
 * another's by now; the video of another is not fetched. `warmCdn: false` leaves the CDN's warm-up out (a
 * weak guess: see scheduleLessonHoverPreload). Every failure is silent;
 * opening the lesson then works as it always has.
 *
 * The video's licence is fetched as a warm-up (`unlock: false`, the
 * default): the key server counts a warm-up at a fraction of the video's
 * length and refuses them past a few an hour, so a pointer crossing a list
 * is not mistaken for someone copying the course (9 Dec 2026). `unlock:
 * true` asks for it as a real one, for the next lesson in the open one's
 * last minute.
 */
export async function preloadLessonPlayback(
  courseSlug: string,
  lessonNumber: number,
  options: {
    segments?: number;
    lessonId?: string;
    warmCdn?: boolean;
    unlock?: boolean;
  } = {},
): Promise<void> {
  if (!courseSlug || !Number.isInteger(lessonNumber) || lessonNumber < 1) {
    return;
  }
  const requestMetadata = { courseSlug, lessonNumber };
  let playbackBootstrap: Awaited<ReturnType<typeof getVideoPlaybackBootstrap>>;
  try {
    playbackBootstrap = await getVideoPlaybackBootstrap(requestMetadata);
  } catch {
    return;
  }
  if (
    options.lessonId &&
    String(playbackBootstrap.lessonId) !== options.lessonId
  ) {
    return;
  }
  // A few hundred bytes, whatever the connection (see cdnWarm.ts).
  if (options.warmCdn !== false) void warmLikelyLesson(playbackBootstrap);
  if (prefersReducedData() || !mayReplacePreloadSession()) return;

  const refreshSegmentToken = playbackBootstrap.segmentToken
    ? async () => {
        const token = await refreshVideoPlaybackToken({
          ...requestMetadata,
          lessonId: playbackBootstrap.lessonId,
        });
        return {
          token: token.token,
          expiresAt: token.expiresAt,
          pathToken: token.pathToken,
        };
      }
    : undefined;
  const before = speculativeManifestUrl;
  const mine = toAbsoluteLearningMediaUrl(playbackBootstrap.manifestUrl);
  speculativeManifestUrl = mine;
  const session = await startPreloadForBootstrap(
    playbackBootstrap,
    playbackBootstrap.source === "paid-bootstrap-api",
    refreshSegmentToken,
    true,
    options.segments,
    !options.unlock,
  ).catch(() => null);
  // The next lesson's preparation kept the player (startEarlyShakaPreload):
  // the slot is still its own, and this lesson's first pieces are fetched
  // alone, as on a small computer.
  const holder = getEarlyShakaPreloadSession();
  if (
    !session &&
    before !== mine &&
    speculativeManifestUrl === mine &&
    holder &&
    !holder.consumed &&
    holder.manifestUrl === before &&
    currentPlayerSwitches().preparedLessonKept !== false
  ) {
    speculativeManifestUrl = before;
    // shortcut: a pointer that leaves does not drop it, it ends by itself in 10 s; give the drop back if rows prove costly.
    prepareLessonStart(courseSlug, lessonNumber);
  }
}

/**
 * Preloads a lesson once the pointer (or focus) has rested on it for
 * `LESSON_HOVER_PRELOAD_DELAY_MS`, so a click a moment later starts from
 * memory. Call the returned function on leave/blur; it cancels a preload
 * that has not started yet.
 *
 * A hover is a weak guess: a pointer crossing the list rests on most rows
 * long enough, for lessons mostly never opened. So the CDN is not asked to
 * warm the lesson here (12 files, each a billed cache call, per row in a
 * test of 2 Dec 2026); a press does that (useLessonHoverPreload), a moment
 * before the click. `delayMs`: none for a press, which is a click a moment
 * later.
 */
export function scheduleLessonHoverPreload(
  courseIdOrSlug: string,
  lessonNumber: number,
  delayMs = LESSON_HOVER_PRELOAD_DELAY_MS,
): () => void {
  if (typeof window === "undefined") return () => undefined;
  // In a player only with room to spare (see canAffordSpeculativePlayback);
  // otherwise the start-up answer, and the first pieces by fetching alone.
  const affordable = canAffordSpeculativePlayback();
  if (!affordable && prefersReducedData()) return () => undefined;
  let dropPreparation: (() => void) | undefined;
  const timer = window.setTimeout(() => {
    if (affordable) {
      void preloadLessonPlayback(courseIdOrSlug, lessonNumber, {
        warmCdn: false,
      });
    } else {
      void getVideoPlaybackBootstrap({
        courseSlug: courseIdOrSlug,
        lessonNumber,
      }).catch(() => undefined);
      dropPreparation = prepareLessonStart(courseIdOrSlug, lessonNumber);
    }
  }, delayMs);
  return () => {
    window.clearTimeout(timer);
    dropPreparation?.();
  };
}
