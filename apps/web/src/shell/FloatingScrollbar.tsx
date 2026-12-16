import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  isPhoneLayoutHeld,
  watchLayoutResize,
} from "./phoneVideoFullscreenHold";
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from "react";

const MINIMUM_TRACK_INSET = 8;
const MINIMUM_THUMB_HEIGHT = 40;
const DRAG_DIRECTION_THRESHOLD = 4;

export const FLOATING_SCROLLBAR_HORIZONTAL_DRAG_EVENT =
  "veolms:floating-scrollbar-horizontal-drag";

export interface FloatingScrollbarHorizontalDragDetail {
  phase: "start" | "move" | "end" | "cancel";
  pointerId: number;
  clientX: number;
  clientY: number;
  ariaControls: string;
  handle: HTMLElement;
}

type FloatingScrollbarProps = {
  scrollportRef: RefObject<HTMLElement | null>;
  ariaControls?: string;
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
  rightEdgeRef?: RefObject<HTMLElement | null>;
  rightEdgeSelector?: string;
  enableHorizontalDrag?: boolean;
  /**
   * The scroller scrolls only on a wide screen (the page's own does from
   * 641px, foundation.css; below, the document scrolls). On a narrow one
   * nothing is watched or measured for a bar that cannot show.
   */
  wideOnly?: boolean;
};

const NARROW = "(max-width: 640px)";
const subscribeNarrow = (onChange: () => void) => {
  const media = window.matchMedia(NARROW);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};
const isNarrow = () => window.matchMedia(NARROW).matches;
const isNarrowAtFirst = () => false;

type ScrollbarDrag = {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startScrollTop: number;
  clickedThumb: boolean;
  trackTop: number;
  thumbHeight: number;
  maximumThumbOffset: number;
  maximumScrollOffset: number;
  mode: "pending" | "scroll" | "resize";
};

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

/**
 * Writes an attribute only when its value changes. Each scroll frame syncs
 * the scrollbar, and Chrome treats every `setAttribute`, even one with the
 * same value, as a change: `aria-hidden` appears inside a `:has()` rule
 * (`.courses-profile`), so rewriting it restyled the whole lesson page
 * (40 to 70 ms) on a frame of a scroll.
 */
