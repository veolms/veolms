import { useEffect, useRef, type CSSProperties } from "react";
import {
  captionStyleToCssVars,
  clampCaptionLayout,
  DEFAULT_CAPTION_LAYOUT,
  getCaptionLayout,
  setCaptionLayout,
  useCaptionLayout,
  useCaptionStyle,
  type CaptionLayout,
} from "../captions/captionPreferences";
import { usePlayerController } from "./context";
import { usePlayerState } from "./usePlayerState";

/** Held this long on touch without moving, a press picks the subtitles up. */
const TOUCH_LONG_PRESS_MS = 300;
/** Mouse/pen starts dragging immediately after moving this many pixels. */
const MOUSE_DRAG_SLOP_PX = 4;
/** Touch press that moves this far before long-press is not a long press. */
const TOUCH_PRESS_SLOP_PX = 8;
const PICK_UP_VIBRATION_MS = 20;

interface Point {
  x: number;
  y: number;
}

/**
 * The layer Shaka draws the subtitles in (see `subtitleLayerFor` in the
 * Shaka engine), over the picture and outside its zoom, so zooming the
 * picture leaves them where and as large as they are.
 *
 * Uses CSS container queries (`container-type: size`) so captions scale
 * proportionally with the video frame — including inside the mini player.
 *
 * Dragging matches YouTube:
 * - Desktop / mouse / pen: click and drag immediately (4px slop).
 * - Touch: press-and-hold (300ms) to drag, two-finger pinch to resize.
 * - Double-click resets caption position back to the default center-bottom.
 * - Single tap toggles controls visibility.
 */
