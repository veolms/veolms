import type {
  ExternalTextTrack,
  VideoAudioTrack,
  VideoNetworkRequest,
  VideoNetworkResponse,
  VideoQuality,
  VideoRequestKind,
  VideoSource,
  VideoTextTrack,
} from "../../core/types";
import {
  createHlsPlaylistDataUri,
  isInlinableHlsPlaylist,
  manifestIdentity,
  createDashManifestDataUri,
  isChunkStreamedDashManifest,
  isInlinableDashManifest,
  resolveInlinedDashManifest,
  resolveInlinedMasterManifest,
} from "./hls-inline-manifest";
import { repairDuplicateCompositionTimes } from "./fmp4-composition-repair";
import { PREFERRED_AUDIO_CODECS, preferredVideoCodecs } from "./codec-choice";
import { notifyShakaRuntimeLoaded } from "./shaka-runtime-hooks";
import { measureLinkBandwidth } from "./start-need";
import {
  askAgainIfSilent,
  installSilentPlaylistAsk,
  type ShakaAbortableLike,
  type ShakaSchemePluginLike,
} from "./silent-playlist";
import {
  measureLineAtStart,
  type QualityChooserLike,
} from "./start-line-speed";

export interface ShakaEventLike {
  detail?: unknown;
  buffering?: boolean;
  newStatus?: boolean;
}

export interface ShakaErrorLike {
  severity?: number;
  category?: number;
  code?: number | string;
  data?: readonly unknown[];
  message?: string;
}

export interface ShakaVariantTrackLike {
  id: number | string;
  active?: boolean;
  audioId?: number | string | null;
  language?: string;
  audioRoles?: readonly string[];
  channelsCount?: number | null;
  bandwidth?: number | null;
  /** The audio track's share of `bandwidth`, when Shaka gives it. */
  audioBandwidth?: number | null;
  width?: number | null;
  height?: number | null;
  frameRate?: number | null;
  videoCodec?: string | null;
  audioCodec?: string | null;
  hdr?: string | null;
}

export interface ShakaAudioTrackLike {
  id?: number | string;
  active?: boolean;
  label?: string | null;
  language?: string;
  roles?: readonly string[];
  channelsCount?: number | null;
  audioCodec?: string | null;
  codecs?: string | null;
  bandwidth?: number | null;
  spatialAudio?: boolean;
}

export interface ShakaTextTrackLike {
  id: number | string;
  active?: boolean;
  label?: string | null;
  language?: string;
  kind?: string | null;
  roles?: readonly string[];
  forced?: boolean;
}

export interface ShakaNetworkRequestLike {
  uris: string[];
  method: string;
  headers: Record<string, string>;
  body?: ArrayBuffer | ArrayBufferView | null;
  allowCrossSiteCredentials?: boolean;
  /** Which try this is, from 0, and the request's own copy of its limits. */
  attempt?: number;
  retryParameters?: { connectionTimeout?: number };
}

export interface ShakaNetworkResponseLike {
  uri: string;
  originalUri?: string;
  headers?: Record<string, string>;
  data: ArrayBuffer;
  status?: number;
  /** Set by a scheme plugin that answered from a cache of its own. */
  fromCache?: boolean;
  /** The request answered; its content type names the stream (video, audio). */
  originalRequest?: { contentType?: string };
}

/** What Shaka tells a filter about the request a response answers. */
export interface ShakaRequestContextLike {
  type?: string;
  stream?: { type?: string };
}

export type ShakaRequestFilterLike = (
  type: number,
  request: ShakaNetworkRequestLike,
  /** The stream a segment belongs to (Shaka 4.3+). */
  context?: { stream?: { type?: string } },
) => void | Promise<void>;

export type ShakaResponseFilterLike = (
  type: number,
  response: ShakaNetworkResponseLike,
  /** The stream a segment belongs to (Shaka 4.3+). */
  context?: { stream?: { type?: string } },
) => void | Promise<void>;

export interface ShakaNetworkingEngineLike {
  registerRequestFilter(filter: ShakaRequestFilterLike): void;
  unregisterRequestFilter(filter: ShakaRequestFilterLike): void;
  registerResponseFilter(filter: ShakaResponseFilterLike): void;
  unregisterResponseFilter(filter: ShakaResponseFilterLike): void;
  addEventListener?(type: string, listener: (event: Event) => void): void;
  removeEventListener?(type: string, listener: (event: Event) => void): void;
}

export interface ShakaPreloadManagerLike {
  destroy(): Promise<unknown>;
  addEventListener?(
    type: string,
    listener: (event: ShakaEventLike) => void,
  ): void;
}

/** The parts of a Shaka manifest read for segment times. */
export interface ShakaManifestLike {
  /** Every track is marked for chunk streaming (`isShakaStreamingChunks`). */
  isLowLatency?: boolean;
  variants: ReadonlyArray<{
    id: number | string;
    bandwidth?: number;
    disabledUntilTime?: number;
    video?: ShakaManifestStreamLike | null;
    audio?: ShakaManifestStreamLike | null;
  }>;
}

/** A stream of a Shaka manifest, read for segment times and init segments. */
export interface ShakaManifestStreamLike {
  codecs?: string;
  mimeType?: string;
  encrypted?: boolean;
  height?: number;
  segmentIndex?: {
    find(time: number): number | null;
    get(position: number): {
      startTime: number;
      endTime: number;
      getUris?(): string[];
    } | null;
  } | null;
}

export interface ShakaPlayerLike {
  addEventListener(
    type: string,
    listener: (event: ShakaEventLike) => void,
  ): void;
  removeEventListener(
    type: string,
    listener: (event: ShakaEventLike) => void,
  ): void;
  attach(
    media: HTMLMediaElement,
    initializeMediaSource?: boolean,
  ): Promise<void>;
  detach(): Promise<void>;
  /**
   * Where Shaka draws subtitles itself (as page elements) rather than in the
   * media element. Read when a video is loaded.
   */
  setVideoContainer?(container: HTMLElement | null): void;
  load(
    uriOrPreloader: string | ShakaPreloadManagerLike | null,
    startTime?: number,
    mimeType?: string,
  ): Promise<unknown>;
  preload?(
    uri: string,
    startTime?: number | null,
    mimeType?: string | null,
  ): Promise<ShakaPreloadManagerLike | null>;
  unload(initializeMediaSource?: boolean): Promise<void>;
  destroy(): Promise<void>;
  configure(configuration: unknown): boolean;
  /** The settings Shaka applies by itself when a manifest is low-latency. */
  configurationForLowLatency?(configuration: unknown): void;
  resetConfiguration?(): void;
  getConfiguration?(): {
    drm?: { servers?: Record<string, string> };
    streaming?: {
      segmentPrefetchLimit?: number;
      bufferingGoal?: number;
      rebufferingGoal?: number;
    };
  };
  getNetworkingEngine(): ShakaNetworkingEngineLike | null;
  getStats?(): { estimatedBandwidth?: number; maxSegmentDuration?: number };
  /** What each track has buffered, apart (`total` is where they overlap). */
  getBufferedInfo?(): {
    audio: readonly { start: number; end: number }[];
    video: readonly { start: number; end: number }[];
  };
  /** The speed the video is set to; not 0 while Shaka holds it to buffer. */
  getPlaybackRate?(): number;
  /** Resumes streams stopped by a failure, after `retryDelaySeconds`. */
  retryStreaming?(retryDelaySeconds?: number): boolean;
  /** Deprecated in Shaka 5 but still exported; read only for segment times. */
  getManifest?(): ShakaManifestLike | null;
  getVariantTracks(): ShakaVariantTrackLike[];
  selectVariantTrack(
    track: ShakaVariantTrackLike,
    clearBuffer?: boolean,
    safeMargin?: number,
  ): void;
  getAudioTracks(): ShakaAudioTrackLike[];
  selectAudioTrack(track: ShakaAudioTrackLike, safeMargin?: number): void;
  getTextTracks(): ShakaTextTrackLike[];
  selectTextTrack(track: ShakaTextTrackLike | null): void;
  isTextTrackVisible?(): boolean;
  setTextTrackVisibility?(visible: boolean): void;
  addTextTrackAsync?(
    uri: string,
    language: string,
    kind?: string,
    mimeType?: string,
    codec?: string,
    label?: string,
    forced?: boolean,
  ): Promise<unknown>;
}

