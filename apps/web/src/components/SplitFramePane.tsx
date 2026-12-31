import {
  createElement,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  SPLIT_FRAME_ATTRIBUTE,
  SPLIT_FRAME_TARGET_WIDTH_PROPERTY,
  SPLIT_FRAME_DEFAULT_WIDTH,
  SPLIT_FRAME_MAX_WIDTH,
  SPLIT_FRAME_MIN_WIDTH,
  clampSplitFrameWidth,
  findSplitFrameBoxes,
  moveSplitFrameDrag,
  settleSplitFrameBoxes,
  settleSplitFrameDrag,
  splitFrameKeyStep,
  splitFrameValueText,
  startSplitFrameDrag,
  writeSplitFrameDragWidth,
  type SplitFrameDrag,
} from "./splitFrame";
import { SplitFrameBehindContext } from "./splitFrameBehind";
import "./split-frame-pane.css";

/** How long the frame takes to widen again once a sliding pane has closed. */
const CLOSE_DURATION_MS = 300;

// The panes that split their frame at the moment: open, and their `media`
// matching. A frame is marked for as long as one of them is inside it, so
// two panes on a page at once (a page and its stand-in during a motion)
// cannot leave the mark wrong when one of them goes.
const activePanes = new Set<HTMLElement>();

function syncSplitMark(shell: HTMLElement | null, frame: HTMLElement) {
  let split = false;
  for (const pane of activePanes) {
    if (frame.contains(pane)) {
      split = true;
      break;
    }
  }
  for (const element of [shell, frame]) {
    if (!element) continue;
    if (!split) element.removeAttribute(SPLIT_FRAME_ATTRIBUTE);
    else if (!element.hasAttribute(SPLIT_FRAME_ATTRIBUTE)) {
      element.setAttribute(SPLIT_FRAME_ATTRIBUTE, "");
    }
  }
  return split;
}

function writeTargetWidth(element: HTMLElement | null, value: string | null) {
  if (!element) return;
  if (value === null)
    element.style.removeProperty(SPLIT_FRAME_TARGET_WIDTH_PROPERTY);
  else if (
    element.style.getPropertyValue(SPLIT_FRAME_TARGET_WIDTH_PROPERTY) !== value
  ) {
    element.style.setProperty(SPLIT_FRAME_TARGET_WIDTH_PROPERTY, value);
  }
}

// The widths at rest that panes with one of their own (`width`) last wrote
// on their boxes.
const paneWidths = new Map<HTMLElement, string>();

/**
 * Gives the boxes the width at rest of a pane still splitting the frame, or
 * none, after another pane has gone. Without this, a pane with a width of
 * its own that goes while another stays (the Discussions page's pane going
 * after the lesson page's course content has come) leaves its width on the
 * boxes, and the course content sits over a frame that never narrowed.
 */
function writeRemainingWidth(shell: HTMLElement | null, frame: HTMLElement) {
  writeInstantly(shell, frame, () => {
    const value = sharedWidth(frame);
    writeTargetWidth(shell, value);
    writeTargetWidth(frame, value);
  });
}

/**
 * The width the shell and frame take from the panes splitting the frame:
 * an open pane's own width first, then the page's (`null`: a pane without
 * a width of its own, the lesson page's course content, sized by
 * `--split-frame-page-width`), and a closed pane's 0 last. A closed pane
 * never takes the frame from another: the Discussions page's closed panel,
 * there under the lesson (a minimize landing on it, or the lesson just
 * left), had the course content and its shadow drawn at no width.
 */
function sharedWidth(frame: HTMLElement): string | null {
  let pageSized = false;
  let closed = false;
  for (const pane of activePanes) {
    if (!frame.contains(pane)) continue;
    const width = paneWidths.get(pane);
    if (width === undefined) pageSized = true;
    else if (width === "0px") closed = true;
    else return width;
  }
  return pageSized || !closed ? null : "0px";
}

const INSTANT_ATTRIBUTE = "data-split-frame-instant";

/**
 * Changes the boxes' width at once, not over the usual slide: for a frame
 * passed from one pane to another (the lesson page left for the Discussions
 * page), which goes to its new shape at once, as it does when the next page
 * has no pane at all. Without it the frame slid from the course content's
 * width to the panel's, and the whole page seemed to grow to the right.
 */
