import { toPlayerPoint } from "@veolms/video-player";
import { useEffect, useRef, type RefObject } from "react";

export type LevelKind = "brightness" | "volume";

/** Left of the first line: brightness; right of the second: volume. */
const SIDE_SHARE = 0.37;
/** A tap this near a side may be the first of a double tap. */
const TAP_SIDE_SHARE = 0.35;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 120;
const TAP_WAIT_MS = 240;
/** Held longer, the player's own press takes over (2x, or a scrub). */
const TAP_MAX_MS = 500;
const DRAG_START_PX = 8;
/** Up or down, clearly: this much more than sideways. */
const VERTICAL_RATIO = 1.2;
/** The phone's own edge: its status bar is pulled down from here. */
const TOP_EDGE_PX = 56;
/** The share of the height that runs a level from one end to the other. */
const LEVEL_SPAN = 0.8;
const FLICK_MS = 150;
const FLICK_PX = 24;
const HOLD_MS = 250;
const EDGE_RUN_PX = 90;
const EDGE_RUN_STEP_PX = 11;

const NOT_THE_PICTURE =
  'button, a, input, [role="slider"], [role="menu"], [data-viewer-row]';

export interface SidewaysGestureHandlers {
  /** The open file: a tap on one is not the first of two on the next. */
  file: string;
  rowOpen: boolean;
  /** Which level a drag on this side changes; null: none there. */
  levelAt: (side: "left" | "right") => LevelKind | null;
  /** One finger moves a zoomed picture, and does nothing else. */
  isZoomed: () => boolean;
  /** The player is held for 2x or a scrub: the finger is its own. */
  isPlayerHeld: () => boolean;
  /** A double tap at the sides seeks (videos). */
  seeksByTap: boolean;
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
  lift: 0 | 1;
  pulled: number;
  movedAt: number;
  level: LevelKind | null;
  from: number;
  /** The row, where the finger went down on it. */
  row: HTMLElement | null;
  /** Its place then, where this moves it (a mouse, a turned viewer). */
  rowScroll: number | null;
  hold: ReturnType<typeof setTimeout> | null;
  on: "pull" | "level" | "row" | "slide" | null;
  /** The slide is one: the finger really was still for long enough. */
  sure: boolean;
}

/**
 * Every tap and one-finger drag on the chat's viewer on a phone held
 * sideways: the buttons shown and hidden, ten seconds back or on, the
 * brightness, the volume, the row of files pulled up, and a file held and
 * slid along the row. Two fingers are left to the zoom underneath.
 *
 * Listened to on the way down (`capture`), so nothing under it has to know.
 * Places are read in the viewer's own axes: it may have a quarter turn.
 */
export function useSidewaysGestures(
  root: RefObject<HTMLElement | null>,
  handlers: SidewaysGestureHandlers,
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
      acted: false,
    };
    let frame = 0;

    const local = (event: PointerEvent) =>
      toPlayerPoint(event.clientX, event.clientY, area);
    const width = () => area.offsetWidth;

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
      now.onDragChange(false);
    };

    const onDown = (event: PointerEvent) => {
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
      if (target?.closest('[role="slider"]')) return;
      const { x, y } = local(event);
      const now = latest.current;
      const row = target?.closest<HTMLElement>("[data-viewer-row]") ?? null;
      const side =
        x < width() * SIDE_SHARE
          ? "left"
          : x > width() * (1 - SIDE_SHARE)
            ? "right"
            : null;
      const level = !now.rowOpen && side ? now.levelAt(side) : null;
      const control = target?.closest(NOT_THE_PICTURE);
      const started: Drag = {
        id: event.pointerId,
        x,
        y,
        lastX: x,
        at: event.timeStamp,
        picture: !control || control.hasAttribute("data-player-zoom-surface"),
        lift: now.rowOpen ? 1 : 0,
        pulled: now.rowOpen ? 1 : 0,
        movedAt: event.timeStamp,
        level,
        from: level ? now.readLevel(level) : 0,
        row,
        rowScroll:
          row && (event.pointerType === "mouse" || now.isTurned)
            ? row.scrollLeft
            : null,
        hold: null,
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
          moved.y < TOP_EDGE_PX ||
          (!moved.row && now.isZoomed()) ||
          (!vertical && moved.rowScroll === null) ||
          (vertical && !moved.level && !moved.lift && dy > 0)
        ) {
          drag = null;
          return;
        }
        moved.on = !vertical ? "row" : moved.level ? "level" : "pull";
        clearTimeout(tapTimer);
        now.onDragChange(true);
      }
      if (moved.on === "row") {
        moved.row!.scrollLeft = moved.rowScroll! - dx;
      } else if (moved.on === "level") {
        now.onLevel(
          moved.level!,
          moved.from - dy / (area.offsetHeight * LEVEL_SPAN),
        );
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

    const tap = (x: number, at: number) => {
      const now = latest.current;
      const side = now.rowOpen
        ? 0
        : x < width() * TAP_SIDE_SHARE
          ? -1
          : x > width() * (1 - TAP_SIDE_SHARE)
            ? 1
            : 0;
      if (!now.seeksByTap || side === 0) {
        clearTimeout(tapTimer);
        now.onTap();
        return;
      }
      if (
        lastTap.file === now.file &&
        at - lastTap.at < DOUBLE_TAP_MS &&
        Math.abs(x - lastTap.x) < DOUBLE_TAP_PX
      ) {
        clearTimeout(tapTimer);
        // The first had acted as a single one: the buttons go back.
        if (lastTap.acted) now.onTap();
        lastTap = { file: now.file, at, x, acted: false };
        now.onSeekTap(side);
        return;
      }
      const first = { file: now.file, at, x, acted: false };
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
          tap(x, event.timeStamp);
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
    // A held file is slid: the browser must not scroll the row under it.
    const onTouchMove = (event: TouchEvent) => {
      if (drag?.on === "slide" && event.cancelable) event.preventDefault();
    };

    area.addEventListener("pointerdown", onDown, true);
    area.addEventListener("pointermove", onMove, true);
    area.addEventListener("pointerup", onUp, true);
    area.addEventListener("pointercancel", onCancel, true);
    area.addEventListener("click", onClick, true);
    area.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      drop();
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