export interface ShakaRuntimeLike {
  polyfill: { installAll(): void };
  Player: {
    new (): ShakaPlayerLike;
    isBrowserSupported(): boolean;
  };
  net?: {
    NetworkingEngine?: {
      RequestType?: Record<string, number>;
      registerScheme?(
        scheme: string,
        plugin: ShakaSchemePluginLike,
        priority?: number,
        progressSupport?: boolean,
      ): void;
      PluginPriority?: { PREFERRED?: number };
    };
    HttpFetchPlugin?: {
      parse?: ShakaSchemePluginLike;
      isSupported?(): boolean;
    };
  };
  util?: {
    AbortableOperation?: new (
      promise: Promise<unknown>,
      onAbort: () => Promise<unknown>,
    ) => ShakaAbortableLike;
    Error?: {
      Category?: Record<string, number>;
      Severity?: Record<string, number>;
    };
  };
  drm?: {
    FairPlay?: {
      initDataTransform?(
        initData: Uint8Array,
        contentId: string,
        serverCertificate: Uint8Array,
      ): Uint8Array;
    };
  };
  abr?: {
    SimpleAbrManager?: new () => QualityChooserLike;
  };
}

export type ShakaRuntimeLoader = () => Promise<unknown>;

const speedBlindAbrFactories = new WeakMap<ShakaRuntimeLike, () => unknown>();

/**
 * Shaka's own quality chooser, told the video always plays at normal speed.
 * Shaka counts a video played at 16x as needing 16 times its bitrate, so a
 * 1080p lesson at 16x "needed" 18 Mbps and automatic quality fell to 360p
 * on a 200 Mbps line (whose measured speed, waits included, read 4.5 Mbps:
 * 2026-11-21). YouTube keeps the quality when the speed goes up, and so do
 * we: quality follows the connection, and fetching several segments at once
 * (`parallel-segment-fetch.ts`) is what keeps a fast video fed. It also
 * measures the line at a lesson's start (`start-line-speed.ts`). One factory
 * per runtime: Shaka makes a new chooser only when the factory changes.
 */
export function speedBlindAbrFactory(
  runtime: ShakaRuntimeLike,
): (() => unknown) | undefined {
  const Manager = runtime.abr?.SimpleAbrManager;
  if (!Manager) return undefined;
  let factory = speedBlindAbrFactories.get(runtime);
  if (!factory) {
    factory = () => {
      const manager = new Manager();
      const original = manager.playbackRateChanged.bind(manager);
      manager.playbackRateChanged = () => original(1);
      measureLineAtStart(manager);
      return manager;
    };
    speedBlindAbrFactories.set(runtime, factory);
  }
  return factory;
}

/** Of a manifest variant, what the list keeper below reads. */
interface ListedVariantLike {
  video?: { codecs?: string } | null;
}

/** Of Shaka's keeper of the list Auto chooses from, what is used here. */
interface AutoListLike {
  configure(config: AutoListConfiguration): void;
  getConfiguration(): AutoListConfiguration | null;
  create(variants: ListedVariantLike[]): unknown;
}

interface AutoListConfiguration {
  preferredVideo?: readonly { codec?: string }[];
}

type AutoListRuntime = ShakaRuntimeLike & {
  util: {
    PlayerConfiguration: {
      createDefault(): { adaptationSetCriteriaFactory(): AutoListLike };
    };
  };
};

/**
 * Whether automatic quality is given all of a lesson's heights back after a
 * track was selected (see `allHeightsAutoList`): not with the switch off,
 * and not on a Shaka build that does not hand out its list keeper.
 */
export function keepsAllQualities(
  source: VideoSource,
  runtime: ShakaRuntimeLike,
): runtime is AutoListRuntime {
  return (
    source.streaming?.autoKeepsAllQualities !== false &&
    typeof (runtime as Partial<AutoListRuntime>).util?.PlayerConfiguration
      ?.createDefault === "function"
  );
}

/**
 * Shaka's list of what Auto may choose from, kept whole after a track was
 * selected. `Player.selectVariantTrack` narrows it to the selected track's
 * exact codec string and widens it again only when `preferredVideo` changes
 * (which also drops everything buffered, sound included). AV1 has one
 * string per height, so a quality picked by hand or a step-down above normal
 * speed left Auto at that one height for the rest of the lesson. Here the
 * selected track holds the list to its kind of codec ("av01") instead.
 */
function allHeightsAutoList(runtime: AutoListRuntime): AutoListLike {
  const list =
    runtime.util.PlayerConfiguration.createDefault().adaptationSetCriteriaFactory();
  const create = list.create.bind(list);
  list.create = (variants) => {
    const config = list.getConfiguration();
    // A whole codec string comes from a selected track; the lesson's own
    // preferences are only the start of one.
    const selected = config?.preferredVideo?.find((entry) =>
      entry.codec?.includes("."),
    )?.codec;
    if (!config || !selected) return create(variants);
    const kind = selected.slice(0, selected.indexOf(".") + 1);
    const ofKind = variants.filter(
      (variant) => variant.video?.codecs?.startsWith(kind) ?? true,
    );
    // Only while the list is made: Shaka reads this configuration, changes
    // it and gives it back (`selectAudioTrack`), so it stays whole.
    list.configure({
      ...config,
      preferredVideo: config.preferredVideo?.map((entry) =>
        entry.codec?.includes(".") ? { ...entry, codec: "" } : entry,
      ),
    });
    try {
      return create(ofKind.length ? ofKind : variants);
    } finally {
      list.configure(config);
    }
  };
  return list;
}

/**
 * No segment prefetch during playback: segments go through Shaka's plain
 * fetch-and-retry path. With prefetch on and a deep buffer, a seek that
 * cancels an init segment mid-download (dragging the scrubber across DASH
 * periods does this every time) leaves it in Shaka's prefetch map as if it
 * were on its way; it is never requested again, the new period's media
 * cannot be appended without it, and playback waits forever. Segments run
 * 2-6s and download several times faster than they play, so the 60s buffer
 * fills just the same. A preload sets its own limit (it needs one to fetch
 * the first segment); see `PRELOAD_SEGMENT_PREFETCH_LIMIT` in the web app.
 */
export const SHAKA_SEGMENT_PREFETCH_LIMIT = 0;

/**
 * Streaming defaults for VOD lessons. Playback starts once 1.5s is buffered
 * (one 2s segment), then a 60s cushion is built so a phone that loses signal
 * for half a minute keeps playing; 30s is kept behind the playhead so a
 * short seek back needs no network. The buffer lives in MSE SourceBuffers,
 * which a page cannot read back.
 */
export const SHAKA_STREAMING_DEFAULTS = {
  rebufferingGoal: 1.5,
  bufferingGoal: 60,
  bufferBehind: 30,
  /** Whole segments only: added chunk by chunk, one cut off and asked again joins its new bytes to the old ones, which the browser can refuse. */
  lowLatencyMode: false,
  /**
   * How far before the asked place Shaka looks for the first piece, in case
   * a playlist's piece times are wrong. Its 2 s fetched the piece before the
   * needed one for every DASH start or seek into a piece's first 2 s, and
   * the picture waited for both (veolms#92). Our playlists state each
   * piece's time, so a few frames are enough. A piece that starts later than
   * that shows once the video plays; paused, it stays without a picture.
   */
  inaccurateManifestTolerance: 0.1,
  /** Never seek +0.1s forward on decoder-bound freezes (`StallDetector`). */
  stallEnabled: false,
  stallSkip: 0,
} as const;

