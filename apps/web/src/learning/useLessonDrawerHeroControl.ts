import { useCallback, useEffect, useMemo, useRef } from "react";
import type {
  CSSProperties,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  TouchEvent as ReactTouchEvent,
} from "react";
import { OPEN_MS } from "../components/sheet/sheetMotion";

const GESTURE_ACTIVATION_DISTANCE = 10;
const GESTURE_DIRECTION_RATIO = 1.15;
const GESTURE_COMMIT_DISTANCE = 48;
const CLICK_SUPPRESSION_DURATION = 450;
const WHEEL_COMMIT_DISTANCE = 36;
const WHEEL_GESTURE_GAP = 180;
const WHEEL_ACTION_COOLDOWN = 320;
const DRAWER_POPUP_SELECTOR = '[data-slot="drawer-popup"]';
const DRAWER_SWIPE_MOVEMENT_Y = "--drawer-swipe-movement-y";
/** As long, and with the same easing, as the sheet's own slide. */
const SETTLE_TRANSITION = `translate ${OPEN_MS}ms cubic-bezier(0.22,1,0.36,1)`;

const WHEEL_CONTROL_EXCLUSION_SELECTOR = [
  "input",
  "textarea",
  "select",
  '[contenteditable="true"]',
].join(",");

interface LessonDrawerGesture {
  source: "mouse" | "pointer" | "touch";
  id: number;
  startX: number;
  startY: number;
  lastY: number;
  active: boolean;
  cancelled: boolean;
  expandedAtStart: boolean;
  popupElement: HTMLElement | null;
  popupHadSwipingAttribute: boolean;
  popupPreviousMovementY: string;
  popupStartTop: number;
}

interface WheelGesture {
  direction: number;
  distance: number;
  lastEventAt: number;
  lockedUntil: number;
}

interface UseLessonDrawerHeroControlOptions {
  open: boolean;
  expanded: boolean;
  onExpand: () => void;
  onCollapse: () => void;
  onClose: () => void;
}

export interface LessonDrawerHeroControlProps {
  "data-base-ui-swipe-ignore": "";
  "data-learning-swipe-ignore": "";
  "data-lesson-drawer-gesture-control": "";
  "data-sidebar-swipe-ignore": "";
  ref: (node: HTMLDivElement | null) => void;
  style: CSSProperties;
  onClickCapture: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onMouseDownCapture: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onMouseMoveCapture: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onMouseUpCapture: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onPointerDownCapture: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerMoveCapture: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerUpCapture: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerCancelCapture: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onTouchStartCapture: (event: ReactTouchEvent<HTMLDivElement>) => void;
  onTouchMoveCapture: (event: ReactTouchEvent<HTMLDivElement>) => void;
  onTouchEndCapture: (event: ReactTouchEvent<HTMLDivElement>) => void;
  onTouchCancelCapture: (event: ReactTouchEvent<HTMLDivElement>) => void;
}

export interface LessonDrawerViewportBounds {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  borderRadius?: string;
}

export const LESSON_DRAWER_DEFAULT_FLOATING_WIDTH = 500;
export const LESSON_DRAWER_MIN_FLOATING_WIDTH = 300;
export const LESSON_DRAWER_MAX_FLOATING_WIDTH = 680;
export const LESSON_DRAWER_MAX_TABLET_WIDTH =
  LESSON_DRAWER_DEFAULT_FLOATING_WIDTH;
export const LESSON_DRAWER_TABLET_GUTTER = 12;
export const PHONE_LESSON_DRAWER_TIMELINE_COVER_OFFSET = 12;

export function getPhoneLessonDrawerCollapsedSnapPoint(
  viewportHeight: number,
  playerBottom: number | undefined,
  fallbackSnapPoint = 0.72,
): number {
  if (playerBottom === undefined || !Number.isFinite(playerBottom)) {
    return fallbackSnapPoint;
  }

  return Math.max(
    2,
    Math.round(
      viewportHeight - playerBottom + PHONE_LESSON_DRAWER_TIMELINE_COVER_OFFSET,
    ),
  );
}

