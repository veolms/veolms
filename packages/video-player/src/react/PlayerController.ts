import { getActiveChapter } from "../chapters/getChapterAtTime";
import type { Chapter } from "../chapters/chapterTypes";
import {
  isSoundOutputCard,
  networkFailureKind,
  VideoEngineError,
} from "../core/errors";
import type { VideoEngineEvent, VideoEngineEventMap } from "../core/events";
import type { VideoEngineSnapshot } from "../core/snapshot";
import type { VideoEngine } from "../core/VideoEngine";
import type {
  VideoEngineCapabilities,
  VideoLoadOptions,
  VideoSource,
} from "../core/types";
import type { StoryboardFrame } from "../storyboard/storyboardTypes";
import type { TimelineMarker } from "../timeline/timelineMath";
import {
  formatPlaybackRate,
  playbackRatesMatch,
  roundPlaybackRate,
} from "../playback/playbackRates";
import {
  canUseElementFullscreen,
  enterPageFullscreen,
  exitPageFullscreen,
  getPageFullscreenElement,
  PAGE_FULLSCREEN_CHANGE_EVENT,
} from "./pageFullscreen";
import type { PlayerHapticEffect, PlayerHapticHandler } from "./playerHaptics";
import {
  forwardedVideoEngineEvents,
  type VideoPlayerEvent,
  type VideoPlayerEventListener,
} from "./playerEvents";
import {
  createInitialPlayerUiState,
  createInitialPlayerZoomState,
  MAX_PLAYER_BRIGHTNESS,
  MIN_PLAYER_BRIGHTNESS,
  type PlayerHudOptions,
  type PlayerSettingsView,
  type PlayerSnapshot,
  type PlayerStrainNotice,
  type PlayerZoomState,
} from "./playerState";

type SnapshotListener = () => void;

/** See `watchMediaWait`. */
const MEDIA_WAIT_SECONDS = 10;
/** How long closing the player waits for an attach or detach under way. */
const DESTROY_MEDIA_WAIT_MS = 1_000;
/**
 * How far before the end of a buffered range a drag may still seek without
 * the player having to fetch: the last fraction of a range is often a
 * partial segment that cannot be decoded on its own yet.
 */
const SCRUB_BUFFERED_END_MARGIN_SECONDS = 0.1;
/** A scrub seek that never reports `seeked` stops blocking the next one. */
const SCRUB_SEEK_TIMEOUT_MS = 500;
/**
 * After a drag ends on a part not downloaded, the storyboard picture stays
 * until the video has the real frame, or this long at most.
 */
const SCRUB_FRAME_HOLD_TIMEOUT_MS = 8_000;
/**
 * A drag held still this long shows the lesson's own frame there, in its
 * playing quality, instead of the preview picture: over a part not
 * downloaded yet (a fetch, so not for a mere pause in the drag) ...
 */
const SCRUB_REST_MS = 300;
/** ... and over a part already downloaded (only a seek). */
const SCRUB_REST_BUFFERED_MS = 100;
/**
 * While a drag rests, the lesson fetches only this far ahead: the segment
 * under the pointer (segments run 2-6s), which is also enough to start
 * playing at once on release (playback starts at 1.5s buffered).
 */
const SCRUB_REST_BUFFER_AHEAD_SECONDS = 2;
/**
 * A drag counts as resting while it stays within this share of the video
 * of where it stopped: a finger held on the screen still trembles.
 */
const SCRUB_REST_TOLERANCE_SHARE = 0.006;
/**
 * The lesson's own frame, shown during a drag, gives way to the preview
 * again once it is this many tolerances behind the pointer (fewer brings
 * it back): a drag slowing down and speeding up does not flick between
 * the two.
 */
const SCRUB_LESSON_FALL_BEHIND_TOLERANCES = 2;
/**
 * The lesson's frame stands in for the pointer's moment only this close to
 * it, however long the video: the rest tolerance alone let a 4 h lesson
 * show a frame some 3 minutes from the pointer through a slow drag, where
 * the preview picture is the exact one.
 */
const SCRUB_LESSON_MAX_LAG_SECONDS = 1;

function isTimeBuffered(ranges: TimeRanges, time: number): boolean {
  for (let index = 0; index < ranges.length; index += 1) {
    if (
      time >= ranges.start(index) &&
      time <= ranges.end(index) - SCRUB_BUFFERED_END_MARGIN_SECONDS
    ) {
      return true;
    }
  }
  return false;
}

interface MediaWaiter {
  resolve: () => void;
  reject: (reason: unknown) => void;
}

interface PendingMediaProperties {
  muted?: boolean;
  playbackRate?: number;
  seekTime?: number;
  volume?: number;
}

interface WebkitFullscreenDocument extends Document {
  webkitExitFullscreen?: () => Promise<void> | void;
  webkitFullscreenElement?: Element | null;
}

interface WebkitFullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

/**
 * The video element's own full screen (Safari on iPhone, which has no
 * element full screen): the system player, entered and left here, reported
 * by `webkitbeginfullscreen` / `webkitendfullscreen` on the element itself,
 * never by the document.
 */
interface WebkitFullscreenVideo extends HTMLVideoElement {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
  webkitSupportsFullscreen?: boolean;
}

interface PictureInPictureDocument {
  pictureInPictureEnabled?: boolean;
  pictureInPictureElement?: Element | null;
  exitPictureInPicture?: () => Promise<void>;
}

interface PictureInPictureVideo {
  disablePictureInPicture?: boolean;
  requestPictureInPicture?: () => Promise<unknown>;
}

const getFullscreenElement = () => {
  if (typeof document === "undefined") return null;
  const webkitDocument = document as WebkitFullscreenDocument;
  return (
    document.fullscreenElement ??
    webkitDocument.webkitFullscreenElement ??
    getPageFullscreenElement()
  );
};

export interface PlayerLoadRequest {
  source: VideoSource;
  options?: VideoLoadOptions;
  autoPlay?: boolean;
}

/** Told which element plays now, and which one is the standby. */
export type ActiveMediaListener = (
  media: HTMLVideoElement,
  standby: HTMLVideoElement | null,
) => void;

export class PlayerController {
  readonly engine: VideoEngine;

  readonly #listeners = new Set<SnapshotListener>();
  readonly #eventListeners = new Set<VideoPlayerEventListener>();
  readonly #engineUnsubscribers: Array<() => void> = [];
  readonly #mediaWaiters: MediaWaiter[] = [];
  #snapshot: PlayerSnapshot;
  #focusTarget: HTMLElement | null = null;
  #presentationContainer: HTMLElement | null = null;
  #presentationContainerResolver: (() => HTMLElement | null) | null = null;
  // The shell this player put in a page full screen (see pageFullscreen.ts).
  #pageFullscreenShell: HTMLElement | null = null;
  #media: HTMLVideoElement | null = null;
  #requestedMedia: HTMLVideoElement | null = null;
  #mediaAttached = false;
  #systemBrightnessHandler: ((brightness: number) => void) | null = null;
  #hapticHandler: PlayerHapticHandler | null = null;
  #mediaRequestGeneration = 0;
  #settledMediaGeneration = 0;
  #mediaTransition: Promise<void> = Promise.resolve();
  /** The element whose attach failed or never ended (see `reattachLostMedia`). */
  #lostMedia: HTMLVideoElement | null = null;
  #mediaWaitError: VideoEngineError | null = null;
  #mediaWaitTimer: ReturnType<typeof setInterval> | null = null;
  #pendingMediaProperties: PendingMediaProperties = {};
  #fullscreenRequestHandler: (() => void) | null = null;
  #activated = false;
  #destroyed = false;
  /**
   * The video plays or was asked to, and nobody paused it since. Not the
   * element's word: every load pauses it, also one that then fails.
   */
  #playWanted = false;
  /**
   * Where the video last stood, or was told to start: a load shows 0 until
   * the video is in, and one that fails leaves that 0. Undefined for the
   * source's own start.
   */
  #place: number | undefined;
  #loadGeneration = 0;
  #playRequestGeneration = 0;
  /** Settles once the last `stop` is done; a load waits for it. */
  #stopping: Promise<void> = Promise.resolve();
  #hudId = 0;
  /**
   * The video the learner dismissed the strain notice on (its address): not
   * shown again for it. Another video may be asked again.
   */
  #strainDismissedSource: string | null = null;
  // The speed this player was last asked for (`setPlaybackRate`). A loaded
  // video playing at another speed was set so from outside the player (see
  // `isOutsideRateChange`).
  #requestedPlaybackRate: number | null = null;
  #standbyMedia: HTMLVideoElement | null = null;
  // The newest drag position still waiting for the seek in flight to finish.
  #scrubTarget: number | null = null;
  #scrubSeekInFlight = false;
  // Ends the wait for the real frame after a drag released on a part not
  // downloaded (see `scrubFrameTime`).
  #scrubFrameRelease: (() => void) | null = null;
  // A drag pauses a playing video and plays it again from where it is let
  // go (see `setScrubbing`).
  #resumeAfterScrub = false;
  // Set while the storyboard is a preview video: see `scrubTo`.
  #scrubWithStoryboard = false;
  #scrubPausing = false;
  // A drag resting on a moment (see `scrubTo`): where it stopped, the
  // newest position since, the wait before the lesson seeks there, and
  // whether the lesson's own frame is showing instead of the preview.
  #scrubRestAnchor: number | null = null;
  #scrubRestTime: number | null = null;
  #scrubRestTimer: number | null = null;
  #scrubRestSeekCleanup: (() => void) | null = null;
  #scrubShowsLesson = false;
  #scrubBufferLimited = false;
  // The moment of the lesson's frame on screen during a drag: where its
  // last finished seek landed.
  #scrubLessonTime: number | null = null;
  readonly #activeMediaListeners = new Set<ActiveMediaListener>();
  readonly #controlsRevealListeners = new Set<() => void>();
  #systemVolumeHandler: ((level: number) => void) | null = null;
  #userVolumeChanges = 0;