/**
 * Retries tuned for flaky mobile links: five tries, ~0.4s/0.6s/0.9s/1.4s
 * apart. No limit on a request's total time: on 3G (~50KB/s) a 1080p
 * segment (~1.6MB) needs over 30s, and a retry starts again from its first
 * byte, so a total limit made it fail forever. A request is given up when
 * no byte has arrived for 4s (connecting, or mid-body): a connection that
 * quiet is dead. The 20s given before, four times over, was a minute and a
 * half of loader for one dead connection (production's playback log showed
 * buffering stretches averaging 100s on lessons whose segments come from the
 * CDN cache in under a second), and the 8s after it still held a seek back
 * on a still picture for 10s, 20s when the retry hung too (a learner's
 * recording, 12 Nov). A segment the CDN has to fetch cold answers in about
 * 1s; a slow but moving download is never cut, as every byte restarts the
 * wait. (An extension that hands the page a body only once complete answers
 * from the device, not over the network, so these limits never apply to it.)
 *
 * 4s cut working downloads, though (production's incident log, 13-15 Nov):
 * 334 of 862 problems held two or more requests cut at exactly 4s, the
 * failures' median was 4001ms, and a learner's piece was cut five times
 * before an attempt that took 42s went through. On a slow or busy link the
 * first byte of a piece waits behind the one already downloading, so it
 * can take longer than 4s on a connection that works. Each cut started the
 * download from nothing, and a cut download never told the quality choice
 * how slow the link was, so it stayed at 1080p. 10s for the first byte and
 * 8s without one later still give up on a dead connection in a few
 * seconds more than before, and the watchdog (WATCHDOG_STARVED_MS) mends a
 * stream that goes quiet altogether.
 */
export const SHAKA_SEGMENT_RETRY_DEFAULTS = {
  maxAttempts: 5,
  baseDelay: 400,
  backoffFactor: 1.5,
  fuzzFactor: 0.3,
  timeout: 0,
  connectionTimeout: 10_000,
  stallTimeout: 8_000,
} as const;

/**
 * A licence is a few hundred bytes from the API, and a video cannot start
 * without it. A busy server can take 12 to 20s over one: cut at 8s, every
 * try was dropped just before its answer and asked again, so the key never
 * came and the server had three requests to answer in place of one. The
 * first try now has 24s for its first byte; a later one has
 * SHAKA_LICENSE_LATER_TRY_TIMEOUT. Three tries, then the error. Shaka would
 * try a refused licence (401/403) again too: `endOnLicenceRefusal` stops it.
 * A line that fails answers at once and is tried again as before.
 */
export const SHAKA_LICENSE_RETRY_DEFAULTS = {
  maxAttempts: 3,
  baseDelay: 500,
  backoffFactor: 1.5,
  fuzzFactor: 0.3,
  timeout: 0,
  connectionTimeout: 24_000,
  stallTimeout: 8_000,
} as const;

/**
 * A try after the first is cut as before: a first try that got no answer
 * in 24s was lost, not slow, and a key that never comes is given up after
 * about 41s, before a prepared lesson's load runs out of its own time.
 * Shaka reads the limit of a request before each try, after the request
 * filters. Not applied to limits the page set itself (`licenseRetry`).
 */
export const SHAKA_LICENSE_LATER_TRY_TIMEOUT = 8_000;

/**
 * ABR defaults. With nothing measured yet the first segment is fetched from
 * a low tier (~360p) so the first frame comes quickly. Quality is
 * reconsidered every 4s rather than Shaka's 8s. Upgrading needs the
 * stream to use at most 85% of the measured bandwidth, downgrading starts
 * only above 95%: with one value for both, quality flipped back and forth
 * every few seconds, each switch fetching another tier's segments.
 *
 * The browser's own network guess (navigator.connection) is not used: it
 * reported 1.35 Mbps on a 0.4 Mbps 3G link, so playback began at 720p and
 * no segment finished. Only what this page measures moves quality up.
 */
export const SHAKA_ABR_DEFAULTS = {
  defaultBandwidthEstimate: 650_000,
  useNetworkInformation: false,
  switchInterval: 4,
  bandwidthUpgradeTarget: 0.85,
  bandwidthDowngradeTarget: 0.95,
  /**
   * Keep dropped frames from disabling video streams in Shaka. On emulators,
   * mobile devices with background load or brief stalls, frame drop counters
   * exceed 15% and cause Shaka to ban streams for 30s, removing them from
   * the visible qualities list (veolms#334).
   */
  droppedFrames: false,
} as const;

const MIN_REMEMBERED_BANDWIDTH = 300_000;
const MAX_REMEMBERED_BANDWIDTH = 10_000_000;
const MAX_WARM_START_BANDWIDTH = 2_500_000;
const WARM_START_BANDWIDTH_FRACTION = 0.7;

/**
 * The last measurement is also kept on the device, for the next page load:
 * a lesson prepared ahead of time (the home page's, a hovered one) then
 * starts at the tier the player will choose when it takes the preparation
 * over. With nothing measured the preparation fetched 360p, and the player,
 * judging the connection by those fast downloads, fetched the start again
 * in 1080p. Older than a day it is not trusted (another network).
 */
const BANDWIDTH_STORAGE_KEY = "veolms-shaka-bandwidth";
const BANDWIDTH_STORAGE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function readStoredBandwidth(): number | null {
  try {
    const stored = JSON.parse(
      globalThis.localStorage?.getItem(BANDWIDTH_STORAGE_KEY) ?? "null",
    ) as { value?: unknown; savedAt?: unknown } | null;
    if (
      !stored ||
      typeof stored.value !== "number" ||
      typeof stored.savedAt !== "number" ||
      Date.now() - stored.savedAt > BANDWIDTH_STORAGE_MAX_AGE_MS
    ) {
      return null;
    }
    return Math.min(
      MAX_REMEMBERED_BANDWIDTH,
      Math.max(MIN_REMEMBERED_BANDWIDTH, stored.value),
    );
  } catch {
    return null;
  }
}

let lastEstimatedBandwidth: number | null = readStoredBandwidth();

/**
 * Estimates the engine gave a player itself (see `startVideoHeight`): Shaka
 * reports one back until it has measured, and it is not to be remembered.
 */
const assumedBandwidthEstimates = new WeakMap<object, number>();

export function noteAssumedShakaBandwidthEstimate(
  player: object,
  estimate: number,
): void {
  assumedBandwidthEstimates.set(player, estimate);
}

/** What `player` measured the connection at, or null when it has not. */
function measuredByPlayer(
  player: Pick<ShakaPlayerLike, "getStats"> | null | undefined,
): number | null {
  let estimate: number | undefined;
  try {
    estimate = player?.getStats?.().estimatedBandwidth;
  } catch {
    return null;
  }
  if (typeof estimate !== "number" || !Number.isFinite(estimate)) return null;
  if (estimate <= 0) return null;
  // The start value a chosen quality sets (nothing measured yet).
  if (estimate >= PREFERRED_QUALITY_START_BANDWIDTH) return null;
  if (player && assumedBandwidthEstimates.get(player) === estimate) return null;
  return Math.min(
    MAX_REMEMBERED_BANDWIDTH,
    Math.max(MIN_REMEMBERED_BANDWIDTH, estimate),
  );
}

/**
 * The line's speed as Shaka measured it (bits per second), or null while its
 * estimate is still a value it was given: the start value of a picked
 * quality, or one the engine assumed for it.
 */
export function measuredShakaBandwidth(
  player: Pick<ShakaPlayerLike, "getStats">,
): number | null {
  let estimate: number | undefined;
  try {
    estimate = player.getStats?.().estimatedBandwidth;
  } catch {
    return null;
  }
  if (typeof estimate !== "number" || !(estimate > 0)) return null;
  if (estimate >= PREFERRED_QUALITY_START_BANDWIDTH) return null;
  if (assumedBandwidthEstimates.get(player) === estimate) return null;
  return estimate;
}

/**
 * Remembers what Shaka measured, so the next video in this page (and the
 * next page load, see above) starts at a tier the connection is known to
 * sustain.
 */
