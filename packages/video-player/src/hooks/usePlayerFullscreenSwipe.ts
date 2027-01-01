import {
  useCallback,
  useEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
} from "react";
import {
  PAGE_FULLSCREEN_CHANGE_EVENT,
  playerRectOf,
  toPlayerPoint,
} from "../react/pageFullscreen";
import {
  canAdjustElementVolume,
  resolveSwipeAdjustmentZone,
} from "./usePlayerSwipeAdjustments";
import type { PlayerController } from "../react/PlayerController";
import type { PlayerZoomState } from "../react/playerState";

const DIRECTION_LOCK_DISTANCE_PX = 12;
const DIRECTION_DOMINANCE = 1.15;
const ENTER_PREVIEW_SCALE_DELTA = 0.18;
const EXIT_PREVIEW_SCALE_DELTA = 0.15;
const FLICK_COMMIT_DISTANCE_PX = 32;
const FLICK_COMMIT_DURATION_MS = 300;
const POINTER_TOUCH_DEDUPE_MS = 90;
const SWIPE_COMMIT_DISTANCE_RATIO = 0.22;
const SWIPE_COMMIT_MAX_PX = 96;
const SWIPE_COMMIT_MIN_PX = 48;
const TRANSITION_DURATION_MS = 220;
const FULLSCREEN_SWIPE_IGNORE_SELECTOR = [
  "[data-player-fullscreen-swipe-ignore]",
  "[data-video-player-mobile-sheet]",
  '[role="slider"]',
  '[role="menu"]',
  '[role="dialog"]',
].join(",");

interface GesturePoint {
  x: number;
  y: number;
}

interface FullscreenSwipeGesture {
  active: boolean;
  fullscreen: boolean;
  height: number;
  initialZoom: PlayerZoomState;
  lastX: number;
  lastY: number;
  pointerId: number;
  startedAt: number;
  startX: number;
  startY: number;
}

interface FullscreenSwipeHandlers {
  hasPendingGesture: () => boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => boolean;
  onPointerEnd: (event: ReactPointerEvent<HTMLElement>) => boolean;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => boolean;
  onTouchEnd: (event: ReactTouchEvent<HTMLElement>) => boolean;
  onTouchMove: (event: ReactTouchEvent<HTMLElement>) => boolean;
  onTouchStart: (event: ReactTouchEvent<HTMLElement>) => boolean;
  suppressLegacyTouch: () => boolean;
}

function getPlayerRoot(element: HTMLElement): HTMLElement {
  return element.closest<HTMLElement>("[data-video-player-root]") ?? element;
}

function isFullscreenSwipeIgnored(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest(FULLSCREEN_SWIPE_IGNORE_SELECTOR))
  );
}

/**
 * Marks the controls along the player's top edge. In full screen a swipe
 * that starts above the bottom of any of them (the edge itself and any
 * safe area included) is left alone: on a phone that is where a finger
 * pulls down the system's notification shade, not the video. Measured
 * where the controls are laid out, so it holds while they are hidden too.
 */
const FULLSCREEN_SWIPE_TOP_ZONE_SELECTOR =
  "[data-player-fullscreen-swipe-top-zone]";

function startsInFullscreenTopZone(root: HTMLElement, y: number): boolean {
  const top = playerRectOf(root).top;
  let zoneBottom = top;
  for (const element of root.querySelectorAll<HTMLElement>(
    FULLSCREEN_SWIPE_TOP_ZONE_SELECTOR,
  )) {
    const bounds = playerRectOf(element);
    if (bounds.height > 0) zoneBottom = Math.max(zoneBottom, bounds.bottom);
  }
  return y < zoneBottom;
}

/**
 * A pointer position in the player's own axes, so "down" is down on the
 * video even while a page full screen turns it a quarter (pageFullscreen.ts).
 */
function gesturePoint(
  element: HTMLElement,
  point: { clientX: number; clientY: number },
): GesturePoint {
  return toPlayerPoint(point.clientX, point.clientY, element);
}

function preventDefaultIfCancelable(event: {
  cancelable: boolean;
  preventDefault(): void;
}): void {
  if (event.cancelable) event.preventDefault();
}

