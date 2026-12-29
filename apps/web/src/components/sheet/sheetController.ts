/*
 * One sheet's controller: plain DOM, no React. The shell is already in the
 * page, so `open` shows it and starts the slide in the tap itself, writing
 * only: nothing there reads layout, and no React state changes. Focus and the
 * drag follow after the first frame, the marks for screen readers once the
 * sheet has come to rest. The owner of the sheet hears of it then too, or
 * earlier if the user presses something that needs it. It alone knows whether
 * the sheet is open.
 */

import { createBackLayer } from "../../navigation/useBackDismiss";
import { isInTopModalLayer } from "../layers/useModalLayer";
import { isAnyDrawerOpen, markDrawerOpen } from "../ui/drawerPresence";
import {
  readSheetBox,
  restOffset,
  sheetGeometry,
  type SheetBox,
  type SheetGeometry,
} from "./sheetGeometry";
import {
  OPEN_MS,
  attachSheetDrag,
  clamp,
  closeDuration,
  createSheetMotion,
  holdPage,
  holdPageKey,
  isLeftAlone,
  type MotionFrames,
  type SheetAxis,
  type SheetMotion,
} from "./sheetMotion";
import {
  hidePage,
  isBehind,
  isTopSheet,
  joinPage,
  leavePage,
} from "./sheetPage";

export type SheetOpenOptions = {
  /** Snap points, taken in the tap. */
  snapPoints?: readonly number[];
  /** The snap point to rest at. */
  snapPoint?: number;
  /** Where a floating sheet stands: CSS properties of the sheet. */
  box?: Record<string, string>;
  /** It rests over the whole of the bars at the foot of the page. */
  overBars?: boolean;
  /** The owner's own state change, instead of `onOpenChange(true)`. */
  tell?: () => void;
};

export type SheetHandle = {
  /** True from the tap on. */
  readonly isOpen: boolean;
  /**
   * Puts the closed sheet in the `box` it is to open with, ahead of any tap,
   * so that the first one does not lay out what is in it anew.
   */
  place(box: SheetOpenOptions["box"]): void;
  /**
   * A finger is down on the opener: the closed sheet gets ready, in the
   * `box` it is to open with. A custom property written in it is inherited, so
   * the browser styles the whole sheet for it, as it does to show it: once for
   * both, and not between the tap and the first frame.
   */
  prepare(box?: SheetOpenOptions["box"]): void;
  cancelPrepare(): void;
  open(options?: SheetOpenOptions): void;
  close(): void;
  /** Closes, and runs `after` once the Back entry is gone. */
  closeThen(after: () => void): void;
};

export type SheetElements = {
  layer: HTMLElement;
  overlay: HTMLElement | null;
  viewport: HTMLElement;
  popup: HTMLElement;
};

/** What `Sheet` knows, written on every commit. */
export type SheetRoot = {
  modal: boolean;
  axis: SheetAxis;
  openChange: (open: boolean) => void;
  openComplete: (open: boolean) => void;
  selectSnapPoint: (snapPoint: number) => void;
  setAnswer: (answer: number) => void;
};

/** An element, a ref or a function giving one; `false` leaves focus alone. */
export type SheetFocus =
  | boolean
  | { current: HTMLElement | null }
  | (() => HTMLElement | boolean | null | undefined)
  | undefined;

/** What `SheetContent` knows, written on every commit. */
export type SheetContentState = {
  /** The content is in the page. */
  shown: boolean;
  keepMounted: boolean;
  /** A bottom sheet stays drawn while it is closed; see `park`. */
  keepDrawn: boolean;
  /** Puts the content in the page, or takes it out, at once. */
  build: () => void;
  unbuild: () => void;
  /** The sheet is about to show: the last chance to get its content ready. */
  prepare?: () => void;
  initialFocus: SheetFocus;
  finalFocus: SheetFocus;
};

/** A finger down that opens nothing is forgotten after this long. */
const PREPARED_MS = 700;
/** How long a parked sheet stands where it will rest, to be drawn. */
const DRAW_MS = 700;
/** After the last of several changes to a closed sheet. */
const REDRAW_MS = 300;

