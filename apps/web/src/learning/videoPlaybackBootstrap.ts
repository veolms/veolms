// This module loads with the root shell, so the playback schemas (and zod
// with them) are imported dynamically inside the async requests below; the
// validation itself is unchanged.
import type {
  VideoPlaybackBootstrap,
  VideoPlaybackToken,
} from "@veolms/contracts/video-playback";

const loadVideoPlaybackSchemas = () =>
  import("@veolms/contracts/video-playback");
import { getOfflineDataProvider } from "@veolms/web-core";
import { endSessionIfUnauthorized, getApiBaseUrl } from "../lib/api-client";
import { isNetworkFailure } from "../lib/offline-data";
import { isLearnerView } from "../lib/learner-view";
import {
  LEARNER_VIEW_HEADER,
  LEARNER_VIEW_HEADER_VALUE,
} from "@veolms/contracts/learner-view";
import { authStore } from "../store/auth.store";
import { afterSignOut } from "../store/signOutInFlight";
import {
  forgetKeptPlaybackBootstrap,
  keepPlaybackBootstrap,
  readKeptPlaybackBootstrap,
  takeHeadStartedPlaybackBootstrap,
} from "./playbackBootstrapHeadStart";
import { isKnownWithoutVideo } from "./learningHlsBootstrap";
import {
  isPlaybackAccessRefusal,
  PLAYBACK_BOOTSTRAP_FAILED,
  PLAYBACK_TOKEN_FAILED,
  tellPlaybackAccessRefused,
} from "./playbackAccessRefused";
import {
  adoptAccountResumePosition,
  claimResumePosition,
} from "./player/lessonPlayerPersistence";
import { notePlayerSwitchesOff } from "./player/playerSwitches";
import { noteLessonManifest } from "./player/segmentCacheIndex";
import { prepareCachedStartHeight } from "./player/segmentCacheStart";

const API_BASE_URL = getApiBaseUrl();
const CDN_URL = import.meta.env.VITE_CDN_URL || "/cdn";

const bootstrapRequests = new Map<string, Promise<VideoPlaybackBootstrap>>();
const bootstrapCache = new Map<string, VideoPlaybackBootstrap>();
const playbackTokenRequests = new Map<string, Promise<VideoPlaybackToken>>();

/**
 * How long a "log in first" or "no access" answer is kept. A locked lesson
 * is asked for by the document-start preload, by the lesson page when it
 * mounts, and again when the session check answers; the server only repeated
 * itself each time. Kept this briefly, the answer covers those and is gone
 * well before anyone could have bought the course and come back.
 */
const PLAYBACK_REFUSAL_MEMORY_MS = 5_000;

interface RefusedBootstrap {
  promise: Promise<VideoPlaybackBootstrap>;
  error: VideoPlaybackBootstrapError;
  /** The account known to this page when the server refused, if any. */
  viewerId: string | null;
  expiresAt: number;
}

const refusedBootstraps = new Map<string, RefusedBootstrap>();

const currentViewerId = () => authStore.getState().user?.id ?? null;

/**
 * Moves on each time this page's playback answers are dropped, so an answer
 * asked for before then is not kept after it.
 */
let playbackAnswersGeneration = 0;

export const getPlaybackAnswersGeneration = () => playbackAnswersGeneration;

/**
 * A lesson's answer carries the token its segments are fetched with, so it
 * is the signed-in account's and goes with its session. The lesson page used
 * to find it still kept after a sign-out: the video it was playing played
 * on, and coming back to the lesson loaded it again with a token the server
 * would no longer renew, instead of asking and being told to log in. A
 * visitor signing in keeps theirs: what a visitor may watch, an account may.
 */
let signedInViewerId = currentViewerId();
authStore.subscribe(() => {
  const viewerId = currentViewerId();
  if (viewerId === signedInViewerId) return;
  const previous = signedInViewerId;
  signedInViewerId = viewerId;
  if (previous !== null) clearVideoPlaybackBootstrapCache();
});