export function getSideLessonDrawerBounds(
  playerBounds: Pick<DOMRect, "left" | "width">,
  viewportWidth: number,
  preferredWidth = LESSON_DRAWER_DEFAULT_FLOATING_WIDTH,
): LessonDrawerViewportBounds | null {
  if (
    !Number.isFinite(playerBounds.left) ||
    !Number.isFinite(playerBounds.width) ||
    !Number.isFinite(viewportWidth) ||
    playerBounds.width <= 0 ||
    viewportWidth <= 0
  ) {
    return null;
  }

  const visibleLeft = Math.max(0, playerBounds.left);
  const visibleRight = Math.min(
    viewportWidth,
    playerBounds.left + playerBounds.width,
  );
  const visibleWidth = Math.max(0, visibleRight - visibleLeft);
  const availableWidth = Math.max(
    0,
    visibleWidth - LESSON_DRAWER_TABLET_GUTTER,
  );
  const safePreferredWidth = Number.isFinite(preferredWidth)
    ? preferredWidth
    : LESSON_DRAWER_DEFAULT_FLOATING_WIDTH;
  const minimumWidth = Math.min(
    LESSON_DRAWER_MIN_FLOATING_WIDTH,
    availableWidth,
  );
  const width = Math.min(
    availableWidth,
    Math.max(
      minimumWidth,
      Math.min(LESSON_DRAWER_MAX_FLOATING_WIDTH, safePreferredWidth),
    ),
  );

  if (width <= 0) return null;

  return {
    left: visibleRight - width,
    width,
  };
}

const findTouch = (touches: ReactTouchEvent["touches"], identifier: number) =>
  Array.from(touches).find((touch) => touch.identifier === identifier);

const isWheelControlExcludedTarget = (target: EventTarget | null) =>
  target instanceof Element &&
  Boolean(target.closest(WHEEL_CONTROL_EXCLUSION_SELECTOR));