export function rememberShakaBandwidthEstimate(
  player: Pick<ShakaPlayerLike, "getStats"> | null | undefined,
): void {
  const measured = measuredByPlayer(player);
  if (measured === null) return;
  lastEstimatedBandwidth = measured;
  try {
    globalThis.localStorage?.setItem(
      BANDWIDTH_STORAGE_KEY,
      JSON.stringify({ value: lastEstimatedBandwidth, savedAt: Date.now() }),
    );
  } catch {
    // Not kept: the next page load starts from the default estimate.
  }
}

/** The player whose measurement the next video starts from. */
let playingPlayer: Pick<ShakaPlayerLike, "getStats"> | null = null;

export function notePlayingShakaPlayer(player: ShakaPlayerLike): void {
  playingPlayer = player;
}

export function forgetPlayingShakaPlayer(player: ShakaPlayerLike): void {
  if (playingPlayer === player) playingPlayer = null;
}

/**
 * What `getShakaMeasuredBandwidth` will be once the video playing now is
 * stopped for the next one: its measurement is remembered only then.
 */
export function getNextShakaMeasuredBandwidth(): number | null {
  return measuredByPlayer(playingPlayer) ?? lastEstimatedBandwidth;
}

/**
 * The bandwidth to assume before the first segment: a conservative share of
 * the last measurement, or the cold-start default.
 */
export function getShakaStartupBandwidthEstimate(
  measured = lastEstimatedBandwidth,
): number {
  if (measured === null) {
    return SHAKA_ABR_DEFAULTS.defaultBandwidthEstimate;
  }
  return Math.round(
    Math.min(
      measured * WARM_START_BANDWIDTH_FRACTION,
      MAX_WARM_START_BANDWIDTH,
    ),
  );
}

/**
 * What the player last measured the connection at (bits per second), from
 * this page or a recent one, or null when nothing was measured: for work
 * that should only be done with room to spare (preloading a lesson not
 * being watched).
 */
export function getShakaMeasuredBandwidth(): number | null {
  return lastEstimatedBandwidth;
}

/**
 * What the connection is known to carry, by the rule the engine limits a
 * heavy opening with (`ShakaVideoEngine.knownBandwidth`): how fast the link
 * carried the large segments just fetched, else the last measurement.
 */
export function getKnownLinkBandwidth(): number | null {
  try {
    const link = measureLinkBandwidth(
      performance.getEntriesByType("resource") as PerformanceResourceTiming[],
      performance.now(),
    );
    if (link !== null) return link;
  } catch {
    // No resource timing here: the last measurement stands.
  }
  return getNextShakaMeasuredBandwidth();
}

export function resetShakaBandwidthEstimateForTests(): void {
  lastEstimatedBandwidth = null;
}

/**
 * Bits per second assumed for the first choice of a source with a chosen
 * quality: above every variant, so the height restriction alone decides. A
 * fresh player (every preload) has measured nothing and uses it; one that
 * has measured is pointed at the chosen variant as its load starts (see
 * `ShakaVideoEngine.startAtPreferredQuality`).
 */
export const PREFERRED_QUALITY_START_BANDWIDTH = 1_000_000_000;

/** The picture height the viewer chose for `source`, or null for auto. */
export function shakaPreferredVideoHeight(source: VideoSource): number | null {
  const height = source.streaming?.preferredVideoHeight;
  return typeof height === "number" && Number.isFinite(height) && height > 0
    ? height
    : null;
}

/**
 * The height `source` starts at with ABR on (see `startVideoHeight`), or
 * null; none when a quality was chosen.
 */
export function shakaStartVideoHeight(source: VideoSource): number | null {
  if (shakaPreferredVideoHeight(source) !== null) return null;
  const height = source.streaming?.startVideoHeight;
  return typeof height === "number" && Number.isFinite(height) && height > 0
    ? height
    : null;
}

/**
 * The height `source` holds at while its segments come from the device
 * (see `holdVideoHeight`), or null; none when a quality was chosen.
 */
export function shakaHeldVideoHeight(source: VideoSource): number | null {
  if (shakaPreferredVideoHeight(source) !== null) return null;
  const height = source.streaming?.holdVideoHeight;
  return typeof height === "number" && Number.isFinite(height) && height > 0
    ? height
    : null;
}

/**
 * `source` without a start or held height: what applies once ABR chooses
 * freely.
 */
export function withoutStartVideoHeight(source: VideoSource): VideoSource {
  if (
    source.streaming?.startVideoHeight === undefined &&
    source.streaming?.holdVideoHeight === undefined
  ) {
    return source;
  }
  const {
    startVideoHeight: _start,
    holdVideoHeight: _held,
    ...streaming
  } = source.streaming;
  return { ...source, streaming };
}

/** Whether ABR chooses the quality of `source` (no quality was chosen). */
export function isShakaAutoQuality(source: VideoSource): boolean {
  return (
    shakaPreferredVideoHeight(source) === null &&
    (source.streaming?.abrEnabled ?? true)
  );
}

/** `source` as played on auto quality: any chosen quality left out. */
export function withoutPreferredVideoHeight(source: VideoSource): VideoSource {
  if (!source.streaming) return source;
  const { preferredVideoHeight: _preferred, ...streaming } = source.streaming;
  return { ...source, streaming: { ...streaming, abrEnabled: true } };
}

/**
 * Asks for a file of the player twice more, a second apart, before its
 * failure is passed on: one request lost on the way ended in the error
 * screen. A browser that keeps a failed file as failed (the standard until
 * 2026) answers each further try with the first failure, with no request.
 */
export async function importAgainOnFailure<T>(
  load: () => Promise<T>,
  waitMs = 1000,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await load();
    } catch (error) {
      const offline =
        typeof navigator !== "undefined" && navigator.onLine === false;
      // Offline, the next try fails as this one did.
      if (attempt === 3 || offline) throw error;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
}

/**
 * What the default loader does with the runtime it loaded: the player's own
 * change to Shaka's requests first, then the extensions' (they get the
 * runtime before the caller creates a player from it).
 */
export function prepareShakaRuntime(runtimeModule: unknown): void {
  try {
    const record = runtimeModule as { default?: unknown } | null;
    installSilentPlaylistAsk((record?.default ?? record) as ShakaRuntimeLike);
  } catch {
    // Playback does not depend on it.
  }
  notifyShakaRuntimeLoaded(runtimeModule);
}

export async function defaultShakaRuntimeLoader(): Promise<unknown> {
  const runtimeModule = await importAgainOnFailure(
    () => import("shaka-player"),
  );
  prepareShakaRuntime(runtimeModule);
  return runtimeModule;
}

export function resolveShakaRuntime(module: unknown): ShakaRuntimeLike {
  const record = module as { default?: unknown } | null;
  const candidate = (record?.default ??
    module) as Partial<ShakaRuntimeLike> | null;

  if (
    !candidate ||
    typeof candidate !== "object" ||
    typeof candidate.Player !== "function" ||
    typeof candidate.polyfill?.installAll !== "function"
  ) {
    throw new TypeError("The loaded module is not a compatible Shaka runtime.");
  }

  return candidate as ShakaRuntimeLike;
}

export function normalizeShakaQuality(
  track: ShakaVariantTrackLike,
): VideoQuality {
  const heightLabel = track.height ? `${track.height}p` : "Audio only";
  const frameRateLabel =
    track.frameRate && track.frameRate > 30
      ? ` ${Math.round(track.frameRate)}fps`
      : "";

  return {
    id: `shaka-quality:${String(track.id)}`,
    label: `${heightLabel}${frameRateLabel}`,
    active: Boolean(track.active),
    bandwidth: track.bandwidth ?? undefined,
    width: track.width ?? undefined,
    height: track.height ?? undefined,
    frameRate: track.frameRate ?? undefined,
    videoCodec: track.videoCodec ?? undefined,
    audioCodec: track.audioCodec ?? undefined,
    hdr: track.hdr ?? undefined,
  };
}

