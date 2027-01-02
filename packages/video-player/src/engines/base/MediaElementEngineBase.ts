import {
  VideoEngineError,
  isKeyFailure,
  isSoundOutputCard,
  normalizeUnknownError,
} from "../../core/errors";
import type { VideoEngineEventMap } from "../../core/events";
import { PlaybackFreezeDetector } from "../../core/playbackStall";
import {
  PlaybackStrainDetector,
  STRAIN_LAYOUT_GRACE_MS,
} from "../../core/playbackStrain";
import {
  cloneVideoEngineSnapshot,
  createInitialVideoEngineSnapshot,
} from "../../core/snapshot";
import type { VideoEngineSnapshot } from "../../core/snapshot";
import { TypedEventEmitter } from "../../core/typed-emitter";
import type { VideoEngine } from "../../core/VideoEngine";
import type {
  TimeRange,
  VideoAudioTrack,
  VideoEngineCapabilities,
  VideoEngineName,
  VideoLoadOptions,
  VideoQuality,
  VideoSource,
  VideoTextTrack,
} from "../../core/types";

function readTimeRanges(ranges: TimeRanges | undefined): TimeRange[] {
  if (!ranges) {
    return [];
  }

  const result: TimeRange[] = [];
  for (let index = 0; index < ranges.length; index += 1) {
    result.push({ start: ranges.start(index), end: ranges.end(index) });
  }
  return result;
}

function sameRanges(
  left: readonly TimeRange[],
  right: readonly TimeRange[],
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (range, index) =>
        range.start === right[index]?.start && range.end === right[index]?.end,
    )
  );
}

function finiteOrZero(value: number): number {
  return Number.isFinite(value) && value >= 0 ? value : 0;
}

/** A speed a learner can have chosen: finite and above 0. */
function isLearnerPlaybackRate(rate: number): boolean {
  return Number.isFinite(rate) && rate > 0;
}

/**
 * The element's playback rate as the learner's speed. Shaka holds playback
 * during a stall by setting the rate to 0 and puts it back afterwards; read
 * as the learner's speed, that 0 was saved as their rate and the next lesson
 * (or the mini player) was started with it, which `setPlaybackRate` refuses,
 * so the video never began. While it is 0, `fallback` (the last real speed)
 * stands.
 */
function learnerPlaybackRate(
  media: HTMLMediaElement | null | undefined,
  fallback: number,
): number {
  const rate = media?.playbackRate;
  return rate !== undefined && isLearnerPlaybackRate(rate) ? rate : fallback;
}

function isExpectedPlayInterruption(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "NotAllowedError" || error.name === "AbortError")
  );
}

function mediaErrorToVideoEngineError(
  mediaError: MediaError | null,
): VideoEngineError {
  const code = mediaError?.code ?? 0;
  const message =
    mediaError?.message || "The browser could not play this media.";

  if (code === 1) {
    return new VideoEngineError({
      category: "ABORTED",
      code: "MEDIA_ERR_ABORTED",
      message,
      fatal: false,
      recoverable: true,
      cause: mediaError,
    });
  }

  if (code === 2) {
    return new VideoEngineError({
      category: "NETWORK",
      code: "MEDIA_ERR_NETWORK",
      message,
      fatal: false,
      recoverable: true,
      cause: mediaError,
    });
  }

  if (code === 3) {
    return new VideoEngineError({
      category: "MEDIA",
      code: "MEDIA_ERR_DECODE",
      message,
      cause: mediaError,
    });
  }

  if (code === 4) {
    return new VideoEngineError({
      category: "UNSUPPORTED",
      code: "MEDIA_ERR_SRC_NOT_SUPPORTED",
      message,
      cause: mediaError,
    });
  }

  return new VideoEngineError({
    category: "MEDIA",
    code: "MEDIA_ERR_UNKNOWN",
    message,
    cause: mediaError,
  });
}

/**
 * How long a load may go on before it is reported as failed. A load that
 * never finished (a request that hung, a step that never came back) left
 * the player on its spinner for good, with no error and nothing to retry:
 * only a reload of the page got it going. It fails instead, and the error
 * screen offers to try again. A load that does finish after this still
 * plays (`finishLoading` clears the error).
 */
const LOAD_TIMEOUT_MS = 45_000;
/**
 * How far the playhead must move on, while playing, for a "buffering"
 * report to be taken back (see the `timeupdate` listener).
 */
const PLAYHEAD_MOVED_SECONDS = 0.5;
/**
 * A step this small is where a seek landed, not a video playing: only
 * more counts as the playhead moving on.
 */
const PLAYHEAD_STEP_SECONDS = 0.1;
/**
 * A playhead moving this long with no frame reported ends the wait for the
 * picture, so the loader cannot stay for good where frames should come and
 * do not. Shorter, and a clock that starts before the first frame (a slow
 * decoder) left the picture black without a loader.
 */
const PICTURE_WAIT_MOVING_MS = 6_000;
/** This close to the end a standing playhead is the video ending. */
const FREEZE_END_SECONDS = 0.5;
/** HTMLMediaElement.HAVE_CURRENT_DATA: the frame at the playhead is there. */
const HAVE_CURRENT_DATA = 2;
/** How often a playing video is looked at for `playbackstrain`. */
const STRAIN_SAMPLE_MS = 250;

/** Seconds downloaded ahead of the playhead in `media`. */
function bufferedAheadOf(media: HTMLMediaElement): number {
  const now = media.currentTime;
  const ranges = media.buffered;
  for (let index = 0; index < ranges.length; index += 1) {
    if (ranges.start(index) <= now + 0.05 && ranges.end(index) >= now) {
      return ranges.end(index) - now;
    }
  }
  return 0;
}

