import type { VideoEngineError } from "../../core/errors";
import type { VideoSource } from "../../core/types";
import { preferredVideoCodecs, videoCodecSettled } from "./codec-choice";
import { withoutPathToken } from "./hls-inline-manifest";
import {
  configureShakaPlayer,
  createShakaNetworkingFilters,
  defaultShakaRuntimeLoader,
  isChunkStreamedSource,
  isShakaAutoQuality,
  registerShakaNetworkingFilters,
  reportDownloadFailure,
  resolveShakaLoadMimeType,
  resolveShakaRuntime,
  shakaDrmServers,
  shakaHeldVideoHeight,
  shakaLessonKey,
  shakaPreferredVideoHeight,
  shakaStartVideoHeight,
  shakaVideoCodecs,
  unregisterShakaNetworkingFilters,
  type ShakaNetworkingFilters,
  type ShakaNetworkRequestLike,
  type ShakaPlayerLike,
  type ShakaPreloadManagerLike,
  type ShakaRuntimeLike,
} from "./shaka-internal";
import { onShakaRuntimeHookAdded } from "./shaka-runtime-hooks";
import { startAutoLimit } from "./start-limit";

export const EARLY_SHAKA_PRELOAD_GLOBAL_KEY = "__VEO_SHAKA_PRELOAD__";
const EARLY_SHAKA_PRELOAD_SETTLE_KEY = "__VEO_SHAKA_PRELOAD_SETTLE__";

export interface EarlyShakaPreloadSession {
  manifestUrl: string;
  mediaKey?: string;
  player: ShakaPlayerLike | null;
  preloadPromise: Promise<ShakaPreloadManagerLike | null> | null;
  consumed: boolean;
  ready: Promise<void>;
  networkingFilters?: ShakaNetworkingFilters;
  /**
   * Started ahead of a likely click (a hovered or next lesson) rather than
   * for the page being opened; a player being torn down leaves it alone.
   */
  speculative?: boolean;
  /** The position (seconds) the preload was made for. */
  startTime?: number;
  /**
   * The video this session's player was actually given to preload, fixed
   * when it starts. `manifestUrl` and `mediaKey` say which lesson the
   * session is for; this says what its player holds. A player only takes a
   * preload whose video is the one it was asked for (see
   * `earlyShakaPreloadMatches`).
   */
  preloadedFor?: { src: string; id?: string };
  /** The licence servers the preload was made with (`shakaDrmServers`). */
  drmServers?: string;
  /** The video codecs the preload was made to prefer (`shakaVideoCodecs`). */
  videoCodecs?: string;
  /** Stops following late extensions (see `followLateExtensions`). */
  unfollowExtensions?: () => void;
  /**
   * Set while the preload's licence requests are warm-ups (a lesson merely
   * hovered): see `warmLicence` in `startEarlyShakaPreload`.
   */
  licenceWarm?: LicenceWarm;
  /**
   * The engine that adopted this preload's player when it attached (see
   * `claimEarlyShakaPreloadSession`). From then on the player is that
   * engine's: no other engine adopts it, and nothing else destroys it or
   * its preload. Before claims, a lesson page that swapped its player
   * instance while loading had two engines on one Shaka player, and the
   * old engine's teardown destroyed it under the new one's load: Shaka
   * 7000 (LOAD_INTERRUPTED), shown as "Something went wrong", some 30
   * times a day on production.
   */
  claimedBy?: object;
  /**
   * Set when a playing engine loaded this preload into its hidden standby
   * element: `ready` settles true once the first frame is decoded there,
   * false when that did not work out.
   */
  standby?: {
    media: HTMLMediaElement;
    ready: Promise<boolean>;
    /** True from the moment `ready` settles true. */
    isReady: boolean;
  };
}

/**
 * Whether a standby with its first frame decoded is waiting for `src`: the
 * player then switches to it at once, so nothing (a poster) needs to cover
 * the change of video.
 */
export function isEarlyShakaStandbyReady(
  source: Pick<VideoSource, "src" | "id">,
): boolean {
  const session = getEarlyShakaPreloadSession();
  if (!session || session.consumed || !session.standby?.isReady) return false;
  return earlyShakaPreloadMatches(session, source);
}

/**
 * Whether a preload is of `source`'s video: the same manifest address, or
 * the same media key (the paid bootstrap can give the protected address
 * after the player's source was made from another). Judged by what its
 * player was given to load, not only by the session's label: on 17 Nov a
 * learner's lesson 19 played lesson 21's video, from a session that held
 * lesson 21's preload but had been labelled lesson 19 (see
 * `startEarlyShakaPreload`).
 */