function resolveSwipeEndPoint(
  gesture: Pick<FullscreenSwipeGesture, "lastX" | "lastY">,
  point: GesturePoint,
  cancelled: boolean,
): GesturePoint {
  if (
    cancelled &&
    point.x === 0 &&
    point.y === 0 &&
    Math.hypot(gesture.lastX, gesture.lastY) > 40
  ) {
    return { x: gesture.lastX, y: gesture.lastY };
  }
  return point;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

export interface FullscreenSwipeReleaseInput {
  cancelled: boolean;
  elapsedMs: number;
  fullscreen: boolean;
  height: number;
  lastX: number;
  lastY: number;
  point: GesturePoint;
  startY: number;
}

/**
 * Resolves whether an active fullscreen swipe gesture should commit or snap
 * back, including touch drags cancelled when the finger reaches a system edge.
 */
export function evaluateFullscreenSwipeRelease({
  cancelled,
  elapsedMs,
  fullscreen,
  height,
  lastX,
  lastY,
  point,
  startY,
}: FullscreenSwipeReleaseInput): boolean {
  const effectivePoint = resolveSwipeEndPoint(
    { lastX, lastY },
    point,
    cancelled,
  );
  const distance = fullscreen
    ? effectivePoint.y - startY
    : startY - effectivePoint.y;
  const commitDistance = clamp(
    height * SWIPE_COMMIT_DISTANCE_RATIO,
    SWIPE_COMMIT_MIN_PX,
    SWIPE_COMMIT_MAX_PX,
  );
  const flicked =
    elapsedMs <= FLICK_COMMIT_DURATION_MS &&
    distance >= FLICK_COMMIT_DISTANCE_PX;
  const canceledIntoTopBezel =
    cancelled &&
    flicked &&
    !fullscreen &&
    (effectivePoint.y <= 32 || lastY <= 32);
  return cancelled
    ? distance >= commitDistance || canceledIntoTopBezel
    : distance >= commitDistance || flicked;
}

export function usePlayerFullscreenSwipe(
  controller: PlayerController,
  enabled: boolean,
  options: { avoidEdgeAdjustZones?: boolean } = {},
): FullscreenSwipeHandlers {
  const avoidEdgeAdjustZones = options.avoidEdgeAdjustZones ?? false;
  const swipeRef = useRef<FullscreenSwipeGesture | null>(null);
  const transitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPointerEventAtRef = useRef(Number.NEGATIVE_INFINITY);
  const suppressLegacyTouchUntilRef = useRef(Number.NEGATIVE_INFINITY);

  const clearTransitionTimer = useCallback(() => {
    if (transitionTimerRef.current === null) return;
    clearTimeout(transitionTimerRef.current);
    transitionTimerRef.current = null;
  }, []);

  const scheduleTransitionEnd = useCallback(() => {
    clearTransitionTimer();
    transitionTimerRef.current = setTimeout(() => {
      transitionTimerRef.current = null;
      controller.setZoomState({ transitioning: false });
    }, TRANSITION_DURATION_MS);
  }, [clearTransitionTimer, controller]);

  const restoreInitialZoom = useCallback(
    (gesture: FullscreenSwipeGesture) => {
      controller.setZoomState({
        ...gesture.initialZoom,
        feedbackVisible: false,
        gestureActive: false,
        transitioning: true,
      });
      scheduleTransitionEnd();
    },
    [controller, scheduleTransitionEnd],
  );

  const cancelSwipe = useCallback(
    (restoreControls: boolean) => {
      const gesture = swipeRef.current;
      swipeRef.current = null;
      if (!gesture?.active) return false;
      restoreInitialZoom(gesture);
      if (restoreControls) controller.setControlsVisible(true);
      return true;
    },
    [controller, restoreInitialZoom],
  );

  const prepareSwipe = useCallback(
    (element: HTMLElement, pointerId: number, point: GesturePoint) => {
      if (!enabled) return;
      const { ui } = controller.getSnapshot();
      if (!ui.fullscreen && ui.zoom.scale > 1.001) return;
      const root = getPlayerRoot(element);
      const bounds = playerRectOf(root);
      if (bounds.height <= 0) return;
      if (ui.fullscreen && startsInFullscreenTopZone(root, point.y)) return;
      if (avoidEdgeAdjustZones && ui.fullscreen && bounds.width > 0) {
        const edgeZone = resolveSwipeAdjustmentZone(point.x, bounds);
        if (
          edgeZone === "brightness" ||
          (edgeZone === "volume" && canAdjustElementVolume())
        ) {
          return;
        }
      }
      swipeRef.current = {
        active: false,
        fullscreen: ui.fullscreen,
        height: bounds.height,
        initialZoom: ui.zoom,
        lastX: point.x,
        lastY: point.y,
        pointerId,
        startedAt: Date.now(),
        startX: point.x,
        startY: point.y,
      };
    },
    [avoidEdgeAdjustZones, controller, enabled],
  );

  const updateSwipe = useCallback(
    (pointerId: number, point: GesturePoint) => {
      const gesture = swipeRef.current;
      if (!gesture || gesture.pointerId !== pointerId) return false;
      const deltaX = point.x - gesture.startX;
      const deltaY = point.y - gesture.startY;
      const verticalDistance = Math.abs(deltaY);
      gesture.lastX = point.x;
      gesture.lastY = point.y;

      if (!gesture.active) {
        if (Math.hypot(deltaX, deltaY) < DIRECTION_LOCK_DISTANCE_PX) {
          return false;
        }
        const correctDirection = gesture.fullscreen ? deltaY > 0 : deltaY < 0;
        const verticalIntent =
          verticalDistance >= Math.abs(deltaX) * DIRECTION_DOMINANCE;
        if (!correctDirection || !verticalIntent) {
          swipeRef.current = null;
          return false;
        }

        gesture.active = true;
        clearTransitionTimer();
        controller.setSettingsView("closed");
        controller.setControlsVisible(false);
      }

      const commitDistance = clamp(
        gesture.height * SWIPE_COMMIT_DISTANCE_RATIO,
        SWIPE_COMMIT_MIN_PX,
        SWIPE_COMMIT_MAX_PX,
      );
      const directionalDistance = gesture.fullscreen ? deltaY : -deltaY;
      const progress = clamp(directionalDistance / commitDistance, 0, 1);
      const scaleMultiplier = gesture.fullscreen
        ? 1 - EXIT_PREVIEW_SCALE_DELTA * progress
        : 1 + ENTER_PREVIEW_SCALE_DELTA * progress;
      const scale = gesture.initialZoom.scale * scaleMultiplier;
      const panY =
        gesture.initialZoom.panY +
        ((gesture.initialZoom.scale - scale) * gesture.height) / 2;
      controller.setZoomState({
        feedbackVisible: false,
        gestureActive: true,
        panX: gesture.initialZoom.panX,
        panY,
        scale,
        transitioning: false,
      });
      return true;
    },
    [clearTransitionTimer, controller],
  );

  const finishSwipe = useCallback(
    (pointerId: number, point: GesturePoint, cancelled: boolean) => {
      const gesture = swipeRef.current;
      if (!gesture || gesture.pointerId !== pointerId) return false;
      if (!gesture.active) {
        swipeRef.current = null;
        return false;
      }
      const effectivePoint = resolveSwipeEndPoint(gesture, point, cancelled);
      if (!cancelled) updateSwipe(gesture.pointerId, effectivePoint);
      swipeRef.current = null;

      const committed = evaluateFullscreenSwipeRelease({
        cancelled,
        elapsedMs: Date.now() - gesture.startedAt,
        fullscreen: gesture.fullscreen,
        height: gesture.height,
        lastX: gesture.lastX,
        lastY: gesture.lastY,
        point: effectivePoint,
        startY: gesture.startY,
      });

      if (!committed) {
        restoreInitialZoom(gesture);
        controller.setControlsVisible(true);
        return true;
      }

      clearTransitionTimer();
      controller.setZoomState({
        feedbackVisible: false,
        gestureActive: false,
        panX: 0,
        panY: 0,
        scale: 1,
        transitioning: false,
      });
      controller.setControlsVisible(true);
      const fullscreenAction = gesture.fullscreen
        ? controller.exitFullscreen()
        : controller.enterFullscreen({ pageFallback: true });
      void fullscreenAction.catch(() => undefined);
      return true;
    },
    [clearTransitionTimer, controller, restoreInitialZoom, updateSwipe],
  );

  useEffect(
    () => () => {
      clearTransitionTimer();
      swipeRef.current = null;
    },
    [clearTransitionTimer],
  );

  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") {
      return undefined;
    }
    const resetInterruptedGesture = () => {
      clearTransitionTimer();
      const gesture = swipeRef.current;
      swipeRef.current = null;
      suppressLegacyTouchUntilRef.current = Number.NEGATIVE_INFINITY;
      if (!gesture?.active) return;
      controller.setZoomState({
        feedbackVisible: false,
        gestureActive: false,
        transitioning: false,
      });
      controller.setControlsVisible(true);
    };
    const handleBlur = () => {
      if (swipeRef.current) resetInterruptedGesture();
    };
    document.addEventListener("fullscreenchange", resetInterruptedGesture);
    document.addEventListener(
      "webkitfullscreenchange",
      resetInterruptedGesture,
    );
    document.addEventListener(
      PAGE_FULLSCREEN_CHANGE_EVENT,
      resetInterruptedGesture,
    );
    window.addEventListener("blur", handleBlur);
    return () => {
      document.removeEventListener("fullscreenchange", resetInterruptedGesture);
      document.removeEventListener(
        "webkitfullscreenchange",
        resetInterruptedGesture,
      );
      document.removeEventListener(
        PAGE_FULLSCREEN_CHANGE_EVENT,
        resetInterruptedGesture,
      );
      window.removeEventListener("blur", handleBlur);
    };
  }, [clearTransitionTimer, controller]);

  useEffect(() => {
    if (!enabled) cancelSwipe(true);
  }, [cancelSwipe, enabled]);

  // A swipe holds the legacy touch events back until it ends. One whose end
  // never came (the system took the touch over) must not keep every later
  // tap and click on the player swallowed: a new finger with no swipe under
  // way lets them through again.
  const clearStaleLegacyTouchSuppression = () => {
    if (
      !swipeRef.current?.active &&
      suppressLegacyTouchUntilRef.current === Number.POSITIVE_INFINITY
    ) {
      suppressLegacyTouchUntilRef.current = Number.NEGATIVE_INFINITY;
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (!enabled || event.pointerType !== "touch") return false;
    if (event.isPrimary) clearStaleLegacyTouchSuppression();
    lastPointerEventAtRef.current = Date.now();
    if (isFullscreenSwipeIgnored(event.target)) {
      cancelSwipe(false);
      return false;
    }
    if (swipeRef.current !== null) cancelSwipe(false);
    // A second finger is a pinch's, never a swipe's. It used to start one
    // when the first finger's swipe had already been given up (it moved
    // first, or lay at a side), and then the zoom got no moves at all.
    if (!event.isPrimary) return false;
    prepareSwipe(
      event.currentTarget,
      event.pointerId,
      gesturePoint(event.currentTarget, event),
    );
    return false;
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!enabled || event.pointerType !== "touch") return false;
    lastPointerEventAtRef.current = Date.now();
    const handled = updateSwipe(
      event.pointerId,
      gesturePoint(event.currentTarget, event),
    );
    if (handled) preventDefaultIfCancelable(event);
    return handled;
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLElement>) => {
    if (!enabled || event.pointerType !== "touch") return false;
    lastPointerEventAtRef.current = Date.now();
    const handled = finishSwipe(
      event.pointerId,
      gesturePoint(event.currentTarget, event),
      event.type === "pointercancel",
    );
    if (handled) {
      preventDefaultIfCancelable(event);
      suppressLegacyTouchUntilRef.current =
        Date.now() + POINTER_TOUCH_DEDUPE_MS;
    }
    return handled;
  };

  const legacyTouchIsPointerBacked = () =>
    Date.now() - lastPointerEventAtRef.current < POINTER_TOUCH_DEDUPE_MS;

  const onTouchStart = (event: ReactTouchEvent<HTMLElement>) => {
    if (event.touches.length === 1) clearStaleLegacyTouchSuppression();
    if (!enabled || legacyTouchIsPointerBacked()) return false;
    if (isFullscreenSwipeIgnored(event.target)) {
      cancelSwipe(false);
      return false;
    }
    if (event.touches.length !== 1) {
      cancelSwipe(false);
      return false;
    }
    const touch = event.touches[0];
    if (!touch) return false;
    prepareSwipe(
      event.currentTarget,
      touch.identifier,
      gesturePoint(event.currentTarget, touch),
    );
    return false;
  };

  const onTouchMove = (event: ReactTouchEvent<HTMLElement>) => {
    if (!enabled || legacyTouchIsPointerBacked()) return false;
    const gesture = swipeRef.current;
    const touch = Array.from(event.touches).find(
      (candidate) => candidate.identifier === gesture?.pointerId,
    );
    if (!touch) return false;
    const handled = updateSwipe(
      touch.identifier,
      gesturePoint(event.currentTarget, touch),
    );
    if (handled) {
      suppressLegacyTouchUntilRef.current = Number.POSITIVE_INFINITY;
    }
    return handled;
  };

  const onTouchEnd = (event: ReactTouchEvent<HTMLElement>) => {
    if (!enabled || legacyTouchIsPointerBacked()) return false;
    const gesture = swipeRef.current;
    if (!gesture) return false;
    const touch = Array.from(event.changedTouches).find(
      (candidate) => candidate.identifier === gesture.pointerId,
    );
    if (!touch && event.type !== "touchcancel") return false;
    const handled = finishSwipe(
      gesture.pointerId,
      touch
        ? gesturePoint(event.currentTarget, touch)
        : { x: gesture.lastX, y: gesture.lastY },
      event.type === "touchcancel",
    );
    suppressLegacyTouchUntilRef.current = handled
      ? Date.now() + POINTER_TOUCH_DEDUPE_MS
      : Number.NEGATIVE_INFINITY;
    return handled;
  };

  return {
    hasPendingGesture: () => swipeRef.current !== null,
    onPointerDown,
    onPointerEnd,
    onPointerMove,
    onTouchEnd,
    onTouchMove,
    onTouchStart,
    suppressLegacyTouch: () =>
      Boolean(swipeRef.current?.active) ||
      Date.now() < suppressLegacyTouchUntilRef.current,
  };
}