function writeInstantly(
  shell: HTMLElement | null,
  frame: HTMLElement,
  write: () => void,
) {
  holdInstant(shell, frame, 50);
  write();
  // Styled now, with no transition, before the mark is taken off.
  getComputedStyle(frame).getPropertyValue("--split-frame-width");
}

/**
 * How long the frame keeps its width changes instant around a pane
 * arriving closed: longer than the lesson player's minimize (500ms), which
 * a page's arrival from a lesson rides on. The frame's width settles only
 * once that motion ends, and slid then from the course content's 400px to
 * 0: the right panel moved right and closed (measured: the slide began
 * about 600ms after the hand-over, with nothing written in between).
 */
const HANDOVER_SETTLE_MS = 1000;

let instantUntil = 0;
let instantTimer: number | null = null;

/** Keeps the boxes' width changes instant for `ms` (extending a longer hold). */
function holdInstant(
  shell: HTMLElement | null,
  frame: HTMLElement,
  ms: number,
) {
  shell?.setAttribute(INSTANT_ATTRIBUTE, "");
  frame.setAttribute(INSTANT_ATTRIBUTE, "");
  const until = performance.now() + ms;
  if (until <= instantUntil) return;
  instantUntil = until;
  if (instantTimer !== null) window.clearTimeout(instantTimer);
  instantTimer = window.setTimeout(() => {
    instantTimer = null;
    instantUntil = 0;
    shell?.removeAttribute(INSTANT_ATTRIBUTE);
    frame.removeAttribute(INSTANT_ATTRIBUTE);
  }, ms);
}

// A sliding pane that closes leaves the frame widening for a moment. A pane
// that opens in that moment (the next discussion, another page) takes over
// the boxes instead of having them reset under it.
let pendingRelease: number | null = null;

type SplitFramePaneProps = HTMLAttributes<HTMLElement> & {
  /** `aside` for a pane of its own; `div` where the pane sits in a layout. */
  element?: "aside" | "div";
  paneRef?: RefObject<HTMLElement | null>;
  /**
   * Whether the pane splits the frame now. When it does not, the element
   * stays where it is, as an ordinary box (the lesson page in theater mode).
   */
  split?: boolean;
  /** The windows the split is for; the page shows something else on others. */
  media?: string;
  /**
   * The pane's width at rest, in pixels. Without one the width is the page's
   * own `--split-frame-page-width`, which its stylesheet sets so that the
   * width is right at first paint (split-frame-pane.css explains).
   */
  width?: number;
  /**
   * Whether the pane is itself the card. Without, an element inside it that
   * moves on its own is the card, marked `data-split-frame-card`.
   */
  card?: boolean;
  /**
   * The frame slides to the split shape as the pane opens and back as it
   * closes. Off for a pane that arrives and leaves with its page.
   */
  slide?: boolean;
  children: ReactNode;
};

/**
 * The shell's frame split in two: the page stays in the frame, which narrows,
 * and this pane is a card of its own in the space it gives up, with a gutter
 * between them (SplitFrameGutter) that resizes the pane. The desktop lesson
 * page's course content and the Discussions page's open discussion.
 *
 * For wide screens in the framed layout (split-frame-pane.css).
 */