export function useLessonDrawerHeroControl({
  open,
  expanded,
  onExpand,
  onCollapse,
  onClose,
}: UseLessonDrawerHeroControlOptions): LessonDrawerHeroControlProps {
  const gestureRef = useRef<LessonDrawerGesture | null>(null);
  const heroElementRef = useRef<HTMLDivElement | null>(null);
  const suppressClickUntilRef = useRef(0);
  const endSettlingRef = useRef<(() => void) | null>(null);
  const wheelResetTimerRef = useRef<number | null>(null);
  const wheelGestureRef = useRef<WheelGesture>({
    direction: 0,
    distance: 0,
    lastEventAt: 0,
    lockedUntil: 0,
  });
  const optionsRef = useRef({ open, expanded, onExpand, onCollapse, onClose });
  optionsRef.current = { open, expanded, onExpand, onCollapse, onClose };

  const handleWheel = useCallback((event: WheelEvent) => {
    if (
      !optionsRef.current.open ||
      isWheelControlExcludedTarget(event.target) ||
      Math.abs(event.deltaY) <= Math.abs(event.deltaX)
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    const now = Date.now();
    const wheelGesture = wheelGestureRef.current;
    if (now < wheelGesture.lockedUntil) return;

    const direction = Math.sign(event.deltaY);
    const multiplier =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? window.innerHeight
          : 1;
    const distance = Math.abs(event.deltaY * multiplier);
    if (
      direction !== wheelGesture.direction ||
      now - wheelGesture.lastEventAt > WHEEL_GESTURE_GAP
    ) {
      wheelGesture.direction = direction;
      wheelGesture.distance = 0;
    }
    wheelGesture.distance += distance;
    wheelGesture.lastEventAt = now;

    if (wheelResetTimerRef.current !== null) {
      window.clearTimeout(wheelResetTimerRef.current);
    }
    wheelResetTimerRef.current = window.setTimeout(() => {
      wheelGesture.distance = 0;
      wheelGesture.direction = 0;
      wheelResetTimerRef.current = null;
    }, WHEEL_GESTURE_GAP);

    if (wheelGesture.distance < WHEEL_COMMIT_DISTANCE) return;
    wheelGesture.distance = 0;
    wheelGesture.lockedUntil = now + WHEEL_ACTION_COOLDOWN;
    if (direction > 0) {
      optionsRef.current.onExpand();
    } else if (optionsRef.current.expanded) {
      optionsRef.current.onCollapse();
    } else {
      optionsRef.current.onClose();
    }
  }, []);

  const setHeroElement = useCallback(
    (node: HTMLDivElement | null) => {
      if (heroElementRef.current === node) return;
      heroElementRef.current?.removeEventListener("wheel", handleWheel);
      heroElementRef.current = node;
      node?.addEventListener("wheel", handleWheel, { passive: false });
    },
    [handleWheel],
  );

  useEffect(
    () => () => {
      heroElementRef.current?.removeEventListener("wheel", handleWheel);
      if (wheelResetTimerRef.current !== null) {
        window.clearTimeout(wheelResetTimerRef.current);
      }
    },
    [handleWheel],
  );

  // Built once: every handler goes through refs. A new object each render
  // drew the whole lessons list again (a memo) each time the page did, as
  // when the sheet opened (9 Dec 2026).
  return useMemo((): LessonDrawerHeroControlProps => {
    const beginGesture = (
      source: LessonDrawerGesture["source"],
      id: number,
      clientX: number,
      clientY: number,
    ) => {
      if (!optionsRef.current.open || gestureRef.current) return;
      const popupElement = heroElementRef.current?.closest<HTMLElement>(
        DRAWER_POPUP_SELECTOR,
      );
      gestureRef.current = {
        source,
        id,
        startX: clientX,
        startY: clientY,
        lastY: clientY,
        active: false,
        cancelled: false,
        expandedAtStart: optionsRef.current.expanded,
        popupElement: popupElement ?? null,
        popupHadSwipingAttribute:
          popupElement?.hasAttribute("data-swiping") ?? false,
        popupPreviousMovementY:
          popupElement?.style.getPropertyValue(DRAWER_SWIPE_MOVEMENT_Y) ?? "",
        popupStartTop: popupElement?.getBoundingClientRect().top ?? 0,
      };
    };

    const moveDrawerWithGesture = (
      gesture: LessonDrawerGesture,
      deltaY: number,
    ) => {
      const popupElement = gesture.popupElement;
      if (!popupElement) return;

      const minimumOffset = -Math.max(0, gesture.popupStartTop);
      const maximumOffset = Math.max(
        0,
        window.innerHeight - gesture.popupStartTop,
      );
      const boundedOffset = Math.max(
        minimumOffset,
        Math.min(maximumOffset, deltaY),
      );

      // The last drag may still be settling: this one follows the finger.
      endSettlingRef.current?.();
      popupElement.setAttribute("data-swiping", "");
      popupElement.style.setProperty(
        DRAWER_SWIPE_MOVEMENT_Y,
        `${boundedOffset}px`,
      );
    };

    const settleDrawerGesture = (gesture: LessonDrawerGesture) => {
      const popupElement = gesture.popupElement;
      if (!popupElement) return;

      // At once: the sheet takes its next stop in the render that follows,
      // and does not move one that is still being dragged.
      if (!gesture.popupHadSwipingAttribute) {
        popupElement.removeAttribute("data-swiping");
      }
      let timer = 0;
      const endSettling = () => {
        endSettlingRef.current = null;
        window.cancelAnimationFrame(frame);
        window.clearTimeout(timer);
        popupElement.style.transition = "";
      };
      endSettlingRef.current = endSettling;
      const frame = window.requestAnimationFrame(() => {
        if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          popupElement.style.transition = SETTLE_TRANSITION;
          timer = window.setTimeout(endSettling, OPEN_MS + 60);
        }
        if (gesture.popupPreviousMovementY) {
          popupElement.style.setProperty(
            DRAWER_SWIPE_MOVEMENT_Y,
            gesture.popupPreviousMovementY,
          );
        } else {
          popupElement.style.removeProperty(DRAWER_SWIPE_MOVEMENT_Y);
        }
      });
    };

    const updateGesture = (
      source: LessonDrawerGesture["source"],
      id: number,
      clientX: number,
      clientY: number,
    ) => {
      const gesture = gestureRef.current;
      if (
        !gesture ||
        gesture.source !== source ||
        gesture.id !== id ||
        gesture.cancelled
      ) {
        return false;
      }

      const deltaX = clientX - gesture.startX;
      const deltaY = clientY - gesture.startY;
      gesture.lastY = clientY;

      if (!gesture.active) {
        const horizontalDistance = Math.abs(deltaX);
        const verticalDistance = Math.abs(deltaY);
        if (
          horizontalDistance < GESTURE_ACTIVATION_DISTANCE &&
          verticalDistance < GESTURE_ACTIVATION_DISTANCE
        ) {
          return false;
        }
        if (verticalDistance < horizontalDistance * GESTURE_DIRECTION_RATIO) {
          gesture.cancelled = true;
          return false;
        }
        if (verticalDistance < GESTURE_ACTIVATION_DISTANCE) return false;
        gesture.active = true;
      }

      moveDrawerWithGesture(gesture, deltaY);

      return true;
    };

    const finishGesture = (
      source: LessonDrawerGesture["source"],
      id: number,
      clientY: number,
    ) => {
      const gesture = gestureRef.current;
      if (!gesture || gesture.source !== source || gesture.id !== id) {
        return false;
      }

      gestureRef.current = null;
      if (!gesture.active || gesture.cancelled) return false;

      suppressClickUntilRef.current = Date.now() + CLICK_SUPPRESSION_DURATION;
      const deltaY = clientY - gesture.startY;
      if (deltaY <= -GESTURE_COMMIT_DISTANCE) {
        optionsRef.current.onExpand();
      } else if (deltaY >= GESTURE_COMMIT_DISTANCE) {
        if (gesture.expandedAtStart) optionsRef.current.onCollapse();
        else optionsRef.current.onClose();
      }
      settleDrawerGesture(gesture);

      return true;
    };

    const cancelGesture = (
      source: LessonDrawerGesture["source"],
      id: number,
    ) => {
      const gesture = gestureRef.current;
      if (!gesture || gesture.source !== source || gesture.id !== id)
        return false;
      gestureRef.current = null;
      if (!gesture.active) return false;
      suppressClickUntilRef.current = Date.now() + CLICK_SUPPRESSION_DURATION;
      settleDrawerGesture(gesture);
      return true;
    };

    return {
      "data-base-ui-swipe-ignore": "",
      "data-learning-swipe-ignore": "",
      "data-lesson-drawer-gesture-control": "",
      "data-sidebar-swipe-ignore": "",
      ref: setHeroElement,
      style: { touchAction: "none" },
      onClickCapture: (event) => {
        if (Date.now() >= suppressClickUntilRef.current) return;
        event.preventDefault();
        event.stopPropagation();
      },
      onMouseDownCapture: (event) => {
        if (event.button !== 0) return;
        beginGesture("mouse", 0, event.clientX, event.clientY);
      },
      onMouseMoveCapture: (event) => {
        if (gestureRef.current?.source !== "mouse" || event.buttons !== 1)
          return;
        if (!updateGesture("mouse", 0, event.clientX, event.clientY)) return;
        event.preventDefault();
        event.stopPropagation();
      },
      onMouseUpCapture: (event) => {
        if (gestureRef.current?.source !== "mouse") return;
        if (!finishGesture("mouse", 0, event.clientY)) return;
        event.preventDefault();
        event.stopPropagation();
      },
      onPointerDownCapture: (event) => {
        if (event.pointerType === "touch" || event.button !== 0) return;
        beginGesture("pointer", event.pointerId, event.clientX, event.clientY);
      },
      onPointerMoveCapture: (event) => {
        if (event.pointerType === "touch") return;
        if (
          !updateGesture(
            "pointer",
            event.pointerId,
            event.clientX,
            event.clientY,
          )
        ) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture?.(event.pointerId);
      },
      onPointerUpCapture: (event) => {
        if (event.pointerType === "touch") return;
        const consumed = finishGesture(
          "pointer",
          event.pointerId,
          event.clientY,
        );
        if (!consumed) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.releasePointerCapture?.(event.pointerId);
      },
      onPointerCancelCapture: (event) => {
        if (event.pointerType === "touch") return;
        if (!cancelGesture("pointer", event.pointerId)) return;
        event.stopPropagation();
      },
      onTouchStartCapture: (event) => {
        if (event.touches.length !== 1) return;
        const [touch] = Array.from(event.touches);
        if (!touch) return;
        beginGesture("touch", touch.identifier, touch.clientX, touch.clientY);
      },
      onTouchMoveCapture: (event) => {
        const gesture = gestureRef.current;
        if (!gesture || gesture.source !== "touch") return;
        const touch = findTouch(event.touches, gesture.id);
        if (
          !touch ||
          !updateGesture("touch", gesture.id, touch.clientX, touch.clientY)
        ) {
          return;
        }
        event.preventDefault();
      },
      onTouchEndCapture: (event) => {
        const gesture = gestureRef.current;
        if (!gesture || gesture.source !== "touch") return;
        const touch = findTouch(event.changedTouches, gesture.id);
        if (!touch || !finishGesture("touch", gesture.id, touch.clientY))
          return;
        event.preventDefault();
        event.stopPropagation();
      },
      onTouchCancelCapture: (event) => {
        const gesture = gestureRef.current;
        if (!gesture || gesture.source !== "touch") return;
        if (!cancelGesture("touch", gesture.id)) return;
        event.stopPropagation();
      },
    };
  }, [setHeroElement]);
}
