import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  defaultRangeExtractor,
  measureElement as measureRow,
  useVirtualizer,
  useWindowVirtualizer,
  type Virtualizer,
} from "@tanstack/react-virtual";
import type { Comment } from "../CommentCard";
import { getApplicationScrollElement } from "../../shell/applicationScroll";
import { watchLayoutResize } from "../../shell/phoneVideoFullscreenHold";
import { getClientEntityId } from "../../services/learning-interactions/interaction-entities";

const DISCUSSION_VIRTUAL_OVERSCAN = 5;
const DISCUSSION_VIRTUAL_ESTIMATE_SIZE = 240;

type DiscussionVirtualItem = {
  index: number;
  start: number;
  size: number;
  end: number;
};

/**
 * What the rows need from the virtualizer, as plain values. Never the
 * virtualizer itself: it holds the window, and React's development logging
 * walks changed props, which throws on the parent window when the page is
 * framed by another origin (the VS Code panel) and freezes the page.
 */
type DiscussionVirtualRows = {
  virtualItems: DiscussionVirtualItem[];
  totalSize: number;
  measureElement: (element: HTMLDivElement | null) => void;
};

type DiscussionVirtualFeedProps = {
  entries: Comment[];
  protectedEntryIndices: ReadonlySet<number>;
  renderEntry: (entry: Comment) => React.ReactNode;
  layoutKey?: string;
  /** The entries are the last list's, kept while a new one loads. */
  stale?: boolean;
};

/**
 * How many entries from the top stay mounted once the browser has had idle
 * time to mount them (99 in 100 lessons have fewer threads; a page of the
 * list holds 20). Beyond that the list is virtual as before.
 */
const DISCUSSION_MOUNTED_AHEAD_LIMIT = 60;
/** Entries mounted per idle moment. */
const DISCUSSION_MOUNTED_AHEAD_STEP = 2;

/**
 * The first entries of the list, mounted ahead of the reader in idle time
 * and then kept, so that a scroll through them adds and removes nothing.
 *
 * Why: on a lesson page every element added to the page costs 15 ms or more
 * of style work whatever it is (Chrome checks the page's many `:has()` rules
 * against each insertion; an empty div measured 15 ms on 2026-11-02), and a
 * comment card also takes 10 to 25 ms to render. Mounted as it scrolled into
 * range, each card dropped frames of the scroll.
 */
function useEntriesMountedAhead(entries: Comment[]) {
  const firstKey = entries[0] ? getClientEntityId(entries[0]) : null;
  const target = Math.min(entries.length, DISCUSSION_MOUNTED_AHEAD_LIMIT);
  const [mounted, setMounted] = useState({ firstKey, count: 0 });
  // Another list (a new filter) starts again from the top.
  const count = mounted.firstKey === firstKey ? mounted.count : 0;
  // The end of the range the reader sees: entries up to there are mounted
  // anyway, so mounting ahead starts after it.
  const rangeEndRef = useRef(0);

  useEffect(() => {
    if (count >= target) return undefined;
    const mountMore = () =>
      setMounted({
        firstKey,
        count: Math.min(
          target,
          Math.max(count, rangeEndRef.current + 1) +
            DISCUSSION_MOUNTED_AHEAD_STEP,
        ),
      });
    if (typeof window.requestIdleCallback === "function") {
      const handle = window.requestIdleCallback(mountMore);
      return () => window.cancelIdleCallback(handle);
    }
    const timer = window.setTimeout(mountMore, 100);
    return () => window.clearTimeout(timer);
  }, [count, firstKey, target]);

  return { count, rangeEndRef };
}

function useDiscussionRangeExtractor(
  entries: Comment[],
  protectedEntryIndices: ReadonlySet<number>,
) {
  const mountedAhead = useEntriesMountedAhead(entries);
  const mountedAheadCount = mountedAhead.count;
  const { rangeEndRef } = mountedAhead;
  return useCallback(
    (range: Parameters<typeof defaultRangeExtractor>[0]) => {
      rangeEndRef.current = range.endIndex;
      const indices = new Set(defaultRangeExtractor(range));
      protectedEntryIndices.forEach((index) => {
        if (index >= 0 && index < entries.length) indices.add(index);
      });
      for (let index = 0; index < mountedAheadCount; index += 1) {
        if (index < entries.length) indices.add(index);
      }
      return Array.from(indices).sort((left, right) => left - right);
    },
    [entries.length, mountedAheadCount, protectedEntryIndices, rangeEndRef],
  );
}