function refusalStillStands(refused: RefusedBootstrap): boolean {
  if (Date.now() >= refused.expiresAt) return false;
  const viewerId = currentViewerId();
  if (viewerId === refused.viewerId) return true;
  // Only a signed-in account is told "no access". When that came back before
  // the session check had said who is signed in, the account now known is
  // the one the server meant. Any other change (a log-in after "log in
  // first", a log-out, another account) asks afresh.
  return (
    refused.error.status === 403 &&
    refused.viewerId === null &&
    viewerId !== null
  );
}

export class VideoPlaybackBootstrapError extends Error {
  readonly status: number;
  readonly code: string;
  /** What the server added to the error (see `ErrorResponse.error.details`). */
  readonly details?: unknown;
  /** The answer was meant for the account before this one. */
  forEarlierViewer = false;
  /** Too slow, or "Try again" failed: the answer, if one comes after all. */
  late?: Promise<VideoPlaybackBootstrap>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "VideoPlaybackBootstrapError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface VideoPlaybackBootstrapRequest {
  courseSlug: string;
  lessonNumber: number;
  mediaId?: string;
  signal?: AbortSignal;
}

export function resolveVideoPlaybackApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = String(API_BASE_URL).replace(/\/+$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  if (cleanPath === base || cleanPath.startsWith(`${base}/`)) {
    return cleanPath;
  }
  return `${base}${cleanPath}`;
}

export function resolveVideoPlaybackCdnUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = String(CDN_URL).replace(/\/+$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  if (base && (cleanPath === base || cleanPath.startsWith(`${base}/`))) {
    return cleanPath;
  }
  return `${base}${cleanPath}` || cleanPath;
}