export abstract class MediaElementEngineBase implements VideoEngine {
  abstract readonly name: VideoEngineName;

  readonly #events = new TypedEventEmitter<VideoEngineEventMap>();
  readonly #mediaListeners = new Map<string, EventListener>();
  readonly #strain = new PlaybackStrainDetector();
  #strainTimer: ReturnType<typeof setInterval> | null = null;
  readonly #freeze = new PlaybackFreezeDetector();
  /** Takes back the frame callback `awaitPicture` asked for, if any. */
  #canPlayAt: number | null = null;
  #firstPictureAt: number | null = null;
  #cancelPictureWait: (() => void) | null = null;
  /** Where and when the playhead began the run it is on; null while it stands. */
  #run: { from: number; at: number } | null = null;
  /** The picture's size and parent at the last sample (see `watchStrain`). */
  #strainLayout: string | null = null;
  #strainParent: ParentNode | null = null;
  #media: HTMLMediaElement | null = null;
  #snapshot = createInitialVideoEngineSnapshot();
  #operationGeneration = 0;
  /** The newest attach: an older one that ends late leaves the element to it. */
  #attachOperation = 0;
  #loadTimeout: ReturnType<typeof setTimeout> | null = null;
  #desiredPlaybackRate = 1;
  #hasDesiredPlaybackRate = false;
  #suppressMediaRateSync = false;
  #internalRatePreservation = 0;

  async attach(media: HTMLMediaElement): Promise<void> {
    this.assertNotDestroyed();
    if (this.#media === media) {
      return;
    }

    if (this.#media) {
      await this.detach();
    }

    const generation = this.beginOperation();
    this.#attachOperation = generation;
    this.#media = media;
    if (
      !this.#hasDesiredPlaybackRate &&
      isLearnerPlaybackRate(media.playbackRate) &&
      media.playbackRate !== 1
    ) {
      this.#desiredPlaybackRate = media.playbackRate;
    }
    this.applyDesiredPlaybackRate(media);
    this.bindMediaEvents(media);
    this.syncMediaState();
    this.updateSnapshot({ lifecycle: "attached", error: null });

    try {
      await this.onAttached(media);
      if (!this.isCurrentOperation(generation)) {
        if (this.#snapshot.lifecycle === "destroyed") {
          await this.onDestroying(null);
        } else if (this.#attachOperation === generation) {
          await this.onDetaching(media);
        }
        throw new VideoEngineError({
          category: "ABORTED",
          code: "ATTACH_SUPERSEDED",
          message:
            "Media attachment was superseded by a newer lifecycle operation.",
          fatal: false,
          recoverable: true,
        });
      }
    } catch (error) {
      const normalized = normalizeUnknownError(error, {
        category: "PLAYER",
        code: "ATTACH_FAILED",
      });
      if (this.isCurrentOperation(generation)) {
        // Kept, the element made the next attach of it do nothing.
        this.unbindMediaEvents(media);
        this.#media = null;
        this.emitError(normalized);
      }
      throw normalized;
    }
  }