  constructor(engine: VideoEngine) {
    this.engine = engine;
    this.#snapshot = {
      media: engine.getSnapshot(),
      capabilities: {
        ...engine.getCapabilities(),
        pictureInPicture: false,
      },
      ui: createInitialPlayerUiState(),
      chapters: [],
      activeChapterId: null,
      storyboard: [],
      markers: [],
    };
  }

  /**
   * Starts subscriptions owned by a committed PlayerRoot. Keeping construction
   * side-effect free lets React discard its development-only StrictMode render
   * without leaving document or engine listeners behind.
   */
  activate(): void {
    this.assertActive();
    if (this.#activated) return;
    this.#activated = true;

    this.#engineUnsubscribers.push(
      this.engine.on("snapshotchange", (engineMedia) => {
        const activeChapter = getActiveChapter(
          this.#snapshot.chapters,
          engineMedia.currentTime,
        );
        // A speed chosen before the media could take it is shown as chosen
        // until it is applied (see setPlaybackRate).
        const pendingRate = this.#pendingMediaProperties.playbackRate;
        const media = {
          ...engineMedia,
          error: engineMedia.error ?? this.#mediaWaitError,
          playbackRate: pendingRate ?? engineMedia.playbackRate,
        };
        // Slowed down below the speed the strain notice is about: said.
        const strain = this.#snapshot.ui.strainNotice;
        let ui =
          strain && media.playbackRate < strain.rate
            ? { ...this.#snapshot.ui, strainNotice: null }
            : this.#snapshot.ui;
        // On Auto by now, from the menu or by the player itself.
        if (ui.qualityNotice && media.autoQuality) {
          ui = { ...ui, qualityNotice: null };
        }
        this.#snapshot = {
          ...this.#snapshot,
          media,
          ui,
          activeChapterId: activeChapter?.id ?? null,
        };
        // 0 is a place only in a video that is in: a failed load may still
        // learn its length, standing at 0. A live stream has no length.
        if (
          engineMedia.lifecycle !== "loading" &&
          (engineMedia.currentTime > 0 ||
            (engineMedia.lifecycle === "ready" && engineMedia.duration > 0))
        ) {
          this.#place = engineMedia.currentTime;
        }
        this.notify();
      }),
    );

    for (const type of forwardedVideoEngineEvents) {
      this.forwardEngineEvent(type);
    }

    this.#engineUnsubscribers.push(
      this.engine.on("play", () => {
        this.#playWanted = true;
      }),
      this.engine.on("pause", () => {
        // A load pauses the video it replaces: nobody's wish.
        if (this.engine.getSnapshot().lifecycle !== "loading") {
          this.#playWanted = false;
        }
      }),
      this.engine.on("playbackstrain", ({ playbackRate, cause }) =>
        this.showStrainNotice(playbackRate, cause),
      ),
      this.engine.on("pickedqualitystrain", ({ height }) =>
        this.updateUi({ qualityNotice: { height } }),
      ),
      this.engine.on("playbacknotice", ({ title, detail }) =>
        this.showHud(title, { variant: "playback-notice", detail }),
      ),
      this.engine.on("loadstart", () => {
        if (this.#snapshot.ui.strainNotice) {
          this.updateUi({ strainNotice: null });
        }
        this.dismissQualityNotice();
      }),
    );

    this.#engineUnsubscribers.push(
      this.engine.on("mediachange", ({ media, standby }) =>
        this.handleEngineMediaChange(media, standby),
      ),
    );

    if (typeof document !== "undefined") {
      document.addEventListener(
        "fullscreenchange",
        this.handleFullscreenChange,
      );
      document.addEventListener(
        "webkitfullscreenchange",
        this.handleFullscreenChange,
      );
      document.addEventListener(
        PAGE_FULLSCREEN_CHANGE_EVENT,
        this.handleFullscreenChange,
      );
      document.addEventListener(
        "visibilitychange",
        this.handleVisibilityChange,
      );
    }
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.handleOnline);
    }

    const media = this.engine.getSnapshot();
    const activeChapter = getActiveChapter(
      this.#snapshot.chapters,
      media.currentTime,
    );
    this.#snapshot = {
      ...this.#snapshot,
      media,
      capabilities: this.readCapabilities(),
      activeChapterId: activeChapter?.id ?? null,
    };
    this.notify();
  }

  /** Pauses committed-root subscriptions without destroying the engine. */
  deactivate(): void {
    if (!this.#activated) return;
    this.#activated = false;
    for (const unsubscribe of this.#engineUnsubscribers.splice(0))
      unsubscribe();
    if (typeof document !== "undefined") {
      document.removeEventListener(
        "fullscreenchange",
        this.handleFullscreenChange,
      );
      document.removeEventListener(
        "webkitfullscreenchange",
        this.handleFullscreenChange,
      );
      document.removeEventListener(
        PAGE_FULLSCREEN_CHANGE_EVENT,
        this.handleFullscreenChange,
      );
      document.removeEventListener(
        "visibilitychange",
        this.handleVisibilityChange,
      );
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("online", this.handleOnline);
    }
  }

  /**
   * A video that failed on the network (the connection gone, a server
   * down) is loaded again where it was the moment the network is back, or
   * the page is looked at again: the viewer should never have to find the
   * Try again button for a failure that has passed. It plays on when it was
   * to play, also in a tab hidden before it failed. A failure that will not
   * pass (a broken file, no access) stays, with its message.
   */
  private readonly handleOnline = (): void => {
    this.retryPassingFailure();
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.visibilityState !== "visible") {
      // Put away with the card up: not to start aloud when the line returns.
      if (this.#snapshot.media.error) this.#playWanted = false;
      return;
    }
    this.retryPassingFailure();
  };

  private retryPassingFailure(): void {
    if (this.#destroyed) return;
    const { error, source } = this.#snapshot.media;
    if (!error || !source || networkFailureKind(error) !== "transient") return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    void (this.#playWanted ? this.play() : this.reload()).catch(
      () => undefined,
    );
  }

  readonly subscribe = (listener: SnapshotListener): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly getSnapshot = (): PlayerSnapshot => this.#snapshot;

  onEvent(listener: VideoPlayerEventListener): () => void {
    this.#eventListeners.add(listener);
    return () => this.#eventListeners.delete(listener);
  }

  setContainer(container: HTMLElement | null): void {
    this.#focusTarget = container;
    this.#presentationContainer = container;
    this.#presentationContainerResolver = null;
  }

  setFocusTarget(target: HTMLElement | null): void {
    this.#focusTarget = target;
  }

  setPresentationContainer(container: HTMLElement | null): void {
    this.#presentationContainer = container;
    this.#presentationContainerResolver = null;
  }

  /**
   * Hands full screen to the page (a viewer that fills the screen with more
   * than the player): asked for it, the player calls this instead.
   */
  setFullscreenRequestHandler(handler: (() => void) | null): void {
    this.#fullscreenRequestHandler = handler;
  }

  setPresentationContainerResolver(
    resolver: (() => HTMLElement | null) | null,
  ): void {
    this.#presentationContainerResolver = resolver;
  }

  attachMedia(media: HTMLVideoElement): Promise<void> {
    this.assertActive();
    if (this.#requestedMedia === media) {
      if (this.isMediaReady(media)) return Promise.resolve();
      return this.waitForMedia();
    }

    this.forgetLostMedia();
    this.#requestedMedia = media;
    const generation = ++this.#mediaRequestGeneration;
    this.syncCapabilities();
    return this.enqueueMediaTransition(() =>
      this.applyMediaRequest(media, generation),
    );
  }

  /** Whether the engine can prepare the next video in a standby element. */
  get supportsStandbyMedia(): boolean {
    return typeof this.engine.setStandbyMedia === "function";
  }

  /**
   * The hidden second element the engine may prepare the next video in.
   * After a switch the two elements trade roles; `onActiveMediaChange`
   * says which is which.
   */
  setStandbyMedia(media: HTMLVideoElement | null): void {
    if (this.#destroyed || this.#standbyMedia === media) return;
    this.#standbyMedia = media;
    this.engine.setStandbyMedia?.(media);
  }

  onActiveMediaChange(listener: ActiveMediaListener): () => void {
    this.#activeMediaListeners.add(listener);
    return () => this.#activeMediaListeners.delete(listener);
  }

  /** The engine moved to its standby element: that one is the media now. */
  private handleEngineMediaChange(
    media: HTMLMediaElement,
    standby: HTMLMediaElement | null,
  ): void {
    if (!(media instanceof HTMLVideoElement)) return;
    const previous = this.#media;
    if (previous) {
      this.unlistenMedia(previous);
    }
    this.listenToMedia(media);
    this.#media = media;
    this.#requestedMedia = media;
    this.#standbyMedia = standby instanceof HTMLVideoElement ? standby : null;
    this.syncCapabilities();
    this.syncPictureInPicture();
    for (const listener of this.#activeMediaListeners) {
      listener(media, this.#standbyMedia);
    }
  }

  detachMedia(media?: HTMLVideoElement): Promise<void> {
    if (this.#destroyed) return Promise.resolve();
    if (media && this.#requestedMedia && media !== this.#requestedMedia) {
      return Promise.resolve();
    }
    if (this.#requestedMedia === null) return this.#mediaTransition;

    this.forgetLostMedia();
    this.#requestedMedia = null;
    const generation = ++this.#mediaRequestGeneration;
    this.syncCapabilities();
    return this.enqueueMediaTransition(() =>
      this.applyMediaRequest(null, generation),
    );
  }

  async load({
    source,
    options,
    autoPlay = false,
  }: PlayerLoadRequest): Promise<void> {
    this.assertActive();
    this.resetZoom();
    this.#clearScrubFrame();
    const generation = ++this.#loadGeneration;
    this.#playWanted = autoPlay;
    // A pause asked for while the video loads holds: it used to be dropped
    // (nothing is ready to pause yet) and the load's autoplay started the
    // video anyway, a lesson being left among them.
    const playRequest = this.#playRequestGeneration;
    await this.#stopping;
    await this.waitForMedia();
    if (generation !== this.#loadGeneration || this.#destroyed) return;
    this.#place = options?.startTime;
    await this.engine.load(source, options);
    if (
      generation !== this.#loadGeneration ||
      this.#destroyed ||
      !autoPlay ||
      playRequest !== this.#playRequestGeneration
    )
      return;
    await this.engine.play();
  }

  /**
   * Stops the video outright (see `VideoEngine.stop`): paused at once, a
   * load on its way not played when it is in, the source taken off and the
   * engine's streaming player destroyed. The next `load` starts afresh.
   */
  async stop(): Promise<void> {
    this.assertActive();
    this.#playRequestGeneration += 1;
    // A drag of the video being left does not play the next one when it ends.
    this.#resumeAfterScrub = false;
    this.#loadGeneration += 1;
    this.#playWanted = false;
    this.#media?.pause();
    // No load is wanted any more: nothing waits for the element, and
    // nothing is said about a wait that ended.
    if (!this.isMediaReady()) {
      this.stopMediaWait();
      this.showMediaWaitError(null);
    }
    const engine = this.engine;
    const earlier = this.#stopping;
    const stopping = (async () => {
      try {
        // Without its element the engine has nothing to pause, and refuses:
        // a lesson can be left before its player has one.
        if (this.#media) engine.pause();
      } catch {
        // The element is there, but not attached yet.
      }
      // One stop at a time: the first one's late clean-up emptied the element
      // the second had already given to the next video.
      await earlier;
      // No element attached yet means nothing to take down, and stopping the
      // engine then cancels the attach: every later load waited for ever.
      if (!this.isMediaReady()) return;
      await (engine.stop ? engine.stop() : engine.unload());
    })().catch(() => undefined);
    this.#stopping = stopping;
    await stopping;
  }

  async play(): Promise<void> {
    this.assertActive();
    const { error, source } = this.#snapshot.media;
    if (error && !source) return;
    const generation = ++this.#playRequestGeneration;
    this.#playWanted = true;
    // A player that has failed has nothing to play. Asked to anyway (a press
    // on the picture, the play button, a shortcut), it used to drop the
    // failure and wait for media that was never coming, so it showed
    // loading for good. Playing a failed video means trying it again.
    if (error) {
      try {
        await this.reload();
      } catch {
        return;
      }
      this.assertActive();
      if (this.#snapshot.media.error) return;
      // Paused, left or given another video while it loaded again.
      if (
        generation !== this.#playRequestGeneration ||
        this.#snapshot.media.source?.id !== source?.id
      )
        return;
    }
    if (!this.isMediaReady()) {
      await this.waitForMedia();
    }
    this.assertActive();
    // The next video is still loading into the element: played now, the one
    // it replaces (paused, or playing on) would start under the loader.
    await this.waitForSourceLoaded();
    this.assertActive();
    if (generation !== this.#playRequestGeneration) return;
    await this.engine.play();
  }

  waitForPresentedFrame(): Promise<void> {
    const media = this.#media;
    if (!media) return Promise.resolve();

    if (typeof media.requestVideoFrameCallback === "function") {
      return new Promise((resolve) => {
        media.requestVideoFrameCallback(() => resolve());
      });
    }

    if (
      typeof window === "undefined" ||
      typeof window.requestAnimationFrame !== "function"
    ) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => resolve());
      });
    });
  }

  pause(): void {
    this.#playRequestGeneration += 1;
    this.#playWanted = false;
    if (!this.isMediaReady()) return;
    this.engine.pause();
  }

  async togglePlayback(): Promise<void> {
    if (this.#snapshot.media.paused || this.#snapshot.media.ended) {
      await this.play();
      return;
    }
    this.pause();
  }

  async reload(): Promise<void> {
    const { error, source } = this.#snapshot.media;
    if (!source) return;
    const playRequest = this.#playRequestGeneration;
    await this.engine.load(source, { startTime: this.#place });
    // The card about the sound paused the video: trying again plays it, unless
    // it was paused or another lesson opened meanwhile.
    if (
      isSoundOutputCard(error) &&
      playRequest === this.#playRequestGeneration &&
      this.#snapshot.media.source?.id === source.id &&
      !this.#destroyed
    ) {
      await this.engine.play().catch(() => undefined);
    }
  }

  seekTo(time: number): void {
    if (!Number.isFinite(time)) {
      throw new VideoEngineError({
        category: "SOURCE",
        code: "INVALID_SEEK_TIME",
        message: "Seek time must be a finite number.",
      });
    }
    // A deliberate seek replaces any drag position still queued.
    this.#scrubTarget = null;
    if (!this.isMediaReady()) {
      this.#clearScrubFrame();
      this.#pendingMediaProperties.seekTime = time;
      return;
    }
    if (this.#snapshot.ui.scrubFrameTime !== null) {
      this.#holdScrubFrameUntilSeeked(time);
    }
    this.engine.seek(time);
    // Also under an error or while it loads, for the load after that.
    const { currentTime, duration } = this.engine.getSnapshot();
    this.#place = duration > 0 ? currentTime : Math.max(0, time);
  }

  /**
   * One step of a timeline drag. The video shows the frame at `time` only
   * when that part is already downloaded: a drag never starts a fetch (the
   * seek on release does). Seeks run one at a time, each to the newest
   * position, because a seek started before the last one finished cancels
   * it, and a drag faster than decoding would then show no frame at all.
   */
  /**
   * With a preview video (pictures every half second, decoded at 100+ a
   * second) a moving drag shows its pictures everywhere, also over parts
   * already downloaded: seeking the lesson itself managed some 5 to 7
   * pictures a second at 1080p, and having it follow behind the preview
   * froze the page for up to a second at a time (20 frames instead of 152
   * in a 1.5s sweep). The lesson seeks only where the drag rests.
   */
  setScrubWithStoryboard(enabled: boolean): void {
    this.#scrubWithStoryboard = enabled;
  }

  scrubTo(time: number): void {
    const media = this.#media;
    if (!Number.isFinite(time) || !media || !this.isMediaReady()) return;
    const buffered = isTimeBuffered(media.buffered, time);
    if (!this.#scrubWithStoryboard && buffered) {
      this.#endScrubRest();
      this.#clearScrubFrame();
      this.#scrubTarget = time;
      if (!this.#scrubSeekInFlight) this.runScrubSeek(media);
      return;
    }

    // The storyboard picture stands in for the lesson while its own frame
    // is not close to the pointer; where the drag rests, the lesson seeks.
    this.#scrubTarget = null;
    this.#scrubRestTime = time;
    const tolerance = this.#scrubRestTolerance();
    const lessonTolerance = this.#scrubLessonTolerance();
    if (this.#scrubLessonTime === null && !media.seeking) {
      this.#scrubLessonTime = media.currentTime;
    }
    const lessonTime = this.#scrubLessonTime;
    const lag = lessonTime === null ? Infinity : Math.abs(time - lessonTime);
    if (!this.#scrubShowsLesson && lag <= lessonTolerance) {
      this.#scrubShowsLesson = true;
      this.#clearScrubFrame();
    } else if (
      this.#scrubShowsLesson &&
      lag > lessonTolerance * SCRUB_LESSON_FALL_BEHIND_TOLERANCES
    ) {
      this.#scrubShowsLesson = false;
    }
    if (!this.#scrubShowsLesson) {
      this.#releaseScrubFrameHold();
      if (this.#snapshot.ui.scrubFrameTime !== time) {
        this.updateUi({ scrubFrameTime: time });
      }
    }

    const anchor = this.#scrubRestAnchor;
    if (anchor === null || Math.abs(time - anchor) > tolerance) {
      this.#scrubRestAnchor = time;
      this.#cancelScrubRestSeek();
      this.#scheduleScrubRestSeek(
        buffered ? SCRUB_REST_BUFFERED_MS : SCRUB_REST_MS,
      );
    }
  }

  /**
   * The seek where a drag rested has finished: the lesson's frame takes
   * over from the preview if it is close enough to the pointer.
   */
  #noteScrubLessonFrame(media: HTMLMediaElement): void {
    if (media.seeking || this.#destroyed || !this.#snapshot.ui.scrubbing) {
      return;
    }
    this.#scrubLessonTime = media.currentTime;
    const time = this.#scrubRestTime;
    if (
      time === null ||
      this.#scrubShowsLesson ||
      Math.abs(time - media.currentTime) > this.#scrubLessonTolerance()
    ) {
      return;
    }
    this.#scrubShowsLesson = true;
    this.#clearScrubFrame();
  }

  #clearScrubRestTimer(): void {
    if (this.#scrubRestTimer === null) return;
    window.clearTimeout(this.#scrubRestTimer);
    this.#scrubRestTimer = null;
  }

  #scrubRestTolerance(): number {
    const duration = this.#snapshot.media.duration;
    return Number.isFinite(duration) && duration > 0
      ? duration * SCRUB_REST_TOLERANCE_SHARE
      : 0;
  }

  #scrubLessonTolerance(): number {
    return Math.min(this.#scrubRestTolerance(), SCRUB_LESSON_MAX_LAG_SECONDS);
  }

  #scheduleScrubRestSeek(delay: number): void {
    this.#clearScrubRestTimer();
    this.#scrubRestTimer = window.setTimeout(() => {
      this.#scrubRestTimer = null;
      this.#seekWhereScrubRests();
    }, delay);
  }

  /**
   * The drag has rested: the lesson seeks to where it is (fetching just the
   * segment there when it is not downloaded yet), and its frame replaces
   * the preview picture once decoded. Released there, it plays on from that
   * segment at once.
   */
  #seekWhereScrubRests(): void {
    const media = this.#media;
    const time = this.#scrubRestTime;
    if (
      !media ||
      time === null ||
      this.#destroyed ||
      !this.#snapshot.ui.scrubbing ||
      !this.isMediaReady()
    ) {
      return;
    }
    this.#cancelScrubRestSeek();
    if (!this.#scrubBufferLimited && !isTimeBuffered(media.buffered, time)) {
      this.#scrubBufferLimited = true;
      this.engine.setBufferAheadLimit?.(SCRUB_REST_BUFFER_AHEAD_SECONDS);
    }
    const onSeeked = () => {
      // Another seek is already on its way: its own `seeked` decides.
      if (media.seeking) return;
      this.#cancelScrubRestSeek();
      this.#noteScrubLessonFrame(media);
    };
    media.addEventListener("seeked", onSeeked);
    this.#scrubRestSeekCleanup = () =>
      media.removeEventListener("seeked", onSeeked);
    this.engine.seek(time);
  }

  #cancelScrubRestSeek(): void {
    this.#scrubRestSeekCleanup?.();
    this.#scrubRestSeekCleanup = null;
  }

  /** Ends a drag's rest: no seek pending, and the full buffer back. */
  #endScrubRest(): void {
    this.#clearScrubRestTimer();
    this.#cancelScrubRestSeek();
    this.#scrubRestAnchor = null;
    this.#scrubRestTime = null;
    this.#scrubLessonTime = null;
    this.#scrubShowsLesson = false;
    if (this.#scrubBufferLimited) {
      this.#scrubBufferLimited = false;
      this.engine.setBufferAheadLimit?.(null);
    }
  }

  /**
   * Keeps the storyboard picture of a released drag over the video until
   * the seek to it has a frame to show.
   */
  #holdScrubFrameUntilSeeked(time: number): void {
    this.#releaseScrubFrameHold();
    const media = this.#media;
    if (!media) {
      this.#clearScrubFrame();
      return;
    }
    if (this.#snapshot.ui.scrubFrameTime !== time) {
      this.updateUi({ scrubFrameTime: time });
    }
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      media.removeEventListener("seeked", finish);
      media.removeEventListener("emptied", finish);
      window.clearTimeout(timeout);
      if (this.#scrubFrameRelease === release) this.#scrubFrameRelease = null;
    };
    const finish = () => {
      release();
      if (!this.#destroyed) this.#clearScrubFrame();
    };
    media.addEventListener("seeked", finish);
    media.addEventListener("emptied", finish);
    const timeout = window.setTimeout(finish, SCRUB_FRAME_HOLD_TIMEOUT_MS);
    this.#scrubFrameRelease = release;
  }

  #releaseScrubFrameHold(): void {
    this.#scrubFrameRelease?.();
    this.#scrubFrameRelease = null;
  }

  #clearScrubFrame(): void {
    this.#releaseScrubFrameHold();
    if (this.#snapshot.ui.scrubFrameTime !== null) {
      this.updateUi({ scrubFrameTime: null });
    }
  }

  private runScrubSeek(media: HTMLVideoElement): void {
    const time = this.#scrubTarget;
    this.#scrubTarget = null;
    if (time === null || media !== this.#media || this.#destroyed) {
      this.#scrubSeekInFlight = false;
      return;
    }
    this.#scrubSeekInFlight = true;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      media.removeEventListener("seeked", finish);
      window.clearTimeout(timeout);
      // One more frame so the decoded picture is painted before the next
      // seek replaces it.
      window.requestAnimationFrame(() => this.runScrubSeek(media));
    };
    media.addEventListener("seeked", finish);
    const timeout = window.setTimeout(finish, SCRUB_SEEK_TIMEOUT_MS);
    this.engine.seek(time);
  }

  /**
   * Seeks by `delta` seconds, held inside the video, and returns how far
   * playback actually moved (negative for back): 0 at the start for a
   * backward seek, or at the end for a forward one. The seek feedback
   * counts this, not the requested step.
   */
  seekBy(delta: number): number {
    const { duration } = this.#snapshot.media;
    // A load that failed shows 0, not where the video is to go on.
    const currentTime =
      this.#pendingMediaProperties.seekTime ??
      (this.#snapshot.media.currentTime || this.startPlace());
    const end = Number.isFinite(duration) && duration > 0 ? duration : null;
    const target = Math.max(
      0,
      end === null ? currentTime + delta : Math.min(currentTime + delta, end),
    );
    this.seekTo(target);
    return target - currentTime;
  }

  setVolume(volume: number): void {
    if (!Number.isFinite(volume)) {
      throw new VideoEngineError({
        category: "PLAYER",
        code: "INVALID_VOLUME",
        message: "Volume must be a finite number.",
      });
    }
    if (!this.isMediaReady()) {
      this.#pendingMediaProperties.volume = volume;
      const muted =
        this.#pendingMediaProperties.muted ?? this.#snapshot.media.muted;
      if (volume > 0 && muted) this.#pendingMediaProperties.muted = false;
      return;
    }
    this.engine.setVolume(volume);
    if (volume > 0 && this.#snapshot.media.muted) this.engine.setMuted(false);
  }

  /**
   * Gives the player the phone's media volume (`handler` sends a level to
   * it), or takes it away (`null`). While it has one, the person's volume
   * (`setUserVolume`, `useVolume`) is the phone's, and the element's own
   * volume rests at 1: it multiplies on top of the phone's, so anything else
   * would turn the sound down twice. Mute stays the element's.
   */
  setSystemVolumeHandler(handler: ((level: number) => void) | null): void {
    const wasActive = this.#systemVolumeHandler !== null;
    this.#systemVolumeHandler = handler;
    if (handler) {
      // Not `setVolume`: that also brings a muted video's sound back.
      if (this.isMediaReady()) this.engine.setVolume(1);
      else this.#pendingMediaProperties.volume = 1;
    } else if (this.#snapshot.ui.systemVolume !== null) {
      this.updateUi({ systemVolume: null });
    }
    if (wasActive !== (handler !== null)) {
      // The page may keep a volume of its own for the element (a saved
      // one) to apply again once the phone's is taken away.
      this.emit({
        type: "systemvolumechange",
        detail: { active: handler !== null },
      });
    }
  }

  /**
   * The phone's media volume as the phone says it is (read, changed outside
   * the page, or set by `setUserVolume`), 0 to 1. Ignored while no handler
   * is set.
   */
  setSystemVolumeLevel(level: number): void {
    if (!this.#systemVolumeHandler || !Number.isFinite(level)) return;
    const clamped = Math.min(1, Math.max(0, level));
    if (this.#snapshot.ui.systemVolume === clamped) return;
    this.updateUi({ systemVolume: clamped });
  }

  /**
   * How many times the person changed the volume (`setUserVolume`); the
   * phone's answers and changes outside the page do not count.
   */
  getUserVolumeChanges(): number {
    return this.#userVolumeChanges;
  }

  /** Whether the person's volume is the phone's (see `setSystemVolumeHandler`). */
  usesSystemVolume(): boolean {
    return this.#systemVolumeHandler !== null;
  }

  /**
   * The volume the person sees and changes: the phone's media volume while
   * the player has it, otherwise the element's.
   */
  getUserVolume(): number {
    return this.#snapshot.ui.systemVolume ?? this.#snapshot.media.volume;
  }

  /**
   * Sets the volume the person chose (a slider, a swipe, the keys): the
   * phone's media volume while the player has it, otherwise the element's
   * (`setVolume`). A level above 0 brings a muted video's sound back, as
   * `setVolume` does.
   */
  setUserVolume(volume: number): void {
    this.#userVolumeChanges += 1;
    const handler = this.#systemVolumeHandler;
    if (!handler) {
      this.setVolume(volume);
      return;
    }
    if (!Number.isFinite(volume)) {
      throw new VideoEngineError({
        category: "PLAYER",
        code: "INVALID_VOLUME",
        message: "Volume must be a finite number.",
      });
    }
    const level = Math.min(1, Math.max(0, volume));
    if (this.#snapshot.ui.systemVolume !== level) {
      this.updateUi({ systemVolume: level });
    }
    handler(level);
    const muted =
      this.#pendingMediaProperties.muted ?? this.#snapshot.media.muted;
    if (level > 0 && muted) this.setMuted(false);
  }

  setMuted(muted: boolean): void {
    if (!this.isMediaReady()) {
      this.#pendingMediaProperties.muted = muted;
      return;
    }
    this.engine.setMuted(muted);
  }

  toggleMuted(): void {
    const muted =
      this.#pendingMediaProperties.muted ?? this.#snapshot.media.muted;
    this.setMuted(!muted);
  }

  setPlaybackRate(rate: number): void {
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new VideoEngineError({
        category: "PLAYER",
        code: "INVALID_PLAYBACK_RATE",
        message: "Playback rate must be a positive finite number.",
      });
    }
    this.#requestedPlaybackRate = rate;
    if (!this.isMediaReady()) {
      // Kept until the media is ready, and shown and reported as the speed
      // now: left at the old one, the speed menu snapped back and the
      // choice looked refused while a video loaded.
      this.#pendingMediaProperties.playbackRate = rate;
      if (this.#snapshot.media.playbackRate !== rate) {
        this.#snapshot = {
          ...this.#snapshot,
          media: { ...this.#snapshot.media, playbackRate: rate },
        };
        this.notify();
        this.emit({ type: "ratechange", detail: { playbackRate: rate } });
      }
      return;
    }
    this.engine.setPlaybackRate(rate);
  }

  selectQuality(id: string | null): void {
    this.dismissQualityNotice();
    if (id === null || id === "auto") this.engine.enableAutoQuality();
    else this.engine.selectQuality(id);
  }

  selectAudioTrack(id: string): void {
    this.engine.selectAudioTrack(id);
  }

  selectTextTrack(id: string | null): void {
    this.engine.selectTextTrack(id);
  }

  setChapters(chapters: readonly Chapter[]): void {
    const activeChapter = getActiveChapter(
      chapters,
      this.#snapshot.media.currentTime,
    );
    this.#snapshot = {
      ...this.#snapshot,
      chapters: [...chapters],
      activeChapterId: activeChapter?.id ?? null,
    };
    this.notify();
  }

  setStoryboard(frames: readonly StoryboardFrame[]): void {
    this.#snapshot = { ...this.#snapshot, storyboard: [...frames] };
    this.notify();
  }

  /** Where a load starts the video: its own place before the source's. */
  startPlace(): number {
    return this.#place ?? this.#snapshot.media.source?.startTime ?? 0;
  }

  setStartStill(frame: StoryboardFrame | null): void {
    if (this.#snapshot.ui.startStill !== frame) {
      this.updateUi({ startStill: frame });
    }
  }

  setMarkers(markers: readonly TimelineMarker[]): void {
    this.#snapshot = { ...this.#snapshot, markers: [...markers] };
    this.notify();
  }

  setControlsVisible(visible: boolean): void {
    // Nothing brings the controls up over a locked screen.
    const controlsVisible = visible && !this.#snapshot.ui.screenLocked;
    if (this.#snapshot.ui.controlsVisible === controlsVisible) return;
    this.updateUi({ controlsVisible });
    this.emit({
      type: "controlsvisibilitychange",
      detail: { visible: controlsVisible },
    });
  }

  /**
   * The viewer locked the screen against stray touches: the controls go and
   * stay away until it is unlocked. (`setControlsLocked` is the opposite: it
   * keeps the controls up.) The page draws the lock and blocks the input.
   */
  setScreenLocked(screenLocked: boolean): void {
    if (this.#snapshot.ui.screenLocked === screenLocked) return;
    if (screenLocked) {
      this.setSettingsView("closed");
      this.setControlsVisible(false);
    }
    this.updateUi({ screenLocked });
    if (!screenLocked) this.setControlsVisible(true);
  }

  /**
   * Shows the controls, and the pointer with them, as a mouse moving over
   * the player does, to hide again after the same idle delay: a keyboard
   * shortcut (a seek, the volume) acted on the player.
   * `useControlsVisibility` does the showing and the timing.
   */
  revealControls(): void {
    for (const listener of this.#controlsRevealListeners) listener();
  }

  onControlsReveal(listener: () => void): () => void {
    this.#controlsRevealListeners.add(listener);
    return () => this.#controlsRevealListeners.delete(listener);
  }

  setControlsLocked(controlsLocked: boolean): void {
    this.updateUi({ controlsLocked });
  }

  setBrightness(brightness: number): void {
    if (!Number.isFinite(brightness)) return;
    const clamped = Math.min(
      MAX_PLAYER_BRIGHTNESS,
      Math.max(MIN_PLAYER_BRIGHTNESS, Math.round(brightness * 100) / 100),
    );
    if (this.#snapshot.ui.brightness === clamped) return;
    this.updateUi({ brightness: clamped });
    this.#systemBrightnessHandler?.(clamped);
    this.emit({ type: "brightnesschange", detail: { brightness: clamped } });
  }

  /**
   * Gives the player the screen's brightness (`handler` sends a level to
   * it), or takes it away (`null`). While it has one, `setBrightness` dims
   * the screen and the player draws no scrim (`ui.systemBrightness`).
   */
  setSystemBrightnessHandler(
    handler: ((brightness: number) => void) | null,
  ): void {
    this.#systemBrightnessHandler = handler;
    const systemBrightness = handler !== null;
    if (this.#snapshot.ui.systemBrightness !== systemBrightness) {
      this.updateUi({ systemBrightness });
    }
  }

  /**
   * The screen's brightness as the screen says it is, without sending it
   * back. Ignored while no handler is set.
   */
  setSystemBrightnessLevel(brightness: number): void {
    if (!this.#systemBrightnessHandler || !Number.isFinite(brightness)) return;
    const clamped = Math.min(
      MAX_PLAYER_BRIGHTNESS,
      Math.max(MIN_PLAYER_BRIGHTNESS, Math.round(brightness * 100) / 100),
    );
    if (this.#snapshot.ui.brightness === clamped) return;
    this.updateUi({ brightness: clamped });
  }

  /**
   * Gives the player the page's haptic feedback (`onHaptic`), or takes it
   * away (`null`).
   */
  setHapticHandler(handler: PlayerHapticHandler | null): void {
    this.#hapticHandler = handler;
  }

  /**
   * Plays the feedback for a gesture: the page's handler when it gave one,
   * otherwise the browser's vibration for `fallbackMs`. Never throws, so a
   * failing handler cannot stop the gesture that called it; an async
   * handler's rejection is caught too.
   */
  haptic(effect: PlayerHapticEffect, fallbackMs: number): void {
    if (this.#hapticHandler) {
      const warn = (error: unknown) =>
        console.warn("[VideoPlayer] onHaptic failed:", error);
      try {
        const result: unknown = this.#hapticHandler(effect, fallbackMs);
        if (result instanceof Promise) result.catch(warn);
      } catch (error) {
        warn(error);
      }
      return;
    }
    if (typeof navigator !== "undefined") navigator.vibrate?.(fallbackMs);
  }

  setTemporarySpeedBoost(temporarySpeedBoost: boolean): void {
    this.updateUi({ temporarySpeedBoost });
  }

  setSettingsView(settingsView: PlayerSettingsView): void {
    this.updateUi({ settingsView, controlsVisible: true });
  }

  /**
   * True while a drag holds the video paused, until it plays again after
   * the drag: pause and play then are the drag's, not the viewer's (the
   * play/pause feedback stays quiet).
   */
  get scrubPausing(): boolean {
    return this.#scrubPausing;
  }

  /**
   * A drag on the timeline. A playing video pauses for it, and plays again
   * from where the drag lets go (call after the seek it ends with), or from
   * where it was if the drag was cancelled.
   */
  setScrubbing(scrubbing: boolean): void {
    const wasScrubbing = this.#snapshot.ui.scrubbing;
    if (scrubbing !== wasScrubbing) this.#endScrubRest();
    if (scrubbing && !wasScrubbing) {
      const { media } = this.#snapshot;
      this.#resumeAfterScrub =
        this.isMediaReady() && !media.paused && !media.ended;
      if (this.#resumeAfterScrub) {
        this.#scrubPausing = true;
        this.pause();
      }
    }
    // A drag that ends without a seek (cancelled) drops its picture; one
    // that sought keeps it until the video catches up.
    if (!scrubbing && !this.#scrubFrameRelease) this.#clearScrubFrame();
    this.updateUi({ scrubbing, controlsVisible: true });
    if (!scrubbing && wasScrubbing) {
      const resume = this.#resumeAfterScrub;
      this.#resumeAfterScrub = false;
      if (resume && !this.#destroyed) {
        void this.play()
          .catch(() => undefined)
          .finally(() => {
            this.#scrubPausing = false;
          });
      } else {
        this.#scrubPausing = false;
      }
    }
  }

  setPreviewTime(previewTime: number | null): void {
    this.updateUi({ previewTime });
  }

  setZoomState(update: Partial<PlayerZoomState>): void {
    const zoom = { ...this.#snapshot.ui.zoom, ...update };
    const current = this.#snapshot.ui.zoom;
    if (
      zoom.scale === current.scale &&
      zoom.panX === current.panX &&
      zoom.panY === current.panY &&
      zoom.gestureActive === current.gestureActive &&
      zoom.feedbackVisible === current.feedbackVisible &&
      zoom.transitioning === current.transitioning &&
      zoom.snap === current.snap &&
      zoom.fillScale === current.fillScale
    ) {
      return;
    }
    this.updateUi({ zoom });
  }

  resetZoom(): void {
    this.updateUi({ zoom: createInitialPlayerZoomState() });
  }

  setTheaterMode(active: boolean): void {
    if (this.#snapshot.ui.theater === active) return;
    this.updateUi({ theater: active });
    this.emit({ type: "theaterchange", detail: { active } });
  }

  showHud(text: string, options: PlayerHudOptions = {}): void {
    this.#hudId += 1;
    this.updateUi({ hud: { ...options, id: this.#hudId, text } });
  }

  /**
   * Says the volume at the top of the player, with the speaker: a slider,
   * the wheel over it or the Up and Down keys changed it.
   */
  showVolume(volume: number, direction?: -1 | 1): void {
    const level = Math.min(1, Math.max(0, volume));
    this.showHud(`${Math.round(level * 100)}%`, {
      direction,
      level,
      variant: "volume",
    });
  }

  clearHud(id?: number): void {
    if (id !== undefined && this.#snapshot.ui.hud?.id !== id) return;
    this.updateUi({ hud: null });
  }

  /**
   * Says over the video that it keeps standing still at `rate` and offers
   * half the speed, unless the learner already dismissed it for this video.
   */
  private showStrainNotice(
    rate: number,
    cause: PlayerStrainNotice["cause"],
  ): void {
    const source = this.engine.getSnapshot().source?.src ?? null;
    if (source !== null && source === this.#strainDismissedSource) return;
    const shown = this.#snapshot.ui.strainNotice;
    if (shown?.rate === rate && shown.cause === cause) return;
    this.updateUi({
      strainNotice: {
        rate,
        suggestedRate: Math.max(1, roundPlaybackRate(rate / 2)),
        cause,
      },
    });
  }

  /** The strain notice's slower speed, taken. */
  acceptStrainNotice(): void {
    const notice = this.#snapshot.ui.strainNotice;
    if (!notice) return;
    this.updateUi({ strainNotice: null });
    this.setPlaybackRate(notice.suggestedRate);
  }

  /** The strain notice, put away: not shown again for this video. */
  dismissStrainNotice(): void {
    if (!this.#snapshot.ui.strainNotice) return;
    this.#strainDismissedSource = this.engine.getSnapshot().source?.src ?? null;
    this.updateUi({ strainNotice: null });
  }

  /** The notice about the picked quality, put away. */
  dismissQualityNotice(): void {
    if (this.#snapshot.ui.qualityNotice) this.updateUi({ qualityNotice: null });
  }

  /**
   * Full screen for the player. A browser's own full screen is granted only
   * to a finger lifted or a click, so a swipe the system took over before
   * the finger lifted (up at the phone's top edge, where the notification
   * shade starts) is refused. `pageFallback` then covers the screen with
   * the page's own full screen instead of doing nothing.
   */
  async enterFullscreen(
    options: { pageFallback?: boolean } = {},
  ): Promise<void> {
    if (this.#fullscreenRequestHandler) {
      this.#fullscreenRequestHandler();
      return;
    }
    const container =
      this.getPresentationContainer() as WebkitFullscreenElement | null;
    if (!container) return;
    if (typeof document !== "undefined") {
      const webkitDocument = document as WebkitFullscreenDocument;
      const currentFullscreenElement =
        document.fullscreenElement ?? webkitDocument.webkitFullscreenElement;
      if (
        currentFullscreenElement === container ||
        this.#pageFullscreenShell === container
      ) {
        this.syncFullscreen();
        return;
      }
    }
    if (!canUseElementFullscreen(container)) {
      const video = this.videoFullscreen();
      if (video) {
        // Safari on iPhone: the video's own system player, as YouTube's site
        // uses there. The page comes back as it was, with its own controls,
        // when the player is closed (`webkitendfullscreen`).
        try {
          video.webkitEnterFullscreen?.();
        } catch {
          // Refused until the video has loaded enough to show; a later
          // press works.
        }
      } else {
        this.enterPageFullscreenShell(container);
      }
    } else {
      try {
        if (container.requestFullscreen) await container.requestFullscreen();
        else await container.webkitRequestFullscreen?.();
      } catch (error) {
        if (!options.pageFallback) throw error;
        this.enterPageFullscreenShell(container, true);
      }
    }
    this.syncFullscreen();
  }

  private enterPageFullscreenShell(
    container: HTMLElement,
    turnWhenUpright = false,
  ): void {
    this.#pageFullscreenShell = container;
    enterPageFullscreen(container, {
      turnWhenUpright,
      contentLandscape: () => this.isContentLandscape(),
      onExitRequest: () => void this.exitFullscreen().catch(() => undefined),
    });
  }

  async exitFullscreen(): Promise<void> {
    if (typeof document === "undefined") return;
    const video = this.videoFullscreen();
    if (video && (this.#videoFullscreen || video.webkitDisplayingFullscreen)) {
      video.webkitExitFullscreen?.();
      this.syncFullscreen();
      return;
    }
    const shell = this.#pageFullscreenShell;
    this.#pageFullscreenShell = null;
    if (shell && exitPageFullscreen(shell)) {
      this.syncFullscreen();
      return;
    }
    const webkitDocument = document as WebkitFullscreenDocument;
    const currentFullscreenElement =
      document.fullscreenElement ?? webkitDocument.webkitFullscreenElement;
    if (currentFullscreenElement) {
      if (document.exitFullscreen) await document.exitFullscreen();
      else await webkitDocument.webkitExitFullscreen?.();
    }
    this.syncFullscreen();
  }

  async toggleFullscreen(): Promise<void> {
    if (this.isFullscreenActive()) await this.exitFullscreen();
    else await this.enterFullscreen();
  }

  /** The media as its own full-screen player, where the browser has one. */
  private videoFullscreen(): WebkitFullscreenVideo | null {
    const video = this.#media as WebkitFullscreenVideo | null;
    if (!video || typeof video.webkitEnterFullscreen !== "function")
      return null;
    if (video.webkitSupportsFullscreen === false) return null;
    return video;
  }

  /**
   * Whether the video is in its own system player, by its begin and end
   * events: `webkitDisplayingFullscreen` can still read true while the end
   * event is being delivered, which left the player believing it was full
   * screen after the system player had closed.
   */
  #videoFullscreen = false;

  /** Whether the player is full screen in any of its three ways. */
  private isFullscreenActive(): boolean {
    const presentationContainer = this.getPresentationContainer();
    if (
      presentationContainer &&
      getFullscreenElement() === presentationContainer
    ) {
      return true;
    }
    return this.#videoFullscreen;
  }

  private listenToMedia(media: HTMLVideoElement): void {
    media.addEventListener(
      "enterpictureinpicture",
      this.handlePictureInPictureChange,
    );
    media.addEventListener(
      "leavepictureinpicture",
      this.handlePictureInPictureChange,
    );
    media.addEventListener(
      "webkitbeginfullscreen",
      this.handleVideoFullscreenBegin,
    );
    media.addEventListener(
      "webkitendfullscreen",
      this.handleVideoFullscreenEnd,
    );
  }

  private unlistenMedia(media: HTMLVideoElement | null | undefined): void {
    if (!media) return;
    media.removeEventListener(
      "enterpictureinpicture",
      this.handlePictureInPictureChange,
    );
    media.removeEventListener(
      "leavepictureinpicture",
      this.handlePictureInPictureChange,
    );
    media.removeEventListener(
      "webkitbeginfullscreen",
      this.handleVideoFullscreenBegin,
    );
    media.removeEventListener(
      "webkitendfullscreen",
      this.handleVideoFullscreenEnd,
    );
  }

  canUsePictureInPicture(): boolean {
    return this.readCapabilities().pictureInPicture;
  }

  async enterPictureInPicture(): Promise<void> {
    if (!this.canUsePictureInPicture()) return;
    await (
      this.#media as unknown as PictureInPictureVideo
    ).requestPictureInPicture?.();
    this.syncPictureInPicture();
  }

  async exitPictureInPicture(): Promise<void> {
    if (typeof document === "undefined") return;
    const pipDocument = document as unknown as PictureInPictureDocument;
    if (!pipDocument.pictureInPictureElement) return;
    await pipDocument.exitPictureInPicture?.();
    this.syncPictureInPicture();
  }

  async togglePictureInPicture(): Promise<void> {
    const pipDocument =
      typeof document === "undefined"
        ? null
        : (document as unknown as PictureInPictureDocument);
    if (pipDocument?.pictureInPictureElement) {
      await this.exitPictureInPicture();
    } else {
      await this.enterPictureInPicture();
    }
  }

  focus(): void {
    // A half visible player must not move the page under the press.
    this.#focusTarget?.focus({ preventScroll: true });
  }

  /**
   * Whether destroy() has begun. A destroyed controller can never be
   * reactivated (its engine and media element are gone) — PlayerRoot uses
   * this to construct a replacement controller when React re-reveals a
   * player whose deferred destruction already ran (see PlayerRoot's
   * lifecycle effect).
   */
  get destroyed(): boolean {
    return this.#destroyed;
  }

  async destroy(): Promise<void> {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#releaseScrubFrameHold();
    this.#endScrubRest();
    this.#loadGeneration += 1;
    this.#playRequestGeneration += 1;
    this.#requestedMedia = null;
    this.#mediaRequestGeneration += 1;
    this.#settledMediaGeneration = 0;
    this.#pendingMediaProperties = {};
    const error = new VideoEngineError({
      category: "ABORTED",
      code: "PLAYER_DESTROYED",
      message: "The player was destroyed before the operation completed.",
      fatal: false,
      recoverable: false,
    });
    this.stopMediaWait();
    for (const waiter of this.#mediaWaiters.splice(0)) waiter.reject(error);
    // A page full screen is the page's own: it does not end with the player.
    if (this.#pageFullscreenShell)
      exitPageFullscreen(this.#pageFullscreenShell);
    this.#pageFullscreenShell = null;
    this.deactivate();
    this.#listeners.clear();
    this.#eventListeners.clear();
    this.#controlsRevealListeners.clear();
    // Not for good: an attach that never ends (see MEDIA_ATTACH_TIMEOUT)
    // would keep the engine, its element and its downloads for ever.
    let waited: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      this.#mediaTransition,
      new Promise<void>((resolve) => {
        waited = setTimeout(resolve, DESTROY_MEDIA_WAIT_MS);
      }),
    ]);
    clearTimeout(waited);
    this.unlistenMedia(this.#media);
    this.#media = null;
    this.#mediaAttached = false;
    await this.engine.destroy();
  }

  private readonly handleFullscreenChange = (): void => this.syncFullscreen();

  /**
   * The system player closed (iPhone): the page is back, and the lesson's
   * controls are shown again so it does not come back bare. Safari may
   * close the player with the video paused; the controls say so.
   */
  private readonly handleVideoFullscreenBegin = (): void => {
    this.#videoFullscreen = true;
    this.syncFullscreen();
  };

  private readonly handleVideoFullscreenEnd = (): void => {
    this.#videoFullscreen = false;
    this.syncFullscreen();
    this.setSettingsView("closed");
    this.setControlsVisible(true);
  };

  private readonly handlePictureInPictureChange = (): void =>
    this.syncPictureInPicture();

  private forwardEngineEvent<Type extends keyof VideoEngineEventMap>(
    type: Type,
  ): void {
    this.#engineUnsubscribers.push(
      this.engine.on(type, (detail) => {
        if (type === "ratechange") {
          const { playbackRate } = detail as VideoEngineEventMap["ratechange"];
          if (this.isOutsideRateChange(playbackRate)) {
            this.reportOutsideRateChange(playbackRate);
            return;
          }
        }
        this.emit({ type, detail } as VideoEngineEvent);
      }),
    );
  }

  /**
   * Whether a loaded video's new speed was set from outside the player: a
   * browser extension that holds every video at one speed set a learner's
   * choice back to 1× moments after it was made, and the page saved that
   * 1× as their speed. Only a video playing as loaded counts: while one
   * loads, the browser and Shaka set the speed on their way to the one asked
   * for.
   */
  private isOutsideRateChange(playbackRate: number): boolean {
    const requested = this.#requestedPlaybackRate;
    return (
      requested !== null &&
      !playbackRatesMatch(playbackRate, requested) &&
      this.#pendingMediaProperties.playbackRate === undefined &&
      this.isMediaReady() &&
      this.engine.getSnapshot().lifecycle === "ready"
    );
  }

  /**
   * Says so on the video, and tells the page as `outsideratechange` instead
   * of `ratechange`, so the speed is not taken as the learner's. The player
   * does not set its own back: an extension sets it again at once, and the
   * two would take turns without end.
   */
  private reportOutsideRateChange(playbackRate: number): void {
    const requestedRate = this.#requestedPlaybackRate ?? playbackRate;
    this.showHud(formatPlaybackRate(playbackRate), {
      variant: "outside-speed",
    });
    this.emit({
      type: "outsideratechange",
      detail: { playbackRate, requestedRate },
    });
  }

  private emit(event: VideoPlayerEvent): void {
    for (const listener of this.#eventListeners) listener(event);
  }

  private updateUi(update: Partial<PlayerSnapshot["ui"]>): void {
    this.#snapshot = {
      ...this.#snapshot,
      ui: { ...this.#snapshot.ui, ...update },
    };
    // Some updates bring the controls with them (a scrub, a menu).
    const { ui } = this.#snapshot;
    if (ui.screenLocked && ui.controlsVisible) {
      this.#snapshot = {
        ...this.#snapshot,
        ui: { ...ui, controlsVisible: false },
      };
    }
    this.notify();
  }

  /**
   * Whether the picture is wider than tall, which decides whether a page
   * full screen on an upright phone turns it (see pageFullscreen.ts). A
   * video whose size is not known yet counts as wide, as lessons are.
   */
  private isContentLandscape(): boolean {
    const media = this.#media;
    if (!media?.videoWidth || !media.videoHeight) return true;
    return media.videoWidth >= media.videoHeight;
  }

  private syncFullscreen(): void {
    const active = this.isFullscreenActive();
    if (active === this.#snapshot.ui.fullscreen) return;
    this.updateUi({ fullscreen: active });
    if (!active) this.resetZoom();
    this.emit({ type: "fullscreenchange", detail: { active } });
  }

  private syncPictureInPicture(): void {
    const pipDocument =
      typeof document === "undefined"
        ? null
        : (document as unknown as PictureInPictureDocument);
    const active = Boolean(
      this.#media && pipDocument?.pictureInPictureElement === this.#media,
    );
    if (active === this.#snapshot.ui.pictureInPicture) return;
    this.updateUi({ pictureInPicture: active });
    this.emit({ type: "pictureinpicturechange", detail: { active } });
  }

  private readCapabilities(): VideoEngineCapabilities {
    const engineCapabilities = this.engine.getCapabilities();
    const media = this.isMediaReady()
      ? (this.#media as unknown as PictureInPictureVideo)
      : null;
    const pipDocument =
      typeof document === "undefined"
        ? null
        : (document as unknown as PictureInPictureDocument);
    return {
      ...engineCapabilities,
      pictureInPicture: Boolean(
        engineCapabilities.pictureInPicture &&
        pipDocument?.pictureInPictureEnabled &&
        media?.requestPictureInPicture &&
        !media.disablePictureInPicture,
      ),
    };
  }

  private syncCapabilities(): void {
    const capabilities = this.readCapabilities();
    const current = this.#snapshot.capabilities;
    if (
      current.browserSupported === capabilities.browserSupported &&
      current.adaptiveStreaming === capabilities.adaptiveStreaming &&
      current.drm === capabilities.drm &&
      current.nativeHls === capabilities.nativeHls &&
      current.pictureInPicture === capabilities.pictureInPicture
    ) {
      return;
    }
    this.#snapshot = { ...this.#snapshot, capabilities };
    this.notify();
  }

  private getPresentationContainer(): HTMLElement | null {
    return (
      this.#presentationContainerResolver?.() ?? this.#presentationContainer
    );
  }

  private enqueueMediaTransition(
    operation: () => Promise<void>,
  ): Promise<void> {
    const transition = this.#mediaTransition.then(operation);
    this.#mediaTransition = transition.catch(() => undefined);
    return transition;
  }

  private async applyMediaRequest(
    media: HTMLVideoElement | null,
    generation: number,
  ): Promise<void> {
    if (this.#destroyed || generation !== this.#mediaRequestGeneration) return;

    if (!media) {
      await this.detachAttachedMedia();
      if (generation === this.#mediaRequestGeneration) {
        this.#settledMediaGeneration = generation;
        this.syncCapabilities();
      }
      return;
    }

    if (this.#media === media && this.#mediaAttached) {
      this.settleAttachedMedia(media, generation);
      return;
    }

    if (this.#media) {
      await this.detachAttachedMedia();
      if (this.#destroyed || generation !== this.#mediaRequestGeneration)
        return;
    }

    try {
      await this.engine.attach(media);
    } catch (error) {
      if (generation === this.#mediaRequestGeneration) {
        this.#requestedMedia = null;
        this.#lostMedia = media;
        this.#settledMediaGeneration = 0;
        this.syncCapabilities();
        this.rejectMediaWaiters(error);
      }
      throw error;
    }

    this.#media = media;
    this.#mediaAttached = true;
    if (this.#destroyed || generation !== this.#mediaRequestGeneration) return;
    this.settleAttachedMedia(media, generation);
  }

  private settleAttachedMedia(
    media: HTMLVideoElement,
    generation: number,
  ): void {
    if (
      this.#destroyed ||
      generation !== this.#mediaRequestGeneration ||
      this.#requestedMedia !== media ||
      this.#media !== media ||
      !this.#mediaAttached
    ) {
      return;
    }
    this.unlistenMedia(media);
    this.listenToMedia(media);
    this.forgetLostMedia();
    this.#settledMediaGeneration = generation;
    this.flushPendingMediaProperties();
    this.syncCapabilities();
    this.resolveMediaWaiters();
    this.syncPictureInPicture();
  }

  private async detachAttachedMedia(): Promise<void> {
    const media = this.#media;
    if (!media || !this.#mediaAttached) return;
    this.unlistenMedia(media);
    this.#media = null;
    this.#mediaAttached = false;
    this.#settledMediaGeneration = 0;
    this.syncCapabilities();
    await this.engine.detach();
    this.syncCapabilities();
  }

  private isMediaReady(media = this.#requestedMedia): boolean {
    return Boolean(
      media &&
      this.#media === media &&
      this.#mediaAttached &&
      this.#settledMediaGeneration === this.#mediaRequestGeneration,
    );
  }

  private flushPendingMediaProperties(): void {
    const pending = this.#pendingMediaProperties;
    this.#pendingMediaProperties = {};
    if (pending.volume !== undefined) this.engine.setVolume(pending.volume);
    if (pending.muted !== undefined) this.engine.setMuted(pending.muted);
    if (pending.playbackRate !== undefined) {
      this.engine.setPlaybackRate(pending.playbackRate);
    }
    if (pending.seekTime !== undefined) this.engine.seek(pending.seekTime);
  }

  private waitForMedia(): Promise<void> {
    if (this.isMediaReady()) return Promise.resolve();
    this.reattachLostMedia();
    this.watchMediaWait();
    return new Promise((resolve, reject) => {
      this.#mediaWaiters.push({ resolve, reject });
    });
  }

  /**
   * Attaches once more the element whose attach failed or never ended. Left
   * as it was, every later load waited for it for good: the loader turned,
   * or "Try again" on the error did nothing.
   */
  private reattachLostMedia(): void {
    const media = this.#lostMedia;
    if (!media) return;
    this.forgetLostMedia();
    if (!media.isConnected) return;
    // An attach that never ended still holds the queue and the engine's
    // element: both are let go of before the new one.
    this.#requestedMedia = null;
    this.#mediaTransition = this.engine.detach().catch(() => undefined);
    void this.attachMedia(media).catch(() => undefined);
  }

  private forgetLostMedia(): void {
    this.#lostMedia = null;
    this.showMediaWaitError(null);
  }

  private showMediaWaitError(error: VideoEngineError | null): void {
    if (this.#mediaWaitError === error) return;
    this.#mediaWaitError = error;
    this.#snapshot = {
      ...this.#snapshot,
      media: {
        ...this.#snapshot.media,
        error: this.engine.getSnapshot().error ?? error,
      },
    };
    this.notify();
  }

  /**
   * A load that has waited `MEDIA_WAIT_SECONDS` for an element that is in
   * the page shows the error with "Try again" in place of a loader for
   * good. The wait itself goes on: an attach that was only slow still plays.
   */
  private watchMediaWait(): void {
    if (this.#mediaWaitTimer !== null) return;
    let seconds = 0;
    this.#mediaWaitTimer = setInterval(() => {
      if (this.#destroyed || this.#mediaWaiters.length === 0) {
        this.stopMediaWait();
        return;
      }
      const media = this.#requestedMedia;
      // A hidden page's timers are held back, and nobody is kept waiting.
      if (
        !media?.isConnected ||
        (typeof document !== "undefined" &&
          document.visibilityState === "hidden")
      ) {
        return;
      }
      seconds += 1;
      if (seconds < MEDIA_WAIT_SECONDS) return;
      this.stopMediaWait();
      this.#lostMedia = media;
      this.showMediaWaitError(
        new VideoEngineError({
          category: "PLAYER",
          code: "MEDIA_ATTACH_TIMEOUT",
          message: "The video element was not attached in time.",
        }),
      );
    }, 1000);
  }

  private stopMediaWait(): void {
    if (this.#mediaWaitTimer === null) return;
    clearInterval(this.#mediaWaitTimer);
    this.#mediaWaitTimer = null;
  }

  /** Settles once no source is loading (it loaded, or failed). */
  private waitForSourceLoaded(): Promise<void> {
    // "attached" is an element without a video yet: told to play, it was
    // paused again without a word by the load that followed.
    const isComing = ({ lifecycle }: { lifecycle: string }) =>
      lifecycle === "attached" || lifecycle === "loading";
    if (!isComing(this.engine.getSnapshot())) return Promise.resolve();
    return new Promise((resolve) => {
      const stop = this.engine.on("snapshotchange", (media) => {
        if (isComing(media)) return;
        stop();
        resolve();
      });
    });
  }

  private resolveMediaWaiters(): void {
    this.stopMediaWait();
    for (const waiter of this.#mediaWaiters.splice(0)) waiter.resolve();
  }

  private rejectMediaWaiters(reason: unknown): void {
    this.stopMediaWait();
    for (const waiter of this.#mediaWaiters.splice(0)) waiter.reject(reason);
  }

  private notify(): void {
    for (const listener of this.#listeners) listener();
  }

  private assertActive(): void {
    if (!this.#destroyed) return;
    throw new VideoEngineError({
      category: "PLAYER",
      code: "PLAYER_DESTROYED",
      message: "This player has already been destroyed.",
    });
  }
}
