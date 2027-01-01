import {
  useCallback,
  useEffect,
  useRef,
  type PointerEvent,
  type TouchEvent,
} from "react";
import { playerRectOf, toPlayerPoint } from "../react/pageFullscreen";
import { usePlayerController } from "../react/context";
import { usePlayerState } from "../react/usePlayerState";
import { usePlayerMobileInteraction } from "../react/PlayerInteractionMode";
import { classNames } from "../utils/classNames";
import {
  MOBILE_SEEK_IDLE_DELAY_MS,
  seekFeedbackSeconds,
} from "./feedbackTiming";

const DOUBLE_TAP_WINDOW_MS = 300;
const LONG_PRESS_DELAY_MS = 500;
const TOUCH_MOVE_TOLERANCE_PX = 12;
/** Where the page drags over the picture itself (from 8px): not a hold. */
const PAGE_DRAG_TOLERANCE_PX = 7;

type SeekDirection = -1 | 1;

interface MobileSeekSequence {
  direction: SeekDirection;
  totalSeconds: number;
}

interface PausedScrubGesture {
  duration: number;
  startTime: number;
  startX: number;
  width: number;
}

interface PointerPressGesture {
  moved: boolean;
  pointerId: number;
  x: number;
  y: number;
}

export interface PlayerGestureSurfaceProps {
  className?: string;
  /**
   * When a double tap on one side seeks instead of toggling fullscreen.
   * "responsive" (the default): in the phone layout, and for any double tap
   * made with a finger or pen, so a tablet behaves like a phone while a
   * mouse double click still means fullscreen. "always": for a mouse too.
   */
  doubleTapSeek?: "always" | "responsive";
  /**
   * What a single tap on the picture does. "responsive": shows or hides the
   * controls in the phone layout and for any tap made with a finger or pen
   * (a tablet or a touch screen laptop too), and plays or pauses for a
   * mouse. A touch never pauses: that is left to the pause button. "none":
   * the page has its own answer to taps, double taps and drags over the
   * picture; only holding it still (2x, or a scrub while paused) is left.
   */
  emptyTapBehavior?:
    "none" | "responsive" | "toggle-controls" | "toggle-playback";
  /** Replaces what a single tap does; told which kind of pointer made it. */
  onEmptyTap?: (pointerType: string) => void;
  seekIntervalSeconds?: number;
}

const isDirectPointer = (pointerType: string) =>
  pointerType === "touch" || pointerType === "pen";

function shouldToggleControls(
  emptyTapBehavior: PlayerGestureSurfaceProps["emptyTapBehavior"],
  mobileInteraction: boolean,
  pointerType: string,
): boolean {
  return (
    emptyTapBehavior === "toggle-controls" ||
    (emptyTapBehavior === "responsive" &&
      (mobileInteraction || isDirectPointer(pointerType)))
  );
}

