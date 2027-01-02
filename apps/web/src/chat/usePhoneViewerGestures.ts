import { toPlayerPoint } from "@veolms/video-player";
import { useEffect, useRef, type RefObject } from "react";
import { flushSync } from "react-dom";

import {
  CLOSE_PX,
  COMMIT_SHARE,
  EDGE_RESISTANCE,
  FLICK_SPEED,
  scrollsSideways,
  SETTLE_MS,
} from "../components/photo-viewer/useViewerSwipe";

export type LevelKind = "brightness" | "volume";

/** Left of the first line: brightness; right of the second: volume. */
const SIDE_SHARE = 0.37;
/** A tap this near a side may be the first of a double tap. */
const TAP_SIDE_SHARE = 0.35;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 120;
/** On a photo the two taps are one place: it is enlarged there. */
export const PHOTO_DOUBLE_TAP_PX = 60;
const TAP_WAIT_MS = 240;
/** Held longer, the player's own press takes over (2x, or a scrub). */
const TAP_MAX_MS = 500;
const DRAG_START_PX = 8;
/** Up or down, clearly: this much more than sideways. */
const VERTICAL_RATIO = 1.2;
/** The phone's own edge: its status bar is pulled down from here. */
const TOP_EDGE_PX = 56;
/** The share of the shorter side that runs a level from one end to the other. */
const LEVEL_SPAN = 0.8;
const FLICK_MS = 150;
const FLICK_PX = 24;
const HOLD_MS = 250;
const EDGE_RUN_PX = 90;
const EDGE_RUN_STEP_PX = 11;

const NOT_THE_PICTURE =
  'button, a, input, [role="slider"], [role="menu"], [data-viewer-row]';
/** Dragged for itself: the time line. */
const DRAGS_ITSELF = '[role="slider"]';
/** Words too long for their place: up and down scrolls them. */
const SCROLLS = "[data-viewer-long-words]";

export interface PhoneViewerGestureHandlers {
  /** The open file: a tap on one is not the first of two on the next. */
  file: string;
  rowOpen: boolean;
  /**
   * Which level a drag on this side changes; null: none there. "fixed": it
   * has one that cannot be changed here, and a pull down does nothing.
   */
  levelAt: (side: "left" | "right") => LevelKind | "fixed" | null;
  /** One finger moves a zoomed picture, and does nothing else. */
  isZoomed: () => boolean;
  /** The player is held for 2x or a scrub: the finger is its own. */
  isPlayerHeld: () => boolean;
  /** Two taps: at the sides of a video they seek, a photo they enlarge. */
  doubleTap: "seek" | "zoom" | null;
  /** What follows a swipe to another file, or the pull down that closes. */
  picture: RefObject<HTMLElement | null>;
  /** Whether there is a file before (-1) or after (1). */
  canGo: (direction: -1 | 1) => boolean;
  onGo: (direction: -1 | 1) => void;
  /** Pulled down: only the picture is left on screen. */
  onClosing: (closing: boolean) => void;
  onClose: () => void;
  /** How far the finger pulls the row from closed to open. */
  rowTravel: () => number;
  /** The browser cannot scroll the row along a turned viewer. */
  isTurned: boolean;
  onTap: () => void;
  onSeekTap: (direction: -1 | 1) => void;
  /** A drag began (its buttons stay) or ended. */
  onDragChange: (dragging: boolean) => void;
  onPull: (lift: number) => void;
  onPullEnd: (open: boolean) => void;
  readLevel: (kind: LevelKind) => number;
  onLevel: (kind: LevelKind, value: number) => void;
  onLevelEnd: () => void;
  onSlideStart: () => void;
  onSlideTo: (key: string) => void;
  /** Let go; `undone`: it was a scroll after all, all stays as it was. */
  onSlideEnd: (undone: boolean) => void;
}

interface Drag {
  id: number;
  x: number;
  y: number;
  lastX: number;
  at: number;
  picture: boolean;
  /** It went down on words that scroll. */
  words: boolean;
  target: Element | null;
  lift: 0 | 1;
  pulled: number;
  movedAt: number;
  level: LevelKind | null;
  /** Begun on a level that cannot be changed: down is no "close". */
  fixed: boolean;
  from: number;
  /** The row, where the finger went down on it. */
  row: HTMLElement | null;
  /** Its place then, where this moves it (a mouse, a turned viewer). */
  rowScroll: number | null;
  hold: ReturnType<typeof setTimeout> | null;
  /** The way a swipe or a pull down has gone. */
  moved: number;
  on: "pull" | "level" | "row" | "slide" | "swipe" | "close" | null;
  /** The slide is one: the finger really was still for long enough. */
  sure: boolean;
}