/**
 * The rows' ref, the same function from one render to the next. A new one
 * each render (an inline arrow) made React detach and attach it again on
 * every row of every render, and each attach had the virtualizer measure
 * that row there and then: a style and layout pass of the whole lesson page
 * per row, a second and a half at a time on a slow computer when a lesson
 * was opened (2026-11-15).
 */
function useMeasureElement(virtualizer: {
  measureElement: (element: HTMLDivElement | null) => void;
}) {
  return useCallback(
    (element: HTMLDivElement | null) => virtualizer.measureElement(element),
    [virtualizer],
  );
}

function DiscussionVirtualFeedRows({
  feedRef,
  entries,
  renderEntry,
  virtualItems,
  totalSize,
  measureElement,
  scrollMargin = 0,
  stale = false,
}: DiscussionVirtualFeedProps &
  DiscussionVirtualRows & {
    feedRef?: React.Ref<HTMLDivElement>;
    scrollMargin?: number;
  }) {
  return (
    <div
      data-discussion-virtual-feed
      data-entry-count={entries.length}
      ref={feedRef}
      style={{ height: `${totalSize}px` }}
      aria-busy={stale || undefined}
      className={`relative w-full shrink-0 transition-opacity duration-150 motion-reduce:transition-none ${stale ? "opacity-50" : ""}`}
    >
      {virtualItems.map((virtualItem) => {
        const entry = entries[virtualItem.index];
        if (!entry) return null;
        return (
          <div
            key={getClientEntityId(entry)}
            data-index={virtualItem.index}
            data-client-id={getClientEntityId(entry)}
            ref={measureElement}
            className={virtualItem.index < entries.length - 1 ? "pb-1" : ""}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width: "100%",
              transform: `translateY(${virtualItem.start - scrollMargin}px)`,
            }}
          >
            {renderEntry(entry)}
          </div>
        );
      })}
    </div>
  );
}

/**
 * A row's height, only once the browser reports it (before it paints). Read
 * the moment the row was added, it had the whole lesson page styled an extra
 * time while the page was starting. Until then: what it was, or the guess.
 */
const measureRowWhenReported: typeof measureRow<Element> = (
  element,
  entry,
  instance,
) => {
  if (entry) return measureRow(element, entry, instance);
  const index = instance.indexFromElement(element);
  return (
    instance.itemSizeCache.get(instance.options.getItemKey(index)) ??
    instance.options.estimateSize(index)
  );
};

function DiscussionViewportVirtualFeed({
  viewportRef,
  ...props
}: DiscussionVirtualFeedProps & {
  viewportRef: React.RefObject<HTMLElement | null>;
}) {
  const rangeExtractor = useDiscussionRangeExtractor(
    props.entries,
    props.protectedEntryIndices,
  );
  const feedRef = useRef<HTMLDivElement>(null);
  const marginMeasuredRef = useRef(false);
  const phoneScrollMargin = useDiscussionPhoneVirtualFeedScrollMargin(
    feedRef,
    viewportRef,
    marginMeasuredRef,
  );

  const virtualizer = useVirtualizer<HTMLElement, Element>({
    count: props.entries.length,
    getScrollElement: () => viewportRef.current,
    measureElement: measureRowWhenReported,
    // The list can mount while the page is already scrolled (a linked
    // comment, a filter change). Without this the virtualizer assumes it
    // starts at the top and scrolls the page there.
    initialOffset: () => viewportRef.current?.scrollTop ?? 0,
    estimateSize: () => DISCUSSION_VIRTUAL_ESTIMATE_SIZE,
    getItemKey: (index) => getClientEntityId(props.entries[index]!),
    initialRect: { width: 1024, height: 768 },
    overscan: DISCUSSION_VIRTUAL_OVERSCAN,
    rangeExtractor,
    scrollMargin: phoneScrollMargin,
  });
  keepScrollAdjustmentsUntilMeasured(virtualizer, marginMeasuredRef);
  const measureElement = useMeasureElement(virtualizer);

  return (
    <>
      <DiscussionVirtualFeedRows
        {...props}
        feedRef={feedRef}
        virtualItems={virtualizer.getVirtualItems()}
        totalSize={virtualizer.getTotalSize()}
        measureElement={measureElement}
        scrollMargin={phoneScrollMargin}
      />
    </>
  );
}

function getDiscussionVirtualFeedScrollMargin(
  feed: HTMLDivElement | null,
  scrollport: HTMLElement | null,
): number {
  if (!feed || typeof window === "undefined") return 0;

  const feedRect = feed.getBoundingClientRect();
  if (scrollport) {
    return (
      feedRect.top -
      scrollport.getBoundingClientRect().top +
      scrollport.scrollTop
    );
  }

  return feedRect.top + window.scrollY;
}