export function PlayerGestureSurface({
  className,
  doubleTapSeek = "responsive",
  emptyTapBehavior = "toggle-playback",
  onEmptyTap,
  seekIntervalSeconds = 10,
}: PlayerGestureSurfaceProps) {
  const controller = usePlayerController();
  const mobileInteraction = usePlayerMobileInteraction();
  const { ready, swipeAdjusting, zoomGestureActive } = usePlayerState(
    ({ media, ui }) => ({
      ready: media.lifecycle === "ready",
      // A volume or brightness swipe is under way (it shows its own level).
      swipeAdjusting:
        ui.hud?.variant === "swipe-volume" ||
        ui.hud?.variant === "swipe-brightness",
      zoomGestureActive: ui.zoom.gestureActive,
    }),
    (left, right) =>
      left.ready === right.ready &&
      left.swipeAdjusting === right.swipeAdjusting &&
      left.zoomGestureActive === right.zoomGestureActive,
  );
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mobileSeekTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{
    direction: SeekDirection;
    pointerType: string;
    timestamp: number;
  } | null>(null);
  const pressDirectionRef = useRef<SeekDirection>(1);
  const boostActiveRef = useRef(false);
  const priorRateRef = useRef(1);
  const pausedScrubRef = useRef<PausedScrubGesture | null>(null);
  const pointerPressRef = useRef<PointerPressGesture | null>(null);
  const pressGeometryRef = useRef({ startX: 0, width: 0 });
  const controlsVisibleBeforePressRef = useRef(true);
  // A finger press reaches the surface twice, as pointer events and as touch
  // events, and both paths can end it. It ends once: whichever comes first.
  // (A time window is not enough: on a phone the seek run by pointerup can
  // take longer than the gap to touchend, which then seeked a second time.)
  const touchPressRef = useRef({ completed: false, pointerDown: false });
  const touchGestureRef = useRef<{
    direction: SeekDirection;
    identifier: number;
    moved: boolean;
    x: number;
    y: number;
  } | null>(null);
  const mobileSeekSequenceRef = useRef<MobileSeekSequence | null>(null);

  const clearLongPressTimer = useCallback(() => {
    if (longPressTimerRef.current === null) return;
    clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = null;
  }, []);

  const clearSingleTapTimer = useCallback(() => {
    if (singleTapTimerRef.current === null) return;
    clearTimeout(singleTapTimerRef.current);
    singleTapTimerRef.current = null;
  }, []);

  const clearMobileSeekTimer = useCallback(() => {
    if (mobileSeekTimerRef.current === null) return;
    clearTimeout(mobileSeekTimerRef.current);
    mobileSeekTimerRef.current = null;
  }, []);

  const finishMobileSeekSequence = useCallback(() => {
    clearMobileSeekTimer();
    if (mobileSeekSequenceRef.current === null) return;
    mobileSeekSequenceRef.current = null;
    controller.clearHud();
    controller.setControlsVisible(true);
  }, [clearMobileSeekTimer, controller]);

  const applyMobileSeek = useCallback(
    (direction: SeekDirection) => {
      const seconds = Math.max(1, Math.round(seekIntervalSeconds));
      const activeSequence = mobileSeekSequenceRef.current;
      clearMobileSeekTimer();
      controller.setSettingsView("closed");
      controller.setControlsVisible(false);
      // Only what playback really moved counts: a tap back at 0:00 moves
      // nothing and adds nothing.
      const moved = Math.abs(controller.seekBy(direction * seconds));
      const totalSeconds =
        (activeSequence?.direction === direction
          ? activeSequence.totalSeconds
          : 0) + moved;

      mobileSeekSequenceRef.current = { direction, totalSeconds };
      const shown = seekFeedbackSeconds(totalSeconds, seconds);
      controller.showHud(`${direction < 0 ? "−" : "+"}${shown}`, {
        direction,
        variant: "mobile-seek",
      });
      mobileSeekTimerRef.current = setTimeout(
        finishMobileSeekSequence,
        MOBILE_SEEK_IDLE_DELAY_MS,
      );
    },
    [
      clearMobileSeekTimer,
      controller,
      finishMobileSeekSequence,
      seekIntervalSeconds,
    ],
  );

  const beginPausedScrub = useCallback(() => {
    const { media } = controller.getSnapshot();
    const { startX, width } = pressGeometryRef.current;
    if (
      !media.paused ||
      !Number.isFinite(media.duration) ||
      media.duration <= 0 ||
      width <= 0
    ) {
      return false;
    }

    pausedScrubRef.current = {
      duration: media.duration,
      startTime: media.currentTime,
      startX,
      width,
    };
    controller.setSettingsView("closed");
    controller.setPreviewTime(media.currentTime);
    controller.setScrubbing(true);
    return true;
  }, [controller]);

  // `x` is in the player's own axes (see `pressX`).
  const updatePausedScrub = useCallback(
    (x: number) => {
      const gesture = pausedScrubRef.current;
      if (!gesture) return false;
      const deltaTime =
        ((x - gesture.startX) / gesture.width) * gesture.duration;
      const nextTime = Math.min(
        gesture.duration,
        Math.max(0, gesture.startTime + deltaTime),
      );
      controller.setPreviewTime(nextTime);
      controller.seekTo(nextTime);
      return true;
    },
    [controller],
  );

  const endPausedScrub = useCallback(() => {
    clearLongPressTimer();
    if (pausedScrubRef.current === null) return false;
    pausedScrubRef.current = null;
    controller.setScrubbing(false);
    controller.setPreviewTime(null);
    controller.setControlsVisible(true);
    return true;
  }, [clearLongPressTimer, controller]);

  const beginBoost = useCallback(() => {
    if (boostActiveRef.current) return;
    const snapshot = controller.getSnapshot();
    const media = snapshot.media;
    if (media.paused) return;
    boostActiveRef.current = true;
    priorRateRef.current = media.playbackRate;
    controller.setSettingsView("closed");
    controller.setTemporarySpeedBoost(true);
    controller.setControlsVisible(false);
    controller.setPlaybackRate(2);
    controller.showHud("2× speed", { variant: "temporary-speed" });
  }, [controller]);

  const beginLongPress = useCallback(() => {
    if (controller.getSnapshot().media.paused) {
      beginPausedScrub();
      return;
    }
    beginBoost();
  }, [beginBoost, beginPausedScrub, controller]);

  const endBoost = useCallback(() => {
    clearLongPressTimer();
    if (!boostActiveRef.current) return false;
    boostActiveRef.current = false;
    controller.setPlaybackRate(priorRateRef.current);
    controller.setTemporarySpeedBoost(false);
    controller.setControlsVisible(controlsVisibleBeforePressRef.current);
    controller.clearHud();
    return true;
  }, [clearLongPressTimer, controller]);

  useEffect(
    () => () => {
      clearSingleTapTimer();
      clearMobileSeekTimer();
      lastTapRef.current = null;
      mobileSeekSequenceRef.current = null;
      endPausedScrub();
      endBoost();
    },
    [clearMobileSeekTimer, clearSingleTapTimer, endBoost, endPausedScrub],
  );

  const cancelCompetingGestures = useCallback(() => {
    clearLongPressTimer();
    clearSingleTapTimer();
    clearMobileSeekTimer();
    lastTapRef.current = null;
    mobileSeekSequenceRef.current = null;
    pointerPressRef.current = null;
    touchGestureRef.current = null;
    endPausedScrub();
    endBoost();
    controller.clearHud();
  }, [
    clearLongPressTimer,
    clearMobileSeekTimer,
    clearSingleTapTimer,
    controller,
    endBoost,
    endPausedScrub,
  ]);

  useEffect(() => {
    if (zoomGestureActive) cancelCompetingGestures();
  }, [cancelCompetingGestures, zoomGestureActive]);

  // A swipe along the edge that sets the volume or brightness is not a long
  // press: its moves never reach this surface (the swipe takes them), so the
  // press's timer ran out under the finger and the video went to 2x. Once
  // the swipe shows its level, the press is cancelled, and a 2x that had
  // already begun ends. Only a press that stays put and does not swipe holds
  // the video at 2x.
  useEffect(() => {
    if (!swipeAdjusting) return;
    clearLongPressTimer();
    pointerPressRef.current = null;
    touchGestureRef.current = null;
    endBoost();
  }, [clearLongPressTimer, endBoost, swipeAdjusting]);

  // Positions are read in the player's own axes: a player turned a quarter
  // for a page full screen has its left half at the top of the screen.
  const pressX = (
    element: HTMLButtonElement,
    point: { clientX: number; clientY: number },
  ) => toPlayerPoint(point.clientX, point.clientY, element).x;

  const getSeekDirection = (element: HTMLButtonElement, x: number) => {
    const bounds = playerRectOf(element);
    return x < bounds.left + bounds.width / 2 ? -1 : 1;
  };

  const scheduleSingleTap = useCallback(
    (direction: SeekDirection, timestamp: number, pointerType: string) => {
      lastTapRef.current = { direction, pointerType, timestamp };
      singleTapTimerRef.current = setTimeout(() => {
        singleTapTimerRef.current = null;
        lastTapRef.current = null;
        if (onEmptyTap) {
          onEmptyTap(pointerType);
          return;
        }
        if (
          shouldToggleControls(emptyTapBehavior, mobileInteraction, pointerType)
        ) {
          const shouldShowControls = !controlsVisibleBeforePressRef.current;
          if (!shouldShowControls) controller.setSettingsView("closed");
          controller.setControlsVisible(shouldShowControls);
          return;
        }
        void controller.togglePlayback().catch(() => undefined);
      }, DOUBLE_TAP_WINDOW_MS);
    },
    [controller, emptyTapBehavior, mobileInteraction, onEmptyTap],
  );

  const captureControlsVisibility = () => {
    controlsVisibleBeforePressRef.current =
      controller.getSnapshot().ui.controlsVisible;
  };

  const completePress = (direction: SeekDirection, pointerType: string) => {
    if (pointerType === "touch") {
      if (touchPressRef.current.completed) return;
      touchPressRef.current.completed = true;
    }
    const timestamp = Date.now();

    if (endPausedScrub()) {
      clearSingleTapTimer();
      lastTapRef.current = null;
      return;
    }

    if (endBoost()) {
      clearSingleTapTimer();
      lastTapRef.current = null;
      return;
    }

    if (emptyTapBehavior === "none") return;

    const seeksOnDoubleTap =
      doubleTapSeek === "always" ||
      mobileInteraction ||
      isDirectPointer(pointerType);

    if (mobileSeekSequenceRef.current !== null && seeksOnDoubleTap) {
      clearSingleTapTimer();
      lastTapRef.current = null;
      applyMobileSeek(direction);
      return;
    }

    const lastTap = lastTapRef.current;
    const isDoubleTapWindow =
      lastTap !== null &&
      lastTap.pointerType === pointerType &&
      timestamp - lastTap.timestamp <= DOUBLE_TAP_WINDOW_MS;
    const desktopDoubleTap = isDoubleTapWindow && !seeksOnDoubleTap;
    const mobileSeekDoubleTap =
      isDoubleTapWindow &&
      !desktopDoubleTap &&
      lastTap?.direction === direction;

    if (desktopDoubleTap) {
      clearSingleTapTimer();
      lastTapRef.current = null;
      void controller.toggleFullscreen().catch(() => undefined);
      return;
    }

    if (mobileSeekDoubleTap) {
      clearSingleTapTimer();
      lastTapRef.current = null;
      applyMobileSeek(direction);
      return;
    }

    if (lastTap !== null) {
      clearSingleTapTimer();
      if (
        !onEmptyTap &&
        !shouldToggleControls(emptyTapBehavior, mobileInteraction, pointerType)
      ) {
        void controller.togglePlayback().catch(() => undefined);
      }
    }
    scheduleSingleTap(direction, timestamp, pointerType);
  };

  const capturePressGeometry = (element: HTMLButtonElement, x: number) => {
    pressGeometryRef.current = {
      startX: x,
      width: playerRectOf(element).width,
    };
  };

  const moveTolerance =
    emptyTapBehavior === "none"
      ? PAGE_DRAG_TOLERANCE_PX
      : TOUCH_MOVE_TOLERANCE_PX;

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointerPressRef.current = {
      moved: false,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
    };
    const x = pressX(event.currentTarget, event);
    capturePressGeometry(event.currentTarget, x);
    pressDirectionRef.current = getSeekDirection(event.currentTarget, x);
    if (event.pointerType === "touch") {
      touchPressRef.current = { completed: false, pointerDown: true };
    }
    clearLongPressTimer();
    longPressTimerRef.current = setTimeout(beginLongPress, LONG_PRESS_DELAY_MS);
  };

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const gesture = pointerPressRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (pausedScrubRef.current !== null) {
      gesture.moved = true;
      updatePausedScrub(pressX(event.currentTarget, event));
      return;
    }
    if (
      Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) <=
      moveTolerance
    ) {
      return;
    }
    gesture.moved = true;
    endBoost();
  };

  const handlePointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    const gesture = pointerPressRef.current;
    const pausedScrubActive = pausedScrubRef.current !== null;
    if (pausedScrubActive) {
      updatePausedScrub(pressX(event.currentTarget, event));
    }
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
    pointerPressRef.current = null;
    if (gesture?.moved && !pausedScrubActive) {
      endBoost();
      return;
    }
    completePress(pressDirectionRef.current, event.pointerType);
  };

  const handleTouchStart = (event: TouchEvent<HTMLButtonElement>) => {
    const touch = event.changedTouches[0] ?? event.touches[0];
    if (!touch) return;
    // Without a pointerdown before it, this touch is a press of its own.
    if (!touchPressRef.current.pointerDown) {
      captureControlsVisibility();
      touchPressRef.current = { completed: false, pointerDown: false };
    }
    const x = pressX(event.currentTarget, touch);
    const direction = getSeekDirection(event.currentTarget, x);
    capturePressGeometry(event.currentTarget, x);
    pressDirectionRef.current = direction;
    touchGestureRef.current = {
      direction,
      identifier: touch.identifier,
      moved: false,
      x: touch.clientX,
      y: touch.clientY,
    };
    clearLongPressTimer();
    longPressTimerRef.current = setTimeout(beginLongPress, LONG_PRESS_DELAY_MS);
  };

  const handleTouchMove = (event: TouchEvent<HTMLButtonElement>) => {
    const gesture = touchGestureRef.current;
    if (!gesture) return;
    const touch = Array.from(event.touches).find(
      (candidate) => candidate.identifier === gesture.identifier,
    );
    if (!touch) return;
    if (pausedScrubRef.current !== null) {
      gesture.moved = true;
      if (pointerPressRef.current) pointerPressRef.current.moved = true;
      updatePausedScrub(pressX(event.currentTarget, touch));
      return;
    }
    if (
      Math.hypot(touch.clientX - gesture.x, touch.clientY - gesture.y) <=
      moveTolerance
    ) {
      return;
    }
    gesture.moved = true;
    if (pointerPressRef.current) pointerPressRef.current.moved = true;
    endBoost();
  };

  const handleTouchEnd = (event: TouchEvent<HTMLButtonElement>) => {
    const gesture = touchGestureRef.current;
    touchGestureRef.current = null;
    touchPressRef.current.pointerDown = false;
    if (pausedScrubRef.current !== null) {
      const touch = Array.from(event.changedTouches).find(
        (candidate) => candidate.identifier === gesture?.identifier,
      );
      if (touch) updatePausedScrub(pressX(event.currentTarget, touch));
      completePress(gesture?.direction ?? pressDirectionRef.current, "touch");
      return;
    }
    if (!gesture || gesture.moved) {
      endBoost();
      return;
    }
    completePress(gesture.direction, "touch");
  };

  const surfaceLabel =
    emptyTapBehavior === "toggle-controls"
      ? "Show or hide video controls"
      : emptyTapBehavior === "responsive"
        ? "Play or pause video; tap to show controls"
        : "Play or pause video";

  return (
    <button
      type="button"
      disabled={!ready}
      aria-hidden={ready ? undefined : true}
      data-player-zoom-surface=""
      data-player-shortcut-surface=""
      data-player-ready={ready ? "true" : "false"}
      className={classNames(
        "absolute inset-0 z-0 !cursor-[inherit] !rounded-none border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white",
        mobileInteraction
          ? "touch-none"
          : "touch-pan-y [[data-player-fullscreen-swipe=true]_&]:touch-none",
        className,
      )}
      aria-label={surfaceLabel}
      onPointerDownCapture={captureControlsVisibility}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        cancelCompetingGestures();
      }}
      // Something else took the pointer over mid-press (a drag of the mini
      // player does): the press is over, and must not end as a tap or leave
      // its long-press timer to fire later.
      onLostPointerCapture={(event) => {
        const gesture = pointerPressRef.current;
        if (!gesture || gesture.pointerId !== event.pointerId) return;
        pointerPressRef.current = null;
        if (touchGestureRef.current) touchGestureRef.current.moved = true;
        if (!endPausedScrub()) endBoost();
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse") return;
        if (!endPausedScrub()) endBoost();
      }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={() => {
        touchPressRef.current.pointerDown = false;
        cancelCompetingGestures();
      }}
      onContextMenu={(event) => event.preventDefault()}
    />
  );
}