const TABBABLE =
  "a[href], button, input:not([type=hidden]), select, textarea, summary, audio[controls], video[controls], [tabindex], [contenteditable]:not([contenteditable=false])";

/**
 * Keeping a sheet drawn takes graphics memory (15 to 30 MB for the lessons on
 * a phone with a 1080 x 2400 screen). Without a graphics card the processor
 * would draw it, see lib/software-rendering.ts.
 */
const canKeepDrawn = () =>
  "inert" in HTMLElement.prototype &&
  document.documentElement.dataset.rendering !== "software" &&
  // In GB, and Chrome only.
  ((navigator as { deviceMemory?: number }).deviceMemory ?? 8) > 2;

const tabbable = (sheet: HTMLElement) =>
  [...sheet.querySelectorAll<HTMLElement>(TABBABLE)].filter(
    (node) =>
      node.tabIndex >= 0 &&
      !node.hasAttribute("data-sheet-edge") &&
      !node.matches(":disabled") &&
      !node.closest("[inert]") &&
      node.getClientRects().length > 0 &&
      getComputedStyle(node).visibility === "visible",
  );

/** Nothing that restyles or reads may hold up the slide that has started. */
function afterFirstFrame(call: () => void) {
  requestAnimationFrame(() => window.setTimeout(call));
}

function focusOn(target: unknown) {
  if (target instanceof HTMLElement && target.isConnected)
    target.focus({ preventScroll: true });
}

/** For a key: what gets the focus is also brought into view. */
function focusInView(target: HTMLElement) {
  target.focus();
  // Again once a list that draws only what is near has drawn what is there.
  requestAnimationFrame(() => {
    if (document.activeElement === target)
      target.scrollIntoView({ block: "nearest" });
  });
}

/** `false`: leave focus alone. `null`: the fallback. */
function focusTarget(wanted: SheetFocus): HTMLElement | false | null {
  if (wanted === false) return false;
  const target =
    typeof wanted === "function"
      ? wanted()
      : typeof wanted === "object"
        ? wanted.current
        : null;
  if (target === false) return false;
  return target instanceof HTMLElement ? target : null;
}

export type SheetController = ReturnType<typeof createSheetController>;

