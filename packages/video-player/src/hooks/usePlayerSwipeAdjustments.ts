import {
  useCallback,
  useEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
} from "react";
import { playerRectOf, toPlayerPoint } from "../react/pageFullscreen";
import type { PlayerController } from "../react/PlayerController";
import { MIN_PLAYER_BRIGHTNESS } from "../react/playerState";

/** Horizontal edge share reserved for left brightness / right volume swipes. */
export const SWIPE_EDGE_ZONE_RATIO = 0.3;
/**
 * The most an edge zone reaches in: about a thumb's reach from the screen's
 * side (roughly 2 cm), so a swipe anywhere nearer the middle is not taken
 * for a volume or brightness one. On a narrow player the ratio is smaller.
 */
export const SWIPE_EDGE_ZONE_MAX_PX = 88;
const DIRECTION_LOCK_DISTANCE_PX = 12;
const DIRECTION_DOMINANCE = 1.15;
const POINTER_TOUCH_DEDUPE_MS = 90;
/** Vertical travel share (~55% of player height) across full 0..100% range. */
const FULL_RANGE_HEIGHT_RATIO = 0.55;
const FULLSCREEN_SWIPE_TOP_ZONE_SELECTOR =
  "[data-player-fullscreen-swipe-top-zone]";
const ADJUSTMENT_IGNORE_SELECTOR = [
  "[data-player-fullscreen-swipe-ignore]",
  "[data-video-player-mobile-sheet]",
  "[data-video-player-control-layer]",
  "[data-player-timeline-layer]",
  '[role="slider"]',
  '[role="menu"]',
  '[role="dialog"]',
].join(",");

export type SwipeAdjustmentMode = "fullscreen" | "always" | "off";
export type SwipeAdjustmentKind = "brightness" | "volume";

interface GesturePoint {
  x: number;
  y: number;
}

interface ActiveAdjustmentGesture {
  active: boolean;
  height: number;
  kind: SwipeAdjustmentKind;
  pointerId: number;
  startValue: number;
  startX: number;
  startY: number;
  wasMuted: boolean;
}

let cachedVolumeAdjustable: boolean | undefined;

/**
 * Whether `<video>.volume` is writable in this browser (Android/Desktop web
 * and WebView allow adjusting it; iOS WebKit locks hardware volume).
 */
export function canAdjustElementVolume(): boolean {
  if (cachedVolumeAdjustable !== undefined) return cachedVolumeAdjustable;
  if (typeof document === "undefined") return true;
  try {
    const probe = document.createElement("video");
    probe.volume = 0.5;
    cachedVolumeAdjustable = probe.volume === 0.5;
  } catch {
    cachedVolumeAdjustable = true;
  }
  return cachedVolumeAdjustable;
}

/**
 * Determines which edge adjustment owns horizontal position `x` inside `rect`:
 * a thumb's width (at most 30%) from the left -> "brightness", the same from
 * the right -> "volume", the rest -> null.
 */
export function resolveSwipeAdjustmentZone(
  x: number,
  rect: { left: number; width: number },
): SwipeAdjustmentKind | null {
  if (!(rect.width > 0) || !Number.isFinite(x)) return null;
  const zone = Math.min(
    rect.width * SWIPE_EDGE_ZONE_RATIO,
    SWIPE_EDGE_ZONE_MAX_PX,
  );
  const fromLeft = x - rect.left;
  if (fromLeft < zone) return "brightness";
  if (fromLeft > rect.width - zone) return "volume";
  return null;
}

/**
 * Maps vertical finger displacement (`deltaY < 0` upward increases level) to a
 * rounded 0..1 level clamped between `minValue` and `maxValue`.
 */
export function computeSwipeAdjustmentValue({
  startValue,
  deltaY,
  height,
  minValue = 0,
  maxValue = 1,
  dragSpanRatio = FULL_RANGE_HEIGHT_RATIO,
}: {
  startValue: number;
  deltaY: number;
  height: number;
  minValue?: number;
  maxValue?: number;
  dragSpanRatio?: number;
}): number {
  const effectiveHeight = Math.max(120, height * dragSpanRatio);
  const deltaRatio = -deltaY / effectiveHeight;
  const raw = startValue + deltaRatio * (maxValue - minValue);
  const clamped = Math.min(maxValue, Math.max(minValue, raw));
  return Math.round(clamped * 100) / 100;
}

function getPlayerRoot(element: HTMLElement): HTMLElement {
  return element.closest<HTMLElement>("[data-video-player-root]") ?? element;
}

function isIgnoredTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    Boolean(target.closest(ADJUSTMENT_IGNORE_SELECTOR))
  );
}

