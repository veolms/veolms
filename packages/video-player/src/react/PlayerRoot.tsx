import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type HTMLAttributes,
  type Ref,
  type RefObject,
  type ReactNode,
} from "react";
import type { Chapter } from "../chapters/chapterTypes";
import type { EngineHealth } from "../core/playbackHealth";
import type { TrackBuffers } from "../core/trackBuffers";
import type { VideoEngine } from "../core/VideoEngine";
import type { VideoLoadOptions, VideoSource } from "../core/types";
import type { StoryboardFrame } from "../storyboard/storyboardTypes";
import type { TimelineMarker } from "../timeline/timelineMath";
import { loaderShownMs } from "./loaderVisibility";
import {
  getPlayerThemeStyle,
  resolvePlayerTheme,
  type PlayerTheme,
} from "../themes/playerThemes";
import { PlayerThemeProvider } from "../themes/PlayerThemeContext";
import { classNames } from "../utils/classNames";
import { PlayerControllerContext } from "./context";
import {
  areVideoLoadOptionsEquivalent,
  areVideoSourcesLoadEquivalent,
} from "./loadRequestEquality";
import { PlayerController } from "./PlayerController";
import type { VideoPlayerEventListener } from "./playerEvents";
import type { PlayerHapticHandler } from "./playerHaptics";
import type { PlayerSnapshot } from "./playerState";
import { usePlayerZoomGestures } from "../hooks/usePlayerZoomGestures";
import {
  usePlayerSystemBrightness,
  type PlayerSystemBrightness,
} from "../hooks/usePlayerSystemBrightness";
import { usePlayerFullscreenSwipe } from "../hooks/usePlayerFullscreenSwipe";
import {
  usePlayerSystemVolume,
  type PlayerSystemVolume,
} from "../hooks/usePlayerSystemVolume";
import { usePlaybackWakeLock } from "../hooks/usePlaybackWakeLock";
import {
  usePlayerSwipeAdjustments,
  type SwipeAdjustmentMode,
} from "../hooks/usePlayerSwipeAdjustments";
import {
  PlayerInteractionModeProvider,
  useResolvedPlayerMobileInteraction,
  type PlayerInteractionMode,
} from "./PlayerInteractionMode";

export type VideoEngineFactory = () => VideoEngine;

export interface VideoPlayerHandle {
  play(): Promise<void>;
  waitForPresentedFrame(): Promise<void>;
  pause(): void;
  togglePlayback(): Promise<void>;
  reload(): Promise<void>;
  /** Stops the video outright; see `PlayerController.stop`. */
  stop(): Promise<void>;
  seekTo(time: number): void;
  /** Returns how far playback moved; see `PlayerController.seekBy`. */
  seekBy(delta: number): number;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  toggleMuted(): void;
  setPlaybackRate(rate: number): void;
  selectQuality(id: string | null): void;
  selectAudioTrack(id: string): void;
  selectTextTrack(id: string | null): void;
  enterFullscreen(): Promise<void>;
  exitFullscreen(): Promise<void>;
  toggleFullscreen(): Promise<void>;
  enterPictureInPicture(): Promise<void>;
  exitPictureInPicture(): Promise<void>;
  togglePictureInPicture(): Promise<void>;
  showControls(): void;
  focus(): void;
  getSnapshot(): PlayerSnapshot;
  /** See `VideoEngine.getTrackBuffers`. */
  getTrackBuffers(): TrackBuffers | null;
  /** See `VideoEngine.getHealth`. */
  getHealth(): EngineHealth | null;
  /** How long the loader has been on screen in this player, all added up. */
  getLoaderShownMs(): number;
}