export function createSheetController(flushNow: (run: () => void) => void) {
  let elements: SheetElements | null = null;
  let root: SheetRoot | null = null;
  let content: SheetContentState | null = null;

  let state: "closed" | "prepared" | "open" | "closing" = "closed";
  let isOpen = false;
  /** What the owner was last told, or last said. */
  let told = false;
  /** The number of the last telling; see `command`. */
  let answer = 0;
  /** The owner has heard of this opening, so it hears how it ends. */
  let heard = false;
  let completed = false;
  let pending: SheetOpenOptions | null = null;
  let options: SheetOpenOptions = {};
  /** Counts the slides in, for the work that follows their first frame. */
  let opening = 0;

  let points: readonly number[] | undefined;
  let active: number | undefined;
  let ownerPoints: readonly number[] | undefined;
  let ownerActive: number | undefined;
  let ownerKey = "";

  let box: SheetBox | null = null;
  let geometry: SheetGeometry = { size: 0, stops: [0], values: [1] };
  let motion: SheetMotion | null = null;

  let previous: HTMLElement | null = null;
  let prepareTimer = 0;
  /** The page has been idle since the sheet mounted: it may be parked. */
  let mayPark = false;
  let waitingToPark = false;
  /** The parked sheet has stood where it will rest, or need not any more. */
  let drawn = false;
  let drawTimer = 0;
  let redrawTimer = 0;
  let notedTop = false;
  let fingerDown = false;
  let releasePresence: (() => void) | null = null;
  /** What goes as soon as closing starts. */
  let whileOpen: (() => void)[] = [];
  /** The focus has gone to this opening's sheet. */
  let entered = false;
  let pageHidden = false;
  let stopEarly: (() => void) | null = null;
  let blurAgain: (() => void) | null = null;

  /** A `closeThen` is under way: the owner hears at once, as it closes. */
  let tellAtOnce = false;
  const backLayer = createBackLayer(() => close(0, tellAtOnce));
  const modal = () => root?.modal ?? true;

  /** In the page a modal sheet keeps the focus out of. */
  const isOffLimits = (target: Element) =>
    modal() && isBehind(target) && !isInTopModalLayer(target);

  const pageSheet = {
    noteKey() {
      notedTop = backLayer.isTop();
    },
    outsideKey(event: KeyboardEvent, target: Element) {
      if (!elements) return;
      if (target !== document.body && !isOffLimits(target)) return;
      if (event.key === "Escape") escape(event);
      else if (event.key === "Tab" && modal() && !event.defaultPrevented) {
        event.preventDefault();
        focusOn(elements.popup);
      }
    },
    outsideFocus(target: Element) {
      if (elements && isOffLimits(target)) focusOn(elements.popup);
    },
  };

  const escape = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || !notedTop) return false;
    // A menu or pop-up over the sheet has the focus: its Escape.
    if (
      isInTopModalLayer(event.target) ||
      (event.target as Element).closest("[role=menu], [role=listbox]")
    )
      return false;
    event.preventDefault();
    event.stopPropagation();
    close();
    return true;
  };

  /** Reads layout: only while nothing is waiting to be laid out. */
  const measure = () => {
    box = readSheetBox(elements!.popup, elements!.viewport, root!.axis);
    geometry = sheetGeometry(box, points);
  };
  const rest = () => restOffset(geometry, active, box!.screen);

  const frames = (y: number): MotionFrames => {
    const { popup, overlay } = elements!;
    const { size, stops } = geometry;
    const height = size || 1;
    const top = stops[0]!;
    const lowest = stops[stops.length - 1]!;
    // Between two stops the page is dimmed half at the lower one.
    const dimAt = (at: number) =>
      lowest > top ? clamp(1 - (0.5 * (at - top)) / (lowest - top), 0.5, 1) : 1;
    const dim =
      y <= lowest
        ? dimAt(y)
        : dimAt(lowest) * clamp(1 - (y - lowest) / (height - lowest), 0, 1);
    return [
      [
        popup,
        {
          transform:
            root!.axis === "y"
              ? `translate3d(0,${y}px,0)`
              : `translate3d(${y}px,0,0)`,
        },
      ],
      ...(overlay ? ([[overlay, { opacity: String(dim) }]] as const) : []),
    ];
  };

  const tell = (open: boolean) => {
    if (told === open) return;
    told = open;
    if (open) heard = true;
    answer += 1;
    root?.setAnswer(answer);
    if (open && options.tell) options.tell();
    else root?.openChange(open);
  };
  const tellNow = () => {
    stopEarly?.();
    if (isOpen) tell(true);
  };

  /** Until the owner is told, anything that may need it tells it first. */
  const listenEarly = () => {
    stopEarly?.();
    const types = ["click", "input", "keydown", "pointerdown"] as const;
    const early = (event: Event) => {
      const target = event.target as Element;
      if (target === elements?.viewport || target === elements?.overlay) return;
      if (event instanceof KeyboardEvent) {
        if (event.key === "Escape" || event.key === "Tab") return;
      } else if (event.type === "pointerdown") {
        // A finger on a moving sheet must not freeze it.
        if (
          (event as PointerEvent).pointerType === "touch" &&
          !(
            elements?.popup.contains(target) &&
            isLeftAlone(target, elements.popup)
          )
        )
          return;
      }
      flushNow(tellNow);
    };
    for (const type of types) window.addEventListener(type, early, true);
    stopEarly = () => {
      stopEarly = null;
      for (const type of types) window.removeEventListener(type, early, true);
    };
  };

  /**
   * The page behind is hidden from screen readers. Each mark restyles what
   * it is set on, and the player fades its controls out for theirs, styling
   * itself anew every frame: never while the sheet slides. And never before
   * the focus is in the sheet: it must not be left in what is hidden.
   */
  const hideRest = () => {
    if (pageHidden || !entered || !modal()) return;
    pageHidden = true;
    whileOpen.push(hidePage(elements!.layer));
  };

  /**
   * The bars at the foot of the page blur what is behind them, and the
   * browser did so again for every frame of the slide, although the sheet
   * covers them from its first frames on. They stop until it has come to rest.
   */
  const holdBlur = () => {
    blurAgain?.();
    const page = document.documentElement;
    page.setAttribute("data-sheet-over-bars", "");
    blurAgain = () => {
      blurAgain = null;
      page.removeAttribute("data-sheet-over-bars");
    };
  };

  /** The slide in may have ended, or a finger may have left the sheet. */
  const checkRest = () => {
    if (
      state !== "open" ||
      !elements ||
      motion?.moving ||
      elements.popup.hasAttribute("data-swiping")
    )
      return;
    blurAgain?.();
    // A finger holding the sheet still holds up the owner's work only.
    hideRest();
    if (fingerDown) return;
    tellNow();
    if (!completed && told) {
      completed = true;
      root?.openComplete(true);
    }
  };

  /**
   * The browser draws nothing that is hidden or wholly off the screen. Its
   * first frames had to wait for that, and the browser styled the whole sheet
   * once more to show it. A parked sheet is closed, but has its top pixel on
   * the screen, too faint to be seen (at 0 it is left out), so it is drawn by
   * the time of the tap. The slide starts from below all the same. Only where
   * `inert` alone keeps the focus and screen readers out of it.
   *
   * What is far below the screen the browser still leaves out (on a phone the
   * lower half of a tall sheet), but it keeps what it has drawn. So the sheet
   * first stands for a moment where it will rest: as faint, and touches go
   * through it.
   */
  const park = () => {
    if (
      !mayPark ||
      !content?.keepDrawn ||
      !content.shown ||
      !box?.length ||
      root!.axis !== "y" ||
      !canKeepDrawn()
    )
      return false;
    Object.assign(
      elements!.popup.style,
      // `size` is 2px past the screen's edge.
      frames(drawn ? geometry.size - 3 : rest())[0]![1],
      { opacity: "0.001" },
    );
    if (!drawn && !drawTimer)
      drawTimer = window.setTimeout(() => {
        endDraw();
        if (elements && state === "closed") hide();
      }, DRAW_MS);
    return true;
  };

  const endDraw = () => {
    window.clearTimeout(drawTimer);
    drawTimer = 0;
    drawn = true;
  };

  /** Drawing it must not hold up the page as it loads. */
  const parkWhenIdle = () => {
    if (mayPark || waitingToPark || !content?.keepDrawn) return;
    waitingToPark = true;
    const ready = () => {
      waitingToPark = false;
      if (!elements) return;
      mayPark = true;
      if (state === "closed") hide();
    };
    if (window.requestIdleCallback)
      window.requestIdleCallback(ready, { timeout: 3000 });
    else window.setTimeout(ready, 1000);
  };

  /** What a closed sheet shows has changed: once that has settled. */
  const redraw = () => {
    window.clearTimeout(redrawTimer);
    redrawTimer = window.setTimeout(() => {
      if (!elements || state !== "closed") return;
      drawn = false;
      hide();
    }, REDRAW_MS);
  };

  const hide = () => {
    const { layer, popup } = elements!;
    layer.inert = true;
    if (park()) layer.style.visibility = "visible";
    else {
      layer.style.visibility = "hidden";
      popup.style.opacity = "";
    }
  };
  const reveal = () => {
    elements!.layer.style.visibility = "visible";
    elements!.layer.inert = false;
  };

  const finishClose = () => {
    if (state !== "closing" || !elements) return;
    // Reduced motion ends the slide before the owner was told.
    if (told) return afterFirstFrame(finishClose);
    state = "closed";
    hide();
    releasePresence?.();
    releasePresence = null;
    points = ownerPoints;
    active = ownerActive;
    if (box) geometry = sheetGeometry(box, points);
    if (content && !content.keepMounted) content.unbuild();
    if (heard) {
      heard = false;
      root?.openComplete(false);
    }
  };

  const settled = () => {
    if (state === "closing") finishClose();
    else checkRest();
  };

  const build = () => {
    if (!content || content.shown) return false;
    content.build();
    return true;
  };

  const cancelPrepare = () => {
    window.clearTimeout(prepareTimer);
    if (state !== "prepared" || !elements) return;
    state = "closed";
    hide();
    if (content && !content.keepMounted) content.unbuild();
  };

  const writeBox = (next: SheetOpenOptions["box"] = {}) => {
    for (const [property, value] of Object.entries(next))
      elements!.popup.style.setProperty(property, value);
  };

  const prepare = (next?: SheetOpenOptions["box"]) => {
    if (!elements || state !== "closed") return;
    build();
    content?.prepare?.();
    writeBox(next);
    state = "prepared";
    // Not over the opener, which must get the click.
    endDraw();
    park();
    reveal();
    window.clearTimeout(prepareTimer);
    prepareTimer = window.setTimeout(cancelPrepare, PREPARED_MS);
  };

  /** Takes the snap points and the box of an open call. */
  const apply = (next: SheetOpenOptions) => {
    if (next.snapPoints) points = next.snapPoints;
    if (next.snapPoint !== undefined) active = next.snapPoint;
    writeBox(next.box);
    if (box) geometry = sheetGeometry(box, points);
  };

  const moveToRest = () => {
    if (!motion || !box) return;
    const offset = rest();
    if (Math.abs(motion.y - offset) > 0.5) motion.to(offset, OPEN_MS);
  };

  const attachWhileOpen = () => {
    if (state !== "open" || !elements || !motion) return;
    const { popup, viewport, overlay } = elements;
    // A control that goes away with the focus on it (the lessons search as it
    // closes) hands it back to the sheet, not to the page behind.
    const keepFocus = ({ relatedTarget }: FocusEvent) => {
      if (relatedTarget) return;
      requestAnimationFrame(() => {
        if (
          state === "open" &&
          isTopSheet(pageSheet) &&
          document.activeElement === document.body
        )
          focusOn(popup);
      });
    };
    popup.addEventListener("focusout", keepFocus);
    whileOpen.push(() => popup.removeEventListener("focusout", keepFocus));
    if (modal()) {
      whileOpen.push(holdPage(viewport));
      if (overlay) whileOpen.push(holdPage(overlay));
    }
    whileOpen.push(
      attachSheetDrag(popup, {
        motion,
        axis: root!.axis,
        height: () => geometry.size,
        stops: () => geometry.stops,
        onStop: (index) => {
          const value = geometry.values[index]!;
          if (!points || value === active) return;
          active = value;
          afterFirstFrame(() => {
            // Told first, or its own snap point would undo this one.
            tellNow();
            root?.selectSnapPoint(value);
          });
        },
        onClose: (speed) => close(speed),
      }),
    );
  };

  const show = (next: SheetOpenOptions, byOwner: boolean) => {
    const wasClosing = state === "closing";
    if (state !== "prepared") {
      build();
      content?.prepare?.();
    }
    window.clearTimeout(prepareTimer);
    // Never read yet (opened before the observer's first report): read now,
    // before anything is written.
    if (!box?.length) measure();

    options = next;
    const { layer, viewport, overlay, popup } = elements!;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused !== document.body) {
      if (!layer.contains(focused)) previous = focused;
    } else previous = null;

    endDraw();
    popup.style.opacity = "";
    // Over a sheet already open: after it in `body`, so above it.
    if (!wasClosing && isAnyDrawerOpen()) document.body.appendChild(layer);
    apply(next);
    const turn = ++opening;
    motion ??= createSheetMotion(frames, root!.axis, settled);

    state = "open";
    isOpen = true;
    completed = false;
    reveal();
    if (!wasClosing && !motion.moving && motion.y !== geometry.size)
      motion.jump(geometry.size);
    motion.to(rest(), OPEN_MS);
    if (next.overBars && motion.moving) holdBlur();

    if (modal()) viewport.style.pointerEvents = "auto";
    if (overlay) {
      overlay.style.pointerEvents = "";
      overlay.setAttribute("data-open", "");
    }
    popup.setAttribute("data-open", "");
    joinPage(pageSheet);
    backLayer.open();

    if (byOwner) heard = true;
    if (!told) listenEarly();
    afterFirstFrame(() => {
      if (state !== "open" || turn !== opening) return;
      // The mini player steps out of the way of a sheet.
      releasePresence ??= markDrawerOpen();
      const target = focusTarget(content?.initialFocus);
      if (target !== false) {
        focusOn(target ?? popup);
        // What cannot take the focus yet has left it on the page behind.
        requestAnimationFrame(() => {
          if (
            state === "open" &&
            turn === opening &&
            document.activeElement === focused
          )
            focusOn(popup);
        });
      }
      attachWhileOpen();
      entered = true;
      // A slide of no length has settled already.
      checkRest();
    });
  };

  const open = (next: SheetOpenOptions = {}, byOwner = false) => {
    if (!elements || !root) {
      // Remembered, and run when the sheet mounts.
      pending = next;
      isOpen = true;
      return;
    }
    pending = null;
    if (state === "open") {
      options = next;
      apply(next);
      if (told) next.tell?.();
      moveToRest();
      return;
    }
    show(next, byOwner);
  };

  const dropOpenState = () => {
    stopEarly?.();
    blurAgain?.();
    for (const release of whileOpen) release();
    whileOpen = [];
    entered = false;
    pageHidden = false;
    leavePage(pageSheet);
    fingerDown = false;
  };

  const focusBack = () => {
    const focused = document.activeElement;
    if (
      focused &&
      focused !== document.body &&
      !elements!.layer.contains(focused)
    )
      return;
    const target = focusTarget(content?.finalFocus);
    if (target !== false) focusOn(target ?? previous);
  };

  const close = (speed = 0, atOnce = false) => {
    if (!isOpen) return;
    isOpen = false;
    pending = null;
    if (!elements || state !== "open" || !motion) return;
    state = "closing";
    const { viewport, popup, overlay } = elements;
    dropOpenState();
    // Before the writes below, so the browser has nothing to restyle first.
    focusBack();
    popup.removeAttribute("data-open");
    viewport.style.pointerEvents = "";
    if (overlay) {
      overlay.removeAttribute("data-open");
      overlay.style.pointerEvents = "none";
    }
    backLayer.close();
    const { size } = geometry;
    motion.to(size, closeDuration(size - motion.y, speed), speed);
    if (atOnce) tell(false);
    else if (told)
      afterFirstFrame(() => {
        if (!isOpen) tell(false);
      });
  };

  /** A new size: the screen turned, a keyboard, or a box just written. */
  const onResize = () => {
    if (!elements || !root) return;
    const before = geometry;
    measure();
    motion ??= createSheetMotion(frames, root.axis, settled);
    if (state === "closed" || state === "prepared") {
      motion.jump(geometry.size);
      if (state === "closed") {
        hide();
        redraw();
      } else park();
      parkWhenIdle();
      return;
    }
    if (
      state !== "open" ||
      elements.popup.hasAttribute("data-swiping") ||
      (before.size === geometry.size &&
        before.stops.join() === geometry.stops.join())
    )
      return;
    if (motion.moving) motion.to(rest(), OPEN_MS);
    else motion.jump(rest());
  };

  const attach = (next: SheetElements) => {
    elements = next;
    next.layer.inert = true;
    const controller = new AbortController();
    const { signal } = controller;
    const resize = new ResizeObserver(onResize);
    resize.observe(next.popup);
    resize.observe(next.viewport);

    const press = () => {
      // It may be dragged off the bars.
      blurAgain?.();
      fingerDown = true;
    };
    const lift = () => {
      fingerDown = false;
      requestAnimationFrame(checkRest);
    };
    for (const [type, listener] of [
      ["touchstart", press],
      ["mousedown", press],
      ["touchend", lift],
      ["touchcancel", lift],
      ["mouseup", lift],
    ] as const)
      next.popup.addEventListener(type, listener, { passive: true, signal });

    // Tap outside: press and click must both land beside the sheet.
    for (const beside of [next.overlay, next.viewport]) {
      if (!beside) continue;
      let pressed = false;
      beside.addEventListener(
        "pointerdown",
        (event) => {
          pressed = event.target === beside;
        },
        { signal },
      );
      beside.addEventListener(
        "click",
        (event) => {
          if (
            pressed &&
            event.target === beside &&
            modal() &&
            isTopSheet(pageSheet)
          )
            close();
          pressed = false;
        },
        { signal },
      );
    }

    if (pending) {
      const waiting = pending;
      // Not from inside React's commit: building the content flushes.
      queueMicrotask(() => {
        if (elements === next && pending === waiting) open(waiting);
      });
    }

    return () => {
      // The owner has not heard of this opening, so it cannot ask for it
      // again. A shell that takes this one's place at once (the screen turned
      // in the slide, and the sheet now comes from another side) opens with
      // it, where its own box and stops put it.
      const carried: SheetOpenOptions | null =
        isOpen && !told ? { tell: options.tell } : null;
      controller.abort();
      resize.disconnect();
      window.clearTimeout(prepareTimer);
      dropOpenState();
      motion?.stop();
      motion = null;
      releasePresence?.();
      releasePresence = null;
      elements = null;
      box = null;
      endDraw();
      window.clearTimeout(redrawTimer);
      mayPark = false;
      drawn = false;
      geometry = { size: 0, stops: [0], values: [1] };
      state = "closed";
      isOpen = false;
      told = false;
      heard = false;
      if (carried) pending = carried;
      // A frame later: Strict Mode mounts the same open sheet again at once.
      requestAnimationFrame(() => {
        if (isOpen) return;
        if (pending === carried) pending = null;
        backLayer.close();
      });
    };
  };

  const handle: SheetHandle = {
    get isOpen() {
      return isOpen;
    },
    place(next) {
      if (!elements || state !== "closed") return;
      writeBox(next);
      redraw();
    },
    prepare,
    cancelPrepare,
    open: (next) => open(next),
    close: () => close(),
    closeThen(after) {
      if (!isOpen || state !== "open") {
        if (isOpen) close();
        after();
        return;
      }
      tellAtOnce = true;
      backLayer.dismissThen(after);
      tellAtOnce = false;
    },
  };

  return {
    handle,
    attach,
    setRoot(next: SheetRoot) {
      root = next;
    },
    setContent(next: SheetContentState) {
      const before = content;
      content = next;
      if (!elements || state !== "closed" || !before) return;
      // Built by an early tap, and no longer to be kept.
      if (before.keepMounted && !next.keepMounted) next.unbuild();
      if (before.shown !== next.shown) redraw();
    },
    answerNow: () => answer,
    /**
     * The `open` prop as last committed, with the answer number committed
     * with it. One older than the latest telling is out of date.
     */
    command(wanted: boolean | undefined, committed: number) {
      if (wanted === undefined || committed < answer || wanted === told) return;
      told = wanted;
      if (!wanted) return close();
      stopEarly?.();
      if (!isOpen) open({}, true);
      heard = true;
    },
    /** The owner's snap points, taken up only when they change. */
    snapPoints(next: readonly number[] | undefined, at: number | undefined) {
      const key = `${next?.join()}|${at}`;
      ownerPoints = next;
      ownerActive = at;
      if (key === ownerKey) return;
      ownerKey = key;
      points = next;
      active = at;
      if (box) geometry = sheetGeometry(box, points);
      if (state !== "open" || elements?.popup.hasAttribute("data-swiping"))
        return;
      moveToRest();
    },
    /** After the sheet's own `onKeyDown`; true: the key goes no further. */
    keyDown(event: KeyboardEvent) {
      if (!elements) return false;
      const { popup, viewport } = elements;
      if (event.key === "Escape") return escape(event);
      // A menu drawn elsewhere looks after its own keys.
      if (!popup.contains(event.target as Node)) return false;
      if (event.key === "Tab" && event.target === popup && modal()) {
        const all = tabbable(popup);
        event.preventDefault();
        const target = event.shiftKey ? all[all.length - 1] : all[0];
        if (target) focusInView(target);
        return false;
      }
      if (modal()) holdPageKey(event, viewport);
      return /^(Arrow|Home$|End$)/.test(event.key);
    },
    /** Tab has reached one of the two ends of the sheet. */
    edge(end: "start" | "end") {
      if (!elements) return;
      if (!modal()) return focusOn(previous);
      const all = tabbable(elements.popup);
      const target = end === "start" ? all[all.length - 1] : all[0];
      if (target) focusInView(target);
      else focusOn(elements.popup);
    },
  };
}