function startsInTopZone(root: HTMLElement, y: number): boolean {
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

function preventDefaultIfCancelable(event: {
  cancelable: boolean;
  preventDefault(): void;
}): void {
  if (event.cancelable) event.preventDefault();
}

export interface SwipeAdjustmentHandlers {
  hasPendingGesture: () => boolean;
  isActive: () => boolean;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => boolean;
  onPointerMove: (event: ReactPointerEvent<HTMLElement>) => boolean;
  onPointerEnd: (event: ReactPointerEvent<HTMLElement>) => boolean;
  onTouchStart: (event: ReactTouchEvent<HTMLElement>) => boolean;
  onTouchMove: (event: ReactTouchEvent<HTMLElement>) => boolean;
  onTouchEnd: (event: ReactTouchEvent<HTMLElement>) => boolean;
  suppressLegacyTouch: () => boolean;
}

export interface UsePlayerSwipeAdjustmentsOptions {
  enabled: boolean;
  mode?: SwipeAdjustmentMode;
  onBrightnessChange?: (brightness: number) => void;
}

/**
 * Vertical touch swipes in fullscreen on the left 30% (brightness) and right
 * 30% (volume) of the video surface, leaving the center band for fullscreen swipe,
 * taps, seek double-taps, and long-press boosts.
 */
export function usePlayerSwipeAdjustments(
  controller: PlayerController,
  {
    enabled,
    mode = "fullscreen",
    onBrightnessChange,
  }: UsePlayerSwipeAdjustmentsOptions,
): SwipeAdjustmentHandlers {
  const gestureRef = useRef<ActiveAdjustmentGesture | null>(null);
  const lastPointerEventAtRef = useRef(Number.NEGATIVE_INFINITY);
  const suppressLegacyTouchUntilRef = useRef(Number.NEGATIVE_INFINITY);
  const onBrightnessRef = useRef(onBrightnessChange);

  useEffect(() => {
    onBrightnessRef.current = onBrightnessChange;
  }, [onBrightnessChange]);

  const isModeAllowed = useCallback(() => {
    if (!enabled || mode === "off") return false;
    const { ui } = controller.getSnapshot();
    if (ui.controlsLocked || ui.zoom.scale > 1.001) return false;
    return mode === "always" || ui.fullscreen;
  }, [controller, enabled, mode]);

  const cancelGesture = useCallback(() => {
    gestureRef.current = null;
  }, []);

  const prepare = useCallback(
    (element: HTMLElement, pointerId: number, point: GesturePoint) => {
      if (!isModeAllowed()) return;
      const root = getPlayerRoot(element);
      const rect = playerRectOf(root);
      if (rect.width <= 0 || rect.height <= 0) return;
      if (startsInTopZone(root, point.y)) return;

      const kind = resolveSwipeAdjustmentZone(point.x, rect);
      if (!kind) return;
      // The phone's media volume can be changed where the element's cannot.
      if (
        kind === "volume" &&
        !controller.usesSystemVolume() &&
        !canAdjustElementVolume()
      ) {
        return;
      }

      const snapshot = controller.getSnapshot();
      const startValue =
        kind === "brightness"
          ? snapshot.ui.brightness
          : snapshot.media.muted
            ? 0
            : controller.getUserVolume();

      gestureRef.current = {
        active: false,
        height: rect.height,
        kind,
        pointerId,
        startValue,
        startX: point.x,
        startY: point.y,
        wasMuted: snapshot.media.muted,
      };
    },
    [controller, isModeAllowed],
  );

  const update = useCallback(
    (pointerId: number, point: GesturePoint): boolean => {
      const gesture = gestureRef.current;
      if (!gesture || gesture.pointerId !== pointerId) return false;

      const deltaX = point.x - gesture.startX;
      const deltaY = point.y - gesture.startY;
      const verticalDistance = Math.abs(deltaY);

      if (!gesture.active) {
        if (Math.hypot(deltaX, deltaY) < DIRECTION_LOCK_DISTANCE_PX) {
          return false;
        }
        const verticalIntent =
          verticalDistance >= Math.abs(deltaX) * DIRECTION_DOMINANCE;
        if (!verticalIntent) {
          gestureRef.current = null;
          return false;
        }
        gesture.active = true;
        controller.setSettingsView("closed");
        // The screen's level may have come in since the finger went down
        // (read on entering fullscreen); the swipe starts from it.
        if (gesture.kind === "brightness") {
          gesture.startValue = controller.getSnapshot().ui.brightness;
        }
      }

      if (gesture.kind === "brightness") {
        const next = computeSwipeAdjustmentValue({
          startValue: gesture.startValue,
          deltaY,
          height: gesture.height,
          minValue: MIN_PLAYER_BRIGHTNESS,
          maxValue: 1,
        });
        controller.setBrightness(next);
        onBrightnessRef.current?.(next);
        controller.showHud(`${Math.round(next * 100)}%`, {
          variant: "swipe-brightness",
          level: next,
        });
      } else {
        const next = computeSwipeAdjustmentValue({
          startValue: gesture.startValue,
          deltaY,
          height: gesture.height,
          minValue: 0,
          maxValue: 1,
        });
        if (gesture.wasMuted && next > 0) {
          controller.setMuted(false);
          gesture.wasMuted = false;
        }
        controller.setUserVolume(next);
        controller.showHud(`${Math.round(next * 100)}%`, {
          variant: "swipe-volume",
          level: next,
        });
      }
      return true;
    },
    [controller],
  );

  const finish = useCallback((pointerId: number): boolean => {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== pointerId) return false;
    const wasActive = gesture.active;
    gestureRef.current = null;
    return wasActive;
  }, []);

  useEffect(() => {
    if (!enabled) cancelGesture();
  }, [cancelGesture, enabled]);

  const clearStaleSuppression = () => {
    if (
      !gestureRef.current?.active &&
      suppressLegacyTouchUntilRef.current === Number.POSITIVE_INFINITY
    ) {
      suppressLegacyTouchUntilRef.current = Number.NEGATIVE_INFINITY;
    }
  };

  const legacyTouchIsPointerBacked = () =>
    Date.now() - lastPointerEventAtRef.current < POINTER_TOUCH_DEDUPE_MS;

  const isTouchLike = (pointerType: string) =>
    pointerType === "touch" || pointerType === "pen";

  const onPointerDown = (event: ReactPointerEvent<HTMLElement>) => {
    if (!isTouchLike(event.pointerType) || !isModeAllowed()) return false;
    if (event.isPrimary) clearStaleSuppression();
    lastPointerEventAtRef.current = Date.now();
    if (isIgnoredTarget(event.target)) {
      cancelGesture();
      return false;
    }
    if (
      !event.isPrimary ||
      (gestureRef.current && gestureRef.current.pointerId !== event.pointerId)
    ) {
      // Multi-touch cancels single-finger edge adjustment so pinch zoom wins,
      // and a second finger never starts one.
      cancelGesture();
      return false;
    }
    prepare(
      event.currentTarget,
      event.pointerId,
      toPlayerPoint(event.clientX, event.clientY, event.currentTarget),
    );
    return false;
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    if (!isTouchLike(event.pointerType)) return false;
    lastPointerEventAtRef.current = Date.now();
    const handled = update(
      event.pointerId,
      toPlayerPoint(event.clientX, event.clientY, event.currentTarget),
    );
    if (handled) preventDefaultIfCancelable(event);
    return handled;
  };

  const onPointerEnd = (event: ReactPointerEvent<HTMLElement>) => {
    if (!isTouchLike(event.pointerType)) return false;
    lastPointerEventAtRef.current = Date.now();
    const handled = finish(event.pointerId);
    if (handled) {
      preventDefaultIfCancelable(event);
      suppressLegacyTouchUntilRef.current =
        Date.now() + POINTER_TOUCH_DEDUPE_MS;
    }
    return handled;
  };

  const onTouchStart = (event: ReactTouchEvent<HTMLElement>) => {
    if (event.touches.length === 1) clearStaleSuppression();
    if (!isModeAllowed() || legacyTouchIsPointerBacked()) return false;
    if (isIgnoredTarget(event.target) || event.touches.length !== 1) {
      cancelGesture();
      return false;
    }
    const touch = event.touches[0];
    if (!touch) return false;
    prepare(
      event.currentTarget,
      touch.identifier,
      toPlayerPoint(touch.clientX, touch.clientY, event.currentTarget),
    );
    return false;
  };

  const onTouchMove = (event: ReactTouchEvent<HTMLElement>) => {
    if (legacyTouchIsPointerBacked()) return false;
    const gesture = gestureRef.current;
    if (!gesture) return false;
    const touch = Array.from(event.touches).find(
      (candidate) => candidate.identifier === gesture.pointerId,
    );
    if (!touch) return false;
    const handled = update(
      touch.identifier,
      toPlayerPoint(touch.clientX, touch.clientY, event.currentTarget),
    );
    if (handled) {
      preventDefaultIfCancelable(event);
      suppressLegacyTouchUntilRef.current = Number.POSITIVE_INFINITY;
    }
    return handled;
  };

  const onTouchEnd = (event: ReactTouchEvent<HTMLElement>) => {
    if (legacyTouchIsPointerBacked()) return false;
    const gesture = gestureRef.current;
    if (!gesture) return false;
    const touch = Array.from(event.changedTouches).find(
      (candidate) => candidate.identifier === gesture.pointerId,
    );
    if (!touch && event.type !== "touchcancel") return false;
    const handled = finish(gesture.pointerId);
    suppressLegacyTouchUntilRef.current = handled
      ? Date.now() + POINTER_TOUCH_DEDUPE_MS
      : Number.NEGATIVE_INFINITY;
    return handled;
  };

  return {
    hasPendingGesture: () => gestureRef.current !== null,
    isActive: () => Boolean(gestureRef.current?.active),
    onPointerDown,
    onPointerMove,
    onPointerEnd,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    suppressLegacyTouch: () =>
      Boolean(gestureRef.current?.active) ||
      Date.now() < suppressLegacyTouchUntilRef.current,
  };
}
