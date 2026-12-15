import {
  defaultRangeExtractor,
  useVirtualizer,
  useWindowVirtualizer,
  type VirtualItem,
} from "@tanstack/react-virtual";
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type Key,
  type ReactNode,
} from "react";
import { getApplicationScrollElement } from "../../shell/applicationScroll";

const VIRTUALIZE_AFTER = 80;
const LESSON_ROW_ESTIMATE = 168;
const LESSON_ROW_OVERSCAN = 8;
const LESSON_ROW_GAP = 10;
// A zero-size first measurement mounts only the overscan rows until the
// scroll element reports its actual viewport size.
const INITIAL_VIRTUALIZER_RECT = { width: 1024, height: 768 };
const NO_VIRTUAL_ITEMS: VirtualItem[] = [];
// Transitions of these properties repaint an element but never move it.
const PAINT_ONLY_TRANSITION =
  /color|opacity|shadow|filter|outline|visibility|fill|stroke/;
const LESSON_FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"], audio[controls], video[controls], summary';

type VirtualRange = Parameters<typeof defaultRangeExtractor>[0];

interface VirtualizedLessonListProps<T> {
  items: readonly T[];
  forceVirtualized?: boolean;
  estimatedItemSize?: number;
  itemGap?: number;
  overscan?: number;
  getScrollElement?: () => HTMLElement | null;
  getItemKey: (item: T) => string;
  pinnedItemIds: ReadonlySet<string>;
  onItemFocusChange?: (itemId: string, focused: boolean) => void;
  renderItem: (item: T, index: number) => ReactNode;
}

function getListScrollMargin(
  list: HTMLDivElement | null,
  scrollport: HTMLElement | null,
) {
  if (!list || typeof window === "undefined") return 0;

  const listRect = list.getBoundingClientRect();
  if (scrollport) {
    return (
      listRect.top -
      scrollport.getBoundingClientRect().top +
      scrollport.scrollTop
    );
  }

  return listRect.top + window.scrollY;
}

function getNearestScrollableAncestor(element: HTMLElement | null) {
  if (!element || typeof window === "undefined") return null;

  let ancestor = element.parentElement;
  while (ancestor) {
    const overflowY = window.getComputedStyle(ancestor).overflowY;
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      ancestor.scrollHeight > ancestor.clientHeight
    ) {
      return ancestor;
    }
    ancestor = ancestor.parentElement;
  }

  return null;
}