export function SplitFramePane({
  element = "aside",
  paneRef,
  split = true,
  media = "(min-width: 64rem)",
  width,
  card = true,
  slide = false,
  children,
  ...props
}: SplitFramePaneProps) {
  const ownRef = useRef<HTMLElement | null>(null);
  const setRef = useCallback(
    (node: HTMLElement | null) => {
      ownRef.current = node;
      if (paneRef) paneRef.current = node;
    },
    [paneRef],
  );

  // The width itself is written by the effect after this one; only whether
  // there is one matters here.
  const hasOwnWidth = width !== undefined;

  // A page drawn behind the lesson splits the frame like the route it is
  // about to become (a minimize landing on it). Once it has been the route
  // and goes behind the lesson (the player maximized over it), it stays in
  // the tree for the hand-over but the frame is the lesson page's again:
  // holding on to it there, it kept the frame at its own width and the
  // lesson's course content sat over the video.
  const behind = useContext(SplitFrameBehindContext);
  const shownAsRouteRef = useRef(false);
  // Set when this pane arrives in a frame another pane has split already.
  const arrivedInSplitFrameRef = useRef(false);
  // The width it is given now, for the effect that places it (read, not a
  // dependency: a new width is the next effect's to write).
  const widthRef = useRef(width);
  widthRef.current = width;

  // Opening: the shell and frame take the split shape (a sliding pane makes
  // them slide to it). Closing: they let go of it, or a sliding pane's frame
  // slides back to its full width first.
  useLayoutEffect(() => {
    const pane = ownRef.current;
    if (!pane || !split) return undefined;
    if (!behind) shownAsRouteRef.current = true;
    else if (shownAsRouteRef.current) {
      // Gone behind the lesson: nothing of this page is in view to slide
      // back, so the frame is let go of at once, and takes the lesson's
      // shape at once too, as it does coming from any other page (sliding
      // from this pane's width, the course content came in over the video).
      if (pendingRelease !== null) {
        window.clearTimeout(pendingRelease);
        pendingRelease = null;
      }
      const { shell, frame } = findSplitFrameBoxes(pane);
      if (frame) {
        syncSplitMark(shell, frame);
        writeRemainingWidth(shell, frame);
        settleSplitFrameBoxes(shell, frame);
      }
      return undefined;
    }
    const { shell, frame } = findSplitFrameBoxes(pane);
    if (!frame) return undefined;
    // A pane arriving closed has nothing to slide: its frame's width
    // changes stay instant until a motion it arrives with has settled.
    if (widthRef.current === 0) holdInstant(shell, frame, HANDOVER_SETTLE_MS);
    const takingOver = pendingRelease !== null;
    arrivedInSplitFrameRef.current =
      frame.hasAttribute(SPLIT_FRAME_ATTRIBUTE) && !takingOver;
    if (pendingRelease !== null) {
      window.clearTimeout(pendingRelease);
      pendingRelease = null;
    }
    // A page without a width of its own takes the boxes from a sliding pane
    // that was closing.
    if (!hasOwnWidth) {
      writeTargetWidth(shell, null);
      writeTargetWidth(frame, null);
    }
    const query = window.matchMedia(media);
    const update = () => {
      if (query.matches) activePanes.add(pane);
      else activePanes.delete(pane);
      syncSplitMark(shell, frame);
    };
    if (
      slide &&
      !takingOver &&
      query.matches &&
      !frame.hasAttribute(SPLIT_FRAME_ATTRIBUTE)
    ) {
      // The frame may have been split until a moment ago, by a pane that
      // left in this same commit (the lesson page's course content, as
      // Discussions takes over from a lesson). Unless the browser styles it
      // unsplit first, it still holds that pane's width as where to start,
      // and the frame and this pane slid from 400px to 0: the right panel
      // moved right and closed. Styled now, unsplit, there is nothing to
      // slide from.
      getComputedStyle(frame).getPropertyValue("--split-frame-width");
      getComputedStyle(pane).getPropertyValue("--split-frame-width");
      if (shell) {
        getComputedStyle(shell, "::after").getPropertyValue(
          "--split-frame-width",
        );
      }
      // The width goes on below; the boxes take the shape at no width first,
      // so that they slide from it. The pane too: left to the page's own
      // width (the lesson page's stylesheet gives every split frame its
      // course content's), a closed panel arriving from a lesson was
      // drawn that wide for a moment and slid off to the right.
      writeTargetWidth(shell, "0px");
      writeTargetWidth(frame, "0px");
      writeTargetWidth(pane, "0px");
      update();
      getComputedStyle(frame).getPropertyValue("--split-frame-width");
    } else {
      update();
    }
    query.addEventListener("change", update);
    return () => {
      query.removeEventListener("change", update);
      // A closed pane (0 wide) leaves nothing to slide shut.
      const leftClosed = paneWidths.get(pane) === "0px";
      activePanes.delete(pane);
      paneWidths.delete(pane);
      const wasSplit = frame.hasAttribute(SPLIT_FRAME_ATTRIBUTE);
      if (syncSplitMark(shell, frame)) {
        writeRemainingWidth(shell, frame);
        return;
      }
      // Not slid back for a closed pane: the Discussions page's closed
      // panel, passing from behind a minimizing lesson to being the page,
      // slid the frame from the course content's width to the full width,
      // and the whole page seemed to grow to the right. A page with no
      // pane (Home) takes the full width at once, and so does this one.
      if (!slide || !wasSplit || leftClosed) return;
      // Still split until the frame has slid back.
      shell?.setAttribute(SPLIT_FRAME_ATTRIBUTE, "");
      frame.setAttribute(SPLIT_FRAME_ATTRIBUTE, "");
      writeTargetWidth(shell, "0px");
      writeTargetWidth(frame, "0px");
      pendingRelease = window.setTimeout(() => {
        pendingRelease = null;
        if (syncSplitMark(shell, frame)) return;
        writeTargetWidth(shell, null);
        writeTargetWidth(frame, null);
      }, CLOSE_DURATION_MS);
    };
  }, [behind, hasOwnWidth, media, slide, split]);

  useLayoutEffect(() => {
    const pane = ownRef.current;
    if (!pane || width === undefined) return;
    if (behind && shownAsRouteRef.current) return;
    const { shell, frame } = findSplitFrameBoxes(pane);
    const value = `${width}px`;
    paneWidths.set(pane, value);
    writeTargetWidth(pane, value);
    if (!frame) return;
    // The shell and frame take the width the panes in the frame share (a
    // closed pane gives way to another's), and take it at once when this
    // pane has just arrived in a frame another pane had split.
    const shared = activePanes.has(pane) ? sharedWidth(frame) : value;
    const write = () => {
      writeTargetWidth(shell, shared);
      writeTargetWidth(frame, shared);
    };
    if (arrivedInSplitFrameRef.current) {
      arrivedInSplitFrameRef.current = false;
      writeInstantly(shell, frame, write);
    } else {
      write();
    }
  });

  return createElement(
    element,
    {
      ...props,
      ref: setRef,
      "data-split-frame-pane": split ? "" : undefined,
      "data-split-frame-card": split && card ? "" : undefined,
    },
    children,
  );
}