function setChangedAttribute(
  element: HTMLElement,
  name: string,
  value: string,
) {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

export function FloatingScrollbar({
  scrollportRef,
  ariaControls = "courses-main-scrollport",
  ariaLabel = "Page scroll position",
  className,
  disabled = false,
  rightEdgeRef,
  rightEdgeSelector,
  enableHorizontalDrag = false,
  wideOnly = false,
}: FloatingScrollbarProps) {
  const narrow = useSyncExternalStore(
    subscribeNarrow,
    isNarrow,
    isNarrowAtFirst,
  );
  const unused = wideOnly && narrow;
  const scrollbarRef = useRef<HTMLSpanElement>(null);
  const dragRef = useRef<ScrollbarDrag | null>(null);
  const [scrollportReadyVersion, setScrollportReadyVersion] = useState(0);

  // Portal-based drawers can attach their scrollport after this sibling has
  // committed. Retry until the ref exists, then reconnect the observers once.
  useLayoutEffect(() => {
    if (disabled || scrollportRef.current) return;

    let animationFrame = 0;
    let remainingAttempts = 60;
    const waitForScrollport = () => {
      if (scrollportRef.current) {
        setScrollportReadyVersion((version) => version + 1);
        return;
      }
      if (remainingAttempts-- <= 0) return;
      animationFrame = window.requestAnimationFrame(waitForScrollport);
    };
    animationFrame = window.requestAnimationFrame(waitForScrollport);

    return () => window.cancelAnimationFrame(animationFrame);
  }, [disabled, scrollportRef]);

  useLayoutEffect(() => {
    const scrollport = scrollportRef.current;
    const scrollbar = scrollbarRef.current;
    if (!scrollport || !scrollbar) return;
    if (unused) {
      scrollbar.classList.remove("is-visible");
      setChangedAttribute(scrollbar, "aria-hidden", "true");
      setChangedAttribute(scrollbar, "tabindex", "-1");
      return;
    }

    let animationFrame = 0;

    const syncScrollbar = () => {
      animationFrame = 0;
      // Hidden behind a phone's full-screen video, and measuring it laid
      // the page out anew every frame of the turn; it is synced once the
      // hold ends (see the resize watcher below).
      if (isPhoneLayoutHeld()) return;
      const scrollportStyle = window.getComputedStyle(scrollport);
      const canScroll =
        !disabled &&
        scrollport.getClientRects().length > 0 &&
        (scrollportStyle.overflowY === "auto" ||
          scrollportStyle.overflowY === "scroll") &&
        scrollport.scrollHeight > scrollport.clientHeight + 1;

      scrollbar.classList.toggle("is-visible", canScroll);
      setChangedAttribute(
        scrollbar,
        "aria-hidden",
        canScroll ? "false" : "true",
      );
      setChangedAttribute(scrollbar, "tabindex", canScroll ? "0" : "-1");
      if (!canScroll) {
        setChangedAttribute(scrollbar, "aria-valuemax", "0");
        setChangedAttribute(scrollbar, "aria-valuenow", "0");
        return;
      }

      const scrollportRect = scrollport.getBoundingClientRect();
      const selectedRightEdgeRect = rightEdgeSelector
        ? scrollport
            .querySelector<HTMLElement>(rightEdgeSelector)
            ?.getBoundingClientRect()
        : null;
      const referencedRightEdgeRect =
        rightEdgeRef?.current?.getBoundingClientRect() ?? null;
      // A selected edge inside the scrollport divides two columns, so its
      // track runs the full height. One that is the scrollport's own edge
      // sits in the rounded frame like any other page scrollbar.
      const dividesScrollport =
        selectedRightEdgeRect != null &&
        selectedRightEdgeRect.right < scrollportRect.right - 1;
      const topTrackInset = dividesScrollport
        ? 0
        : Math.max(
            MINIMUM_TRACK_INSET,
            Number.parseFloat(scrollportStyle.borderTopRightRadius) || 0,
          );
      const bottomTrackInset = dividesScrollport
        ? 0
        : Math.max(
            MINIMUM_TRACK_INSET,
            Number.parseFloat(scrollportStyle.borderBottomRightRadius) || 0,
          );
      const trackHeight = Math.max(
        0,
        scrollportRect.height - topTrackInset - bottomTrackInset,
      );
      const thumbHeight = Math.min(
        trackHeight,
        Math.max(
          MINIMUM_THUMB_HEIGHT,
          trackHeight * (scrollport.clientHeight / scrollport.scrollHeight),
        ),
      );
      const maximumThumbOffset = Math.max(0, trackHeight - thumbHeight);
      const maximumScrollOffset = Math.max(
        1,
        scrollport.scrollHeight - scrollport.clientHeight,
      );
      const thumbOffset =
        maximumThumbOffset * (scrollport.scrollTop / maximumScrollOffset);

      setChangedAttribute(
        scrollbar,
        "aria-valuemax",
        String(Math.round(maximumScrollOffset)),
      );
      setChangedAttribute(
        scrollbar,
        "aria-valuenow",
        String(Math.round(scrollport.scrollTop)),
      );

      scrollbar.style.setProperty(
        "--floating-scrollbar-top",
        `${scrollportRect.top + topTrackInset}px`,
      );
      scrollbar.style.setProperty(
        "--floating-scrollbar-right",
        `${Math.max(
          0,
          window.innerWidth -
            (referencedRightEdgeRect?.right ??
              selectedRightEdgeRect?.right ??
              scrollportRect.right),
        )}px`,
      );
      scrollbar.style.setProperty(
        "--floating-scrollbar-height",
        `${trackHeight}px`,
      );
      scrollbar.style.setProperty(
        "--floating-scrollbar-thumb-height",
        `${thumbHeight}px`,
      );
      scrollbar.style.setProperty(
        "--floating-scrollbar-thumb-offset",
        `${thumbOffset}px`,
      );
    };

    const scheduleSync = () => {
      if (animationFrame === 0) {
        animationFrame = window.requestAnimationFrame(syncScrollbar);
      }
    };
    // A change in the page or a transition anywhere does not move the
    // thumb the way a scroll does: measured once that frame is drawn, the
    // page is laid out already and the reading is free. Measured in the
    // frame callback, ahead of that frame's layout, every change laid the
    // whole page out an extra time: 1.25 s of a 600-lesson page's opening
    // at phone speed (laptop slowed 4x, 8 Dec 2026).
    let afterFrame = 0;
    let afterFrameTimer = 0;
    const scheduleSyncAfterFrame = () => {
      if (afterFrame !== 0 || afterFrameTimer !== 0) return;
      afterFrame = window.requestAnimationFrame(() => {
        afterFrame = 0;
        afterFrameTimer = window.setTimeout(() => {
          afterFrameTimer = 0;
          if (animationFrame === 0) syncScrollbar();
        }, 0);
      });
    };
    // A resize observer reports once the browser has laid the page out, so
    // measuring right then costs nothing. Put off to the next frame, as a
    // scroll is, the measurement came before that frame's layout and laid
    // the whole page out anew whenever anything had changed since (30 to
    // 40 ms a time while a lesson page loads).
    const syncAfterLayout = () => {
      if (animationFrame !== 0) {
        window.cancelAnimationFrame(animationFrame);
        animationFrame = 0;
      }
      syncScrollbar();
    };

    // A scrollport can move without resizing when navigation or the sidebar
    // changes the surrounding layout. Observe and listen through that chain so
    // the fixed thumb follows the panel before the user scrolls it.
    const layoutAncestors: HTMLElement[] = [];
    for (
      let ancestor = scrollport.parentElement;
      ancestor;
      ancestor = ancestor.parentElement
    ) {
      layoutAncestors.push(ancestor);
    }

    // A scroll, too, is measured once its frame is drawn: the lesson list
    // scrolls itself to the lesson while the page is still being built,
    // and each of those scrolls measured ahead of the frame's layout (14
    // extra layouts of a 600-lesson page in its first 10 s, 8 Dec 2026). The
    // thumb follows one frame behind the page, which the eye does not see.
    scrollport.addEventListener("scroll", scheduleSyncAfterFrame, {
      passive: true,
    });
    layoutAncestors.forEach((ancestor) =>
      ancestor.addEventListener("scroll", scheduleSyncAfterFrame, {
        passive: true,
      }),
    );
    // Also once a phone video's full-screen hold ends, if the window
    // changed meanwhile.
    const stopWatchingResize = watchLayoutResize(scheduleSync);
    window.addEventListener("pageshow", scheduleSync);
    document.addEventListener("transitionrun", scheduleSyncAfterFrame, true);
    document.addEventListener("transitioncancel", scheduleSyncAfterFrame, true);
    document.addEventListener("transitionend", scheduleSyncAfterFrame, true);

    const resizeObserver =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(syncAfterLayout);
    resizeObserver?.observe(scrollport);
    if (rightEdgeRef?.current) resizeObserver?.observe(rightEdgeRef.current);
    layoutAncestors.forEach((ancestor) => resizeObserver?.observe(ancestor));
    Array.from(scrollport.children).forEach((child) =>
      resizeObserver?.observe(child),
    );

    const contentObserver = new MutationObserver(() => {
      Array.from(scrollport.children).forEach((child) =>
        resizeObserver?.observe(child),
      );
      scheduleSyncAfterFrame();
    });
    contentObserver.observe(scrollport, { childList: true, subtree: true });

    scheduleSyncAfterFrame();

    return () => {
      if (animationFrame !== 0) window.cancelAnimationFrame(animationFrame);
      if (afterFrame !== 0) window.cancelAnimationFrame(afterFrame);
      window.clearTimeout(afterFrameTimer);
      scrollport.removeEventListener("scroll", scheduleSyncAfterFrame);
      layoutAncestors.forEach((ancestor) =>
        ancestor.removeEventListener("scroll", scheduleSyncAfterFrame),
      );
      stopWatchingResize();
      window.removeEventListener("pageshow", scheduleSync);
      document.removeEventListener(
        "transitionrun",
        scheduleSyncAfterFrame,
        true,
      );
      document.removeEventListener(
        "transitioncancel",
        scheduleSyncAfterFrame,
        true,
      );
      document.removeEventListener(
        "transitionend",
        scheduleSyncAfterFrame,
        true,
      );
      resizeObserver?.disconnect();
      contentObserver.disconnect();
    };
  }, [
    disabled,
    rightEdgeRef,
    rightEdgeSelector,
    scrollportReadyVersion,
    scrollportRef,
    unused,
  ]);

  const getTrackScrollTop = (drag: ScrollbarDrag, clientY: number) => {
    if (drag.maximumThumbOffset <= 0) return 0;
    const requestedThumbOffset = clamp(
      clientY - drag.trackTop - drag.thumbHeight / 2,
      0,
      drag.maximumThumbOffset,
    );
    return (
      (requestedThumbOffset / drag.maximumThumbOffset) *
      drag.maximumScrollOffset
    );
  };

  const dispatchHorizontalDrag = (
    phase: FloatingScrollbarHorizontalDragDetail["phase"],
    event: ReactPointerEvent<HTMLSpanElement>,
    clientX = event.clientX,
    clientY = event.clientY,
  ) => {
    if (!enableHorizontalDrag) return;
    window.dispatchEvent(
      new CustomEvent<FloatingScrollbarHorizontalDragDetail>(
        FLOATING_SCROLLBAR_HORIZONTAL_DRAG_EVENT,
        {
          detail: {
            phase,
            pointerId: event.pointerId,
            clientX,
            clientY,
            ariaControls,
            handle: event.currentTarget,
          },
        },
      ),
    );
  };

  const beginDrag = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (
      event.button !== 0 ||
      !event.currentTarget.classList.contains("is-visible")
    ) {
      return;
    }

    const scrollport = scrollportRef.current;
    const thumb = event.currentTarget.querySelector<HTMLElement>(
      ".floating-scrollbar__thumb",
    );
    if (!scrollport || !thumb) return;

    const trackRect = event.currentTarget.getBoundingClientRect();
    const thumbRect = thumb.getBoundingClientRect();
    const maximumThumbOffset = Math.max(0, trackRect.height - thumbRect.height);
    const maximumScrollOffset = Math.max(
      0,
      scrollport.scrollHeight - scrollport.clientHeight,
    );
    const clickedThumb =
      event.clientY >= thumbRect.top && event.clientY <= thumbRect.bottom;
    let startScrollTop = scrollport.scrollTop;

    if (!enableHorizontalDrag && !clickedThumb && maximumThumbOffset > 0) {
      const requestedThumbOffset = clamp(
        event.clientY - trackRect.top - thumbRect.height / 2,
        0,
        maximumThumbOffset,
      );
      startScrollTop =
        (requestedThumbOffset / maximumThumbOffset) * maximumScrollOffset;
      scrollport.scrollTop = startScrollTop;
    }

    dragRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startScrollTop,
      clickedThumb,
      trackTop: trackRect.top,
      thumbHeight: thumbRect.height,
      maximumThumbOffset,
      maximumScrollOffset,
      mode: enableHorizontalDrag ? "pending" : "scroll",
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.classList.add("is-dragging");
    event.preventDefault();
  };

  const dragThumb = (event: ReactPointerEvent<HTMLSpanElement>) => {
    const drag = dragRef.current;
    const scrollport = scrollportRef.current;
    const thumb = event.currentTarget.querySelector<HTMLElement>(
      ".floating-scrollbar__thumb",
    );
    if (!drag || drag.pointerId !== event.pointerId || !scrollport || !thumb) {
      return;
    }

    if (drag.mode === "pending") {
      const horizontalDistance = Math.abs(event.clientX - drag.startClientX);
      const verticalDistance = Math.abs(event.clientY - drag.startClientY);
      if (
        Math.max(horizontalDistance, verticalDistance) <
        DRAG_DIRECTION_THRESHOLD
      ) {
        return;
      }

      if (horizontalDistance > verticalDistance) {
        drag.mode = "resize";
        event.currentTarget.classList.add("is-resizing");
        dispatchHorizontalDrag(
          "start",
          event,
          drag.startClientX,
          drag.startClientY,
        );
      } else {
        drag.mode = "scroll";
        if (!drag.clickedThumb) {
          drag.startScrollTop = getTrackScrollTop(drag, drag.startClientY);
          scrollport.scrollTop = drag.startScrollTop;
        }
      }
    }

    if (drag.mode === "resize") {
      dispatchHorizontalDrag("move", event);
      event.preventDefault();
      return;
    }

    const maximumThumbOffset = Math.max(
      1,
      event.currentTarget.clientHeight - thumb.getBoundingClientRect().height,
    );
    const maximumScrollOffset = Math.max(
      0,
      scrollport.scrollHeight - scrollport.clientHeight,
    );
    scrollport.scrollTop = clamp(
      drag.startScrollTop +
        ((event.clientY - drag.startClientY) / maximumThumbOffset) *
          maximumScrollOffset,
      0,
      maximumScrollOffset,
    );
  };

  const endDrag = (
    event: ReactPointerEvent<HTMLSpanElement>,
    cancelled = false,
  ) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const scrollport = scrollportRef.current;
    if (
      !cancelled &&
      drag.mode === "pending" &&
      !drag.clickedThumb &&
      scrollport
    ) {
      scrollport.scrollTop = getTrackScrollTop(drag, drag.startClientY);
    } else if (drag.mode === "resize") {
      dispatchHorizontalDrag(cancelled ? "cancel" : "end", event);
    }
    dragRef.current = null;
    event.currentTarget.classList.remove("is-dragging");
    event.currentTarget.classList.remove("is-resizing");
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLSpanElement>) => {
    const scrollport = scrollportRef.current;
    if (!scrollport) return;

    const lineStep = Math.max(40, scrollport.clientHeight * 0.08);
    const pageStep = scrollport.clientHeight * 0.9;
    const maximumScrollOffset = Math.max(
      0,
      scrollport.scrollHeight - scrollport.clientHeight,
    );
    const nextScrollTop = {
      ArrowDown: scrollport.scrollTop + lineStep,
      ArrowUp: scrollport.scrollTop - lineStep,
      End: maximumScrollOffset,
      Home: 0,
      PageDown: scrollport.scrollTop + pageStep,
      PageUp: scrollport.scrollTop - pageStep,
    }[event.key];

    if (nextScrollTop === undefined) return;
    scrollport.scrollTop = clamp(nextScrollTop, 0, maximumScrollOffset);
    event.preventDefault();
  };

  return (
    <span
      ref={scrollbarRef}
      className={`floating-scrollbar${className ? ` ${className}` : ""}`}
      role="scrollbar"
      aria-label={ariaLabel}
      aria-controls={ariaControls}
      aria-hidden="true"
      aria-orientation="vertical"
      aria-description={
        enableHorizontalDrag
          ? "Drag vertically to scroll or horizontally to resize course content"
          : undefined
      }
      aria-valuemin={0}
      aria-valuemax={0}
      aria-valuenow={0}
      tabIndex={-1}
      onPointerDown={beginDrag}
      onPointerMove={dragThumb}
      onPointerUp={endDrag}
      onPointerCancel={(event) => endDrag(event, true)}
      onLostPointerCapture={(event) => {
        if (dragRef.current?.mode === "resize") {
          dispatchHorizontalDrag("cancel", event);
        }
        dragRef.current = null;
        event.currentTarget.classList.remove("is-dragging");
        event.currentTarget.classList.remove("is-resizing");
      }}
      onKeyDown={handleKeyDown}
    >
      <span className="floating-scrollbar__thumb" />
    </span>
  );
}