export function normalizeShakaAudioTrack(
  track: ShakaAudioTrackLike,
  index = 0,
): VideoAudioTrack {
  const language = track.language || "und";
  const fingerprint = [
    track.id ?? index,
    language,
    track.label ?? "",
    ...(track.roles ?? []),
    track.codecs ?? track.audioCodec ?? "",
    track.channelsCount ?? "",
  ].join("|");
  return {
    id: `shaka-audio:${encodeURIComponent(fingerprint)}`,
    label: track.label || language || "Audio",
    language,
    active: Boolean(track.active),
    roles: [...(track.roles ?? [])],
    channelsCount: track.channelsCount ?? undefined,
    codec: track.codecs ?? track.audioCodec ?? undefined,
    bandwidth: track.bandwidth ?? undefined,
    spatialAudio: track.spatialAudio,
  };
}

export function normalizeShakaTextTrack(
  track: ShakaTextTrackLike,
): VideoTextTrack {
  const language = track.language || "und";
  return {
    id: `shaka-text:${String(track.id)}`,
    label: track.label || language || "Text",
    language,
    active: Boolean(track.active),
    kind: track.kind ?? undefined,
    roles: [...(track.roles ?? [])],
    forced: track.forced,
  };
}

export function mapRequestKind(
  type: number,
  requestTypes: Record<string, number> | undefined,
): VideoRequestKind {
  const entries: Array<[string, VideoRequestKind]> = [
    ["MANIFEST", "manifest"],
    ["SEGMENT", "segment"],
    ["LICENSE", "license"],
    ["KEY", "key"],
    ["TIMING", "manifest"],
    ["APP", "other"],
  ];

  for (const [shakaName, normalized] of entries) {
    if (requestTypes?.[shakaName] === type) {
      return normalized;
    }
  }
  return "other";
}

export function toVideoNetworkRequest(
  type: VideoRequestKind,
  request: ShakaNetworkRequestLike,
): VideoNetworkRequest {
  return {
    type,
    uris: [...request.uris],
    method: request.method,
    headers: { ...request.headers },
    body: request.body ?? null,
    allowCrossSiteCredentials: Boolean(request.allowCrossSiteCredentials),
  };
}

export function applyVideoNetworkRequest(
  normalized: VideoNetworkRequest,
  request: ShakaNetworkRequestLike,
): void {
  request.uris = [...normalized.uris];
  request.method = normalized.method;
  request.headers = { ...normalized.headers };
  request.body = normalized.body;
  request.allowCrossSiteCredentials = normalized.allowCrossSiteCredentials;
}

export function toVideoNetworkResponse(
  type: VideoRequestKind,
  response: ShakaNetworkResponseLike,
): VideoNetworkResponse {
  return {
    type,
    uri: response.uri,
    originalUri: response.originalUri,
    headers: { ...(response.headers ?? {}) },
    data: response.data,
    status: response.status,
  };
}

export function applyVideoNetworkResponse(
  normalized: VideoNetworkResponse,
  response: ShakaNetworkResponseLike,
): void {
  response.uri = normalized.uri;
  response.originalUri = normalized.originalUri;
  response.headers = { ...normalized.headers };
  response.data = normalized.data;
  response.status = normalized.status;
}

function retryConfiguration(
  retry: import("../../core/types").RetryParameters | undefined,
): Record<string, number> | undefined {
  if (!retry) {
    return undefined;
  }

  const mapped: Record<string, number> = {};
  if (retry.maxAttempts !== undefined) mapped.maxAttempts = retry.maxAttempts;
  if (retry.baseDelayMs !== undefined) mapped.baseDelay = retry.baseDelayMs;
  if (retry.backoffFactor !== undefined)
    mapped.backoffFactor = retry.backoffFactor;
  if (retry.fuzzFactor !== undefined) mapped.fuzzFactor = retry.fuzzFactor;
  if (retry.timeoutMs !== undefined) mapped.timeout = retry.timeoutMs;
  if (retry.stallTimeoutMs !== undefined)
    mapped.stallTimeout = retry.stallTimeoutMs;
  if (retry.connectionTimeoutMs !== undefined) {
    mapped.connectionTimeout = retry.connectionTimeoutMs;
  }
  return mapped;
}

function robustnessConfiguration(
  config: import("../../core/types").DrmSystemConfiguration,
): Record<string, unknown> {
  return {
    ...(config.headers ? { headers: { ...config.headers } } : {}),
    ...(config.audioRobustness
      ? { audioRobustness: [...config.audioRobustness] }
      : {}),
    ...(config.videoRobustness
      ? { videoRobustness: [...config.videoRobustness] }
      : {}),
  };
}

function bytes(value: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
}

function decodeFairPlaySkdUri(data: Uint8Array): string {
  const pairs = Math.floor(data.byteLength / 2);
  let zeroHighBytes = 0;
  for (let index = 1; index < data.byteLength; index += 2) {
    if (data[index] === 0) zeroHighBytes += 1;
  }
  const encoding =
    pairs > 0 && zeroHighBytes / pairs > 0.4 ? "utf-16le" : "utf-8";
  return new TextDecoder(encoding).decode(data).replace(/\0+$/u, "").trim();
}

/**
 * What a lesson is remembered by on this device (the decode ladder, an AV1
 * failure): its id, else its address without the query.
 */
export function shakaLessonKey(
  source: Pick<VideoSource, "id" | "src">,
): string {
  return source.id ?? source.src?.split("?")[0] ?? "";
}

/**
 * The video codecs a player was configured to prefer, as a comparable
 * string (undefined when this Shaka build cannot say). A preload keeps the
 * choice it was made with (see `shakaDrmServers`).
 */
export function shakaVideoCodecs(player: ShakaPlayerLike): string | undefined {
  const preferred = (
    player.getConfiguration?.() as
      { preferredVideo?: readonly { codec?: string }[] } | undefined
  )?.preferredVideo;
  return preferred
    ? preferred.map((entry) => entry.codec ?? "").join(",")
    : undefined;
}