export function getVideoPlaybackApiOrigin(): string | null {
  try {
    const url = new URL(API_BASE_URL, "http://veolms.local");
    return /^https?:$/i.test(url.protocol) &&
      url.origin !== "http://veolms.local"
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

/**
 * Returns the external CDN origin for the document head preconnect. A
 * same-origin path such as `/cdn` deliberately returns null because it does
 * not require a separate DNS/TLS connection.
 */
export function getVideoPlaybackCdnOrigin(): string | null {
  try {
    const url = new URL(CDN_URL, "http://veolms.local");
    return /^https?:$/i.test(url.protocol) &&
      url.origin !== "http://veolms.local"
      ? url.origin
      : null;
  } catch {
    return null;
  }
}

/**
 * A kept bootstrap is reused (a hover then a click, the preload then the
 * player) until its segment token has less than this left. The player
 * renews a token while it plays, but a lesson opened with a nearly expired
 * one would start by waiting on that renewal.
 */
const BOOTSTRAP_TOKEN_REUSE_MARGIN_SECONDS = 60;

function dropExpiringBootstrap(key: string): void {
  const kept = bootstrapCache.get(key);
  const expiresAt = kept?.segmentTokenExpiresAt;
  if (expiresAt === undefined) return;
  const now = Math.floor(Date.now() / 1000);
  if (expiresAt - now > BOOTSTRAP_TOKEN_REUSE_MARGIN_SECONDS) return;
  bootstrapCache.delete(key);
  bootstrapRequests.delete(key);
}

function requestKey({
  courseSlug,
  lessonNumber,
  mediaId,
}: VideoPlaybackBootstrapRequest) {
  return `${courseSlug}\u0000${lessonNumber}\u0000${mediaId ?? ""}`;
}

function playbackPath(
  options: VideoPlaybackBootstrapRequest,
  resource: "playback-bootstrap" | "playback-token",
): string {
  return `/courses/${encodeURIComponent(options.courseSlug)}/lessons/${options.lessonNumber}/${resource}`;
}

function unwrapResponseData(payload: unknown): unknown {
  return payload && typeof payload === "object" && "data" in payload
    ? (payload as { data?: unknown }).data
    : payload;
}

function createPlaybackResponseError(
  response: Response,
  payload: unknown,
  fallbackCode: string,
  fallbackMessage: string,
  sameViewer: boolean,
): VideoPlaybackBootstrapError {
  const error =
    payload && typeof payload === "object" && "error" in payload
      ? (
          payload as {
            error?: { code?: unknown; message?: unknown; details?: unknown };
          }
        ).error
      : undefined;
  const failure = new VideoPlaybackBootstrapError(
    response.status,
    typeof error?.code === "string" ? error.code : fallbackCode,
    typeof error?.message === "string" ? error.message : fallbackMessage,
    error?.details,
  );
  failure.forEarlierViewer = !sameViewer;
  // These requests do not go through the API client, so nothing told the
  // rest of the app when one came back "not signed in": the lesson asked
  // for a login while the shell around it still showed the account.
  if (sameViewer) {
    endSessionIfUnauthorized(response.url, failure, { onlyIfSignedIn: true });
  }
  return failure;
}

async function readResponsePayload(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * These requests do not go through the API client, so they say themselves
 * when a managing account is in its Student view: the API numbers lessons
 * as a learner sees them then, and the player must ask for the same lesson
 * the page shows.
 */
function playbackRequestHeaders(): Record<string, string> {
  return isLearnerView()
    ? {
        Accept: "application/json",
        [LEARNER_VIEW_HEADER]: LEARNER_VIEW_HEADER_VALUE,
      }
    : { Accept: "application/json" };
}

/**
 * Whose answers this page keeps: the signed-in account, the one this tab
 * remembers while the session check runs, or a visitor. Matches what the
 * document's head reads (see playbackBootstrapHeadStart.ts).
 */
const keptViewer = () =>
  authStore.getState().user?.id ??
  (authStore.hasSessionHint()
    ? (authStore.getIdentityHint()?.userId ?? null)
    : "guest");

/**
 * Whether the answer to a request made now still finds the viewer who asked.
 * Looked at before the error is made: a 401 ends the session with it. Only a
 * signed-in account is told "no access", so a 403 to a "guest" was meant for
 * the account the session check has named meanwhile.
 */
function rememberViewer(): (status: number) => boolean {
  const askedBy = keptViewer();
  const generation = playbackAnswersGeneration;
  return (status) =>
    generation === playbackAnswersGeneration &&
    (keptViewer() === askedBy || (status === 403 && askedBy === "guest"));
}

/**
 * An answer, and since when the server's word can be from: not later than it
 * was asked. Null for a kept copy, which the server did not give just now.
 */
interface BootstrapAnswer {
  bootstrap: VideoPlaybackBootstrap;
  askedAt: number | null;
}

/** A lesson's answer as the head or this tab's copy already has it. */
async function takeEarlyAnswer(
  options: VideoPlaybackBootstrapRequest,
  onOverdue: () => void,
): Promise<BootstrapAnswer | null> {
  if (options.mediaId) return null;
  const request = {
    courseSlug: options.courseSlug,
    lessonNumber: options.lessonNumber,
    learnerView: isLearnerView(),
  };
  const askedBy = keptViewer();
  const isSameViewer = rememberViewer();
  const headStarted = takeHeadStartedPlaybackBootstrap(request);
  const answer = headStarted
    ? await firstAnswerInTime(
        // Without an answer (null) it has failed too, and the other ask counts.
        headStarted.then((given) =>
          given && !isFailedAsk(given.status)
            ? { ...given, sameViewer: isSameViewer(given.status) }
            : Promise.reject(new Error()),
        ),
        async () => {
          const { response, ...asked } = await askServer(options);
          return { status: response.status, kept: false, ...asked };
        },
        onOverdue,
      ).catch(() => null)
    : null;
  if (answer) {
    const data = unwrapResponseData(answer.payload);
    if (answer.status >= 200 && answer.status < 300) {
      const bootstrap = await parseBootstrap(data);
      if (!answer.kept) keepAnswer(options, data, askedBy);
      // The document's head asked, at some moment since the page began.
      return {
        bootstrap,
        askedAt: answer.kept ? null : performance.timeOrigin,
      };
    }
    // A refusal is the server's answer as it would be to the page.
    if (answer.status === 401 || answer.status === 403) {
      throw bootstrapRefusal(
        new Response(null, { status: answer.status }),
        answer.payload,
        answer.sameViewer,
      );
    }
    return null;
  }
  const viewer = keptViewer();
  const kept = viewer ? readKeptPlaybackBootstrap(viewer, request) : null;
  const bootstrap = kept ? await parseBootstrap(kept).catch(() => null) : null;
  return bootstrap ? { bootstrap, askedAt: null } : null;
}

function keepAnswer(
  options: VideoPlaybackBootstrapRequest,
  data: unknown,
  askedBy: string | null,
) {
  const viewer = keptViewer();
  if (!viewer || options.mediaId) return;
  // Signed out (or into another account) while it was on its way: the
  // answer was the old account's, and is not kept as the new viewer's.
  if (viewer !== askedBy) return;
  keepPlaybackBootstrap(
    viewer,
    {
      courseSlug: options.courseSlug,
      lessonNumber: options.lessonNumber,
      learnerView: isLearnerView(),
    },
    data,
  );
}

async function requestBootstrap(
  options: VideoPlaybackBootstrapRequest,
  onOverdue: () => void,
): Promise<VideoPlaybackBootstrap> {
  // The checking code loads beside the answer, not after it.
  void loadVideoPlaybackSchemas().catch(() => undefined);
  // Asked as the visitor a sign-out has just made: sent once the server has
  // ended the session, or it is answered for the account (signOutInFlight.ts).
  await firstAnswerInTime(afterSignOut(), afterSignOut, onOverdue);
  const { bootstrap, askedAt } = await answerBootstrap(options, onOverdue);
  if (askedAt !== null) notePlayerSwitchesOff(bootstrap.playerSwitchesOff);
  // The quality kept on this device, for the player to start at (a few ms).
  await prepareCachedStartHeight(bootstrap);
  // Where the learner left this lesson on any device, taken when it is
  // newer than what this browser has: the players start from what this
  // browser has (see `readStartPosition`), and this comes before them.
  if (!options.mediaId) {
    // For the segment cache, which lets go of the folder the lesson had
    // before; a kept answer may still name that one.
    if (askedAt !== null) {
      noteLessonManifest(String(bootstrap.lessonId), {
        manifestUrl: bootstrap.manifestUrl,
        askedAt,
      });
    }
    const mediaKey = `${encodeURIComponent(options.courseSlug)}-lesson-${options.lessonNumber}`;
    claimResumePosition(
      mediaKey,
      String(bootstrap.lessonId),
      // A kept answer's position is as old as the copy: it says nothing
      // against what this browser has noted since.
      askedAt !== null ? bootstrap.resumePosition?.seconds : 0,
    );
    if (bootstrap.resumePosition) {
      adoptAccountResumePosition(
        mediaKey,
        bootstrap.resumePosition.seconds,
        bootstrap.resumePosition.savedAt,
      );
    }
  }
  return bootstrap;
}

/**
 * A failed ask, not an answer (a gateway's, too many requests, a timeout):
 * another one may still be on its way.
 */
const isFailedAsk = (status: number) =>
  status >= 500 || status === 429 || status === 408;

const bootstrapRefusal = (
  response: Response,
  payload: unknown,
  sameViewer: boolean,
) =>
  createPlaybackResponseError(
    response,
    payload,
    PLAYBACK_BOOTSTRAP_FAILED,
    "Unable to prepare this video.",
    sameViewer,
  );

async function askServer(options: VideoPlaybackBootstrapRequest) {
  // Asks for the master playlist inline, saving the player that request,
  // for the seek-preview storyboard when the video has one, for where the
  // learner left the lesson, and for the video's subtitle tracks.
  const path = `${playbackPath(options, "playback-bootstrap")}?inlineManifest=1&storyboard=1&resume=1&subtitles=1&pathToken=1&playerSwitches=1`;
  // For each ask: a second one can be another viewer's.
  const isSameViewer = rememberViewer();
  const response = await fetch(resolveVideoPlaybackApiUrl(path), {
    method: "GET",
    credentials: "include",
    headers: playbackRequestHeaders(),
    signal: options.signal,
  });
  const payload = await readResponsePayload(response);
  const sameViewer = isSameViewer(response.status);
  // Turned away as the viewer before this one: the other ask may be theirs.
  if (isFailedAsk(response.status) || (!response.ok && !sameViewer)) {
    throw bootstrapRefusal(response, payload, sameViewer);
  }
  return { response, payload, sameViewer };
}

async function answerBootstrap(
  options: VideoPlaybackBootstrapRequest,
  onOverdue: () => void,
): Promise<BootstrapAnswer> {
  const early = await takeEarlyAnswer(options, onOverdue);
  if (early) return early;
  const askedBy = keptViewer();
  const askedAt = Date.now();
  let answer: Awaited<ReturnType<typeof askServer>>;
  try {
    answer = await firstAnswerInTime(
      askServer(options),
      () => askServer(options),
      onOverdue,
    );
  } catch (error) {
    // No network: a plugin that keeps downloads may have this lesson.
    if (options.signal?.aborted || !isNetworkFailure(error)) throw error;
    const kept = await getOfflineDataProvider()
      ?.playbackBootstrap(options.courseSlug, options.lessonNumber)
      .catch(() => null);
    if (!kept) throw error;
    const { unavailable } = kept as { unavailable?: unknown };
    if (typeof unavailable === "string") {
      throw new VideoPlaybackBootstrapError(
        0,
        "OFFLINE_LESSON_UNAVAILABLE",
        unavailable,
      );
    }
    return { bootstrap: await parseBootstrap(kept), askedAt: null };
  }
  const { response, payload, sameViewer } = answer;
  const data = unwrapResponseData(payload);

  if (!response.ok) {
    throw bootstrapRefusal(response, payload, sameViewer);
  }

  const bootstrap = await parseBootstrap(data);
  keepAnswer(options, data, askedBy);
  return { bootstrap, askedAt };
}

async function parseBootstrap(data: unknown): Promise<VideoPlaybackBootstrap> {
  const { videoPlaybackBootstrapSchema } = await loadVideoPlaybackSchemas();
  const parsed = videoPlaybackBootstrapSchema.safeParse(data);
  if (!parsed.success) {
    throw new VideoPlaybackBootstrapError(
      502,
      "INVALID_PLAYBACK_BOOTSTRAP",
      "The video playback response was invalid.",
    );
  }

  return {
    ...parsed.data,
    manifestUrl: resolveVideoPlaybackCdnUrl(parsed.data.manifestUrl),
  };
}

/**
 * How long a token request may take. The requests are shared by key
 * (`playbackTokenRequests`) until they settle, so one that never settled
 * (a connection gone quiet) was handed back to every renewal after it, and
 * the lesson's segments waited on it for good. Given up at this point, the
 * next renewal starts afresh.
 */
const PLAYBACK_TOKEN_REQUEST_LIMIT_MS = 12_000;

/** `signal`, or one that aborts after the limit when none is given. */
function playbackTokenSignal(signal: AbortSignal | undefined): AbortSignal {
  if (signal) return signal;
  if (typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(PLAYBACK_TOKEN_REQUEST_LIMIT_MS);
  }
  const controller = new AbortController();
  setTimeout(() => controller.abort(), PLAYBACK_TOKEN_REQUEST_LIMIT_MS);
  return controller.signal;
}

async function requestPlaybackToken(
  options: VideoPlaybackTokenRequest,
): Promise<VideoPlaybackToken> {
  const forLesson = options.lessonId
    ? `?lessonId=${encodeURIComponent(options.lessonId)}`
    : "";
  const askedBy = keptViewer();
  const learnerView = isLearnerView();
  const isSameViewer = rememberViewer();
  const response = await fetch(
    resolveVideoPlaybackApiUrl(
      `${playbackPath(options, "playback-token")}${forLesson}`,
    ),
    {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      headers: playbackRequestHeaders(),
      signal: playbackTokenSignal(options.signal),
    },
  );
  const payload = await readResponsePayload(response);

  if (!response.ok) {
    const error = createPlaybackResponseError(
      response,
      payload,
      PLAYBACK_TOKEN_FAILED,
      "Unable to refresh the video playback token.",
      isSameViewer(response.status),
    );
    if (!error.forEarlierViewer && isPlaybackAccessRefusal(error)) {
      if (askedBy && !options.mediaId) {
        forgetKeptPlaybackBootstrap(askedBy, { ...options, learnerView });
      }
      refuseOpenLesson(options, error);
    }
    throw error;
  }

  const { videoPlaybackTokenSchema } = await loadVideoPlaybackSchemas();
  const parsed = videoPlaybackTokenSchema.safeParse(
    unwrapResponseData(payload),
  );
  if (!parsed.success) {
    throw new VideoPlaybackBootstrapError(
      502,
      "INVALID_PLAYBACK_TOKEN",
      "The video playback token response was invalid.",
    );
  }

  return parsed.data;
}

export interface VideoPlaybackTokenRequest extends VideoPlaybackBootstrapRequest {
  /**
   * The bootstrap's `lessonId`: the lesson whose video is playing. Its
   * number can be another lesson's by now, whose token would not fit.
   */
  lessonId: VideoPlaybackBootstrap["lessonId"] | undefined;
}

/**
 * Fetches only a fresh protected HLS token. Playback metadata and the
 * manifest URL remain in the mounted player's existing bootstrap state.
 */
export function refreshVideoPlaybackToken(
  options: VideoPlaybackTokenRequest,
): Promise<VideoPlaybackToken> {
  const key = `${requestKey(options)}\u0000${options.lessonId ?? ""}`;
  const existing = playbackTokenRequests.get(key);
  if (existing) return existing;

  const promise = requestPlaybackToken(options);
  playbackTokenRequests.set(key, promise);
  const forget = () => {
    if (playbackTokenRequests.get(key) === promise) {
      playbackTokenRequests.delete(key);
    }
  };
  void promise.then(forget, forget);
  return promise;
}

/**
 * The learner's access to an open lesson ended. Asked for again, the lesson
 * gets this refusal and not the answer it was opened with.
 */
function refuseOpenLesson(
  options: VideoPlaybackBootstrapRequest,
  error: VideoPlaybackBootstrapError,
): void {
  const key = requestKey(options);
  bootstrapRequests.delete(key);
  const refusal = Promise.reject<VideoPlaybackBootstrap>(error);
  refusal.catch(() => undefined);
  keepRefusal(options, refusal, error);
  tellPlaybackAccessRefused(options);
}

/** Whether the server said no to the viewer who is still here. */
const isBootstrapRefusal = (
  error: unknown,
): error is VideoPlaybackBootstrapError =>
  error instanceof VideoPlaybackBootstrapError &&
  !error.forEarlierViewer &&
  (error.status === 401 || error.status === 403);

/** How often each lesson was refused; tells an ask it is older than one. */
const refusalCounts = new Map<string, number>();

function forgetTabCopy(options: VideoPlaybackBootstrapRequest): void {
  const viewer = keptViewer();
  if (!viewer || options.mediaId) return;
  forgetKeptPlaybackBootstrap(viewer, {
    ...options,
    learnerView: isLearnerView(),
  });
}

/**
 * The lesson's answer, but never one asked for before a refusal: that stands,
 * and once it is over, or was another viewer's, the server is asked afresh.
 */
async function requestUnrefusedBootstrap(
  options: VideoPlaybackBootstrapRequest,
  onOverdue: () => void,
): Promise<VideoPlaybackBootstrap> {
  const key = requestKey(options);
  for (;;) {
    const refusals = refusalCounts.get(key);
    const bootstrap = await requestBootstrap(options, onOverdue);
    if (refusalCounts.get(key) === refusals) return bootstrap;
    forgetTabCopy(options);
    const refused = refusedBootstraps.get(key);
    if (refused && refusalStillStands(refused)) throw refused.error;
  }
}

/** Keeps the server's refusal of a lesson, for `PLAYBACK_REFUSAL_MEMORY_MS`. */
function keepRefusal(
  options: VideoPlaybackBootstrapRequest,
  promise: Promise<VideoPlaybackBootstrap>,
  error: VideoPlaybackBootstrapError,
): void {
  const key = requestKey(options);
  // Handed on to an older ask: kept already, and not for longer.
  if (refusedBootstraps.get(key)?.error === error) return;
  refusalCounts.set(key, (refusalCounts.get(key) ?? 0) + 1);
  forgetTabCopy(options);
  bootstrapCache.delete(key);
  // An older ask's answer no longer counts.
  overdueRequests.delete(key);
  refusedBootstraps.set(key, {
    promise,
    error,
    viewerId: currentViewerId(),
    expiresAt: Date.now() + PLAYBACK_REFUSAL_MEMORY_MS,
  });
}

/**
 * How long the server may stay silent before it is asked once more. An
 * answer takes well under a second; one lost on its way took ten.
 */
const PLAYBACK_BOOTSTRAP_ASK_AGAIN_MS = 2_000;

/**
 * How long it may take after that before the player is told it is taking too
 * long. Only the wait for the server counts, not the time a slow computer
 * needs for its own work.
 */
const PLAYBACK_BOOTSTRAP_LIMIT_MS = 10_000;

/**
 * However the preparation is held up (the code that checks the answer never
 * arrives, say), the player is told by then: its loader is never the last
 * word. Past the two waits above, which tell it sooner.
 */
const PLAYBACK_BOOTSTRAP_BACKSTOP_MS = 30_000;

/**
 * The first answer of `asked` and, past the limit, of one more ask; it fails
 * once every ask has. `onOverdue` is told when neither answered in time; the
 * answer is still waited for.
 */
function firstAnswerInTime<T>(
  asked: Promise<T>,
  askAgain: () => Promise<T>,
  onOverdue: () => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let unanswered = 0;
    const listen = (ask: Promise<T>) => {
      unanswered += 1;
      ask.then(
        (answer) => {
          clearTimeout(timer);
          resolve(answer);
        },
        (error: unknown) => {
          unanswered -= 1;
          if (unanswered > 0) return;
          clearTimeout(timer);
          reject(error);
        },
      );
    };
    let timer = setTimeout(() => {
      timer = setTimeout(onOverdue, PLAYBACK_BOOTSTRAP_LIMIT_MS);
      listen(askAgain());
    }, PLAYBACK_BOOTSTRAP_ASK_AGAIN_MS);
    listen(asked);
  });
}

/** Requests the player was told are taking too long, still on their way. */
const overdueRequests = new Map<string, Promise<VideoPlaybackBootstrap>>();

/**
 * Fetches the minimum protected playback payload once per lesson. The promise
 * is shared by the document-start preload and the mounted React player, so a
 * normal component request cannot duplicate the early bootstrap request.
 */
export function getVideoPlaybackBootstrap(
  options: VideoPlaybackBootstrapRequest,
): Promise<VideoPlaybackBootstrap> {
  // A lesson this page's course data shows without a video (a reading, a
  // quiz): the API's own answer, without the request and its console 404.
  if (
    !options.mediaId &&
    isKnownWithoutVideo(options.courseSlug, options.lessonNumber)
  ) {
    return Promise.reject(
      new VideoPlaybackBootstrapError(
        404,
        "MEDIA_NOT_FOUND",
        "This lesson does not have a playable video.",
      ),
    );
  }
  const key = requestKey(options);
  dropExpiringBootstrap(key);
  const existing = bootstrapRequests.get(key);
  if (existing) return existing;

  const refused = refusedBootstraps.get(key);
  if (refused) {
    if (refusalStillStands(refused)) return refused.promise;
    refusedBootstraps.delete(key);
  }

  const generation = playbackAnswersGeneration;
  const earlier = overdueRequests.get(key);
  const promise = new Promise<VideoPlaybackBootstrap>((resolve, reject) => {
    let told = false;
    const onOverdue = () => {
      if (told) return;
      told = true;
      const error = new VideoPlaybackBootstrapError(
        0,
        "PLAYBACK_BOOTSTRAP_TIMEOUT",
        "The video took too long to prepare.",
      );
      // Whichever comes first, but this ask's refusal is the last word.
      const late = earlier
        ? Promise.race([
            earlier.catch(() => request),
            request.catch((failure: unknown) =>
              isBootstrapRefusal(failure)
                ? Promise.reject(failure)
                : earlier.catch(() => request),
            ),
          ])
        : request;
      error.late = late;
      reject(error);
      // Asked for before the kept answers were dropped: not kept either.
      if (generation === playbackAnswersGeneration) {
        overdueRequests.set(key, late);
      }
      const forget = () => {
        if (overdueRequests.get(key) === late) overdueRequests.delete(key);
      };
      // Kept when it comes, as any answer is, unless "Try again" has its own.
      void late.then(
        (bootstrap) => {
          // Dropped meanwhile, or the lesson was refused since.
          const wanted = overdueRequests.get(key) === late;
          forget();
          if (!wanted) return;
          if (bootstrapRequests.has(key)) return;
          bootstrapRequests.set(key, late);
          bootstrapCache.set(key, bootstrap);
        },
        (failure: unknown) => {
          const wanted = overdueRequests.get(key) === late;
          forget();
          if (!wanted || bootstrapRequests.has(key)) return;
          if (isBootstrapRefusal(failure)) keepRefusal(options, late, failure);
        },
      );
    };
    const backstop = setTimeout(onOverdue, PLAYBACK_BOOTSTRAP_BACKSTOP_MS);
    const request = requestUnrefusedBootstrap(options, onOverdue);
    request
      .finally(() => clearTimeout(backstop))
      .then(resolve, (failure: unknown) => {
        // The ask failed without an answer: the earlier one may still bring it.
        if (
          earlier &&
          overdueRequests.get(key) === earlier &&
          failure instanceof VideoPlaybackBootstrapError &&
          isFailedAsk(failure.status)
        ) {
          failure.late = earlier;
        }
        reject(failure);
      });
    // "Try again" is answered by whichever comes first.
    earlier?.then(resolve, () => undefined);
  });
  bootstrapRequests.set(key, promise);
  void promise
    .then((bootstrap) => {
      // Asked for by a session that has since ended: not kept.
      if (generation === playbackAnswersGeneration) {
        bootstrapCache.set(key, bootstrap);
      }
    })
    .catch((error: unknown) => {
      if (bootstrapRequests.get(key) === promise) {
        bootstrapRequests.delete(key);
      }
      bootstrapCache.delete(key);
      if (isBootstrapRefusal(error)) keepRefusal(options, promise, error);
    });
  return promise;
}

export function getCachedVideoPlaybackBootstrap(
  options: VideoPlaybackBootstrapRequest,
): VideoPlaybackBootstrap | null {
  const key = requestKey(options);
  dropExpiringBootstrap(key);
  return bootstrapCache.get(key) ?? null;
}

/** The server's refusal of this lesson, while it is still being kept. */
export function getRefusedVideoPlaybackBootstrap(
  options: VideoPlaybackBootstrapRequest,
): VideoPlaybackBootstrapError | null {
  const refused = refusedBootstraps.get(requestKey(options));
  return refused && refusalStillStands(refused) ? refused.error : null;
}

export function clearVideoPlaybackBootstrapCache(): void {
  playbackAnswersGeneration += 1;
  bootstrapRequests.clear();
  refusedBootstraps.clear();
  overdueRequests.clear();
  playbackTokenRequests.clear();
  bootstrapCache.clear();
}