export function VirtualizedLessonList<T>({
  items,
  forceVirtualized = false,
  estimatedItemSize = LESSON_ROW_ESTIMATE,
  itemGap = LESSON_ROW_GAP,
  overscan,
  getScrollElement: getScrollElementOverride,
  getItemKey,
  pinnedItemIds,
  onItemFocusChange,
  renderItem,
}: VirtualizedLessonListProps<T>) {
  const listRef = useRef<HTMLDivElement>(null);
  const resolveScrollElement = useCallback(
    () =>
      getScrollElementOverride
        ? getScrollElementOverride()
        : (getNearestScrollableAncestor(listRef.current) ??
          getApplicationScrollElement()),
    [getScrollElementOverride],
  );
  const [useWindowScroll, setUseWindowScroll] = useState(() => {
    if (typeof window === "undefined") return true;
    const initialElement = getScrollElementOverride
      ? getScrollElementOverride()
      : typeof document !== "undefined"
        ? getApplicationScrollElement()
        : null;
    return initialElement === null;
  });
  const [scrollMargin, setScrollMargin] = useState(0);
  const [pendingFocus, setPendingFocus] = useState<{
    itemId: string;
    edge: "first" | "last";
  } | null>(null);
  const virtualized =
    items.length >= VIRTUALIZE_AFTER || (forceVirtualized && items.length > 0);
  const effectiveOverscan =
    overscan ?? (estimatedItemSize <= 60 ? 14 : LESSON_ROW_OVERSCAN);

  // The scroller and the scroll margin are read only by a list that draws
  // just the rows on screen. A list drawn in full measures nothing.
  useLayoutEffect(() => {
    if (!virtualized) return;
    const syncScrollMode = () => {
      setUseWindowScroll(resolveScrollElement() === null);
    };

    syncScrollMode();
    window.addEventListener("resize", syncScrollMode);
    return () => window.removeEventListener("resize", syncScrollMode);
  }, [resolveScrollElement, virtualized]);

  const syncScrollMargin = useCallback(() => {
    const scrollElement = useWindowScroll ? null : resolveScrollElement();
    const next = getListScrollMargin(listRef.current, scrollElement);
    setScrollMargin((current) =>
      Math.abs(current - next) > 1 ? next : current,
    );
  }, [resolveScrollElement, useWindowScroll]);

  useLayoutEffect(() => {
    if (!virtualized) return;
    syncScrollMargin();

    const scrollElement = useWindowScroll ? null : resolveScrollElement();

    window.addEventListener("resize", syncScrollMargin);

    // A transition or animation that ends can leave the list somewhere new,
    // but only when it ran on an element that holds the list or comes
    // before it in the scroller, and only when it changed more than colour.
    // Rows that change size are measured by the virtualizer's own
    // ResizeObserver. Ends anywhere else on the page are ignored; the ones
    // that count are measured once, in the next frame.
    let frame = 0;
    const handleMotionEnd = (event: Event) => {
      const list = listRef.current;
      const target = event.target;
      if (!list || !(target instanceof Node)) return;
      if (
        event instanceof TransitionEvent &&
        PAINT_ONLY_TRANSITION.test(event.propertyName)
      ) {
        return;
      }
      if (scrollElement && !scrollElement.contains(target)) return;
      if (
        target !== list &&
        !(
          target.compareDocumentPosition(list) &
          Node.DOCUMENT_POSITION_FOLLOWING
        )
      ) {
        return;
      }
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        syncScrollMargin();
      });
    };
    window.addEventListener("transitionend", handleMotionEnd, {
      passive: true,
    });
    window.addEventListener("animationend", handleMotionEnd, {
      passive: true,
    });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        syncScrollMargin();
      });

      if (listRef.current) {
        resizeObserver.observe(listRef.current);
      }
      if (scrollElement) {
        resizeObserver.observe(scrollElement);
        if (scrollElement.firstElementChild) {
          resizeObserver.observe(scrollElement.firstElementChild);
        }
      }
    }

    const timers = [
      window.setTimeout(syncScrollMargin, 50),
      window.setTimeout(syncScrollMargin, 150),
      window.setTimeout(syncScrollMargin, 320),
      window.setTimeout(syncScrollMargin, 500),
    ];

    return () => {
      window.removeEventListener("resize", syncScrollMargin);
      window.removeEventListener("transitionend", handleMotionEnd);
      window.removeEventListener("animationend", handleMotionEnd);
      window.cancelAnimationFrame(frame);
      resizeObserver?.disconnect();
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [
    items.length,
    resolveScrollElement,
    syncScrollMargin,
    useWindowScroll,
    virtualized,
  ]);

  const indexById = useMemo(() => {
    const indexes = new Map<string, number>();
    items.forEach((item, index) => indexes.set(getItemKey(item), index));
    return indexes;
  }, [getItemKey, items]);

  const rangeExtractor = useCallback(
    (range: VirtualRange) => {
      const indexes = new Set(defaultRangeExtractor(range));
      const pinnedIds = pendingFocus
        ? [...pinnedItemIds, pendingFocus.itemId]
        : pinnedItemIds;
      for (const itemId of pinnedIds) {
        const index = indexById.get(itemId);
        if (index !== undefined && index < range.count) indexes.add(index);
      }
      return [...indexes].sort((left, right) => left - right);
    },
    [indexById, pendingFocus, pinnedItemIds],
  );

  const itemKey = useCallback(
    (index: number) => {
      const item = items[index];
      return item === undefined ? index : getItemKey(item);
    },
    [getItemKey, items],
  );

  const handleRowKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key !== "Tab") return;
      const row = event.currentTarget;
      const focusableElements = Array.from(
        row.querySelectorAll<HTMLElement>(LESSON_FOCUSABLE_SELECTOR),
      ).filter(
        (element) =>
          element.getClientRects().length > 0 &&
          element.getAttribute("aria-hidden") !== "true",
      );
      if (focusableElements.length === 0) return;

      const activeElement = document.activeElement;
      const atBoundary = event.shiftKey
        ? focusableElements[0] === activeElement
        : focusableElements[focusableElements.length - 1] === activeElement;
      if (!atBoundary) return;

      const currentIndex = Number(row.dataset.index);
      const targetIndex = currentIndex + (event.shiftKey ? -1 : 1);
      const targetItem = items[targetIndex];
      if (!targetItem) return;

      event.preventDefault();
      setPendingFocus({
        itemId: getItemKey(targetItem),
        edge: event.shiftKey ? "last" : "first",
      });
    },
    [getItemKey, items],
  );

  const windowVirtualizer = useWindowVirtualizer({
    count: virtualized && useWindowScroll ? items.length : 0,
    estimateSize: () => estimatedItemSize + itemGap,
    getItemKey: itemKey,
    // See the note on the other virtualizer's `initialOffset`.
    initialOffset: () => (typeof window === "undefined" ? 0 : window.scrollY),
    initialRect: INITIAL_VIRTUALIZER_RECT,
    overscan: effectiveOverscan,
    rangeExtractor,
    scrollMargin: useWindowScroll ? scrollMargin : 0,
  });
  // TanStack Virtual's mutable virtualizer API is intentionally held locally.
  // eslint-disable-next-line react-hooks/incompatible-library
  const scrollportVirtualizer = useVirtualizer({
    count: virtualized && !useWindowScroll ? items.length : 0,
    estimateSize: () => estimatedItemSize + itemGap,
    getItemKey: itemKey,
    getScrollElement: resolveScrollElement,
    // When a virtualizer takes hold of its scroller it scrolls it to its
    // initial offset, which is the top unless it is told otherwise. This
    // list's scroller is the page, and the list appears when a section is
    // opened, well down the page: the page was thrown to the top. So it is
    // told where the page already is. (A page built ahead of time has no
    // scroller to ask: the option is read there too, while rendering.)
    initialOffset: () =>
      typeof document === "undefined"
        ? 0
        : (resolveScrollElement()?.scrollTop ?? 0),
    initialRect: INITIAL_VIRTUALIZER_RECT,
    overscan: effectiveOverscan,
    rangeExtractor,
    scrollMargin: useWindowScroll ? 0 : scrollMargin,
  });

  const virtualizer = useWindowScroll
    ? windowVirtualizer
    : scrollportVirtualizer;
  const virtualItems = virtualized
    ? virtualizer.getVirtualItems()
    : NO_VIRTUAL_ITEMS;
  const totalSize = virtualizer.getTotalSize();

  useLayoutEffect(() => {
    if (!pendingFocus) return;
    if (!indexById.has(pendingFocus.itemId)) {
      setPendingFocus(null);
      return;
    }

    const row = Array.from(
      listRef.current?.querySelectorAll<HTMLElement>(
        "[data-lesson-virtual-row]",
      ) ?? [],
    ).find((element) => element.dataset.lessonId === pendingFocus.itemId);
    if (!row) return;

    const focusableElements = Array.from(
      row.querySelectorAll<HTMLElement>(LESSON_FOCUSABLE_SELECTOR),
    ).filter(
      (element) =>
        element.getClientRects().length > 0 &&
        element.getAttribute("aria-hidden") !== "true",
    );
    const target =
      pendingFocus.edge === "first"
        ? focusableElements[0]
        : focusableElements[focusableElements.length - 1];
    target?.focus();
    setPendingFocus(null);
  }, [indexById, pendingFocus, virtualItems]);

  if (!virtualized) {
    return (
      <div ref={listRef} className="flex flex-col gap-2.5">
        {items.map((item, index) => renderItem(item, index))}
      </div>
    );
  }

  return (
    <div
      ref={listRef}
      className="relative w-full"
      style={{ height: `${totalSize}px` }}
      data-lesson-virtual-list
      data-lesson-mounted-row-count={virtualItems.length}
    >
      {virtualItems.map((virtualItem) => {
        const item = items[virtualItem.index];
        if (item === undefined) return null;
        const itemId = getItemKey(item);
        const transform = `translateY(${virtualItem.start - scrollMargin}px)`;

        return (
          <div
            key={virtualItem.key as Key}
            ref={virtualizer.measureElement}
            data-index={virtualItem.index}
            data-lesson-virtual-row
            data-lesson-id={itemId}
            onFocusCapture={() => onItemFocusChange?.(itemId, true)}
            onKeyDownCapture={handleRowKeyDown}
            onBlurCapture={(event) => {
              if (
                !event.currentTarget.contains(
                  event.relatedTarget as Node | null,
                )
              ) {
                onItemFocusChange?.(itemId, false);
              }
            }}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              boxSizing: "border-box",
              paddingBottom: `${itemGap}px`,
              transform,
            }}
          >
            {renderItem(item, virtualItem.index)}
          </div>
        );
      })}
    </div>
  );
}