export function createShakaConfiguration(
  source: VideoSource,
  runtime: ShakaRuntimeLike,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const streaming = source.streaming;
  const networking = source.networking;

  result.streaming = {
    segmentPrefetchLimit:
      streaming?.segmentPrefetchLimit ?? SHAKA_SEGMENT_PREFETCH_LIMIT,
    bufferingGoal:
      streaming?.bufferingGoal ?? SHAKA_STREAMING_DEFAULTS.bufferingGoal,
    rebufferingGoal:
      streaming?.rebufferingGoal ?? SHAKA_STREAMING_DEFAULTS.rebufferingGoal,
    bufferBehind:
      streaming?.bufferBehind ?? SHAKA_STREAMING_DEFAULTS.bufferBehind,
    lowLatencyMode:
      streaming?.lowLatencyMode ?? SHAKA_STREAMING_DEFAULTS.lowLatencyMode,
    inaccurateManifestTolerance:
      SHAKA_STREAMING_DEFAULTS.inaccurateManifestTolerance,
    stallEnabled: SHAKA_STREAMING_DEFAULTS.stallEnabled,
    stallSkip: SHAKA_STREAMING_DEFAULTS.stallSkip,
    retryParameters: networking?.segmentRetry
      ? retryConfiguration(networking.segmentRetry)
      : { ...SHAKA_SEGMENT_RETRY_DEFAULTS },
    ...(streaming?.preferNativeHls !== undefined
      ? { preferNativeHls: streaming.preferNativeHls }
      : {}),
    ...(streaming?.useNativeHlsForFairPlay !== undefined
      ? { useNativeHlsForFairPlay: streaming.useNativeHlsForFairPlay }
      : {}),
  };

  const preferredHeight = shakaPreferredVideoHeight(source);
  // A start height caps the first choice the same way, with ABR on; the cap
  // is lifted once the first frame has played (`ShakaVideoEngine`). A held
  // height caps it with ABR off, until the engine releases the hold.
  const heldHeight = shakaHeldVideoHeight(source);
  const capHeight =
    preferredHeight ?? heldHeight ?? shakaStartVideoHeight(source);
  // Explicit caller restrictions (if any); preferred/start height guides
  // initial track selection via targetVideoHeight/startAtPreferredQuality and
  // must not hard-restrict manifest variants from being discovered in the UI.
  const restrictions = {
    ...streaming?.abrRestrictions,
    maxHeight: streaming?.abrRestrictions?.maxHeight ?? Infinity,
  };
  result.abr = {
    enabled: isShakaAutoQuality(source) && heldHeight === null,
    useNetworkInformation: SHAKA_ABR_DEFAULTS.useNetworkInformation,
    defaultBandwidthEstimate:
      capHeight === null
        ? (streaming?.abrDefaultBandwidthEstimate ??
          getShakaStartupBandwidthEstimate())
        : PREFERRED_QUALITY_START_BANDWIDTH,
    switchInterval:
      streaming?.abrSwitchInterval ?? SHAKA_ABR_DEFAULTS.switchInterval,
    bandwidthUpgradeTarget:
      streaming?.abrBandwidthUpgradeTarget ??
      SHAKA_ABR_DEFAULTS.bandwidthUpgradeTarget,
    bandwidthDowngradeTarget:
      streaming?.abrBandwidthDowngradeTarget ??
      SHAKA_ABR_DEFAULTS.bandwidthDowngradeTarget,
    restrictions,
    droppedFrames:
      streaming?.abrDroppedFrames ?? SHAKA_ABR_DEFAULTS.droppedFrames,
  };
  const abrFactory = speedBlindAbrFactory(runtime);
  if (abrFactory) result.abrFactory = abrFactory;
  if (keepsAllQualities(source, runtime)) {
    result.adaptationSetCriteriaFactory = () => allHeightsAutoList(runtime);
  }

  // One video codec and one sound codec for the whole lesson, chosen per
  // device (codec-choice.ts): Shaka keeps only the first of these the
  // manifest has, so AV1 never mixes with H.264 across heights.
  result.preferredVideo = (
    streaming?.videoCodecs ?? preferredVideoCodecs(shakaLessonKey(source))
  ).map((codec) => ({
    label: "",
    role: "",
    language: "",
    codec,
    hdrLevel: "AUTO",
    layout: "",
  }));
  result.preferredAudio = (
    streaming?.audioCodecs ?? PREFERRED_AUDIO_CODECS
  ).map((codec) => ({
    language: "",
    role: "",
    label: "",
    channelCount: 2,
    codec,
  }));

  result.manifest = {
    // See `VideoStreamingConfiguration.detectEmbeddedCaptions`.
    hls: {
      disableClosedCaptionsDetection: !streaming?.detectEmbeddedCaptions,
      // Segments are appended one after the other, each where the last one
      // ended. In the default mode Shaka compares each segment's own start
      // time with the playlist's and, at any difference of 1 ms or more,
      // calls abort() before appending it. Chrome then drops the last frame
      // it holds, and an old encode whose segment begins on a frame that
      // points back at that frame (lecture 36 at 25:55, 23 Nov 2026) fails
      // with PIPELINE_ERROR_DECODE. The old lessons' playlists drift by
      // that much (rounded durations), so it happened at many boundaries.
      // The picture and the captions stay where they were: segments still
      // start at their playlist times (set at every seek and quality change,
      // with an abort that is harmless there), and the captions are lined up
      // from the segments' own times as before. Checked on every old HLS
      // lesson: fMP4 ones start at the playlist time, MPEG-TS ones 1.433 s
      // later, which this mode absorbs (ignoring the playlist's times would
      // not).
      sequenceMode: true,
    },
    ...(networking?.manifestRetry
      ? { retryParameters: retryConfiguration(networking.manifestRetry) }
      : {}),
  };

  if (streaming?.transmuxWorkerUrl) {
    result.mediaSource = {
      transmuxWorkerUrl: streaming.transmuxWorkerUrl,
    };
  }

  const drm = source.drm;
  if (drm) {
    const servers: Record<string, string> = {};
    const advanced: Record<string, Record<string, unknown>> = {};

    if (drm.widevine) {
      servers["com.widevine.alpha"] = drm.widevine.licenseUrl;
      advanced["com.widevine.alpha"] = robustnessConfiguration(drm.widevine);
    }
    if (drm.playready) {
      servers["com.microsoft.playready"] = drm.playready.licenseUrl;
      advanced["com.microsoft.playready"] = robustnessConfiguration(
        drm.playready,
      );
    }
    if (drm.fairplay) {
      const fairPlayAdvanced = {
        ...robustnessConfiguration(drm.fairplay),
        ...(drm.fairplay.certificateUrl
          ? { serverCertificateUri: drm.fairplay.certificateUrl }
          : {}),
        ...(drm.fairplay.certificate
          ? { serverCertificate: drm.fairplay.certificate }
          : {}),
      };
      servers["com.apple.fps"] = drm.fairplay.licenseUrl;
      servers["com.apple.fps.1_0"] = drm.fairplay.licenseUrl;
      advanced["com.apple.fps"] = fairPlayAdvanced;
      advanced["com.apple.fps.1_0"] = fairPlayAdvanced;
    }

    const drmConfiguration: Record<string, unknown> = {
      servers,
      advanced,
      ...(drm.clearKeys ? { clearKeys: { ...drm.clearKeys } } : {}),
    };

    if (drm.preferredSystems) {
      const keySystems = drm.preferredSystems.flatMap((system) => {
        if (system === "widevine") return ["com.widevine.alpha"];
        if (system === "playready") return ["com.microsoft.playready"];
        return ["com.apple.fps", "com.apple.fps.1_0"];
      });
      drmConfiguration.preferredKeySystems = keySystems;
    }

    const fairPlay = drm.fairplay;
    if (fairPlay?.transformInitData || fairPlay?.getContentId) {
      drmConfiguration.initDataTransform = (
        initData: ArrayBuffer | ArrayBufferView,
        initDataType: string,
        drmInfo?: { serverCertificate?: Uint8Array },
      ): Uint8Array => {
        const data = bytes(initData);
        const certificate = drmInfo?.serverCertificate ?? fairPlay.certificate;

        if (fairPlay.transformInitData) {
          return fairPlay.transformInitData(data, initDataType, certificate);
        }

        if (initDataType.toLowerCase() !== "skd") {
          return data;
        }

        const transform = runtime.drm?.FairPlay?.initDataTransform;
        if (!transform || !certificate || !fairPlay.getContentId) {
          return data;
        }

        const skdUri = decodeFairPlaySkdUri(data);
        return transform(data, fairPlay.getContentId(skdUri), certificate);
      };
    }

    result.drm = drmConfiguration;
  }

  // A licence rides out a flaky mobile link as a segment does. Shaka's own
  // default is two tries, and a licence that fails stops the lesson (Shaka
  // 6007). A refusal is not retried (`endOnLicenceRefusal`). Set for every
  // source: an extension (DRM) may supply the licence server itself.
  result.drm = {
    ...(result.drm as Record<string, unknown> | undefined),
    retryParameters: networking?.licenseRetry
      ? retryConfiguration(networking.licenseRetry)
      : { ...SHAKA_LICENSE_RETRY_DEFAULTS },
  };

  return result;
}

/**
 * The licence servers a player is configured with, as a comparable string
 * (undefined when this Shaka build cannot say). A preload keeps the ones it
 * was started with, so it is only played by a player configured the same.
 */
export function shakaDrmServers(player: ShakaPlayerLike): string | undefined {
  const servers = player.getConfiguration?.()?.drm?.servers;
  if (!servers) return undefined;
  return JSON.stringify(
    Object.entries(servers).sort(([left], [right]) =>
      left.localeCompare(right),
    ),
  );
}

