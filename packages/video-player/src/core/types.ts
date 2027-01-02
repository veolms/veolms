export type MaybePromise<Value> = Value | Promise<Value>;

export type VideoSourceKind = "auto" | "dash" | "hls" | "file";

export type VideoRequestKind =
  | "manifest"
  | "segment"
  | "license"
  /** An HLS AES-128 key (`#EXT-X-KEY`, such as `key.bin`). */
  | "key"
  | "text"
  | "thumbnail"
  | "other";

export type VideoEngineName = "native" | "shaka" | (string & {});

export type EngineLifecycleState =
  | "idle"
  | "attached"
  | "loading"
  | "ready"
  | "unloading"
  | "error"
  | "destroyed";

export type VideoEngineErrorCategory =
  | "NETWORK"
  | "TEXT"
  | "MEDIA"
  | "MANIFEST"
  | "STREAMING"
  | "DRM"
  | "PLAYER"
  | "UNSUPPORTED"
  | "SOURCE"
  | "ABORTED"
  | "UNKNOWN";

export interface TimeRange {
  start: number;
  end: number;
}

export interface VideoMetadata {
  title?: string;
  poster?: string;
  duration?: number;
  [key: string]: unknown;
}

export interface VideoQuality {
  id: string;
  label: string;
  active: boolean;
  /**
   * Held back in this lesson because the browser failed to play it here.
   * Picking it lifts that and tries it again.
   */
  limited?: boolean;
  bandwidth?: number;
  width?: number;
  height?: number;
  frameRate?: number;
  videoCodec?: string;
  audioCodec?: string;
  hdr?: string;
}

export interface VideoAudioTrack {
  id: string;
  label: string;
  language: string;
  active: boolean;
  roles: readonly string[];
  channelsCount?: number;
  codec?: string;
  bandwidth?: number;
  spatialAudio?: boolean;
}

export interface VideoTextTrack {
  id: string;
  label: string;
  language: string;
  active: boolean;
  kind?: string;
  roles: readonly string[];
  forced?: boolean;
}

export interface ExternalTextTrack {
  src: string;
  language: string;
  label?: string;
  kind?: "subtitles" | "captions";
  mimeType?: string;
  codec?: string;
  forced?: boolean;
}

export interface VideoNetworkRequest {
  type: VideoRequestKind;
  uris: string[];
  method: string;
  headers: Record<string, string>;
  body: ArrayBuffer | ArrayBufferView | null;
  allowCrossSiteCredentials: boolean;
}

export interface VideoNetworkResponse {
  type: VideoRequestKind;
  uri: string;
  originalUri?: string;
  headers: Record<string, string>;
  data: ArrayBuffer;
  status?: number;
}

export type VideoRequestFilter = (
  request: VideoNetworkRequest,
) => MaybePromise<void>;

export type VideoResponseFilter = (
  response: VideoNetworkResponse,
) => MaybePromise<void>;

/** A request that went out (past `requestFilter`) and brought no file. */
export interface VideoNetworkFailure {
  type: VideoRequestKind;
  /** The addresses it went out with, as `requestFilter` left them. */
  uris: readonly string[];
  /**
   * The HTTP status it was refused with. Null when the browser gave none: the
   * line dropped, or an answer without CORS headers, which look the same.
   */
  status: number | null;
}

export interface RetryParameters {
  maxAttempts?: number;
  baseDelayMs?: number;
  backoffFactor?: number;
  fuzzFactor?: number;
  timeoutMs?: number;
  stallTimeoutMs?: number;
  connectionTimeoutMs?: number;
}

export interface VideoNetworkingConfiguration {
  requestFilter?: VideoRequestFilter;
  responseFilter?: VideoResponseFilter;
  /**
   * Told of each try that failed, before it is asked for again. Not told of
   * one given up by the player itself (a timeout, a seek).
   */
  onRequestFailed?: (failure: VideoNetworkFailure) => void;
  manifestRetry?: RetryParameters;
  segmentRetry?: RetryParameters;
  licenseRetry?: RetryParameters;
}

export interface DrmSystemConfiguration {
  licenseUrl: string;
  headers?: Record<string, string>;
  audioRobustness?: readonly string[];
  videoRobustness?: readonly string[];
}

export interface FairPlayDrmConfiguration extends DrmSystemConfiguration {
  certificateUrl?: string;
  certificate?: Uint8Array;
  getContentId?: (skdUri: string) => string;
  transformInitData?: (
    initData: Uint8Array,
    initDataType: string,
    serverCertificate?: Uint8Array,
  ) => Uint8Array;
}

export interface DrmConfiguration {
  widevine?: DrmSystemConfiguration;
  playready?: DrmSystemConfiguration;
  fairplay?: FairPlayDrmConfiguration;
  preferredSystems?: readonly ("widevine" | "playready" | "fairplay")[];
  clearKeys?: Record<string, string>;
}

export interface AbrRestrictions {
  minBandwidth?: number;
  maxBandwidth?: number;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  minFrameRate?: number;
  maxFrameRate?: number;
}