/**
 * The virtualizer keeps the reader's place by shifting the scroll position
 * when an entry above them turns out taller or shorter than estimated. On
 * its first pass the list does not yet know how far down the page it starts,
 * so it takes entries that are really below the reader for ones above them
 * and moves the page. Until that distance has been measured it must not
 * adjust anything; after that this is the library's own rule.
 */
function keepScrollAdjustmentsUntilMeasured<
  TScrollElement extends Element | Window,
>(
  virtualizer: Virtualizer<TScrollElement, Element>,
  measuredRef: React.RefObject<boolean>,
) {
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (
    item,
    _delta,
    instance,
  ) =>
    measuredRef.current &&
    item.start + item.size <=
      (instance.scrollOffset ?? 0) + instance.scrollAdjustments &&
    instance.scrollDirection !== "backward";
}

function useDiscussionPhoneVirtualFeedScrollMargin(
  feedRef: React.RefObject<HTMLDivElement | null>,
  viewportRef: React.RefObject<HTMLElement | null>,
  measuredRef: React.RefObject<boolean>,
) {
  const [phoneScrollMargin, setPhoneScrollMargin] = useState(0);

  useLayoutEffect(() => {
    const scrollport = viewportRef.current;
    const header = scrollport?.querySelector<HTMLElement>(
      "[data-discussion-scroll-header]",
    );
    if (!scrollport || !header) return undefined;

    const syncScrollMargin = () => {
      measuredRef.current = true;
      const nextScrollMargin = getDiscussionVirtualFeedScrollMargin(
        feedRef.current,
        scrollport,
      );
      setPhoneScrollMargin((current) =>
        Math.abs(current - nextScrollMargin) > 1 ? nextScrollMargin : current,
      );
    };

    syncScrollMargin();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", syncScrollMargin);
      return () => window.removeEventListener("resize", syncScrollMargin);
    }

    const resizeObserver = new ResizeObserver(syncScrollMargin);
    resizeObserver.observe(header);
    // The video and the lesson's title scroll in the same column above the
    // list, and a change of their height moves the list as much.
    scrollport
      .querySelectorAll(
        ".learning-workspace__player-wrap, .learning-workspace__lesson-header",
      )
      .forEach((above) => resizeObserver.observe(above));
    return () => {
      resizeObserver.disconnect();
    };
  }, [feedRef, measuredRef, viewportRef]);

  return phoneScrollMargin;
}

function useDiscussionScrollMode() {
  const [useWindowScroll, setUseWindowScroll] = useState(true);

  useLayoutEffect(() => {
    const syncScrollMode = () => {
      setUseWindowScroll(getApplicationScrollElement() === null);
    };

    syncScrollMode();
    return watchLayoutResize(syncScrollMode);
  }, []);

  return useWindowScroll;
}

function useDiscussionVirtualFeedScrollMargin(
  feedRef: React.RefObject<HTMLDivElement | null>,
  useWindowScroll: boolean,
  layoutKey: string | undefined,
  itemCount: number,
  measuredRef: React.RefObject<boolean>,
) {
  const [scrollMargin, setScrollMargin] = useState(0);

  useLayoutEffect(() => {
    const syncScrollMargin = () => {
      measuredRef.current = true;
      const nextScrollMargin = getDiscussionVirtualFeedScrollMargin(
        feedRef.current,
        useWindowScroll ? null : getApplicationScrollElement(),
      );
      setScrollMargin((current) =>
        Math.abs(current - nextScrollMargin) > 1 ? nextScrollMargin : current,
      );
    };

    syncScrollMargin();
    window.addEventListener("resize", syncScrollMargin);
    return () => window.removeEventListener("resize", syncScrollMargin);
  }, [feedRef, itemCount, layoutKey, measuredRef, useWindowScroll]);

  return scrollMargin;
}

/**
 * A layout change (the comment box opening or closing, a filter, the
 * lesson description loading) drops every remembered comment height. The
 * comments on screen are then measured again here, before paint: their
 * ref is the same function from render to render (see useMeasureElement),
 * so nothing else measures them, and they kept the 240 px guess. A long
 * comment (code, a long note) is taller than that, and the ones below it
 * were drawn over it each time anyone posted (21 Nov 2026).
 */