export function earlyShakaPreloadMatches(
  session: EarlyShakaPreloadSession,
  source: Pick<VideoSource, "src" | "id">,
): boolean {
  const loaded = session.preloadedFor;
  if (
    loaded &&
    (loaded.src !== session.manifestUrl ||
      Boolean(session.mediaKey && loaded.id && loaded.id !== session.mediaKey))
  ) {
    // Labelled for one video while holding another: nobody may take it.
    return false;
  }
  const src = loaded?.src ?? session.manifestUrl;
  const id = loaded?.id ?? session.mediaKey;
  return src === source.src || Boolean(id && source.id && id === source.id);
}

/**
 * Marks a preload's licence request as a warm-up until its lesson is opened.
 * A hover readies its lesson, licence included, so the click plays at once.
 * The key server counts the video a learner takes keys for against an hourly
 * budget of video time (a course being copied takes far more than anyone
 * watches), but it counts a warm-up (`warm=1`) at a fraction, and refuses
 * warm-ups past a small number an hour: a refused warm-up costs the learner
 * nothing, the open then asks for the keys as usual. A pointer crossing a
 * list of lessons used to count every row it rested on (9 Dec 2026).
 */
interface LicenceWarm {
  /** The lesson was opened: its licence requests are real from now on. */
  released: boolean;
  /** The warm-ups' requests: a later try of one leaves with its address. */
  requests: Set<ShakaNetworkRequestLike>;
  release(): void;
}

function createLicenceWarm(): LicenceWarm {
  const warm: LicenceWarm = {
    released: false,
    requests: new Set(),
    release() {
      warm.released = true;
      for (const request of warm.requests) {
        request.uris = request.uris.map(withoutWarmFlag);
      }
      warm.requests.clear();
    },
  };
  return warm;
}

/** Shaka's RequestType.LICENSE, when the build does not export the enum. */
const SHAKA_LICENSE_REQUEST = 2;