/**
 * The grip in the middle of the gutter. It only shows where to grab: the
 * gutter around it (`group/rail`) owns the pointer and keyboard handling, so
 * the whole gutter resizes.
 *
 * The gutter is empty at rest. The grip appears, muted, while the gutter is
 * hovered (or has keyboard focus), and grows and takes the accent colour
 * only once a drag is under way (`data-resizing` on the gutter).
 */
function SplitFrameGrip() {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none block h-16 w-1 shrink-0 rounded-full bg-[color-mix(in_srgb,var(--accent)_54%,var(--border))] opacity-0 transition-[height,opacity,background-color] duration-160 ease-out group-hover/rail:opacity-50 group-focus-visible/rail:opacity-50 group-data-resizing/rail:h-20 group-data-resizing/rail:bg-(--accent) group-data-resizing/rail:opacity-100 motion-reduce:transition-none"
    />
  );
}

/**
 * The 12px gutter before a SplitFramePane, as a separator the pointer and
 * keyboard resize the pane with; placed inside the pane's card. Its shape
 * is in split-frame-pane.css; the page wires up what resizing does.
 */
export function SplitFrameGutter({
  resizing = false,
  className = "",
  ...props
}: HTMLAttributes<HTMLDivElement> & {
  /** A drag of the gutter is under way. */
  resizing?: boolean;
  "aria-valuemin"?: number;
  "aria-valuemax"?: number;
}) {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      tabIndex={0}
      {...props}
      data-split-frame-gutter=""
      data-resizing={resizing ? "" : undefined}
      className={`group/rail outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) ${className}`}
    >
      <SplitFrameGrip />
    </div>
  );
}

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    // Storage can be unavailable; the defaults are used.
    return null;
  }
}

function store(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Not remembered; the pane still has it for now.
  }
}

function readStoredWidth(key: string, defaultWidth: number) {
  const stored = Number(readStored(key));
  return Number.isFinite(stored) && stored > 0
    ? clampSplitFrameWidth(stored)
    : defaultWidth;
}

/**
 * A pane's width and whether it is closed, resized by its gutter exactly as
 * the lesson page's course content is (the rules are in splitFrame.ts) and
 * remembered under `storageKey`: for a SplitFramePane (`paneRef`,
 * `paneWidth`), its SplitFrameGutter (`gutterProps`) and the element that
 * holds the pane's content (`contentRef`), which keeps its width while the
 * pane slides closed so that it slides out instead of being squeezed.
 *
 * A closed pane keeps its gutter at the frame's edge, where a drag or a
 * double-click opens it again.
 */