/**
 * Lessons whose 6 s segments hold 2 s CMAF chunks mark their manifest as
 * low-latency (`availabilityTimeOffset` on every track), which is what
 * makes Shaka hand each chunk to the browser as it arrives: the first
 * picture then needs the first chunk, not the whole segment (at 2 Mbps and
 * 1080p, 5.0 s against 8.2 s, measured 22 Nov 2026).
 *
 * On such a manifest Shaka also applies a second configuration of its own
 * on every load, written for live streams: three segments fetched at once
 * (`segmentPrefetchLimit: 2`), a 1 s `maxDisabledTime`, 100 ms retries. On
 * a slow connection the three downloads share the line and the first
 * picture came later than with no chunks at all (12.2 s), and it undoes
 * the limits this engine sets on purpose. Giving it an empty configuration
 * keeps the chunk streaming and leaves every other setting as configured.
 */
export function keepOwnSettingsForLowLatency(player: ShakaPlayerLike): void {
  player.configurationForLowLatency?.({});
}

/**
 * Whether `source` is known, before anything is loaded, to be a lesson that
 * streams in chunks: its manifest text came with it and every track in it is
 * marked (`isChunkStreamedDashManifest`), and the source has not switched
 * chunk streaming off (`streaming.lowLatencyMode: false`).
 *
 * Such a lesson is opened without a preload. A preload fetches the whole
 * first segment before the player may take it over, 6 s of video, where a
 * plain load shows the first picture from the first 2 s chunk (1080p at
 * 2 Mbps: 7.9 s with the preload, measured 24 Nov 2026). It also runs with
 * no segment prefetch from the start: on a marked manifest Shaka fetches the
 * next segment as soon as the current one starts arriving whenever the
 * limit is above zero, and the two share a slow line.
 *
 * The manifest text does not always come with the source (the API leaves
 * it out when it is large or slow to read). The file name then decides: a
 * marked manifest is published as `…-ll.mpd` (`manifest-ll.mpd`), next to
 * the unmarked `manifest.mpd` over the same segments. A wrong name costs
 * nothing but the preload: the lesson plays either way.
 *
 * False whenever it cannot tell (HLS, an unmarked or half-marked manifest,
 * no text and another name): every other lesson is preloaded as before.
 */
export function isChunkStreamedSource(
  source: Pick<VideoSource, "inlinedManifest" | "streaming"> & {
    src?: string;
  },
): boolean {
  if (source.streaming?.lowLatencyMode === false) return false;
  if (isInlinableDashManifest(source.inlinedManifest)) {
    return isChunkStreamedDashManifest(source.inlinedManifest);
  }
  return CHUNK_STREAMED_MANIFEST_NAME.test(source.src ?? "");
}