export interface PlayerRootProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  "children" | "onError"
> {
  children: ReactNode;
  engineFactory: VideoEngineFactory;
  source: VideoSource;
  loadOptions?: VideoLoadOptions;
  autoPlay?: boolean;
  chapters?: readonly Chapter[];
  storyboard?: readonly StoryboardFrame[];
  markers?: readonly TimelineMarker[];
  theaterMode?: boolean;
  onEvent?: VideoPlayerEventListener;
  containerRef?: Ref<HTMLDivElement>;
  /**
   * Element that owns presentation modes such as fullscreen. The inner player
   * root remains the keyboard/focus target. When omitted, presentation falls
   * back to the inner root for backwards compatibility.
   */
  presentationContainerRef?: RefObject<HTMLElement | null>;
  /** Visual theme for package controls. Custom definitions can replace tokens and icons. */
  theme?: PlayerTheme;
  /** Enables pinch-to-zoom and one-finger panning of the video content. */
  zoomEnabled?: boolean;
  /**
   * A vertical swipe on the picture enters full screen (up) and leaves it
   * (down), on any touch screen. Needs `zoomEnabled`. Defaults to true.
   */
  fullscreenSwipe?: boolean;
  /** Selects controls by windowed width and keeps that choice stable in fullscreen. */
  interactionMode?: PlayerInteractionMode;
  /** Enables left-edge brightness & right-edge volume vertical swipes. Defaults to "fullscreen". */
  swipeAdjustments?: SwipeAdjustmentMode;
  /**
   * The screen's brightness, from a page inside a native app. Given, the
   * brightness swipe dims the screen itself and the player draws no scrim.
   * Keep it the same object between renders.
   */
  systemBrightness?: PlayerSystemBrightness;
  /** Holds Screen Wake Lock while media plays. Defaults to true. */
  wakeLockEnabled?: boolean;
  onWakeLockChange?: (active: boolean) => void;
  onBrightnessChange?: (brightness: number) => void;
  /**
   * The phone's media volume, from a page inside a native app. Given, the
   * person's volume (slider, swipe, keys) is the phone's and the element's
   * volume rests at 1; mute stays the element's. Keep it the same object
   * between renders.
   */
  systemVolume?: PlayerSystemVolume;
  /**
   * Plays the player's haptic feedback (subtitles picked up, zoom passing
   * or snapping to fill), for a page that has its own (a native app's).
   * Left out, the player uses the browser's vibration.
   */
  onHaptic?: PlayerHapticHandler;
}

function assignRef<Value>(
  ref: Ref<Value> | undefined,
  value: Value | null,
): void {
  if (typeof ref === "function") ref(value);
  else if (ref) ref.current = value;
}

const TOUCH_SCREEN_QUERY = "(any-pointer: coarse)";

// A player empty this long while it has a source is loaded again (see the
// effect that does it), at most this many times for one source.
const EMPTY_PLAYER_RELOAD_MS = 4000;
const EMPTY_PLAYER_RELOADS = 2;

function readTouchScreen(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia(TOUCH_SCREEN_QUERY).matches
  );
}