/**
 * Every tap and one-finger drag on the chat's viewer on a phone, the same
 * upright and sideways: the buttons shown and hidden, ten seconds back or on,
 * the brightness, the volume, the next file, the viewer closed, the row of
 * files pulled up, and a file held and slid along the row. Two fingers are
 * left to the zoom underneath.
 *
 * Listened to on the way down (`capture`), so nothing under it has to know.
 * Places are read in the viewer's own axes: it may have a quarter turn.
 */
export function usePhoneViewerGestures(
  root: RefObject<HTMLElement | null>,
  handlers: PhoneViewerGestureHandlers,
) {
  const latest = useRef(handlers);
  useEffect(() => {
    latest.current = handlers;
  });

  useEffect(() => {
    const area = root.current;
    if (!area) return undefined;
    let drag: Drag | null = null;
    const fingers = new Set<number>();
    let quietUntil = 0;
    let tapTimer: ReturnType<typeof setTimeout> | undefined;
    let lastTap = {
      file: "",
      at: Number.NEGATIVE_INFINITY,
      x: 0,
      y: 0,
      acted: false,
    };
    let frame = 0;
    /** The picture is on its way out; called, it is there. */
    let settle: (() => void) | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | undefined;

    const local = (event: PointerEvent) =>
      toPlayerPoint(event.clientX, event.clientY, area);
    const width = () => area.offsetWidth;

    const calm = () =>
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    /** The picture goes with the finger, or (`soft`) to its place. */
    const shift = (x: number, y: number, soft = false, opacity = "") => {
      const style = latest.current.picture.current?.style;
      if (!style) return;
      style.transition =
        soft && !calm()
          ? `transform ${SETTLE_MS}ms ease-out, opacity ${SETTLE_MS}ms ease-out`
          : "none";
      style.transform = x || y ? `translate3d(${x}px, ${y}px, 0)` : "";
      style.opacity = opacity;
    };
    /** `then` once the picture is out, or with the next touch if sooner. */
    const settleThen = (then: () => void) => {
      settle = () => {
        clearTimeout(settleTimer);
        settle = null;
        then();
      };
      settleTimer = setTimeout(settle, calm() ? 0 : SETTLE_MS);
    };
    const go = (direction: -1 | 1) => {
      const way = direction * width();
      shift(-way, 0, true);
      settleThen(() => {
        shift(0, 0);
        // The touch that came with it is already for the next file.
        flushSync(() => latest.current.onGo(direction));
        latest.current.picture.current?.animate(
          [
            { transform: `translateX(${way * 0.35}px)`, opacity: 0.4 },
            { transform: "none", opacity: 1 },
          ],
          { duration: calm() ? 1 : SETTLE_MS, easing: "ease-out" },
        );
      });
    };

    const endHold = (ended: Drag) => {
      if (ended.hold !== null) clearTimeout(ended.hold);
      ended.hold = null;
    };

    const slide = (held: Drag) => {
      const row = held.row;
      if (!row) return;
      held.on = "slide";
      clearTimeout(tapTimer);
      latest.current.onSlideStart();
      latest.current.onDragChange(true);
      const step = () => {
        if (drag !== held || held.on !== "slide") return;
        const x = held.lastX;
        const edge = width() - EDGE_RUN_PX;
        const past =
          x < EDGE_RUN_PX ? x - EDGE_RUN_PX : x > edge ? x - edge : 0;
        if (past !== 0)
          row.scrollLeft += (past / EDGE_RUN_PX) * EDGE_RUN_STEP_PX;
        const at = x + row.scrollLeft;
        let nearest: string | undefined;
        let distance = Number.POSITIVE_INFINITY;
        for (const card of row.querySelectorAll<HTMLElement>("[data-file]")) {
          const away = Math.max(
            card.offsetLeft - at,
            at - card.offsetLeft - card.offsetWidth,
            0,
          );
          if (away < distance) {
            distance = away;
            nearest = card.dataset.file;
          }
        }
        if (nearest !== undefined) latest.current.onSlideTo(nearest);
        frame = requestAnimationFrame(step);
      };
      step();
    };

    /** Ends a drag without its finger: another came, or the browser took it. */
    const drop = () => {
      const ended = drag;
      drag = null;
      if (!ended) return;
      endHold(ended);
      if (!ended.on) return;
      const now = latest.current;
      if (ended.on === "pull") now.onPullEnd(ended.lift === 1);
      else if (ended.on === "level") now.onLevelEnd();
      else if (ended.on === "slide") now.onSlideEnd(false);
      else if (ended.on !== "row") {
        shift(0, 0, true);
        if (ended.on === "close") now.onClosing(false);
      }
      now.onDragChange(false);
    };

    const onDown = (event: PointerEvent) => {
      settle?.();
      quietUntil = 0;
      // A finger the page never saw lifted is not still down.
      if (event.isPrimary) fingers.clear();
      fingers.add(event.pointerId);
      if (fingers.size > 1) {
        if (drag?.on !== "slide") {
          clearTimeout(tapTimer);
          drop();
        }
        return;
      }
      if (event.button !== 0) return;
      drop();
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(DRAGS_ITSELF)) return;
      const { x, y } = local(event);
      const now = latest.current;
      const row = target?.closest<HTMLElement>("[data-viewer-row]") ?? null;
      const side =
        x < width() * SIDE_SHARE
          ? "left"
          : x > width() * (1 - SIDE_SHARE)
            ? "right"
            : null;
      const found = !now.rowOpen && side ? now.levelAt(side) : null;
      const level = found === "fixed" ? null : found;
      const control = target?.closest(NOT_THE_PICTURE);
      const started: Drag = {
        id: event.pointerId,
        x,
        y,
        lastX: x,
        at: event.timeStamp,
        picture: !control || control.hasAttribute("data-player-zoom-surface"),
        words: Boolean(target?.closest(SCROLLS)),
        target,
        lift: now.rowOpen ? 1 : 0,
        pulled: now.rowOpen ? 1 : 0,
        movedAt: event.timeStamp,
        level,
        fixed: found === "fixed",
        from: level ? now.readLevel(level) : 0,
        row,
        rowScroll:
          row && (event.pointerType === "mouse" || now.isTurned)
            ? row.scrollLeft
            : null,
        hold: null,
        moved: 0,
        on: null,
        sure: false,
      };
      drag = started;
      if (row && now.rowOpen) {
        started.hold = setTimeout(() => {
          if (drag === started && !started.on) slide(started);
        }, HOLD_MS);
      }
    };

    const onMove = (event: PointerEvent) => {
      const moved = drag;
      if (!moved || event.pointerId !== moved.id) return;
      const { x, y } = local(event);
      const dx = x - moved.x;
      const dy = y - moved.y;
      const now = latest.current;
      moved.lastX = x;
      if (moved.on === "slide") {
        if (moved.sure) return;
        // A slow phone can call it a hold although the finger was already
        // moving: the finger's own time decides.
        if (
          event.timeStamp - moved.at >= HOLD_MS ||
          Math.hypot(dx, dy) < DRAG_START_PX
        ) {
          moved.sure = event.timeStamp - moved.at >= HOLD_MS;
          return;
        }
        moved.on = null;
        now.onSlideEnd(true);
        now.onDragChange(false);
      }
      if (!moved.on) {
        if (Math.hypot(dx, dy) < DRAG_START_PX) return;
        endHold(moved);
        const vertical = Math.abs(dy) >= Math.abs(dx) * VERTICAL_RATIO;
        if (
          now.isPlayerHeld() ||
          (vertical && moved.words) ||
          moved.y < TOP_EDGE_PX ||
          (vertical && moved.fixed && dy > 0) ||
          // Code in the message's words, wider than its place.
          (!vertical &&
            !moved.row &&
            scrollsSideways(moved.target, area, dx)) ||
          (!moved.row && now.isZoomed()) ||
          // The open row is scrolled by the browser; above it, nothing.
          (!vertical && moved.lift === 1 && moved.rowScroll === null)
        ) {
          drag = null;
          return;
        }
        if (!vertical) moved.on = moved.rowScroll === null ? "swipe" : "row";
        else if (moved.level) moved.on = "level";
        else moved.on = moved.lift === 1 || dy < 0 ? "pull" : "close";
        clearTimeout(tapTimer);
        now.onDragChange(true);
        if (moved.on === "close") now.onClosing(true);
      }
      if (moved.on === "row") {
        moved.row!.scrollLeft = moved.rowScroll! - dx;
      } else if (moved.on === "level") {
        now.onLevel(
          moved.level!,
          moved.from - dy / (Math.min(width(), area.offsetHeight) * LEVEL_SPAN),
        );
      } else if (moved.on === "swipe") {
        moved.moved = now.canGo(dx < 0 ? 1 : -1) ? dx : dx * EDGE_RESISTANCE;
        shift(moved.moved, 0);
      } else if (moved.on === "close") {
        moved.moved = Math.max(0, dy);
        const gone = moved.moved / (area.offsetHeight * 0.85);
        shift(0, moved.moved, false, String(Math.max(0.35, 1 - gone)));
      } else {
        moved.movedAt = event.timeStamp;
        moved.pulled = moved.lift - dy / now.rowTravel();
        const past = moved.pulled - 1;
        now.onPull(
          past > 0
            ? 1 + (1 - 1 / (1 + past * 0.5)) * 0.12
            : Math.max(0, moved.pulled),
        );
      }
    };

    const tap = (x: number, y: number, at: number) => {
      const now = latest.current;
      const zooms = now.doubleTap === "zoom";
      const side = now.rowOpen
        ? 0
        : zooms || x < width() * TAP_SIDE_SHARE
          ? -1
          : x > width() * (1 - TAP_SIDE_SHARE)
            ? 1
            : 0;
      if (!now.doubleTap || side === 0) {
        clearTimeout(tapTimer);
        now.onTap();
        return;
      }
      if (
        lastTap.file === now.file &&
        at - lastTap.at < DOUBLE_TAP_MS &&
        (zooms
          ? Math.hypot(x - lastTap.x, y - lastTap.y) < PHOTO_DOUBLE_TAP_PX
          : Math.abs(x - lastTap.x) < DOUBLE_TAP_PX)
      ) {
        clearTimeout(tapTimer);
        // The first had acted as a single one: the buttons go back.
        if (lastTap.acted) now.onTap();
        // A third tap jumps again, but does not enlarge again.
        const again = zooms ? Number.NEGATIVE_INFINITY : at;
        lastTap = { file: now.file, at: again, x, y, acted: false };
        if (!zooms) now.onSeekTap(side);
        return;
      }
      const first = { file: now.file, at, x, y, acted: false };
      lastTap = first;
      clearTimeout(tapTimer);
      tapTimer = setTimeout(() => {
        if (latest.current.file !== first.file) return;
        first.acted = true;
        latest.current.onTap();
      }, TAP_WAIT_MS);
    };

    const onUp = (event: PointerEvent) => {
      fingers.delete(event.pointerId);
      const ended = drag;
      if (!ended || event.pointerId !== ended.id) return;
      drag = null;
      endHold(ended);
      const { x, y } = local(event);
      const now = latest.current;
      if (!ended.on) {
        if (ended.picture && event.timeStamp - ended.at < TAP_MAX_MS)
          tap(x, y, event.timeStamp);
        return;
      }
      // The click some browsers still send after a drag is not a press.
      quietUntil = performance.now() + (ended.on === "slide" ? 400 : 60);
      if (ended.on === "pull") {
        const dy = y - ended.y;
        const flick =
          event.timeStamp - ended.movedAt <= FLICK_MS &&
          Math.abs(dy) >= FLICK_PX;
        now.onPullEnd(flick ? dy < 0 : ended.pulled > (ended.lift ? 0.6 : 0.4));
      } else if (ended.on === "level") now.onLevelEnd();
      else if (ended.on === "slide") now.onSlideEnd(false);
      else if (ended.on !== "row") {
        const way = Math.abs(ended.moved);
        const flicked =
          way / Math.max(1, event.timeStamp - ended.at) > FLICK_SPEED;
        const direction = ended.moved < 0 ? 1 : -1;
        if (ended.on === "close" && (way > CLOSE_PX || flicked)) {
          shift(0, area.offsetHeight, true, "0");
          settleThen(() => latest.current.onClose());
        } else if (
          ended.on === "swipe" &&
          now.canGo(direction) &&
          (way > width() * COMMIT_SHARE || flicked)
        ) {
          go(direction);
        } else {
          shift(0, 0, true);
          if (ended.on === "close") now.onClosing(false);
        }
      }
      now.onDragChange(false);
    };

    const onCancel = (event: PointerEvent) => {
      fingers.delete(event.pointerId);
      if (drag?.id === event.pointerId) drop();
    };
    const onClick = (event: MouseEvent) => {
      if (event.detail === 0 || performance.now() >= quietUntil) return;
      event.preventDefault();
      event.stopPropagation();
    };
    // The drag is ours alone. Left to the browser too, it scrolled the row
    // under a held file, and after a quick swipe it took the next tap for the
    // one that stops its own scrolling: that tap got no click.
    const onTouchMove = (event: TouchEvent) => {
      if (drag?.on && event.cancelable) event.preventDefault();
    };

    area.addEventListener("pointerdown", onDown, true);
    area.addEventListener("pointermove", onMove, true);
    area.addEventListener("pointerup", onUp, true);
    area.addEventListener("pointercancel", onCancel, true);
    area.addEventListener("click", onClick, true);
    area.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      drop();
      // A swipe still on its way: what comes in this place is not moved off.
      clearTimeout(settleTimer);
      shift(0, 0);
      clearTimeout(tapTimer);
      cancelAnimationFrame(frame);
      area.removeEventListener("pointerdown", onDown, true);
      area.removeEventListener("pointermove", onMove, true);
      area.removeEventListener("pointerup", onUp, true);
      area.removeEventListener("pointercancel", onCancel, true);
      area.removeEventListener("click", onClick, true);
      area.removeEventListener("touchmove", onTouchMove);
    };
  }, [root]);
}