function useRemeasureOnLayoutChange(
  virtualizer: {
    measure: () => void;
    getTotalSize: () => number;
    measureElement: (element: HTMLDivElement | null) => void;
  },
  feedRef: React.RefObject<HTMLDivElement | null>,
  layoutKey: string | undefined,
) {
  useLayoutEffect(() => {
    virtualizer.measure();
    // Rebuilt from the guesses first: measured against the old layout, a
    // row the same height as before counted as "no change" and kept the
    // guess.
    virtualizer.getTotalSize();
    feedRef.current
      ?.querySelectorAll<HTMLDivElement>(":scope > [data-index]")
      .forEach((row) => virtualizer.measureElement(row));
  }, [feedRef, layoutKey, virtualizer]);
}

function DiscussionWindowVirtualFeed(props: DiscussionVirtualFeedProps) {
  const feedRef = useRef<HTMLDivElement>(null);
  const marginMeasuredRef = useRef(false);
  const scrollMargin = useDiscussionVirtualFeedScrollMargin(
    feedRef,
    true,
    props.layoutKey,
    props.entries.length,
    marginMeasuredRef,
  );
  const virtualizer = useWindowVirtualizer({
    count: props.entries.length,
    // The list can mount while the page is already scrolled (a linked
    // comment, a filter change). Without this the virtualizer assumes it
    // starts at the top and scrolls the page there.
    initialOffset: () => (typeof window === "undefined" ? 0 : window.scrollY),
    estimateSize: () => DISCUSSION_VIRTUAL_ESTIMATE_SIZE,
    getItemKey: (index) => getClientEntityId(props.entries[index]!),
    initialRect: { width: 1024, height: 768 },
    overscan: DISCUSSION_VIRTUAL_OVERSCAN,
    rangeExtractor: useDiscussionRangeExtractor(
      props.entries,
      props.protectedEntryIndices,
    ),
    scrollMargin,
  });
  keepScrollAdjustmentsUntilMeasured(virtualizer, marginMeasuredRef);
  const measureElement = useMeasureElement(virtualizer);

  useRemeasureOnLayoutChange(virtualizer, feedRef, props.layoutKey);

  return (
    <DiscussionVirtualFeedRows
      {...props}
      feedRef={feedRef}
      scrollMargin={scrollMargin}
      virtualItems={virtualizer.getVirtualItems()}
      totalSize={virtualizer.getTotalSize()}
      measureElement={measureElement}
    />
  );
}

function DiscussionScrollportVirtualFeed(props: DiscussionVirtualFeedProps) {
  const feedRef = useRef<HTMLDivElement>(null);
  const marginMeasuredRef = useRef(false);
  const scrollMargin = useDiscussionVirtualFeedScrollMargin(
    feedRef,
    false,
    props.layoutKey,
    props.entries.length,
    marginMeasuredRef,
  );
  const virtualizer = useVirtualizer({
    count: props.entries.length,
    getScrollElement: getApplicationScrollElement,
    // The list can mount while the page is already scrolled (a linked
    // comment, a filter change). Without this the virtualizer assumes it
    // starts at the top and scrolls the page there.
    initialOffset: () => getApplicationScrollElement()?.scrollTop ?? 0,
    estimateSize: () => DISCUSSION_VIRTUAL_ESTIMATE_SIZE,
    getItemKey: (index) => getClientEntityId(props.entries[index]!),
    initialRect: { width: 1024, height: 768 },
    overscan: DISCUSSION_VIRTUAL_OVERSCAN,
    rangeExtractor: useDiscussionRangeExtractor(
      props.entries,
      props.protectedEntryIndices,
    ),
    scrollMargin,
  });
  keepScrollAdjustmentsUntilMeasured(virtualizer, marginMeasuredRef);
  const measureElement = useMeasureElement(virtualizer);

  useRemeasureOnLayoutChange(virtualizer, feedRef, props.layoutKey);

  return (
    <DiscussionVirtualFeedRows
      {...props}
      feedRef={feedRef}
      scrollMargin={scrollMargin}
      virtualItems={virtualizer.getVirtualItems()}
      totalSize={virtualizer.getTotalSize()}
      measureElement={measureElement}
    />
  );
}

function DiscussionDesktopVirtualFeed(props: DiscussionVirtualFeedProps) {
  const useWindowScroll = useDiscussionScrollMode();

  if (useWindowScroll) return <DiscussionWindowVirtualFeed {...props} />;
  return <DiscussionScrollportVirtualFeed {...props} />;
}

export function DiscussionVirtualFeed({
  viewportRef,
  isPhone,
  ...props
}: DiscussionVirtualFeedProps & {
  viewportRef: React.RefObject<HTMLElement | null>;
  isPhone: boolean;
}) {
  if (isPhone) {
    return (
      <DiscussionViewportVirtualFeed viewportRef={viewportRef} {...props} />
    );
  }

  return <DiscussionDesktopVirtualFeed {...props} />;
}