  async detach(): Promise<void> {
    this.assertNotDestroyed();
    const media = this.#media;
    if (!media) {
      return;
    }

    this.invalidateOperations();
    try {
      await this.onDetaching(media);
    } finally {
      // Destroyed meanwhile: all of this is done, and it stays destroyed.
      if (this.#snapshot.lifecycle !== "destroyed") {
        this.unbindMediaEvents(media);
        this.#media = null;
        this.#desiredPlaybackRate = 1;
        this.#hasDesiredPlaybackRate = false;
        this.#snapshot = {
          ...createInitialVideoEngineSnapshot(),
          lifecycle: "idle",
        };
        this.emitSnapshot();
      }
    }
  }

  abstract load(source: VideoSource, options?: VideoLoadOptions): Promise<void>;

  abstract unload(): Promise<void>;

  async destroy(): Promise<void> {
    if (this.#snapshot.lifecycle === "destroyed") {
      return;
    }

    this.invalidateOperations();
    const media = this.#media;
    let destroyError: unknown;

    try {
      await this.onDestroying(media);
    } catch (error) {
      destroyError = error;
    } finally {
      if (media) {
        this.unbindMediaEvents(media);
      }
      this.#media = null;
      this.#desiredPlaybackRate = 1;
      this.#hasDesiredPlaybackRate = false;
      this.#snapshot = {
        ...createInitialVideoEngineSnapshot(),
        lifecycle: "destroyed",
      };
      this.emitSnapshot();
      this.#events.clear();
    }

    if (destroyError !== undefined) {
      throw normalizeUnknownError(destroyError, {
        category: "PLAYER",
        code: "DESTROY_FAILED",
      });
    }
  }

  async play(): Promise<void> {
    const media = this.requireMedia();
    const generation = this.#operationGeneration;
    try {
      await media.play();
    } catch (error) {
      const normalized = normalizeUnknownError(error, {
        category: "MEDIA",
        code: "PLAY_FAILED",
        fatal: false,
        recoverable: true,
      });
      // Autoplay policy rejection and a source-switch AbortError are expected
      // control-flow states, not broken media. Keep the player paused without
      // replacing usable video with the blocking error overlay.
      if (!isExpectedPlayInterruption(error)) {
        this.emitError(normalized, false);
      } else if (
        (error as DOMException).name === "NotAllowedError" &&
        this.isCurrentOperation(generation)
      ) {
        this.updateSnapshot({ playBlocked: true });
      }
      throw normalized;
    }
  }

  pause(): void {
    this.requireMedia().pause();
    if (this.#snapshot.playBlocked) this.updateSnapshot({ playBlocked: false });
  }

  seek(time: number): void {
    const media = this.requireMedia();
    if (!Number.isFinite(time)) {
      throw new VideoEngineError({
        category: "SOURCE",
        code: "INVALID_SEEK_TIME",
        message: "Seek time must be a finite number.",
      });
    }

    const duration = finiteOrZero(media.duration);
    media.currentTime = this.seekTarget(
      media,
      Math.max(0, duration > 0 ? Math.min(time, duration) : time),
    );
    this.updateSnapshot({ currentTime: finiteOrZero(media.currentTime) });
    this.#events.emit("timeupdate", {
      currentTime: this.#snapshot.currentTime,
      duration: this.#snapshot.duration,
    });
  }

  setVolume(volume: number): void {
    const media = this.requireMedia();
    if (!Number.isFinite(volume)) {
      throw new VideoEngineError({
        category: "PLAYER",
        code: "INVALID_VOLUME",
        message: "Volume must be a finite number.",
      });
    }
    media.volume = Math.max(0, Math.min(1, volume));
    this.syncVolume();
  }

  setMuted(muted: boolean): void {
    const media = this.requireMedia();
    media.muted = muted;
    this.syncVolume();
  }

  setPlaybackRate(rate: number): void {
    const media = this.requireMedia();
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new VideoEngineError({
        category: "PLAYER",
        code: "INVALID_PLAYBACK_RATE",
        message: "Playback rate must be a positive finite number.",
      });
    }
    this.#desiredPlaybackRate = rate;
    this.#hasDesiredPlaybackRate = true;
    this.applyDesiredPlaybackRate(media, { force: true });
    this.updateSnapshot({ playbackRate: rate });
    this.#events.emit("ratechange", { playbackRate: rate });
    this.#strain.reset(performance.now());
  }

  getCapabilities(): VideoEngineCapabilities {
    const media = this.#media;
    const nativeHls =
      media?.canPlayType("application/vnd.apple.mpegurl") !== "" ||
      media?.canPlayType("application/x-mpegurl") !== "";

    return {
      browserSupported: typeof HTMLMediaElement !== "undefined",
      adaptiveStreaming: Boolean(nativeHls),
      drm:
        typeof navigator !== "undefined" &&
        "requestMediaKeySystemAccess" in navigator,
      nativeHls: Boolean(nativeHls),
      pictureInPicture:
        typeof document !== "undefined" &&
        "pictureInPictureEnabled" in document &&
        Boolean(document.pictureInPictureEnabled),
    };
  }

  getSnapshot(): VideoEngineSnapshot {
    return cloneVideoEngineSnapshot(this.#snapshot);
  }

  getQualities(): readonly VideoQuality[] {
    return this.#snapshot.qualities.map((quality) => ({ ...quality }));
  }

  selectQuality(id: string): void {
    if (id === "auto") {
      this.enableAutoQuality();
      return;
    }

    throw new VideoEngineError({
      category: "UNSUPPORTED",
      code: "QUALITY_SELECTION_UNSUPPORTED",
      message: `${this.name} does not support manual quality selection.`,
    });
  }

  enableAutoQuality(): void {
    this.updateSnapshot({ autoQuality: true, selectedQualityId: null });
    this.#events.emit("qualitychange", { quality: null, auto: true });
  }

  getAudioTracks(): readonly VideoAudioTrack[] {
    return this.#snapshot.audioTracks.map((track) => ({
      ...track,
      roles: [...track.roles],
    }));
  }

  selectAudioTrack(_id: string): void {
    throw new VideoEngineError({
      category: "UNSUPPORTED",
      code: "AUDIO_TRACK_SELECTION_UNSUPPORTED",
      message: `${this.name} does not support audio track selection.`,
    });
  }

  getTextTracks(): readonly VideoTextTrack[] {
    return this.#snapshot.textTracks.map((track) => ({
      ...track,
      roles: [...track.roles],
    }));
  }

  selectTextTrack(id: string | null): void {
    const media = this.requireMedia();
    const tracks = Array.from(media.textTracks ?? []);
    let selected: VideoTextTrack | null = null;

    for (const [index, track] of tracks.entries()) {
      const normalized = this.normalizeNativeTextTrack(track, index);
      const active = id !== null && normalized.id === id;
      track.mode = active ? "showing" : "disabled";
      if (active) {
        selected = { ...normalized, active: true };
      }
    }

    if (id !== null && !selected) {
      throw new VideoEngineError({
        category: "TEXT",
        code: "TEXT_TRACK_NOT_FOUND",
        message: `Text track '${id}' is not available.`,
      });
    }

    this.refreshNativeTextTracks();
    this.#events.emit("texttrackchange", { track: selected });
  }

  on<Type extends keyof VideoEngineEventMap>(
    type: Type,
    listener: (event: VideoEngineEventMap[Type]) => void,
  ): () => void {
    return this.#events.on(type, listener);
  }

  protected get mediaElement(): HTMLMediaElement | null {
    return this.#media;
  }

  protected get desiredPlaybackRate(): number {
    return this.#desiredPlaybackRate;
  }

  /**
   * Marks an internal engine transition (reload, player rebuild, codec switch,
   * standby swap) so transient browser resets of `media.playbackRate` are
   * suppressed and overwritten with `desiredPlaybackRate` when finished.
   */
  protected beginPreservingPlaybackRate(): () => void {
    this.#internalRatePreservation += 1;
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.#internalRatePreservation = Math.max(
        0,
        this.#internalRatePreservation - 1,
      );
      this.applyDesiredPlaybackRate(this.#media);
    };
  }

  /**
   * Applies the engine's authoritative playback rate to `media` without
   * triggering external-rate-change handling, leaving an active buffering hold
   * (`playbackRate === 0` while `bufferingHold` is true) undisturbed unless forced.
   */
  protected applyDesiredPlaybackRate(
    media: HTMLMediaElement | null = this.#media,
    options: { force?: boolean } = {},
  ): void {
    if (!media || !isLearnerPlaybackRate(this.#desiredPlaybackRate)) return;
    const target = this.#desiredPlaybackRate;
    const holdZero =
      !options.force &&
      this.#snapshot.bufferingHold &&
      media.playbackRate === 0;
    this.#suppressMediaRateSync = true;
    try {
      if (media.defaultPlaybackRate !== target) {
        media.defaultPlaybackRate = target;
      }
      if (!holdZero && media.playbackRate !== target) {
        media.playbackRate = target;
      }
    } finally {
      this.#suppressMediaRateSync = false;
    }
  }

  /**
   * Moves the engine to another media element that is already playing-ready
   * (a prepared standby), keeping the lifecycle and the current operation:
   * listeners move over and the state is read from the new element.
   */
  protected replaceMediaElement(
    media: HTMLMediaElement,
    standby: HTMLMediaElement | null,
  ): void {
    const previous = this.#media;
    if (previous === media) return;
    if (previous) this.unbindMediaEvents(previous);
    this.#media = media;
    this.applyDesiredPlaybackRate(media, { force: true });
    this.bindMediaEvents(media);
    this.syncMediaState();
    // Prepared out of sight, it shows the frame it has the moment it is
    // swapped in, and may not draw another for a while (a still slide).
    if (media.readyState >= HAVE_CURRENT_DATA) this.pictureDrawn();
    else if (this.#snapshot.awaitingPicture) this.awaitPicture();
    // Playing already: no `playing` comes to start the watch.
    if (!media.paused) this.watchStrain();
    this.#events.emit("mediachange", { media, standby });
  }

  protected requireMedia(): HTMLMediaElement {
    this.assertNotDestroyed();
    if (!this.#media) {
      throw new VideoEngineError({
        category: "PLAYER",
        code: "MEDIA_NOT_ATTACHED",
        message: "Attach a media element before using the video engine.",
      });
    }
    return this.#media;
  }

  protected assertNotDestroyed(): void {
    if (this.#snapshot.lifecycle === "destroyed") {
      throw new VideoEngineError({
        category: "PLAYER",
        code: "ENGINE_DESTROYED",
        message: "This video engine has already been destroyed.",
      });
    }
  }

  protected beginOperation(): number {
    this.assertNotDestroyed();
    this.#operationGeneration += 1;
    return this.#operationGeneration;
  }

  protected invalidateOperations(): void {
    this.#operationGeneration += 1;
  }

  protected isCurrentOperation(generation: number): boolean {
    return (
      generation === this.#operationGeneration &&
      this.#snapshot.lifecycle !== "destroyed"
    );
  }

  protected updateSnapshot(
    update: Partial<VideoEngineSnapshot>,
    emit = true,
  ): void {
    this.#snapshot = { ...this.#snapshot, ...update };
    if (emit) {
      this.emitSnapshot();
    }
  }

  protected emit<Type extends keyof VideoEngineEventMap>(
    type: Type,
    event: VideoEngineEventMap[Type],
  ): void {
    this.#events.emit(type, event);
  }

  protected emitError(error: VideoEngineError, setErrorState = true): void {
    this.updateSnapshot({
      error,
      lifecycle: setErrorState ? "error" : this.#snapshot.lifecycle,
    });
    this.#events.emit("error", { error });
  }

  /**
   * Looks at the playing video a few times a second for stops the device,
   * not the connection, is behind (see `PlaybackStrainDetector`), and says
   * so with `playbackstrain`. Runs only while the video plays.
   */
  private watchStrain(): void {
    if (this.#strainTimer !== null) return;
    this.#strain.reset(performance.now());
    this.#freeze.reset(performance.now());
    this.#strainTimer = setInterval(() => {
      const media = this.#media;
      if (!media) {
        this.stopWatchingStrain();
        return;
      }
      // Full screen, the mini window or a turned phone change the picture's
      // size or its place in the page; the video stops for a moment then,
      // and that must not be taken for a device that cannot keep up.
      const layout = `${media.clientWidth}x${media.clientHeight}`;
      if (
        this.#strainLayout !== null &&
        (layout !== this.#strainLayout ||
          media.parentNode !== this.#strainParent)
      ) {
        this.#strain.reset(performance.now(), STRAIN_LAYOUT_GRACE_MS);
        this.#freeze.reset(performance.now(), STRAIN_LAYOUT_GRACE_MS);
      }
      this.#strainLayout = layout;
      this.#strainParent = media.parentNode;
      const playing = !media.paused && !media.ended && !media.seeking;
      const hidden = typeof document !== "undefined" && document.hidden;
      const frozen = this.#freeze.sample({
        now: performance.now(),
        currentTime: media.currentTime,
        wanted:
          playing &&
          !hidden &&
          // The `ended` event can come late: the end screen is next.
          !(media.duration - media.currentTime < FREEZE_END_SECONDS) &&
          this.#snapshot.lifecycle === "ready" &&
          this.#snapshot.source?.streaming?.loaderOnFreeze !== false &&
          this.loaderUntilPicture() &&
          // Sound only has no picture to stand still.
          Boolean((media as Partial<HTMLVideoElement>).videoWidth),
      });
      if (frozen !== this.#snapshot.frozen) this.updateSnapshot({ frozen });
      const report = this.#strain.sample({
        now: performance.now(),
        currentTime: media.currentTime,
        rate: this.#snapshot.playbackRate,
        playing,
        readyState: media.readyState,
        aheadSeconds: bufferedAheadOf(media),
        hidden,
      });
      if (report !== null && this.shouldEmitPlaybackStrain(report)) {
        this.#events.emit("playbackstrain", {
          playbackRate: this.#snapshot.playbackRate,
          ...report,
        });
      }
    }, STRAIN_SAMPLE_MS);
  }

  private stopWatchingStrain(): void {
    if (this.#strainTimer === null) return;
    clearInterval(this.#strainTimer);
    this.#strainTimer = null;
    this.#strainLayout = null;
    this.#strainParent = null;
    if (this.#snapshot.frozen) this.updateSnapshot({ frozen: false });
  }

  protected startLoading(source: VideoSource): void {
    // A new load gets the whole time again.
    if (this.#loadTimeout !== null) clearTimeout(this.#loadTimeout);
    this.#loadTimeout = null;
    this.applyDesiredPlaybackRate(this.#media);
    this.updateSnapshot({
      lifecycle: "loading",
      source,
      error: null,
      ended: false,
      playing: !this.loaderUntilPicture(source) && this.#snapshot.playing,
      playBlocked: false,
      buffering: false,
      bufferingHold: false,
      currentTime: 0,
      duration: 0,
      buffered: [],
      seekable: [],
      qualities: [],
      audioTracks: [],
      textTracks: [],
      selectedQualityId: null,
      selectedAudioTrackId: null,
      selectedTextTrackId: null,
    });
    this.#canPlayAt = null;
    this.#firstPictureAt = null;
    // Now, not before: it may report a change, which would still stand where
    // the lesson before stood.
    this.stopWatchingStrain();
    this.awaitPicture();
    this.#events.emit("loadstart", { source });
  }

  /** When the loaded video could play, and when its first frame was drawn. */
  protected startTimes(): {
    canPlayAt: number | null;
    firstPictureAt: number | null;
  } {
    return {
      canPlayAt: this.#canPlayAt,
      firstPictureAt: this.#firstPictureAt,
    };
  }

  /** Whether the loader waits for a picture (`streaming.loaderUntilPicture`). */
  private loaderUntilPicture(source = this.#snapshot.source): boolean {
    return source?.streaming?.loaderUntilPicture !== false;
  }

  /**
   * See `VideoEngineSnapshot.awaitingPicture`. One callback for one frame,
   * not one a frame: nothing runs while the video plays.
   */
  private awaitPicture(): void {
    this.#cancelPictureWait?.();
    this.#cancelPictureWait = null;
    this.#run = null;
    if (!this.loaderUntilPicture()) {
      this.pictureDrawn();
      return;
    }
    if (!this.#snapshot.awaitingPicture) {
      this.updateSnapshot({ awaitingPicture: true });
    }
    const video = this.#media as Partial<HTMLVideoElement> | null;
    if (typeof video?.requestVideoFrameCallback !== "function") return;
    const handle = video.requestVideoFrameCallback(() => {
      this.#cancelPictureWait = null;
      // Only a frame the browser reported: the other signs come later.
      this.#firstPictureAt ??= performance.now();
      this.pictureDrawn();
    });
    this.#cancelPictureWait = () => video.cancelVideoFrameCallback?.(handle);
  }

  /**
   * Whether a frame of `media` would be reported if one were drawn: not in
   * an old browser, for sound only, on a hidden page, in the video's own
   * small window or on another screen. There a moving playhead is all the
   * sign there is.
   */
  private reportsFrames(media: HTMLMediaElement): boolean {
    const video = media as Partial<HTMLVideoElement>;
    if (typeof video.requestVideoFrameCallback !== "function") return false;
    if (!video.videoWidth) return false;
    if (video.remote?.state === "connected") return false;
    if (typeof document === "undefined") return true;
    return !document.hidden && document.pictureInPictureElement !== media;
  }

  private pictureDrawn(): void {
    this.#cancelPictureWait?.();
    this.#cancelPictureWait = null;
    if (this.#snapshot.awaitingPicture) {
      this.updateSnapshot({ awaitingPicture: false });
    }
  }

  /** `kept`: the load is over, and an error that stays came meanwhile. */
  protected finishLoading(
    source: VideoSource,
    kept: VideoEngineError | null = null,
  ): void {
    this.applyDesiredPlaybackRate(this.#media);
    this.syncMediaState();
    this.updateSnapshot({
      lifecycle: kept ? "error" : "ready",
      source,
      error: kept,
    });
    this.#events.emit("loaded", {
      source,
      duration: this.#snapshot.duration,
    });
  }

  protected startUnloading(): void {
    this.stopWatchingStrain();
    this.updateSnapshot({ lifecycle: "unloading" });
  }

  protected finishUnloading(): void {
    const media = this.#media;
    this.#cancelPictureWait?.();
    this.#cancelPictureWait = null;
    this.applyDesiredPlaybackRate(media);
    this.#snapshot = {
      ...createInitialVideoEngineSnapshot(),
      lifecycle: media ? "attached" : "idle",
      paused: media?.paused ?? true,
      volume: media?.volume ?? 1,
      muted: media?.muted ?? false,
      playbackRate: this.#hasDesiredPlaybackRate
        ? this.#desiredPlaybackRate
        : learnerPlaybackRate(media, this.#desiredPlaybackRate),
    };
    this.emitSnapshot();
    this.#events.emit("unloaded", undefined);
  }

  /**
   * The error state is left behind once the loaded source plays again. A
   * media error is not always the end: Safari on iPhone reports a decode
   * error mid-stream, Shaka Player resets its media source and playback
   * carries on from the same position, with metadata loaded and `playing`
   * fired again. Staying in "error" then kept the controls that wait for a
   * ready player hidden for the rest of the lesson.
   */
  private recoverFromMediaError(): void {
    if (
      this.#snapshot.lifecycle !== "error" ||
      !this.#snapshot.source ||
      this.keptError()
    ) {
      return;
    }
    this.updateSnapshot({ lifecycle: "ready", error: null });
  }

  /**
   * The error that playing does not end (see `isKeyFailure` and
   * `isSoundOutputCard`), if shown.
   */
  private keptError(): VideoEngineError | null {
    const { error } = this.#snapshot;
    return isKeyFailure(error) || isSoundOutputCard(error) ? error : null;
  }

  /** Where the playhead stood when buffering was last reported. */
  #bufferingFrom: number | null = null;

  protected setBuffering(buffering: boolean): void {
    if (this.#snapshot.buffering === buffering) {
      return;
    }
    this.#bufferingFrom = buffering ? this.#snapshot.currentTime : null;
    this.updateSnapshot({ buffering });
    this.#events.emit("bufferingchange", { buffering });
  }

  /** See `VideoEngineSnapshot.bufferingHold`. */
  protected setBufferingHold(bufferingHold: boolean): void {
    if (this.#snapshot.bufferingHold === bufferingHold) return;
    const wasHold = this.#snapshot.bufferingHold;
    this.updateSnapshot({ bufferingHold });
    if (wasHold && !bufferingHold && this.#hasDesiredPlaybackRate) {
      this.applyDesiredPlaybackRate(this.#media);
    }
  }

  /** See `VideoEngineSnapshot.awaitingKey`. */
  protected setAwaitingKey(awaitingKey: boolean): void {
    if (this.#snapshot.awaitingKey === awaitingKey) return;
    this.updateSnapshot({ awaitingKey });
  }

  protected setTrackState(options: {
    qualities?: readonly VideoQuality[];
    audioTracks?: readonly VideoAudioTrack[];
    textTracks?: readonly VideoTextTrack[];
    selectedQualityId?: string | null;
    selectedAudioTrackId?: string | null;
    selectedTextTrackId?: string | null;
    autoQuality?: boolean;
  }): void {
    this.updateSnapshot(options);
  }

  protected refreshNativeTextTracks(): void {
    const media = this.#media;
    if (!media) {
      this.setTrackState({ textTracks: [], selectedTextTrackId: null });
      return;
    }

    const textTracks = Array.from(media.textTracks ?? []).map((track, index) =>
      this.normalizeNativeTextTrack(track, index),
    );
    const active = textTracks.find((track) => track.active) ?? null;
    this.setTrackState({
      textTracks,
      selectedTextTrackId: active?.id ?? null,
    });
    this.#events.emit("trackschanged", {
      qualities: this.#snapshot.qualities,
      audioTracks: this.#snapshot.audioTracks,
      textTracks,
    });
  }

  /**
   * Whether `playbackstrain` should be surfaced to UI controls. Subclasses
   * with automatic quality/codec adaptation can suppress the notice until
   * adaptation options are exhausted.
   */
  protected shouldEmitPlaybackStrain(
    _report: Omit<VideoEngineEventMap["playbackstrain"], "playbackRate">,
  ): boolean {
    return true;
  }

  /** Clears `PlaybackStrainDetector` history after quality or codec adaptation. */
  protected resetStrainDetector(): void {
    this.#strain.reset(performance.now());
  }

  /**
   * Given a fatal media failure (the element could not decode what it was
   * handed, the media source broke) before it is shown. True when the
   * engine is putting it right itself, so the failure is not reported as
   * the player's error; false to show it. The base engine shows every one.
   */
  protected recoverFromMediaFailure(_error: VideoEngineError): boolean {
    return false;
  }

  /**
   * A load has run for LOAD_TIMEOUT_MS without finishing. True when the
   * engine starts it over instead of failing it (a request that hung is
   * dropped with it); false to report the failure. The base engine reports.
   */
  protected retryTimedOutLoad(): boolean {
    return false;
  }

  /**
   * Where a seek to `time` (already clamped to the video) goes. The base
   * engine goes exactly there.
   */
  protected seekTarget(_media: HTMLMediaElement, time: number): number {
    return time;
  }

  protected async onAttached(_media: HTMLMediaElement): Promise<void> {}

  protected async onDetaching(_media: HTMLMediaElement): Promise<void> {}

  protected async onDestroying(
    _media: HTMLMediaElement | null,
  ): Promise<void> {}

  private emitSnapshot(): void {
    this.watchLoadTime();
    this.#events.emit("snapshotchange", this.getSnapshot());
  }

  /** Times a load from its start (see LOAD_TIMEOUT_MS). */
  private watchLoadTime(): void {
    if (this.#snapshot.lifecycle !== "loading") {
      if (this.#loadTimeout !== null) clearTimeout(this.#loadTimeout);
      this.#loadTimeout = null;
      return;
    }
    if (this.#loadTimeout !== null) return;
    this.#loadTimeout = setTimeout(() => {
      this.#loadTimeout = null;
      if (this.#snapshot.lifecycle !== "loading") return;
      if (this.retryTimedOutLoad()) return;
      this.emitError(
        new VideoEngineError({
          category: "NETWORK",
          code: "LOAD_TIMEOUT",
          message: "The video took too long to load.",
          fatal: true,
          recoverable: true,
        }),
      );
    }, LOAD_TIMEOUT_MS);
  }

  private normalizeNativeTextTrack(
    track: TextTrack,
    index: number,
  ): VideoTextTrack {
    return {
      id: `native-text:${index}:${track.language}:${track.label}`,
      label: track.label || track.language || `Text track ${index + 1}`,
      language: track.language || "und",
      kind: track.kind,
      active: track.mode === "showing",
      roles: [],
    };
  }

  private bindMediaEvents(media: HTMLMediaElement): void {
    const listen = (type: string, listener: EventListener): void => {
      this.#mediaListeners.set(type, listener);
      media.addEventListener(type, listener);
    };

    listen("play", () => {
      // Shaka plays on what it mended: not behind the card.
      if (isSoundOutputCard(this.#snapshot.error)) {
        media.pause();
        return;
      }
      this.updateSnapshot({
        paused: false,
        ended: false,
        playBlocked: false,
        error: this.keptError(),
      });
      this.#strain.reset(performance.now());
      this.#events.emit("play", undefined);
    });
    listen("pause", () => {
      this.stopWatchingStrain();
      this.updateSnapshot({ paused: true, playing: false });
      // A video paused with data at the playhead is not buffering, whatever
      // was reported before: Safari on iPhone says `waiting` or `stalled`
      // when playback is held (a video closed in its system player, a
      // paused one left idle) and never a `canplay` after, which left the
      // controls that hide while buffering hidden for good.
      if (media.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
        this.setBuffering(false);
      }
      this.#events.emit("pause", undefined);
    });
    const nowPlaying = (): void => {
      // Paused again by the "play" above: watch time must not go on.
      if (isSoundOutputCard(this.#snapshot.error)) return;
      this.setBuffering(false);
      this.recoverFromMediaError();
      this.updateSnapshot({
        paused: false,
        playing: true,
        ended: false,
        error: this.keptError(),
      });
      this.watchStrain();
      this.#events.emit("playing", undefined);
    };
    listen("playing", () => {
      nowPlaying();
      // No frame will be reported (an old browser, sound only): playing is
      // the best sign there is.
      const video = media as Partial<HTMLVideoElement>;
      if (
        typeof video.requestVideoFrameCallback !== "function" ||
        !video.videoWidth
      ) {
        this.pictureDrawn();
      }
    });
    // Another video is coming into the element (a load, or the streaming
    // engine rebuilding its media source): the picture there was is gone.
    listen("emptied", () => {
      if (!this.#snapshot.source || !this.loaderUntilPicture()) return;
      if (this.#snapshot.playing) this.updateSnapshot({ playing: false });
      this.awaitPicture();
    });
    listen("ended", () => {
      this.stopWatchingStrain();
      // Dragged there while refused: the end screen asks now, not the prompt.
      this.updateSnapshot({
        paused: true,
        playing: false,
        ended: true,
        playBlocked: false,
      });
      this.#events.emit("ended", undefined);
    });
    listen("timeupdate", () => {
      const before = this.#snapshot.currentTime;
      const moved =
        !media.paused &&
        !media.ended &&
        !media.seeking &&
        media.currentTime > before;
      if (!moved) this.#run = null;
      else this.#run ??= { from: before, at: performance.now() };
      this.syncTime();
      if (moved && this.#snapshot.frozen) {
        this.updateSnapshot({ frozen: false });
      }
      // A playhead moving on is a video playing, said or not: an element
      // taken over while it plays sends no `playing`, and one that reports
      // no frames (sound only, another screen) has no other sign.
      const run = this.#run;
      if (run && media.currentTime - run.from >= PLAYHEAD_STEP_SECONDS) {
        // The picture moves under the key's error: a key came after all.
        if (isKeyFailure(this.#snapshot.error)) {
          this.updateSnapshot({ lifecycle: "ready", error: null });
        }
        if (!this.#snapshot.playing && this.loaderUntilPicture()) nowPlaying();
        if (
          this.#snapshot.awaitingPicture &&
          (!this.reportsFrames(media) ||
            performance.now() - run.at >= PICTURE_WAIT_MOVING_MS)
        ) {
          this.pictureDrawn();
        }
      }
      // A playhead moving on is not waiting for data, whatever was said
      // last. Safari reports `stalled` (and at times `waiting`) for a video
      // that plays on from its buffer and then sends nothing that clears
      // it: production's "long buffering" on Safari came with 30-114 s
      // buffered ahead while the time ran on (18 Nov).
      if (
        this.#snapshot.buffering &&
        !media.paused &&
        this.#bufferingFrom !== null &&
        this.#snapshot.currentTime - this.#bufferingFrom >=
          PLAYHEAD_MOVED_SECONDS
      ) {
        this.setBuffering(false);
      }
      this.#events.emit("timeupdate", {
        currentTime: this.#snapshot.currentTime,
        duration: this.#snapshot.duration,
      });
    });
    listen("durationchange", () => {
      this.syncTime();
      this.#events.emit("durationchange", {
        duration: this.#snapshot.duration,
      });
    });
    listen("seeking", () => {
      this.#run = null;
      this.syncTime();
      this.#strain.reset(performance.now());
      this.updateSnapshot({ seeking: true });
      this.#events.emit("seeking", {
        currentTime: this.#snapshot.currentTime,
      });
    });
    listen("seeked", () => {
      this.syncTime();
      this.updateSnapshot({ seeking: false });
      this.#events.emit("seeked", {
        currentTime: this.#snapshot.currentTime,
      });
    });
    listen("waiting", () => this.setBuffering(true));
    // `stalled` is the network going quiet; while the video is paused that is
    // not a buffer running dry (see `pause`).
    // Nor, when the element still has data to play: Safari sends `stalled`
    // for a streamed (MSE) video playing from its buffer.
    listen("stalled", () => {
      if (
        !media.paused &&
        media.readyState < HTMLMediaElement.HAVE_FUTURE_DATA
      ) {
        this.setBuffering(true);
      }
    });
    listen("canplay", () => {
      this.#canPlayAt ??= performance.now();
      this.setBuffering(false);
    });
    listen("canplaythrough", () => this.setBuffering(false));
    listen("progress", () => this.syncRanges());
    listen("volumechange", () => this.syncVolume());
    listen("ratechange", () => {
      if (this.#suppressMediaRateSync) return;
      const before = this.#snapshot.playbackRate;
      this.syncPlaybackRate();
      // A new speed starts the count over; Shaka holding a stalled video at
      // 0 and letting it go is not one (the learner's speed stays).
      if (this.#snapshot.playbackRate !== before) {
        this.#strain.reset(performance.now());
      }
    });
    listen("loadedmetadata", () => {
      if (this.#hasDesiredPlaybackRate || this.#desiredPlaybackRate !== 1) {
        this.applyDesiredPlaybackRate(media);
      }
      this.syncMediaState();
      this.recoverFromMediaError();
      this.refreshNativeTextTracks();
    });
    listen("error", () => {
      // An error event with no error on the element is Shaka mending a
      // decoder failure itself (`allowMediaSourceRecoveries`): it rebuilds
      // the media source, which reads as time 0 and paused for a moment,
      // then seeks back and plays on. Taken for a failure, it was "mended"
      // again from that moment: the lesson reloaded at 0:00, paused, at 1x
      // (lecture 42 at 16x, 20 Nov).
      if (!media.error) return;
      const error = mediaErrorToVideoEngineError(media.error);
      if (error.fatal && this.recoverFromMediaFailure(error)) return;
      // A fetch the element gave up on (MEDIA_ERR_ABORTED, MEDIA_ERR_NETWORK)
      // is not the end of the video: the streaming engine fetches the
      // segments itself and carries on. Shown as the player's error, it put
      // "Something went wrong" over a video that played on.
      this.emitError(error, error.fatal);
    });
  }

  private unbindMediaEvents(media: HTMLMediaElement): void {
    this.stopWatchingStrain();
    this.#cancelPictureWait?.();
    this.#cancelPictureWait = null;
    for (const [type, listener] of this.#mediaListeners) {
      media.removeEventListener(type, listener);
    }
    this.#mediaListeners.clear();
  }

  private syncMediaState(): void {
    const media = this.#media;
    if (!media) {
      return;
    }

    this.#snapshot = {
      ...this.#snapshot,
      paused: media.paused,
      // Not paused is not yet playing: play may be asked for long before
      // anything moves. Only `playing` or a moving playhead says so.
      playing:
        (this.#snapshot.playing || !this.loaderUntilPicture()) &&
        !media.paused &&
        !media.ended,
      ended: media.ended,
      currentTime: finiteOrZero(media.currentTime),
      duration: finiteOrZero(media.duration),
      volume: media.volume,
      muted: media.muted,
      playbackRate:
        this.#hasDesiredPlaybackRate || this.#snapshot.lifecycle !== "ready"
          ? this.#desiredPlaybackRate
          : learnerPlaybackRate(media, this.#snapshot.playbackRate),
      buffered: readTimeRanges(media.buffered),
      seekable: readTimeRanges(media.seekable),
    };
    this.emitSnapshot();
  }

  private syncTime(): void {
    const media = this.#media;
    if (!media) {
      return;
    }
    this.updateSnapshot({
      currentTime: finiteOrZero(media.currentTime),
      duration: finiteOrZero(media.duration),
      ...this.changedRanges(media),
    });
  }

  /**
   * Reads again what is buffered and can be sought. Not on `progress` alone:
   * Safari (WebKit 624 on) sends none for a streamed (MSE) video, as the spec
   * allows, and the timeline drew no buffered part there (1 Dec 2026). The
   * playhead moving and a seek read it too, and the streaming engine after
   * each segment, which is what a paused video still loading ahead has.
   */
  protected syncRanges(): void {
    const media = this.#media;
    if (!media) {
      return;
    }
    const changed = this.changedRanges(media);
    if (changed) this.updateSnapshot(changed);
  }

  /** The element's ranges, or null when they are as last read. */
  private changedRanges(
    media: HTMLMediaElement,
  ): Pick<VideoEngineSnapshot, "buffered" | "seekable"> | null {
    const buffered = readTimeRanges(media.buffered);
    const seekable = readTimeRanges(media.seekable);
    return sameRanges(buffered, this.#snapshot.buffered) &&
      sameRanges(seekable, this.#snapshot.seekable)
      ? null
      : { buffered, seekable };
  }

  private syncVolume(): void {
    const media = this.#media;
    if (!media) {
      return;
    }
    const volume = media.volume;
    const muted = media.muted;
    if (this.#snapshot.volume === volume && this.#snapshot.muted === muted) {
      return;
    }
    this.updateSnapshot({ volume, muted });
    this.#events.emit("volumechange", {
      volume,
      muted,
    });
  }

  private syncPlaybackRate(): void {
    const media = this.#media;
    if (!media) {
      return;
    }
    // A stall's 0 (see learnerPlaybackRate) is not a change of speed.
    if (!isLearnerPlaybackRate(media.playbackRate)) {
      return;
    }
    if (
      this.#snapshot.lifecycle !== "ready" ||
      this.#internalRatePreservation > 0
    ) {
      if (
        (this.#hasDesiredPlaybackRate || this.#desiredPlaybackRate !== 1) &&
        media.playbackRate !== this.#desiredPlaybackRate
      ) {
        this.applyDesiredPlaybackRate(media);
      }
      return;
    }
    if (
      this.#snapshot.playbackRate === media.playbackRate &&
      this.#desiredPlaybackRate === media.playbackRate
    ) {
      return;
    }
    // A speed set on the element itself (a speed extension) is the learner's
    // too: kept, or the next buffering pause or codec switch put the old one back.
    if (!this.#snapshot.bufferingHold) {
      this.#desiredPlaybackRate = media.playbackRate;
      this.#hasDesiredPlaybackRate = true;
    }
    this.updateSnapshot({ playbackRate: media.playbackRate });
    this.#events.emit("ratechange", { playbackRate: media.playbackRate });
  }
}