const WARM_FLAG = /([?&])warm=1(&|(?=$|#))/;

/** `uri` with `warm=1` in its query. */
function withWarmFlag(uri: string): string {
  if (WARM_FLAG.test(uri)) return uri;
  const hash = uri.indexOf("#");
  const base = hash < 0 ? uri : uri.slice(0, hash);
  const tail = hash < 0 ? "" : uri.slice(hash);
  return `${base}${base.includes("?") ? "&" : "?"}warm=1${tail}`;
}

function withoutWarmFlag(uri: string): string {
  return uri.replace(WARM_FLAG, (_flag, before: string, after: string) =>
    after ? before : "",
  );
}

/**
 * Whether `error` is a warm-up's failed licence request. That says nothing
 * about the lesson: opened, it asks with a real request. Shaka's 6007 wraps
 * the network's error, which has the address asked first in its data.
 */
export function isWarmLicenceFailure(error: VideoEngineError): boolean {
  if (error.code !== "SHAKA_6007") return false;
  const inner = error.details[0] as { data?: readonly unknown[] } | undefined;
  const uri = inner?.data?.[0];
  return typeof uri === "string" && WARM_FLAG.test(uri);
}

/** Wraps a preload's networking filters so its licence requests carry `warm=1` until `warm` is released. */
function tagWarmLicenceRequests(
  filters: ShakaNetworkingFilters,
  warm: LicenceWarm,
  runtime: ShakaRuntimeLike,
): void {
  const licenceType =
    runtime.net?.NetworkingEngine?.RequestType?.LICENSE ??
    SHAKA_LICENSE_REQUEST;
  const inner = filters.requestFilter;
  filters.requestFilter = async (type, request, context) => {
    if (type === licenceType && !warm.released) {
      request.uris = request.uris.map(withWarmFlag);
      warm.requests.add(request);
      markPreload("licence-warm");
    }
    await inner?.(type, request, context);
  };
}

/**
 * `source`'s lesson is being opened: a preload of it that was holding its
 * licence (a hovered lesson) asks for it now, and it is no longer a guess
 * that a later hover may throw away. Called by the engine as it starts
 * loading a source, before it looks for a preload or a standby of it.
 */
export function releaseEarlyShakaLicence(
  source: Pick<VideoSource, "src" | "id">,
): void {
  const session = getEarlyShakaPreloadSession();
  if (!session || !earlyShakaPreloadMatches(session, source)) return;
  session.speculative = false;
  session.licenceWarm?.release();
}

type SpeculativePreloadListener = (session: EarlyShakaPreloadSession) => void;
const speculativePreloadListeners = new Set<SpeculativePreloadListener>();

/**
 * Called with each speculative preload (a hovered or next lesson) once its
 * player has started preloading, so an engine with a standby element can
 * get it ready to show. Returns the unsubscribe function.
 */
export function onSpeculativeShakaPreload(
  listener: SpeculativePreloadListener,
): () => void {
  speculativePreloadListeners.add(listener);
  return () => speculativePreloadListeners.delete(listener);
}

interface EarlyShakaPreloadSettle {
  resolve: () => void;
  reject: (reason: unknown) => void;
}

interface EarlyShakaPreloadGlobal {
  [EARLY_SHAKA_PRELOAD_GLOBAL_KEY]?: EarlyShakaPreloadSession;
  [EARLY_SHAKA_PRELOAD_SETTLE_KEY]?: EarlyShakaPreloadSettle;
}

function preloadGlobal(): EarlyShakaPreloadGlobal {
  return globalThis as EarlyShakaPreloadGlobal;
}

export function getEarlyShakaPreloadSession(): EarlyShakaPreloadSession | null {
  return preloadGlobal()[EARLY_SHAKA_PRELOAD_GLOBAL_KEY] ?? null;
}

export function setEarlyShakaPreloadSessionForTests(
  session: EarlyShakaPreloadSession | null,
): void {
  const store = preloadGlobal();
  if (session) {
    store[EARLY_SHAKA_PRELOAD_GLOBAL_KEY] = session;
    return;
  }
  delete store[EARLY_SHAKA_PRELOAD_GLOBAL_KEY];
  delete store[EARLY_SHAKA_PRELOAD_SETTLE_KEY];
}

function settleEarlySession(error?: unknown): void {
  const store = preloadGlobal();
  const settle = store[EARLY_SHAKA_PRELOAD_SETTLE_KEY];
  delete store[EARLY_SHAKA_PRELOAD_SETTLE_KEY];
  if (!settle) {
    return;
  }
  if (error === undefined) {
    settle.resolve();
    return;
  }
  settle.reject(error);
}

async function destroyPreloadManager(
  preloadPromise: Promise<ShakaPreloadManagerLike | null> | null,
): Promise<void> {
  if (!preloadPromise) {
    return;
  }
  try {
    const manager = await preloadPromise;
    await manager?.destroy();
  } catch {
    // Preload failure is abandoned; playback falls back independently.
  }
}

/**
 * Gives the session's player to `owner` (an engine adopting it on attach).
 * False when another owner holds it already: that player is in use.
 */
export function claimEarlyShakaPreloadSession(
  session: EarlyShakaPreloadSession,
  owner: object,
): boolean {
  if (session.consumed) return false;
  if (session.claimedBy && session.claimedBy !== owner) return false;
  session.claimedBy = owner;
  return true;
}

/**
 * Takes a claimed session out of the page's preload slot without touching
 * its player or its preload, which belong to the engine that claimed it.
 */
function releaseClaimedSessionSlot(session: EarlyShakaPreloadSession): void {
  session.unfollowExtensions?.();
  session.unfollowExtensions = undefined;
  const store = preloadGlobal();
  if (store[EARLY_SHAKA_PRELOAD_GLOBAL_KEY] === session) {
    delete store[EARLY_SHAKA_PRELOAD_GLOBAL_KEY];
  }
  settleEarlySession();
}

export async function abandonEarlyShakaPreloadSession(
  options: { destroyPlayer?: boolean } = {},
): Promise<void> {
  const session = getEarlyShakaPreloadSession();
  if (!session || session.consumed) {
    return;
  }
  if (session.claimedBy) {
    releaseClaimedSessionSlot(session);
    return;
  }

  session.consumed = true;
  session.unfollowExtensions?.();
  const player = session.player;
  const filters = session.networkingFilters ?? {
    requestFilter: null,
    responseFilter: null,
  };
  await destroyPreloadManager(session.preloadPromise);

  if (options.destroyPlayer !== false && player) {
    try {
      await player.destroy();
    } catch {
      // The unused early player should not block the fallback load path.
    }
  }
  // Only now: its last requests need the playback token too.
  unregisterShakaNetworkingFilters(player, filters);

  const store = preloadGlobal();
  if (store[EARLY_SHAKA_PRELOAD_GLOBAL_KEY] === session) {
    delete store[EARLY_SHAKA_PRELOAD_GLOBAL_KEY];
  }
  settleEarlySession();
}

export async function discardEarlyShakaPreloadManager(
  session: EarlyShakaPreloadSession,
): Promise<void> {
  const preloadPromise = session.preloadPromise;
  session.preloadPromise = null;
  await destroyPreloadManager(preloadPromise);
}

export function consumeEarlyShakaPreloadSession(
  session: EarlyShakaPreloadSession,
): void {
  session.consumed = true;
  session.unfollowExtensions?.();
  const store = preloadGlobal();
  if (store[EARLY_SHAKA_PRELOAD_GLOBAL_KEY] === session) {
    delete store[EARLY_SHAKA_PRELOAD_GLOBAL_KEY];
  }
}

/** The manifest of the preload a player most recently took over. */
let lastAdoptedManifestUrl: string | null = null;
/** That player: only it can say the video is no longer playing. */
let lastAdoptedBy: object | null = null;

/**
 * Called by a player that took over a preload session. The page opening
 * that lesson may ask for its preload a moment later; it is already playing,
 * so no second player is started for it.
 */
export function noteEarlyShakaPreloadAdopted(
  session: EarlyShakaPreloadSession,
  owner: object,
): void {
  lastAdoptedManifestUrl = session.manifestUrl;
  lastAdoptedBy = owner;
  session.licenceWarm?.release();
}

/**
 * Called by a player starting to load `manifestUrl` without a preload. The
 * page's own preload of that video can arrive a moment later; it is already
 * loading, so that preload is not started. Left running, it would also hold
 * the single preload slot, and no hovered or next lesson could be prepared.
 */
export function noteShakaSourceLoading(
  manifestUrl: string,
  owner: object,
): void {
  lastAdoptedManifestUrl = manifestUrl;
  lastAdoptedBy = owner;
}

/**
 * Called by a player that stopped or was closed: its video can be prepared
 * again. A player that replaced it keeps what it noted.
 */
export function forgetAdoptedShakaPreload(owner: object): void {
  if (lastAdoptedBy !== owner) return;
  lastAdoptedManifestUrl = null;
  lastAdoptedBy = null;
}

export async function waitForEarlyShakaPreloadSession(): Promise<EarlyShakaPreloadSession | null> {
  const session = getEarlyShakaPreloadSession();
  if (!session || session.consumed) {
    return null;
  }

  try {
    await session.ready;
  } catch {
    await abandonEarlyShakaPreloadSession({ destroyPlayer: true });
    return null;
  }

  const current = getEarlyShakaPreloadSession();
  if (!current || current.consumed || current.claimedBy || !current.player) {
    return null;
  }
  return current;
}

async function startPreload(
  player: ShakaPlayerLike,
  source: VideoSource,
): Promise<ShakaPreloadManagerLike | null> {
  if (typeof player.preload !== "function") {
    return null;
  }

  const manager = await player.preload(
    source.src,
    source.startTime ?? 0,
    resolveShakaLoadMimeType(source) ?? null,
  );
  manager?.addEventListener?.("downloadfailed", reportDownloadFailure);
  return manager;
}

/**
 * `source`'s settings, and the height the player will start it at: the picked
 * or kept one, else within the limit Auto was lowered to. The player gives
 * its own limits at the first frame, so this one only binds the first pieces.
 */
function configurePreload(
  player: ShakaPlayerLike,
  source: VideoSource,
  runtime: ShakaRuntimeLike,
): boolean {
  if (!configureShakaPlayer(player, source, runtime)) return false;
  const { streaming, inlinedManifest } = source;
  const height =
    shakaPreferredVideoHeight(source) ??
    shakaHeldVideoHeight(source) ??
    shakaStartVideoHeight(source);
  const limit =
    isShakaAutoQuality(source) && streaming?.stepDownReachesScreen !== false
      ? startAutoLimit(
          streaming?.videoCodecs ??
            preferredVideoCodecs(shakaLessonKey(source)),
          inlinedManifest,
        )
      : null;
  if (height === null && limit === null) return true;
  // The page's own limit is Auto's: a picked or kept height goes over it.
  const own = streaming?.abrRestrictions?.maxHeight ?? Infinity;
  const maxHeight = height ?? Math.min(own, limit ?? Infinity);
  return player.configure({ abr: { restrictions: { maxHeight } } });
}

/** A `veo:` performance mark; diagnostic only. */
function markPreload(name: string): void {
  try {
    performance.mark(`veo:${name}`);
  } catch {
    // Marks are never in the way of a preload.
  }
}

/**
 * A preload keeps the configuration it was started with. The page's first
 * lesson is preloaded from the document head, and when Shaka comes from the
 * browser's cache that is before the app's extensions have loaded; the DRM
 * one then adds its licence server to every configuration made from that
 * moment on. The player given such a preload found its licence servers
 * differed, dropped it, and loaded the lesson afresh, licence and segments
 * included, at the moment it was attached (`ShakaVideoEngine`,
 * "preload-drm-mismatch"). So the preload is configured again as each late
 * extension arrives, and started again when its licence servers changed:
 * a second or so into the page, while it is still mounting, and what the
 * first run fetched comes back from the browser's cache.
 */
function followLateExtensions(
  session: EarlyShakaPreloadSession,
  player: ShakaPlayerLike,
  source: VideoSource,
  runtime: ShakaRuntimeLike,
): () => void {
  return onShakaRuntimeHookAdded(() => {
    if (
      session.consumed ||
      session.claimedBy ||
      session.standby ||
      getEarlyShakaPreloadSession() !== session
    ) {
      return;
    }
    if (!configurePreload(player, source, runtime)) return;
    const drmServers = shakaDrmServers(player);
    if (drmServers === session.drmServers) return;
    session.drmServers = drmServers;
    markPreload("preload-restarted-for-extension");
    const previous = session.preloadPromise;
    session.preloadPromise = destroyPreloadManager(previous)
      .then(() => startPreload(player, source))
      .catch(() => null);
  });
}

export async function startEarlyShakaPreload(
  source: VideoSource,
  options: {
    runtimeLoader?: () => Promise<unknown>;
    /** A hovered or next lesson, not the page being opened. */
    speculative?: boolean;
    /**
     * Ask for the licence as a warm-up until the lesson is opened (a hover:
     * see `LicenceWarm`). Only with `speculative`.
     */
    warmLicence?: boolean;
  } = {},
): Promise<EarlyShakaPreloadSession | null> {
  if (typeof document === "undefined") {
    return null;
  }

  const store = preloadGlobal();
  let existing = getEarlyShakaPreloadSession();
  if (existing?.consumed) {
    existing = null;
  } else if (existing?.claimedBy) {
    // An engine has it: a new preload takes the slot, the claimed one is
    // left to its engine (`lastAdoptedManifestUrl` keeps the same lesson
    // from being preloaded a second time).
    releaseClaimedSessionSlot(existing);
    existing = null;
  }
  const isThisVideo = (candidate: EarlyShakaPreloadSession) =>
    candidate.manifestUrl === source.src &&
    (!candidate.mediaKey || !source.id || candidate.mediaKey === source.id) &&
    (!candidate.preloadedFor || earlyShakaPreloadMatches(candidate, source));
  const takeOver = (candidate: EarlyShakaPreloadSession) => {
    candidate.mediaKey = source.id;
    // The page now opening this lesson owns the preload from here on.
    if (!options.speculative) {
      candidate.speculative = false;
      candidate.licenceWarm?.release();
    }
    settleEarlySession();
    return candidate;
  };
  if (existing?.player && isThisVideo(existing)) return takeOver(existing);
  if (
    !existing &&
    lastAdoptedManifestUrl !== null &&
    withoutPathToken(source.src) === withoutPathToken(lastAdoptedManifestUrl)
  ) {
    // Already being played by the player that adopted its preload.
    return null;
  }
  if (existing && !isThisVideo(existing)) {
    await abandonEarlyShakaPreloadSession({ destroyPlayer: true });
    // While that was torn down, another call may have put its own lesson's
    // session in the slot, holding that lesson's player and preload. It
    // used to be taken over here and given this lesson's address, and the
    // lesson page then played the other lesson's video (production, 17 Nov:
    // lesson 19 showed lesson 21's). Only a session for this same video is
    // carried on; another lesson's is ended, and if the slot is taken yet
    // again meanwhile, that newest request keeps it.
    existing = getEarlyShakaPreloadSession();
    if (existing?.consumed) existing = null;
    if (existing && !isThisVideo(existing)) {
      await abandonEarlyShakaPreloadSession({ destroyPlayer: true });
      const newest = getEarlyShakaPreloadSession();
      if (newest && !newest.consumed) return null;
      existing = null;
    }
    if (existing?.player) return takeOver(existing);
  }

  // A lesson that streams in chunks is opened without a preload: the player
  // then shows its first picture from the first chunk, where a preload makes
  // it wait for the whole first segment (see `isChunkStreamedSource`). A
  // hovered or next lesson is still prepared ahead: that one has the time.
  if (!existing && !options.speculative && isChunkStreamedSource(source)) {
    markPreload("preload-skipped-chunked");
    return null;
  }

  let session = existing;
  if (!session) {
    const ready = new Promise<void>((resolve, reject) => {
      store[EARLY_SHAKA_PRELOAD_SETTLE_KEY] = { resolve, reject };
    });
    session = {
      manifestUrl: source.src,
      mediaKey: source.id,
      player: null,
      preloadPromise: null,
      consumed: false,
      ready,
    };
  }
  session.speculative = Boolean(options.speculative);
  session.manifestUrl = source.src;
  session.mediaKey = source.id;
  store[EARLY_SHAKA_PRELOAD_GLOBAL_KEY] = session;

  try {
    // The preload keeps the codec it starts with: the device's must be known.
    const [loaded] = await Promise.all([
      (options.runtimeLoader ?? defaultShakaRuntimeLoader)(),
      videoCodecSettled(),
    ]);
    const runtime: ShakaRuntimeLike = resolveShakaRuntime(loaded);
    runtime.polyfill.installAll();
    if (!runtime.Player.isBrowserSupported()) {
      if (store[EARLY_SHAKA_PRELOAD_GLOBAL_KEY] !== session) return null;
      await abandonEarlyShakaPreloadSession({ destroyPlayer: true });
      return null;
    }

    const player = new runtime.Player();
    if (!configurePreload(player, source, runtime)) {
      await player.destroy();
      throw new Error("Shaka rejected the supplied playback configuration.");
    }

    const networkingFilters = createShakaNetworkingFilters(source, runtime);

    // A newer lesson may have replaced this session while the Shaka runtime
    // was loading. Never let the stale player take ownership of the global
    // handoff or keep downloading the previous lesson.
    if (
      store[EARLY_SHAKA_PRELOAD_GLOBAL_KEY] !== session ||
      session.consumed ||
      session.manifestUrl !== source.src ||
      (session.mediaKey && source.id && session.mediaKey !== source.id)
    ) {
      await player.destroy();
      return null;
    }
    if (session.player) {
      // Another call for this same video got its player in first: that
      // one's preload stands, and this player is not needed.
      await player.destroy();
      return session;
    }

    if (options.speculative && options.warmLicence) {
      session.licenceWarm = createLicenceWarm();
      tagWarmLicenceRequests(networkingFilters, session.licenceWarm, runtime);
    } else {
      session.licenceWarm = undefined;
    }
    registerShakaNetworkingFilters(player, networkingFilters);
    session.player = player;
    session.preloadedFor = { src: source.src, id: source.id };
    session.networkingFilters = networkingFilters;
    session.startTime = source.startTime ?? 0;
    // Read just before the preload copies the configuration it will keep.
    session.drmServers = shakaDrmServers(player);
    session.videoCodecs = shakaVideoCodecs(player);
    session.preloadPromise = startPreload(player, source).catch(() => null);
    session.unfollowExtensions?.();
    session.unfollowExtensions = followLateExtensions(
      session,
      player,
      source,
      runtime,
    );
    settleEarlySession();
    if (session.speculative) {
      for (const listener of speculativePreloadListeners) listener(session);
    }
    return session;
  } catch (error) {
    if (store[EARLY_SHAKA_PRELOAD_GLOBAL_KEY] !== session) return null;
    settleEarlySession(error);
    await abandonEarlyShakaPreloadSession({ destroyPlayer: true });
    return null;
  }
}

/** See `getShakaMeasuredBandwidth`: here for callers of this light entry. */
export {
  getKnownLinkBandwidth,
  getNextShakaMeasuredBandwidth,
  getShakaMeasuredBandwidth,
  getShakaStartupBandwidthEstimate,
} from "./shaka-internal";
export {
  readDashStartNeeds,
  startNeedEnd,
  startNeedMaxHeight,
} from "./start-need";
export { rememberedLowerHeight } from "./decodeLadder";