export interface VideoStreamingConfiguration {
  bufferingGoal?: number;
  rebufferingGoal?: number;
  bufferBehind?: number;
  lowLatencyMode?: boolean;
  preferNativeHls?: boolean;
  useNativeHlsForFairPlay?: boolean;
  /** How many segments past the one being appended are fetched at once. */
  segmentPrefetchLimit?: number;
  /**
   * Look for closed captions embedded in an HLS video (CEA-608/708) when
   * its playlist does not say whether it has any. Off unless asked for:
   * Shaka downloads the whole first segment for it while parsing, before
   * anything can play, and a preload then prefetches the second one, so
   * the first frame waited for both. Captions here come as subtitle tracks.
   */
  detectEmbeddedCaptions?: boolean;
  abrEnabled?: boolean;
  /**
   * A quality the viewer chose, by picture height: playback (and a preload
   * of the source) starts at the highest variant not above it, or the
   * lowest one when every variant is taller, and stays there (ABR off)
   * until auto quality is enabled. Like `startTime` it only says where a
   * load starts: a source differing in it alone is not loaded again.
   */
  preferredVideoHeight?: number;
  /**
   * A picture height to start at while ABR stays on, such as the rendition
   * already kept on the device: the first variant is the highest not above
   * it, and from the first frame ABR chooses freely (it starts from at
   * least that variant's bandwidth, so it does not step down before it has
   * measured anything). Ignored when `preferredVideoHeight` is set. Like
   * `startTime`, a source differing in it alone is not loaded again.
   */
  startVideoHeight?: number;
  /**
   * A picture height the device already keeps the source at (its segments
   * on disk): playback starts at the highest variant not above it and holds
   * there, with ABR off, for as long as the video segments come from the
   * device. The first video segment that comes from the network releases
   * the hold: ABR chooses freely from then on, starting from at least that
   * variant's bandwidth. Ignored when `preferredVideoHeight` is set; takes
   * the place of `startVideoHeight`. Like `startTime`, a source differing
   * in it alone is not loaded again.
   */
  holdVideoHeight?: number;
  abrRestrictions?: AbrRestrictions;
  /**
   * After a quality was picked by hand, automatic quality chooses among all
   * of them again, and replaces a lower picture already buffered when the
   * connection carries a better one with another codec string (one Shaka
   * kept from it before). On unless `false`: the switch to turn
   * this off should it misbehave (Shaka then keeps automatic quality to the
   * picked height wherever each height has its own codec string, as AV1).
   */
  autoKeepsAllQualities?: boolean;
  /**
   * When automatic quality steps down because the device cannot keep up, the
   * taller picture already buffered is cut a few seconds ahead at every
   * speed (not only above normal speed), so the lower one shows within
   * seconds; no strain is read before a lesson's first frames; and the
   * lowered limit goes up one step after two clean minutes, and is kept for
   * the browser session. On unless `false`: the switch to turn all of it off
   * should it misbehave. Needs `autoKeepsAllQualities`.
   */
  stepDownReachesScreen?: boolean;
  /** Whether Shaka disables video variants when dropped frame ratio exceeds threshold. */
  abrDroppedFrames?: boolean;
  /**
   * Bits per second assumed before the first segment is measured. Left out,
   * the Shaka engine starts from what it measured on the previous video.
   */
  abrDefaultBandwidthEstimate?: number;
  /** Seconds between ABR evaluations. */
  abrSwitchInterval?: number;
  abrBandwidthUpgradeTarget?: number;
  abrBandwidthDowngradeTarget?: number;
  transmuxWorkerUrl?: string;
  /**
   * Video codecs to play, best first, as the start of a `codecs` value
   * ("av01", "avc1"): the first one the manifest has is the only one kept.
   * Left out, the device decides (codec-choice.ts).
   */
  videoCodecs?: readonly string[];
  /** Sound codecs, best first ("opus", "mp4a"). Left out: Opus, then AAC. */
  audioCodecs?: readonly string[];
  /**
   * Show the loader over a video that should be playing and stands still
   * (`VideoEngineSnapshot.frozen`). On unless set to false.
   */
  loaderOnFreeze?: boolean;
  /**
   * The loader stays until a picture of the video is drawn and moves
   * (`VideoEngineSnapshot.awaitingPicture` and `frozen`), and `playing`
   * waits for the video to play. On unless `false`: the switch to turn all
   * of it off should it misbehave.
   */
  loaderUntilPicture?: boolean;
  /**
   * A playlist request that got no answer for 2 s is sent once more beside
   * the first (silent-playlist.ts). On unless `false`: the switch to turn it
   * off should it misbehave.
   */
  silentPlaylistAskedAgain?: boolean;

  /**
   * A lesson prepared before it is opened is kept: the next lesson's is not
   * given up for one the pointer rests on, and a mouse press on a lesson has
   * its first pieces fetched (the web app's part).
   * On unless `false`: the switch to turn all of it off should it misbehave.
   */
  preparedLessonKept?: boolean;

  /**
   * Whether the last picture stays on screen while the same lesson is
   * loaded again as a repair (see reload-still.ts). On unless false.
   */
  keepPictureOnReload?: boolean;

  /**
   * Whether a lesson slow to show its first picture shows a still from its
   * storyboard until then (see startStill.ts). On unless false.
   */
  stillBeforePicture?: boolean;
}

export interface VideoSource {
  id?: string;
  src: string;
  type?: string;
  kind?: VideoSourceKind;
  startTime?: number;
  metadata?: VideoMetadata;
  drm?: DrmConfiguration;
  networking?: VideoNetworkingConfiguration;
  streaming?: VideoStreamingConfiguration;
  textTracks?: readonly ExternalTextTrack[];
  /**
   * The text of the HLS master playlist at `src`, when the caller already
   * has it. The Shaka engine answers the request for `src` from it instead
   * of the network; relative URIs in it are resolved against `src`.
   */
  inlinedManifest?: string;
}

export interface VideoLoadOptions {
  startTime?: number;
  mimeType?: string;
}

export interface VideoEngineCapabilities {
  browserSupported: boolean;
  adaptiveStreaming: boolean;
  drm: boolean;
  nativeHls: boolean;
  pictureInPicture: boolean;
}