function subscribeToTouchScreen(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function")
    return () => undefined;
  const query = window.matchMedia(TOUCH_SCREEN_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export const PlayerRoot = forwardRef<VideoPlayerHandle, PlayerRootProps>(
  function PlayerRoot(
    {
      autoPlay = false,
      chapters,
      children,
      containerRef,
      engineFactory,
      loadOptions,
      interactionMode = "responsive",
      markers = [],
      onClickCapture,
      onEvent,
      onPointerCancelCapture,
      onPointerDownCapture,
      onPointerMoveCapture,
      onPointerUpCapture,
      onTouchCancelCapture,
      onTouchEndCapture,
      onTouchMoveCapture,
      onTouchStartCapture,
      presentationContainerRef,
      source,
      storyboard,
      theaterMode = false,
      theme = "youtube",
      zoomEnabled = true,
      fullscreenSwipe: fullscreenSwipeEnabled = true,
      swipeAdjustments: swipeAdjustmentsMode = "fullscreen",
      systemBrightness,
      wakeLockEnabled = true,
      onWakeLockChange,
      onBrightnessChange,
      systemVolume,
      onHaptic,
      className,
      style,
      ...containerProps
    },
    ref,
  ) {
    const controllerRef = useRef<PlayerController | null>(null);
    // Also replaces a DESTROYED controller, not only a missing one. When
    // this subtree is hidden by Suspense (e.g. a sibling lazy chunk loads,
    // as in the curriculum editor opening the quiz editor), React runs the
    // lifecycle cleanup below and the deferred destroy() fires — but the
    // component instance survives. On reveal, React re-renders and replays
    // the effects; activate() on the destroyed controller would throw
    // PLAYER_DESTROYED and take down the error boundary. Constructing a
    // fresh controller during that reveal render gives every
    // [controller]-keyed effect a new identity, so the player reloads its
    // source and reinitializes cleanly instead of crashing.
    if (!controllerRef.current || controllerRef.current.destroyed) {
      controllerRef.current = new PlayerController(engineFactory());
    }
    const controller = controllerRef.current;
    const mobileInteraction =
      useResolvedPlayerMobileInteraction(interactionMode);
    const touchScreen = useSyncExternalStore(
      subscribeToTouchScreen,
      readTouchScreen,
      () => false,
    );
    const fullscreenSwipeActive =
      zoomEnabled &&
      fullscreenSwipeEnabled &&
      // The phone layout, or any touch screen (a tablet or sideways phone).
      (mobileInteraction || touchScreen);
    const swipeAdjustmentsActive =
      swipeAdjustmentsMode !== "off" && (mobileInteraction || touchScreen);
    usePlaybackWakeLock(controller, wakeLockEnabled, onWakeLockChange);
    // Listening before the system volume starts: it tells the page at once
    // that the volume is the phone's (`systemvolumechange`).
    useEffect(() => {
      if (!onEvent) return undefined;
      return controller.onEvent(onEvent);
    }, [controller, onEvent]);
    usePlayerSystemVolume(controller, systemVolume);
    const swipeAdjust = usePlayerSwipeAdjustments(controller, {
      enabled: swipeAdjustmentsActive,
      mode: swipeAdjustmentsMode,
      onBrightnessChange,
    });
    const fullscreenSwipe = usePlayerFullscreenSwipe(
      controller,
      fullscreenSwipeActive,
      { avoidEdgeAdjustZones: swipeAdjustmentsActive },
    );
    const rootRef = useRef<HTMLDivElement | null>(null);
    const zoomGestures = usePlayerZoomGestures(controller, rootRef);
    // Zoom switched off (the player minimised into its small window): a zoom
    // it was left at, with its pan worked out for the full-size picture, is
    // not carried over, or the small picture is drawn magnified and off to a
    // side.
    useEffect(() => {
      if (zoomEnabled) return;
      const { zoom } = controller.getSnapshot().ui;
      if (zoom.scale !== 1 || zoom.panX !== 0 || zoom.panY !== 0) {
        controller.resetZoom();
      }
    }, [controller, zoomEnabled]);
    usePlayerSystemBrightness(controller, systemBrightness);
    useEffect(() => {
      controller.setHapticHandler(onHaptic ?? null);
      return () => controller.setHapticHandler(null);
    }, [controller, onHaptic]);
    const controlsHiddenAtPointerDownRef = useRef(false);
    const lifecycleVersionRef = useRef(0);
    const autoPlayRef = useRef(autoPlay);
    autoPlayRef.current = autoPlay;
    const stableSourceRef = useRef(source);
    if (!areVideoSourcesLoadEquivalent(stableSourceRef.current, source)) {
      stableSourceRef.current = source;
    }
    const stableLoadOptionsRef = useRef(loadOptions);
    if (
      !areVideoLoadOptionsEquivalent(stableLoadOptionsRef.current, loadOptions)
    ) {
      stableLoadOptionsRef.current = loadOptions;
    }
    const stableSource = stableSourceRef.current;
    const stableLoadOptions = stableLoadOptionsRef.current;

    useLayoutEffect(() => {
      lifecycleVersionRef.current += 1;
      // Render-time construction above replaces destroyed controllers, so
      // this only trips if something destroyed the controller between that
      // render and this commit. Skipping beats throwing: an activate()
      // throw here escapes to the nearest error boundary and blanks the
      // whole page.
      if (!controller.destroyed) controller.activate();

      return () => {
        controller.deactivate();
        const cleanupVersion = ++lifecycleVersionRef.current;

        // StrictMode immediately replays effect setup after its development-only
        // cleanup. Deferring final destruction through that replay keeps the
        // committed controller usable, while a real unmount still owns exactly
        // one engine destruction.
        queueMicrotask(() => {
          if (lifecycleVersionRef.current !== cleanupVersion) return;
          void controller.destroy().catch(() => undefined);
        });
      };
    }, [controller]);

    const setContainer = useCallback(
      (container: HTMLDivElement | null) => {
        rootRef.current = container;
        controller.setFocusTarget(container);
        if (!presentationContainerRef) {
          controller.setPresentationContainer(container);
        }
        assignRef(containerRef, container);
      },
      [containerRef, controller, presentationContainerRef],
    );

    useLayoutEffect(() => {
      if (!presentationContainerRef) return undefined;
      controller.setPresentationContainerResolver(
        () => presentationContainerRef.current,
      );
      return () => controller.setPresentationContainerResolver(null);
    }, [controller, presentationContainerRef]);

    useImperativeHandle(
      ref,
      () => ({
        play: () => controller.play(),
        waitForPresentedFrame: () => controller.waitForPresentedFrame(),
        pause: () => controller.pause(),
        togglePlayback: () => controller.togglePlayback(),
        reload: () => controller.reload(),
        stop: () => controller.stop(),
        seekTo: (time) => controller.seekTo(time),
        seekBy: (delta) => controller.seekBy(delta),
        setVolume: (volume) => controller.setVolume(volume),
        setMuted: (muted) => controller.setMuted(muted),
        toggleMuted: () => controller.toggleMuted(),
        setPlaybackRate: (rate) => controller.setPlaybackRate(rate),
        selectQuality: (id) => controller.selectQuality(id),
        selectAudioTrack: (id) => controller.selectAudioTrack(id),
        selectTextTrack: (id) => controller.selectTextTrack(id),
        enterFullscreen: () => controller.enterFullscreen(),
        exitFullscreen: () => controller.exitFullscreen(),
        toggleFullscreen: () => controller.toggleFullscreen(),
        enterPictureInPicture: () => controller.enterPictureInPicture(),
        exitPictureInPicture: () => controller.exitPictureInPicture(),
        togglePictureInPicture: () => controller.togglePictureInPicture(),
        showControls: () => controller.setControlsVisible(true),
        focus: () => controller.focus(),
        getSnapshot: () => controller.getSnapshot(),
        getTrackBuffers: () => controller.engine.getTrackBuffers?.() ?? null,
        getHealth: () => controller.engine.getHealth?.() ?? null,
        getLoaderShownMs: () => loaderShownMs(controller),
      }),
      [controller],
    );

    useEffect(() => {
      if (chapters === undefined) return;
      controller.setChapters(chapters);
    }, [chapters, controller]);

    // Only frames given here are set: with none, the storyboard belongs to
    // `PlayerMetadataBridge` (a VTT or sprite storyboard loading as it is
    // used). A default `[]` here was a new array on every render and wiped
    // that storyboard whenever the player re-rendered (a seek, a pause).
    useEffect(() => {
      if (storyboard === undefined) return;
      controller.setStoryboard(storyboard);
    }, [controller, storyboard]);

    useEffect(() => {
      controller.setMarkers(markers);
    }, [controller, markers]);

    useEffect(() => {
      controller.setTheaterMode(theaterMode);
    }, [controller, theaterMode]);

    useEffect(() => {
      void controller
        .load({
          source: stableSource,
          options: stableLoadOptions,
          autoPlay: autoPlayRef.current,
        })
        .catch(() => undefined);
    }, [controller, stableLoadOptions, stableSource]);

    // The source above is loaded only when it changes. A player left with
    // no video in it while it still has one to show (stopped, its load
    // dropped along the way) sat on its spinner for good, until the page
    // was reloaded. Empty for a few seconds, it is loaded again.
    useEffect(() => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let reloads = 0;
      const sitsEmpty = () => {
        const { media } = controller.getSnapshot();
        return (
          !controller.destroyed &&
          media.lifecycle === "attached" &&
          media.source === null &&
          media.error === null
        );
      };
      const check = () => {
        if (!sitsEmpty()) {
          clearTimeout(timer);
          timer = undefined;
          return;
        }
        if (timer !== undefined || reloads >= EMPTY_PLAYER_RELOADS) return;
        timer = setTimeout(() => {
          timer = undefined;
          if (!sitsEmpty()) return;
          reloads += 1;
          void controller
            .load({
              source: stableSource,
              options: stableLoadOptions,
              autoPlay: autoPlayRef.current,
            })
            .catch(() => undefined);
        }, EMPTY_PLAYER_RELOAD_MS);
      };
      const unsubscribe = controller.subscribe(check);
      check();
      return () => {
        unsubscribe();
        clearTimeout(timer);
      };
    }, [controller, stableLoadOptions, stableSource]);

    const resolvedTheme = resolvePlayerTheme(theme);
    const themeStyle = {
      ...getPlayerThemeStyle(resolvedTheme),
      ...style,
    };

    return (
      <PlayerThemeProvider theme={resolvedTheme}>
        <PlayerControllerContext.Provider value={controller}>
          <PlayerInteractionModeProvider mobile={mobileInteraction}>
            <div
              {...containerProps}
              ref={setContainer}
              className={classNames(
                resolvedTheme.className,
                mobileInteraction || fullscreenSwipeActive
                  ? "touch-none"
                  : "touch-pan-y",
                // A touch screen in full screen (a tablet's, laid out as a
                // desktop) has nothing to scroll: every touch is the
                // player's. Allowed to pan, the browser took a pinch over as
                // soon as a finger was on a button, and the zoom stopped.
                "[@media(any-pointer:coarse)]:[:fullscreen_&]:touch-none! [@media(any-pointer:coarse)]:[[data-player-page-fullscreen]_&]:touch-none!",
                className,
              )}
              style={themeStyle}
              data-video-player-root=""
              data-player-theme={resolvedTheme.id}
              data-player-mobile-interaction={
                mobileInteraction ? "true" : "false"
              }
              data-player-fullscreen-swipe={
                fullscreenSwipeActive ? "true" : undefined
              }
              data-player-zoom-enabled={zoomEnabled}
              onClickCapture={(event) => {
                const controlLayerRequested =
                  event.target instanceof Element
                    ? event.target.closest("[data-video-player-control-layer]")
                    : null;
                const zoomResetRequested =
                  event.target instanceof Element &&
                  event.target.closest("[data-player-zoom-reset]") !== null;
                const pointerStartedWithHiddenControls =
                  controlsHiddenAtPointerDownRef.current &&
                  controlLayerRequested !== null &&
                  !zoomResetRequested &&
                  event.detail > 0;
                controlsHiddenAtPointerDownRef.current = false;
                const hiddenControlsRequested =
                  !zoomResetRequested &&
                  controlLayerRequested?.getAttribute("aria-hidden") === "true";
                if (
                  pointerStartedWithHiddenControls ||
                  hiddenControlsRequested
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  controller.setSettingsView("closed");
                  controller.setControlsVisible(true);
                  return;
                }
                if (
                  swipeAdjust.suppressLegacyTouch() ||
                  (zoomEnabled &&
                    !zoomResetRequested &&
                    (fullscreenSwipe.suppressLegacyTouch() ||
                      zoomGestures.suppressLegacyTouch()))
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  return;
                }
                onClickCapture?.(event);
              }}
              onPointerCancelCapture={(event) => {
                controlsHiddenAtPointerDownRef.current = false;
                onPointerCancelCapture?.(event);
                const adjustHandled = swipeAdjust.onPointerEnd(event);
                const fullscreenSwipeHandled =
                  zoomEnabled && fullscreenSwipe.onPointerEnd(event);
                const zoomHandled =
                  zoomEnabled && zoomGestures.onPointerEnd(event);
                if (adjustHandled || fullscreenSwipeHandled || zoomHandled) {
                  event.stopPropagation();
                }
              }}
              onPointerDownCapture={(event) => {
                controlsHiddenAtPointerDownRef.current =
                  !controller.getSnapshot().ui.controlsVisible;
                onPointerDownCapture?.(event);
                const adjustHandled =
                  !event.defaultPrevented && swipeAdjust.onPointerDown(event);
                const fullscreenSwipeHandled =
                  zoomEnabled &&
                  !adjustHandled &&
                  !event.defaultPrevented &&
                  fullscreenSwipe.onPointerDown(event);
                if (
                  adjustHandled ||
                  (zoomEnabled &&
                    !event.defaultPrevented &&
                    (fullscreenSwipeHandled ||
                      zoomGestures.onPointerDown(event)))
                ) {
                  event.stopPropagation();
                }
              }}
              onPointerMoveCapture={(event) => {
                onPointerMoveCapture?.(event);
                const adjustHandled =
                  !event.defaultPrevented && swipeAdjust.onPointerMove(event);
                const fullscreenSwipeHandled =
                  zoomEnabled &&
                  !adjustHandled &&
                  !event.defaultPrevented &&
                  fullscreenSwipe.onPointerMove(event);
                const zoomHandled =
                  zoomEnabled &&
                  !adjustHandled &&
                  !fullscreenSwipeHandled &&
                  !fullscreenSwipe.hasPendingGesture() &&
                  !event.defaultPrevented &&
                  zoomGestures.onPointerMove(event);
                if (
                  adjustHandled ||
                  (zoomEnabled && (fullscreenSwipeHandled || zoomHandled))
                ) {
                  event.stopPropagation();
                }
              }}
              onPointerUpCapture={(event) => {
                onPointerUpCapture?.(event);
                const adjustHandled = swipeAdjust.onPointerEnd(event);
                const fullscreenSwipeHandled =
                  zoomEnabled && fullscreenSwipe.onPointerEnd(event);
                const zoomHandled =
                  zoomEnabled && zoomGestures.onPointerEnd(event);
                if (adjustHandled || fullscreenSwipeHandled || zoomHandled) {
                  event.stopPropagation();
                }
              }}
              onTouchCancelCapture={(event) => {
                onTouchCancelCapture?.(event);
                const adjustHandled = swipeAdjust.onTouchEnd(event);
                const fullscreenSwipeHandled =
                  zoomEnabled && fullscreenSwipe.onTouchEnd(event);
                const zoomHandled =
                  zoomEnabled && zoomGestures.onTouchEnd(event);
                if (
                  adjustHandled ||
                  swipeAdjust.suppressLegacyTouch() ||
                  (zoomEnabled &&
                    (fullscreenSwipeHandled ||
                      zoomHandled ||
                      fullscreenSwipe.suppressLegacyTouch() ||
                      zoomGestures.suppressLegacyTouch()))
                ) {
                  event.stopPropagation();
                }
              }}
              onTouchEndCapture={(event) => {
                onTouchEndCapture?.(event);
                const adjustHandled = swipeAdjust.onTouchEnd(event);
                const fullscreenSwipeHandled =
                  zoomEnabled && fullscreenSwipe.onTouchEnd(event);
                const zoomHandled =
                  zoomEnabled && zoomGestures.onTouchEnd(event);
                if (
                  adjustHandled ||
                  swipeAdjust.suppressLegacyTouch() ||
                  (zoomEnabled &&
                    (fullscreenSwipeHandled ||
                      zoomHandled ||
                      fullscreenSwipe.suppressLegacyTouch() ||
                      zoomGestures.suppressLegacyTouch()))
                ) {
                  event.stopPropagation();
                }
              }}
              onTouchMoveCapture={(event) => {
                onTouchMoveCapture?.(event);
                const adjustHandled =
                  !event.defaultPrevented && swipeAdjust.onTouchMove(event);
                const fullscreenSwipeHandled =
                  zoomEnabled &&
                  !adjustHandled &&
                  !event.defaultPrevented &&
                  fullscreenSwipe.onTouchMove(event);
                const zoomHandled =
                  zoomEnabled &&
                  !adjustHandled &&
                  !fullscreenSwipeHandled &&
                  !fullscreenSwipe.hasPendingGesture() &&
                  !event.defaultPrevented &&
                  zoomGestures.onTouchMove(event);
                if (
                  adjustHandled ||
                  swipeAdjust.suppressLegacyTouch() ||
                  (zoomEnabled &&
                    (fullscreenSwipeHandled ||
                      zoomHandled ||
                      fullscreenSwipe.suppressLegacyTouch() ||
                      zoomGestures.suppressLegacyTouch()))
                ) {
                  event.stopPropagation();
                }
              }}
              onTouchStartCapture={(event) => {
                onTouchStartCapture?.(event);
                const adjustHandled =
                  !event.defaultPrevented && swipeAdjust.onTouchStart(event);
                const fullscreenSwipeHandled =
                  zoomEnabled &&
                  !adjustHandled &&
                  !event.defaultPrevented &&
                  fullscreenSwipe.onTouchStart(event);
                const zoomHandled =
                  zoomEnabled &&
                  !adjustHandled &&
                  !event.defaultPrevented &&
                  zoomGestures.onTouchStart(event);
                if (
                  adjustHandled ||
                  swipeAdjust.suppressLegacyTouch() ||
                  (zoomEnabled &&
                    (fullscreenSwipeHandled ||
                      zoomHandled ||
                      fullscreenSwipe.suppressLegacyTouch() ||
                      zoomGestures.suppressLegacyTouch()))
                ) {
                  event.stopPropagation();
                }
              }}
            >
              {children}
            </div>
          </PlayerInteractionModeProvider>
        </PlayerControllerContext.Provider>
      </PlayerThemeProvider>
    );
  },
);