export function useSplitFrameWidth({
  storageKey,
  closedLabel,
  defaultCollapsed = false,
  defaultWidth = SPLIT_FRAME_DEFAULT_WIDTH,
  onCollapsedChange,
}: {
  storageKey: string;
  /** What assistive technology hears while the pane is closed. */
  closedLabel: string;
  defaultCollapsed?: boolean;
  /** The width before the user has set one. */
  defaultWidth?: number;
  /** The user closed or opened the pane (by dragging, a key or a double-click). */
  onCollapsedChange?: (collapsed: boolean) => void;
}) {
  const paneRef = useRef<HTMLElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(() =>
    readStoredWidth(storageKey, defaultWidth),
  );
  const [collapsed, setCollapsedState] = useState(defaultCollapsed);
  const [resizing, setResizing] = useState(false);
  const [slidingClosed, setSlidingClosed] = useState(false);
  const dragRef = useRef<SplitFrameDrag | null>(null);
  const dragWidthAppliedRef = useRef(false);

  const holdContentWidth = (held: number | null) => {
    const content = contentRef.current;
    if (!content) return;
    if (held === null) content.style.removeProperty("width");
    else content.style.width = `${held}px`;
  };

  const writeDragWidth = (next: number | null) => {
    const pane = paneRef.current;
    if (!pane) return;
    dragWidthAppliedRef.current = next !== null;
    writeSplitFrameDragWidth(pane, next, [pane]);
  };

  // The drag's width is taken off in the commit that gives the pane the
  // width it settles at (the pane writes that first, being a child), so the
  // boxes never show a width in between. A closed pane's content keeps its
  // width, so that it slid out at it.
  useLayoutEffect(() => {
    const drag = dragRef.current;
    if (drag) return;
    if (dragWidthAppliedRef.current) writeDragWidth(null);
    holdContentWidth(collapsed ? width : null);
  });
  useLayoutEffect(() => {
    const pane = paneRef.current;
    return () => {
      if (pane && dragWidthAppliedRef.current) {
        writeSplitFrameDragWidth(pane, null, [pane]);
      }
    };
  }, []);

  const setCollapsed = (next: boolean) => {
    setCollapsedState(next);
    if (next !== collapsed) onCollapsedChange?.(next);
  };

  const commitWidth = (next: number) => {
    setWidth(next);
    store(storageKey, String(Math.round(next)));
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const drag = startSplitFrameDrag(
      event.pointerId,
      event.clientX,
      width,
      collapsed,
    );
    dragRef.current = drag;
    setResizing(true);
    writeDragWidth(drag.previewWidth);
    holdContentWidth(drag.expandedWidth);
  };

  // Only the boxes' own width is written while the pointer moves; React
  // hears of it where it changes what is rendered, and when it is let go.
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const { collapsedChanged, slidingChanged } = moveSplitFrameDrag(
      drag,
      event.clientX,
    );
    writeDragWidth(drag.previewWidth);
    holdContentWidth(drag.expandedWidth);
    if (collapsedChanged) setCollapsedState(drag.collapsed);
    if (slidingChanged) {
      setSlidingClosed(drag.previewWidth < SPLIT_FRAME_MIN_WIDTH);
    }
  };

  const endDrag = (
    event: ReactPointerEvent<HTMLDivElement>,
    cancelled: boolean,
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    event.currentTarget.releasePointerCapture?.(drag.pointerId);
    setResizing(false);
    setSlidingClosed(false);
    const settled = settleSplitFrameDrag(drag, cancelled);
    setCollapsedState(settled.collapsed);
    if (settled.collapsed !== drag.collapsedAtStart) {
      onCollapsedChange?.(settled.collapsed);
    }
    if (cancelled || settled.collapsed) setWidth(settled.width);
    else commitWidth(settled.width);
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const next = splitFrameKeyStep(event.key, width, collapsed);
    if (!next) return;
    event.preventDefault();
    event.stopPropagation();
    setCollapsed(next.collapsed);
    if (next.width !== width) commitWidth(next.width);
  };

  return {
    paneRef,
    contentRef,
    /** The width the pane takes now: none while it is closed. */
    paneWidth: collapsed ? 0 : width,
    collapsed,
    setCollapsed,
    gutterProps: {
      resizing,
      "aria-valuemin": collapsed ? 0 : SPLIT_FRAME_MIN_WIDTH,
      "aria-valuemax": SPLIT_FRAME_MAX_WIDTH,
      "aria-valuenow": collapsed ? 0 : Math.round(width),
      "aria-valuetext": splitFrameValueText(
        width,
        collapsed,
        resizing && slidingClosed,
        closedLabel,
      ),
      onPointerDown,
      onPointerMove,
      onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) =>
        endDrag(event, false),
      onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) =>
        endDrag(event, true),
      onDoubleClick: () => setCollapsed(!collapsed),
      onKeyDown,
    },
  };
}