/** `manifest-ll.mpd`, with or without a query: see `isChunkStreamedSource`. */
const CHUNK_STREAMED_MANIFEST_NAME = /[-.]ll\.mpd(?:$|[?#])/iu;

/**
 * Whether the manifest `player` has loaded streams in chunks, by Shaka's own
 * account. False when this build cannot say.
 */
export function isShakaStreamingChunks(player: ShakaPlayerLike): boolean {
  try {
    if (player.getManifest?.()?.isLowLatency !== true) return false;
    const streaming = player.getConfiguration?.()?.streaming as
      { lowLatencyMode?: boolean } | undefined;
    return streaming?.lowLatencyMode !== false;
  } catch {
    return false;
  }
}

export function configureShakaPlayer(
  player: ShakaPlayerLike,
  source: VideoSource,
  runtime: ShakaRuntimeLike,
  options: {
    reset?: boolean;
    /**
     * Leaves buffering and quality as a preload set them, for a player
     * about to load that preload: either one given here would drop the
     * segments it fetched and choose the quality again (see
     * `ShakaVideoEngine.applyStreamingAfterFirstFrame`).
     */
    keepPreloadStreaming?: boolean;
  } = {},
): boolean {
  if (options.reset !== false) {
    player.resetConfiguration?.();
  }
  keepOwnSettingsForLowLatency(player);
  const configuration = createShakaConfiguration(source, runtime);
  if (options.keepPreloadStreaming) {
    delete configuration.streaming;
    // The quality the preload fetched is kept until the first frame has
    // played: its own fast downloads would otherwise have ABR choose again
    // as the player takes it over, and the start waited for the same
    // segments in a higher quality (a browser with no bandwidth kept yet
    // preloads at 360p). The source's ABR settings apply from the first
    // frame on (`applyStreamingAfterFirstFrame`).
    configuration.abr = { enabled: false };
  }
  return player.configure(configuration);
}

export interface ShakaNetworkingFilters {
  requestFilter: ShakaRequestFilterLike | null;
  responseFilter: ShakaResponseFilterLike | null;
  /** Their player's, from the moment they are registered on it. */
  licenceWait?: ShakaLicenceWait;
}

/**
 * The wait for a lesson's first licence on a player: when its last try
 * left (every try passes the request filter), 0 with none under way.
 * Kept by player, so a preload's request is known to the engine that takes
 * the player over. Once a licence has come the lesson has a key, and a
 * later request (a second key, a renewal) is no longer this wait. A try
 * that fails is not told here: whoever reads this gives a try its time.
 */
export interface ShakaLicenceWait {
  askedAt: number;
  answered: boolean;
  /** When the key was first asked for, and how long its answer took. */
  firstAskedAt?: number;
  tookMs?: number;
  changed?: () => void;
}

const licenceWaits = new WeakMap<object, ShakaLicenceWait>();

export function shakaLicenceWait(player: ShakaPlayerLike): ShakaLicenceWait {
  let wait = licenceWaits.get(player);
  if (!wait) {
    wait = { askedAt: 0, answered: false };
    licenceWaits.set(player, wait);
  }
  return wait;
}

export function setShakaLicenceAskedAt(
  wait: ShakaLicenceWait | undefined,
  askedAt: number,
): void {
  if (!wait || wait.answered) return;
  wait.askedAt = askedAt;
  wait.changed?.();
}

/** Shaka's BAD_HTTP_STATUS, and HTTP_ERROR (the fetch itself failed). */
const SHAKA_BAD_HTTP_STATUS = 1001;
const SHAKA_HTTP_ERROR = 1002;

/**
 * Whom to tell when a request fails, by Shaka's own request object: the
 * source it was made for, also after the player went on to another one.
 */
const failureReports = new WeakMap<
  object,
  (uris: readonly string[], status: number | null) => void
>();

/**
 * A "downloadfailed" listener: passes the failure on to the source the
 * request was made for. A preload tells of its own on its manager until a
 * player takes it over, and then on the player.
 */
export function reportDownloadFailure(event: ShakaEventLike): void {
  const { request, error } = event as {
    request?: ShakaNetworkRequestLike;
    error?: { code?: number; data?: readonly unknown[] } | null;
  };
  const report = request && failureReports.get(request);
  if (!report) return;
  if (error?.code === SHAKA_BAD_HTTP_STATUS) {
    const status = error.data?.[1];
    report(request.uris, typeof status === "number" ? status : null);
  } else if (error?.code === SHAKA_HTTP_ERROR) {
    report(request.uris, null);
  }
}

/** Shaka's RequestType.LICENSE, when the build does not export the enum. */
export const SHAKA_LICENSE_REQUEST = 2;

/**
 * A "retry" listener on Shaka's networking: a licence the server refused is
 * not asked for again, as the answer would be the same and the learner waits
 * for the error. Every 4xx is a refusal but 408, 425 and 429, which say to
 * try later. Not a warm-up's: its next try can be the opened lesson's own.
 */
function endOnLicenceRefusal(event: Event): void {
  const { error } = event as { error?: ShakaErrorLike };
  const [uri, status, , , type] = error?.data ?? [];
  if (
    error?.code === SHAKA_BAD_HTTP_STATUS &&
    type === SHAKA_LICENSE_REQUEST &&
    typeof status === "number" &&
    status >= 400 &&
    status < 500 &&
    ![408, 425, 429].includes(status) &&
    !WARM_FLAG.test(String(uri))
  ) {
    event.preventDefault();
  }
}

/** The mark of a warm-up's licence request (see `LicenceWarm`). */
export const WARM_FLAG = /([?&])warm=1(&|(?=$|#))/;

/** `uri` with `warm=1` in its query. */
export function withWarmFlag(uri: string): string {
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

export function createShakaNetworkingFilters(
  source: VideoSource,
  runtime: ShakaRuntimeLike,
): ShakaNetworkingFilters {
  const userRequestFilter = source.networking?.requestFilter;
  const userResponseFilter = source.networking?.responseFilter;
  const onRequestFailed = source.networking?.onRequestFailed;
  const requestTypes = runtime.net?.NetworkingEngine?.RequestType;
  const answerFromInlinedManifest = createInlinedManifestRequestRewrite(source);
  // Once per playlist: one that is read again and again (a live lesson's)
  // would otherwise be asked twice each time the server is slow.
  const playlistsAsked = new Set<string>();
  const askSilentPlaylistAgain =
    source.streaming?.silentPlaylistAskedAgain !== false;
  const filters: ShakaNetworkingFilters = {
    requestFilter: null,
    responseFilter: null,
  };

  if (
    userRequestFilter ||
    onRequestFailed ||
    answerFromInlinedManifest ||
    typeof requestTypes?.LICENSE === "number"
  ) {
    filters.requestFilter = async (
      type: number,
      request: ShakaNetworkRequestLike,
    ): Promise<void> => {
      const kind = mapRequestKind(type, requestTypes);
      if (kind === "license") {
        setShakaLicenceAskedAt(filters.licenceWait, Date.now());
        if (filters.licenceWait) {
          filters.licenceWait.firstAskedAt ??= performance.now();
        }
        if (
          request.retryParameters &&
          (request.attempt ?? 0) > 0 &&
          !source.networking?.licenseRetry
        ) {
          // Shaka keeps the address of the try before. A warm-up's failure
          // says nothing of a real request, which has a first try's time.
          request.retryParameters.connectionTimeout = request.uris.some((uri) =>
            WARM_FLAG.test(uri),
          )
            ? SHAKA_LICENSE_RETRY_DEFAULTS.connectionTimeout
            : SHAKA_LICENSE_LATER_TRY_TIMEOUT;
        }
        // Set again after this filter while the lesson is not opened.
        request.uris = request.uris.map(withoutWarmFlag);
      }
      // Served from memory: no token, cache query or refresh applies.
      if (kind === "manifest" && answerFromInlinedManifest?.(request)) return;
      if (kind === "manifest" && askSilentPlaylistAgain) {
        const playlist = manifestIdentity(request.uris[0] ?? "");
        if (playlist && !playlistsAsked.has(playlist)) {
          playlistsAsked.add(playlist);
          askAgainIfSilent(request, playlistsAsked);
        }
      }
      if (onRequestFailed) {
        failureReports.set(request, (uris, status) =>
          onRequestFailed({ type: kind, uris, status }),
        );
      }
      if (!userRequestFilter) return;
      const normalized = toVideoNetworkRequest(kind, request);
      await userRequestFilter(normalized);
      applyVideoNetworkRequest(normalized, request);
    };
  }

  filters.responseFilter = async (
    type: number,
    response: ShakaNetworkResponseLike,
  ): Promise<void> => {
    const kind = mapRequestKind(type, requestTypes);
    if (kind === "license" && filters.licenceWait) {
      setShakaLicenceAskedAt(filters.licenceWait, 0);
      filters.licenceWait.answered = true;
      if (filters.licenceWait.firstAskedAt !== undefined) {
        filters.licenceWait.tookMs ??=
          performance.now() - filters.licenceWait.firstAskedAt;
      }
      // Told of every key that comes, also one after the first.
      filters.licenceWait.changed?.();
    }
    if (userResponseFilter) {
      const normalized = toVideoNetworkResponse(kind, response);
      await userResponseFilter(normalized);
      applyVideoNetworkResponse(normalized, response);
    }
    // Safari 27 shows no picture for segments with two frames at one
    // presentation time (see fmp4-composition-repair.ts). The data is
    // repaired as it comes, before Shaka decrypts and appends it.
    if (kind === "segment" && response.data) {
      repairDuplicateCompositionTimes(response.data);
    }
  };

  return filters;
}

/**
 * With an inlined manifest (HLS master playlist or DASH MPD), returns a
 * rewrite that points the request for `source.src` at a `data:` URI holding
 * it, with its URIs made absolute. Returns null when there is nothing usable
 * to inline; playback then fetches the manifest as before.
 */
export function createInlinedManifestRequestRewrite(
  source: VideoSource,
): ((request: ShakaNetworkRequestLike) => boolean) | null {
  const inlined = source.inlinedManifest;
  const isHls = isInlinableHlsPlaylist(inlined);
  if (!inlined || (!isHls && !isInlinableDashManifest(inlined))) return null;
  const masterIdentity = manifestIdentity(source.src);
  if (!masterIdentity) return null;

  let dataUri: string | null = null;
  return (request) => {
    const uri = request.uris[0];
    if (!uri || manifestIdentity(uri) !== masterIdentity) return false;
    try {
      dataUri ??= isHls
        ? createHlsPlaylistDataUri(
            resolveInlinedMasterManifest(inlined, source.src),
          )
        : createDashManifestDataUri(
            resolveInlinedDashManifest(inlined, source.src),
          );
    } catch {
      return false;
    }
    request.uris = [dataUri];
    return true;
  };
}

export function registerShakaNetworkingFilters(
  player: ShakaPlayerLike,
  filters: ShakaNetworkingFilters,
): void {
  const networkingEngine = player.getNetworkingEngine();
  if (!networkingEngine) {
    return;
  }
  filters.licenceWait = shakaLicenceWait(player);
  // Stays, and is taken off first, as the listener below.
  networkingEngine.removeEventListener?.("retry", endOnLicenceRefusal);
  networkingEngine.addEventListener?.("retry", endOnLicenceRefusal);
  if (filters.requestFilter) {
    networkingEngine.registerRequestFilter(filters.requestFilter);
    // Stays on the player like the filters of a source it left; Shaka would
    // call a listener added twice twice.
    player.removeEventListener("downloadfailed", reportDownloadFailure);
    player.addEventListener("downloadfailed", reportDownloadFailure);
  }
  // Every player now has a response filter (segment repair), so an engine
  // without response filters must not stop the request filter or the load.
  if (
    filters.responseFilter &&
    typeof networkingEngine.registerResponseFilter === "function"
  ) {
    networkingEngine.registerResponseFilter(filters.responseFilter);
  }
}

export function unregisterShakaNetworkingFilters(
  player: ShakaPlayerLike | null | undefined,
  filters: ShakaNetworkingFilters,
): void {
  const networkingEngine = player?.getNetworkingEngine();
  if (!networkingEngine) {
    return;
  }
  if (filters.requestFilter) {
    networkingEngine.unregisterRequestFilter(filters.requestFilter);
  }
  if (
    filters.responseFilter &&
    typeof networkingEngine.unregisterResponseFilter === "function"
  ) {
    networkingEngine.unregisterResponseFilter(filters.responseFilter);
  }
}

export function resolveShakaLoadMimeType(
  source: VideoSource,
  options: import("../../core/types").VideoLoadOptions = {},
): string | undefined {
  const manifestMimeTypes: Partial<
    Record<import("../../core/types").VideoSourceKind, string>
  > = {
    dash: "application/dash+xml",
    hls: "application/x-mpegurl",
  };
  return (
    options.mimeType ??
    source.type ??
    (source.kind ? manifestMimeTypes[source.kind] : undefined)
  );
}

export async function addExternalTextTrack(
  player: ShakaPlayerLike,
  track: ExternalTextTrack,
): Promise<void> {
  if (!player.addTextTrackAsync) {
    throw new Error("This Shaka runtime cannot add external text tracks.");
  }

  await player.addTextTrackAsync(
    track.src,
    track.language,
    track.kind ?? "subtitles",
    track.mimeType,
    track.codec,
    track.label,
    track.forced,
  );
}