export function SubtitleLayer() {
  const controller = usePlayerController();
  const layerRef = useRef<HTMLDivElement>(null);
  const layout = useCaptionLayout();
  const captionStyle = useCaptionStyle();
  const controlsVisible = usePlayerState(({ ui }) => ui.controlsVisible);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return undefined;

    interface Gesture {
      points: Map<number, Point>;
      start: CaptionLayout;
      startPoint: Point;
      startDistance: number;
      startedAt: number;
      pointerType: string;
      moved: boolean;
      mode: "press" | "move" | "pinch";
      timer: ReturnType<typeof setTimeout> | null;
    }
    let gesture: Gesture | null = null;
    let swallowClickUntil = 0;

    const isOnSubtitles = (target: EventTarget | null) =>
      target instanceof Element &&
      layer.contains(target) &&
      target.closest(".shaka-text-container") !== null &&
      target !== target.closest(".shaka-text-container");

    const distance = (points: Map<number, Point>) => {
      const [first, second] = [...points.values()];
      return first && second
        ? Math.hypot(second.x - first.x, second.y - first.y)
        : 0;
    };

    const end = () => {
      if (!gesture) return;
      if (gesture.timer) clearTimeout(gesture.timer);
      const tap =
        gesture.mode === "press" &&
        !gesture.moved &&
        Date.now() - gesture.startedAt < TOUCH_LONG_PRESS_MS;
      if (gesture.mode !== "press") {
        setCaptionLayout(getCaptionLayout(), true);
      }
      layer.removeAttribute("data-subtitle-gesture");
      gesture = null;
      swallowClickUntil = Date.now() + 350;
      if (tap) {
        controller.setControlsVisible(
          !controller.getSnapshot().ui.controlsVisible,
        );
      }
    };

    // Window capture phase: ahead of player gesture handlers so drags/pinches
    // on captions never pan/zoom the video or seek.
    const onPointerDown = (event: PointerEvent) => {
      if (gesture) {
        if (event.pointerType === "touch") {
          event.stopPropagation();
          event.preventDefault();
          gesture.points.set(event.pointerId, {
            x: event.clientX,
            y: event.clientY,
          });
          if (gesture.points.size === 2) {
            if (gesture.timer) clearTimeout(gesture.timer);
            gesture.mode = "pinch";
            gesture.start = getCaptionLayout();
            gesture.startDistance = distance(gesture.points);
            layer.setAttribute("data-subtitle-gesture", "pinch");
          }
        }
        return;
      }
      if (!isOnSubtitles(event.target)) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;

      event.stopPropagation();
      const point = { x: event.clientX, y: event.clientY };
      const isTouch = event.pointerType === "touch";
      gesture = {
        points: new Map([[event.pointerId, point]]),
        start: getCaptionLayout(),
        startPoint: point,
        startDistance: 0,
        startedAt: Date.now(),
        pointerType: event.pointerType,
        moved: false,
        mode: "press",
        timer: isTouch
          ? setTimeout(() => {
              if (!gesture || gesture.mode !== "press" || gesture.moved) return;
              gesture.mode = "move";
              gesture.start = getCaptionLayout();
              layer.setAttribute("data-subtitle-gesture", "move");
              controller.haptic("drag-start", PICK_UP_VIBRATION_MS);
            }, TOUCH_LONG_PRESS_MS)
          : null,
      };
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!gesture?.points.has(event.pointerId)) return;
      event.stopPropagation();
      const point = { x: event.clientX, y: event.clientY };
      gesture.points.set(event.pointerId, point);
      const bounds = layer.getBoundingClientRect();
      const dist = Math.hypot(
        point.x - gesture.startPoint.x,
        point.y - gesture.startPoint.y,
      );

      if (gesture.mode === "press") {
        if (gesture.pointerType !== "touch") {
          // Mouse / pen: start dragging immediately once past 4px slop (like YouTube)
          if (dist >= MOUSE_DRAG_SLOP_PX) {
            gesture.mode = "move";
            gesture.moved = true;
            gesture.start = getCaptionLayout();
            layer.setAttribute("data-subtitle-gesture", "move");
          } else {
            return;
          }
        } else {
          if (dist > TOUCH_PRESS_SLOP_PX) {
            gesture.moved = true;
            if (gesture.timer) clearTimeout(gesture.timer);
          }
          return;
        }
      }

      event.preventDefault();
      let next = gesture.start;
      if (gesture.mode === "move" && bounds.width > 0 && bounds.height > 0) {
        const rawX =
          gesture.start.x + (point.x - gesture.startPoint.x) / bounds.width;
        const rawY =
          gesture.start.y + (point.y - gesture.startPoint.y) / bounds.height;
        // Clamp against the actual rendered cue box so dragged captions
        // never clip off the left, right, top, or bottom edges of the video.
        const cueEl = layer.querySelector(".shaka-text-container > div");
        let minX = -0.45;
        let maxX = 0.45;
        let minY = -0.82;
        let maxY = 0.04;
        if (cueEl) {
          const cur = getCaptionLayout();
          const cueRect = cueEl.getBoundingClientRect();
          const baseLeft = cueRect.left - bounds.left - cur.x * bounds.width;
          const baseRight = cueRect.right - bounds.left - cur.x * bounds.width;
          const baseTop = cueRect.top - bounds.top - cur.y * bounds.height;
          const baseBottom =
            cueRect.bottom - bounds.top - cur.y * bounds.height;

          const edgeMinX = -baseLeft / bounds.width;
          const edgeMaxX = (bounds.width - baseRight) / bounds.width;
          if (edgeMinX <= edgeMaxX) {
            minX = edgeMinX;
            maxX = edgeMaxX;
          } else {
            minX = 0;
            maxX = 0;
          }

          const edgeMinY = -baseTop / bounds.height;
          const edgeMaxY = (bounds.height - baseBottom) / bounds.height;
          if (edgeMinY <= edgeMaxY) {
            minY = Math.max(-0.95, edgeMinY);
            maxY = Math.min(0.05, edgeMaxY);
          } else {
            minY = 0;
            maxY = 0;
          }
        }
        next = {
          ...gesture.start,
          x: Math.min(maxX, Math.max(minX, rawX)),
          y: Math.min(maxY, Math.max(minY, rawY)),
        };
      } else if (gesture.mode === "pinch" && gesture.startDistance > 0) {
        next = {
          ...gesture.start,
          scale:
            gesture.start.scale *
            (distance(gesture.points) / gesture.startDistance),
        };
      }
      setCaptionLayout(clampCaptionLayout(next), false);
    };

    const onPointerUp = (event: PointerEvent) => {
      if (!gesture?.points.has(event.pointerId)) return;
      event.stopPropagation();
      gesture.points.delete(event.pointerId);
      if (gesture.points.size === 0) end();
    };

    const onDoubleClick = (event: MouseEvent) => {
      if (!isOnSubtitles(event.target)) return;
      event.stopPropagation();
      event.preventDefault();
      setCaptionLayout(DEFAULT_CAPTION_LAYOUT, true);
    };

    const onTouch = (event: TouchEvent) => {
      if (gesture || isOnSubtitles(event.target)) {
        event.stopPropagation();
        if (gesture && gesture.mode !== "press" && event.cancelable) {
          event.preventDefault();
        }
      }
    };
    const onClick = (event: MouseEvent) => {
      if (Date.now() < swallowClickUntil && isOnSubtitles(event.target)) {
        event.stopPropagation();
        event.preventDefault();
      }
    };

    const options = { capture: true, passive: false } as const;
    window.addEventListener("pointerdown", onPointerDown, options);
    window.addEventListener("pointermove", onPointerMove, options);
    window.addEventListener("pointerup", onPointerUp, options);
    window.addEventListener("pointercancel", onPointerUp, options);
    window.addEventListener("dblclick", onDoubleClick, options);
    window.addEventListener("touchstart", onTouch, options);
    window.addEventListener("touchmove", onTouch, options);
    window.addEventListener("touchend", onTouch, options);
    window.addEventListener("click", onClick, options);
    return () => {
      if (gesture?.timer) clearTimeout(gesture.timer);
      window.removeEventListener("pointerdown", onPointerDown, options);
      window.removeEventListener("pointermove", onPointerMove, options);
      window.removeEventListener("pointerup", onPointerUp, options);
      window.removeEventListener("pointercancel", onPointerUp, options);
      window.removeEventListener("dblclick", onDoubleClick, options);
      window.removeEventListener("touchstart", onTouch, options);
      window.removeEventListener("touchmove", onTouch, options);
      window.removeEventListener("touchend", onTouch, options);
      window.removeEventListener("click", onClick, options);
    };
  }, [controller]);

  return (
    <div
      ref={layerRef}
      aria-live="off"
      className="pointer-events-none absolute inset-0 z-[5] overflow-hidden"
      data-video-player-subtitles=""
      data-controls-visible={controlsVisible ? "true" : undefined}
      style={
        {
          "--video-player-subtitle-x": layout.x,
          "--video-player-subtitle-y": layout.y,
          "--video-player-subtitle-scale": layout.scale,
          ...captionStyleToCssVars(captionStyle),
        } as CSSProperties
      }
    />
  );
}
