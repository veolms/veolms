import { useVirtualizer } from "@tanstack/react-virtual";
import type { Virtualizer } from "@tanstack/react-virtual";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode, Ref } from "react";
import type { CourseSection, Lesson } from "./courseContent";
import {
  CurriculumLesson,
  LESSON_CARD_LIST_CLASS,
} from "./CurriculumLessonRows";
import type { CurriculumLessonRowsProps } from "./CurriculumLessonRows";
import { CurriculumSectionBlock } from "./CurriculumSectionBlock";
import { CURRICULUM_WINDOW_EVENT } from "./useStuckSectionHeadings";

/*
 * The sizes the list is laid out with. A row counts with the room that
 * follows it: between two cards (6px), under a section's last card (16px of
 * the frame, its 1px edge and the 10px to the next section), and under a
 * heading (8px above the first card, or the 10px between sections when
 * nothing is under it). An unmeasured row counts at its usual height.
 */
const HEADING_HEIGHT = 79;
const CARD_HEIGHT = 86;
const CARD_GAP = 6;
const HEADING_TO_CARD = 8;
const AFTER_LAST_CARD = 27;
const SECTION_GAP = 10;
/**
 * Rows kept in the page beyond each end of what can be seen, and how many
 * more are prepared on the side a scroll is heading to: a flick is moved by
 * the compositor, which does not wait for the page to draw what comes next.
 * At rest the list keeps the few, which is what it is first opened with.
 *
 * Rows prepared ahead are used up before more are: taking one row in and one
 * out costs about what taking in all of them does (the browser styles and
 * lays out for each change), and was done for every row scrolled by.
 */
const OVERSCAN = 6;
const AHEAD = 18;
/** How long after the last scroll the list goes back to the few. */
const REST_MS = 1000;
/** A little over the time a section takes to close (learning.css). */
const SECTION_CLOSE_MS = 260;
/** Where the list starts in the scrollport, until it has been measured. */
const USUAL_SCROLL_MARGIN = 150;

export interface WindowedSectionView {
  section: CourseSection;
  isOpen: boolean;
  /** The lessons listed: the section's own, or those a search found. */
  lessons: readonly Lesson[];
  completedLessons: number;
  rows: Omit<CurriculumLessonRowsProps, "lessons">;
}

interface Row {
  key: string;
  view: number;
  /** The lesson's place in its section; -1 for the heading. */
  lesson: number;
  /** The room that follows the row (see the sizes above). */
  after: number;
}

interface WindowedCurriculumSectionsProps {
  views: readonly WindowedSectionView[];
  selectedLesson: number;
  currentSectionId: number;
  currentSectionRef: Ref<HTMLElement>;
  stickHeading: boolean;
  /** The list is going to be put at the lesson being played as it is built. */
  startAtLesson: boolean;
  onToggle: (sectionId: number) => void;
  onCollapseEnd: (sectionId: number) => void;
}

/** Sections that have just been shut keep their lessons while they close. */
function useClosingSections(views: readonly WindowedSectionView[]) {
  const openKey = views
    .filter(({ isOpen }) => isOpen)
    .map(({ section }) => section.id)
    .join(",");
  const [seen, setSeen] = useState(openKey);
  const [closing, setClosing] = useState<readonly string[]>([]);
  if (seen !== openKey) {
    const open = openKey.split(",");
    setSeen(openKey);
    // Each for its own time: another may still be closing.
    setClosing(
      [...new Set([...closing, ...seen.split(",")])].filter(
        (id) => id && !open.includes(id),
      ),
    );
  }
  const timers = useRef(new Map<string, number>());
  useEffect(() => {
    const running = timers.current;
    for (const [id, timer] of running) {
      if (closing.includes(id)) continue;
      window.clearTimeout(timer);
      running.delete(id);
    }
    for (const id of closing) {
      if (running.has(id)) continue;
      const end = () =>
        setClosing((current) => current.filter((other) => other !== id));
      running.set(id, window.setTimeout(end, SECTION_CLOSE_MS));
    }
  }, [closing]);
  useEffect(() => {
    const running = timers.current;
    return () => {
      for (const timer of running.values()) window.clearTimeout(timer);
      running.clear();
    };
  }, []);
  return closing;
}

/**
 * The scrollport's height as it changes, read from the ResizeObserver alone
 * (no layout is forced in the tap that builds or shows the list). A list
 * that is not laid out (`display: none`) keeps the last height it had.
 */
function observeShownRect(
  instance: Virtualizer<HTMLElement, Element>,
  report: (rect: { width: number; height: number }) => void,
) {
  const element = instance.scrollElement;
  if (!element || typeof ResizeObserver === "undefined") return undefined;
  const observer = new ResizeObserver((entries) => {
    const box = entries[entries.length - 1]?.borderBoxSize?.[0];
    if (box && box.blockSize > 0) {
      report({ width: box.inlineSize, height: box.blockSize });
    }
  });
  observer.observe(element, { box: "border-box" });
  return () => observer.disconnect();
}

function Spacer({ height }: { height: number }) {
  return height > 0 ? (
    <div
      aria-hidden="true"
      data-curriculum-spacer=""
      className="shrink-0 [overflow-anchor:none]"
      style={{ height }}
    />
  ) : null;
}

/**
 * The course's sections with only the rows near the screen in the page: one
 * window over the headings and lessons of every section. The rows stay in
 * the page's own flow, inside their section's block, with a spacer standing
 * for each run of rows left out; so the headings hold, the frames are drawn
 * and the sections open and close exactly as in the full list.
 *
 * Kept in the page wherever the list is: the first and last two rows (for
 * Tab coming into the list), the lesson being played and its section's
 * heading (the list is put at them, and jumps go to them), and the row last
 * focused, each with its neighbours, so Tab always has somewhere to go.
 */
export function WindowedCurriculumSections({
  views,
  selectedLesson,
  currentSectionId,
  currentSectionRef,
  stickHeading,
  startAtLesson,
  onToggle,
  onCollapseEnd,
}: WindowedCurriculumSectionsProps) {
  const closing = useClosingSections(views);
  const rows: Row[] = [];
  views.forEach(({ section, isOpen, lessons }, view) => {
    const listed =
      isOpen || closing.includes(String(section.id)) ? lessons : [];
    const after = listed.length > 0 ? HEADING_TO_CARD : SECTION_GAP;
    rows.push({ key: `s${section.id}:${after}`, view, lesson: -1, after });
    listed.forEach(([number], lesson) => {
      const gap = lesson === listed.length - 1 ? AFTER_LAST_CARD : CARD_GAP;
      rows.push({ key: `l${number}:${gap}`, view, lesson, after: gap });
    });
  });
  const estimate = (index: number) => {
    const row = rows[index]!;
    return (row.lesson < 0 ? HEADING_HEIGHT : CARD_HEIGHT) + row.after;
  };

  const headingIndex = new Map<number, number>();
  const lessonIndex = new Map<number, number>();
  rows.forEach((row, index) => {
    const { section, lessons } = views[row.view]!;
    if (row.lesson < 0) headingIndex.set(section.id, index);
    else lessonIndex.set(lessons[row.lesson]![0], index);
  });

  const [focused, setFocused] = useState<{
    lesson?: number;
    section?: number;
  }>({});
  const pinned = new Set<number>([0, 1, rows.length - 2, rows.length - 1]);
  const pinAround = (index: number | undefined) => {
    if (index === undefined) return;
    pinned
      .add(index - 1)
      .add(index)
      .add(index + 1);
  };
  pinAround(lessonIndex.get(selectedLesson));
  pinAround(headingIndex.get(currentSectionId));
  if (focused.lesson !== undefined) pinAround(lessonIndex.get(focused.lesson));
  if (focused.section !== undefined) {
    pinAround(headingIndex.get(focused.section));
  }

  const topRef = useRef<HTMLDivElement>(null);
  /** Counted up when a scroll has ended, to draw the list at rest. */
  const [, setRests] = useState(0);
  const [scrollMargin, setScrollMargin] = useState(USUAL_SCROLL_MARGIN);
  // Where the lesson being played is expected to stand: the rows drawn
  // first are the ones around it, so the list is whole when it is put there.
  const [initialOffset] = useState(() => {
    const at = startAtLesson ? lessonIndex.get(selectedLesson) : undefined;
    if (at === undefined) return 0;
    let offset = 0;
    for (let index = 0; index < at; index += 1) offset += estimate(index);
    return offset;
  });
  // The same function while the rows are the same ones: a new one has the
  // virtualizer work every row's place out again, on every scroll step.
  const keys = rows.map(({ key }) => key).join(" ");
  const getItemKey = useMemo(() => {
    const list = keys.split(" ");
    return (index: number) => list[index]!;
  }, [keys]);
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer<HTMLElement, Element>({
    count: rows.length,
    estimateSize: estimate,
    getItemKey,
    getScrollElement: () =>
      topRef.current?.closest<HTMLElement>(".learning-curriculum") ?? null,
    initialOffset,
    initialRect: {
      width: typeof window === "undefined" ? 0 : window.innerWidth,
      height: typeof window === "undefined" ? 800 : window.innerHeight,
    },
    observeElementRect: observeShownRect,
    overscan: OVERSCAN,
    scrollMargin,
  });
  // The rows are in the page's own flow: a row drawn or measured above the
  // screen is the browser's scroll anchoring's to make up for (and, where
  // there is none, the effect below), never the virtualizer's.
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = () => false;

  const near = virtualizer.getVirtualItems().map(({ index }) => index);
  const total = virtualizer.getTotalSize();
  const sizes = virtualizer.measurementsCache;
  const startOf = (index: number) =>
    index < rows.length ? sizes[index]!.start - scrollMargin : total;

  // The learner's scroll alone: the list's own move to the current lesson,
  // made as it is built, must not have it build more.
  const scrolledRef = useRef(false);
  const windowRef = useRef({ keys, first: 0, last: -1 });
  if (near.length > 0) {
    const first = near[0]!;
    const last = near[near.length - 1]!;
    const seen = virtualizer.range;
    const forward = virtualizer.scrollDirection !== "backward";
    const held = windowRef.current;
    if (!scrolledRef.current) {
      windowRef.current = { keys, first, last };
    } else if (
      held.keys !== keys ||
      held.first > (forward ? (seen?.startIndex ?? first) : first) ||
      held.last < (forward ? last : (seen?.endIndex ?? last))
    ) {
      windowRef.current = {
        keys,
        first: forward ? first : Math.max(0, first - AHEAD),
        last: forward ? Math.min(rows.length - 1, last + AHEAD) : last,
      };
    }
  }
  const drawn = new Set<number>();
  for (
    let index = windowRef.current.first;
    index <= windowRef.current.last;
    index += 1
  ) {
    drawn.add(index);
  }
  for (const index of pinned) {
    if (index >= 0 && index < rows.length) drawn.add(index);
  }
  // A lesson in the page has its section's heading over it.
  for (const index of [...drawn]) {
    const row = rows[index]!;
    drawn.add(headingIndex.get(views[row.view]!.section.id)!);
  }
  const indexes = [...drawn].sort((left, right) => left - right);
  const drawnViews = [...new Set(indexes.map((index) => rows[index]!.view))];
  const drawnSections = drawnViews.join(",");

  // One observer for the rows in the page: their real heights replace the
  // usual ones for the spacers that stand for them once they are gone.
  const latest = useRef({ rows, headingIndex, lessonIndex });
  latest.current = { rows, headingIndex, lessonIndex };
  const rowIndexOf = useCallback((element: Element) => {
    const { headingIndex, lessonIndex } = latest.current;
    const number = element.getAttribute("data-lesson-number");
    if (number !== null) return lessonIndex.get(Number(number));
    const section = element.parentElement?.getAttribute(
      "data-curriculum-section",
    );
    return section ? headingIndex.get(Number(section)) : undefined;
  }, []);
  const observerRef = useRef<ResizeObserver | null>(null);
  /** The rows being observed, each with the key it was last measured for. */
  const observedRef = useRef(new Map<Element, string>());
  const virtualizerRef = useRef(virtualizer);
  virtualizerRef.current = virtualizer;
  const drawnKeysRef = useRef<Set<string>>(new Set());

  useLayoutEffect(() => {
    const list = topRef.current?.parentElement;
    if (!list || typeof ResizeObserver === "undefined") return;
    observerRef.current ??= new ResizeObserver((entries) => {
      for (const { target, borderBoxSize } of entries) {
        const height = borderBoxSize?.[0]?.blockSize;
        const index = rowIndexOf(target);
        if (!height || index === undefined) continue;
        virtualizerRef.current.resizeItem(
          index,
          height + latest.current.rows[index]!.after,
        );
      }
    });
    const observer = observerRef.current;
    const observed = observedRef.current;
    for (const element of observed.keys()) {
      if (element.isConnected) continue;
      observer.unobserve(element);
      observed.delete(element);
    }
    const elements = list.querySelectorAll<HTMLElement>(
      "[data-curriculum-lesson-card], .learning-curriculum__section-toggle",
    );
    // Safari has no scroll anchoring: a row drawn above the screen that is
    // not the height its spacer counted it at would move what is read.
    const previous = drawnKeysRef.current;
    const compensate =
      previous.size > 0 &&
      typeof CSS !== "undefined" &&
      !CSS.supports("overflow-anchor", "auto");
    const firstSeen = virtualizerRef.current.range?.startIndex ?? 0;
    const current = new Set<string>();
    let shift = 0;
    for (const element of elements) {
      const index = rowIndexOf(element);
      if (index === undefined) continue;
      const row = latest.current.rows[index]!;
      current.add(row.key);
      if (compensate && index < firstSeen && !previous.has(row.key)) {
        const counted = virtualizerRef.current.measurementsCache[index]?.size;
        if (counted) shift += element.offsetHeight + row.after - counted;
      }
      if (observed.get(element) === row.key) continue;
      // Not an anchor: a heading that holds stays where it is while the
      // list under it moves.
      if (element.tagName === "BUTTON") element.style.overflowAnchor = "none";
      // The same card under another key (a search made it its section's last)
      // is measured again, though its own size is what it was.
      if (observed.has(element)) observer.unobserve(element);
      observed.set(element, row.key);
      observer.observe(element, { box: "border-box" });
    }
    drawnKeysRef.current = current;
    if (shift) {
      const scrollport = list.closest<HTMLElement>(".learning-curriculum");
      if (scrollport) scrollport.scrollTop += shift;
    }
  });
  useEffect(
    () => () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      observedRef.current.clear();
    },
    [],
  );

  // Where the list starts, and which row has focus.
  useEffect(() => {
    const list = topRef.current?.parentElement;
    const scrollport = list?.closest<HTMLElement>(".learning-curriculum");
    if (!list || !scrollport) return undefined;
    const bar = scrollport.querySelector<HTMLElement>(
      ":scope > [data-curriculum-sticky-bar]",
    );
    if (bar) bar.style.overflowAnchor = "none";
    const observer =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(() => {
            if (scrollport.clientHeight === 0) return;
            const margin = Math.round(
              list.getBoundingClientRect().top -
                scrollport.getBoundingClientRect().top +
                scrollport.scrollTop +
                SECTION_GAP,
            );
            setScrollMargin((current) =>
              Math.abs(current - margin) > 8 ? margin : current,
            );
          });
    observer?.observe(list);
    const noteFocus = (event: FocusEvent) => {
      const target = event.target as Element;
      const card = target.closest("[data-curriculum-lesson-card]");
      if (card) {
        setFocused({ lesson: Number(card.getAttribute("data-lesson-number")) });
        return;
      }
      const section = target.closest("[data-curriculum-section]");
      if (section) {
        setFocused({
          section: Number(section.getAttribute("data-curriculum-section")),
        });
      }
    };
    list.addEventListener("focusin", noteFocus);
    // Home and End go in one step, and again once the rows they arrive at
    // are drawn: a glide aimed by the usual heights stops short of the end.
    let frame = 0;
    const jumpToEdge = (event: KeyboardEvent) => {
      if (event.key !== "Home" && event.key !== "End") return;
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      if ((event.target as Element).closest("input, textarea")) return;
      event.preventDefault();
      const go = () => {
        scrollport.scrollTop =
          event.key === "Home" ? 0 : scrollport.scrollHeight;
      };
      go();
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        go();
        frame = window.requestAnimationFrame(go);
      });
    };
    scrollport.addEventListener("keydown", jumpToEdge);
    let restTimer = 0;
    const noteRest = () => {
      if (!scrolledRef.current) return;
      window.clearTimeout(restTimer);
      restTimer = window.setTimeout(() => {
        scrolledRef.current = false;
        setRests((count) => count + 1);
      }, REST_MS);
    };
    const noteScroll = () => {
      scrolledRef.current = true;
      noteRest();
    };
    scrollport.addEventListener("scroll", noteRest, { passive: true });
    const userScrolls = ["wheel", "touchmove", "keydown"] as const;
    for (const type of userScrolls) {
      scrollport.addEventListener(type, noteScroll, { passive: true });
    }
    return () => {
      observer?.disconnect();
      list.removeEventListener("focusin", noteFocus);
      scrollport.removeEventListener("keydown", jumpToEdge);
      for (const type of userScrolls) {
        scrollport.removeEventListener(type, noteScroll);
      }
      scrollport.removeEventListener("scroll", noteRest);
      window.clearTimeout(restTimer);
      window.cancelAnimationFrame(frame);
    };
  }, []);

  // Headings that came into the page are placed before they are painted.
  const drawnSectionsRef = useRef(drawnSections);
  useLayoutEffect(() => {
    if (drawnSectionsRef.current === drawnSections) return;
    drawnSectionsRef.current = drawnSections;
    topRef.current
      ?.closest(".learning-curriculum")
      ?.dispatchEvent(new Event(CURRICULUM_WINDOW_EVENT));
  }, [drawnSections]);

  let listEnd = 0;
  // One flat list: nested arrays are keyed by their place, and every section
  // would be built anew as the window moved.
  const blocks = drawnViews.flatMap((view) => {
    const {
      section,
      isOpen,
      lessons,
      completedLessons,
      rows: shared,
    } = views[view]!;
    const heading = headingIndex.get(section.id)!;
    let end = heading + 1;
    while (end < rows.length && rows[end]!.view === view) end += 1;
    const spacerBefore = startOf(heading) - listEnd - SECTION_GAP;
    listEnd = startOf(end);

    const cards: ReactNode[] = [];
    let next = heading + 1;
    for (const index of indexes) {
      if (index <= heading || index >= end) continue;
      const lesson = lessons[rows[index]!.lesson]!;
      if (index > next) {
        cards.push(
          <Spacer
            key={`before-${lesson[0]}`}
            height={startOf(index) - startOf(next) - CARD_GAP}
          />,
        );
      }
      cards.push(
        <CurriculumLesson
          key={lesson[0]}
          rows={{ ...shared, lessons }}
          lesson={lesson}
          posInSet={rows[index]!.lesson + 1}
          setSize={lessons.length}
        />,
      );
      next = index + 1;
    }
    if (next < end) {
      // With nothing drawn after it, the spacer also leaves out the room
      // under the last card, which the frame's own padding and edge give.
      cards.push(
        <Spacer
          key="after"
          height={startOf(end) - startOf(next) - AFTER_LAST_CARD}
        />,
      );
    }
    return [
      <Spacer key={`skipped-${section.id}`} height={spacerBefore} />,
      <CurriculumSectionBlock
        key={section.id}
        section={section}
        sectionRef={
          section.id === currentSectionId ? currentSectionRef : undefined
        }
        isOpen={isOpen}
        completedLessons={completedLessons}
        hasLessons={lessons.length > 0}
        compact={false}
        stickHeading={stickHeading}
        skipOffScreen={false}
        onToggle={onToggle}
        onCollapseEnd={onCollapseEnd}
      >
        {end > heading + 1 ? (
          <div role="list" className={LESSON_CARD_LIST_CLASS}>
            {cards}
          </div>
        ) : null}
      </CurriculumSectionBlock>,
    ];
  });

  return (
    <>
      {/* Always there: the list is found through it. */}
      <div ref={topRef} hidden />
      {blocks}
      <Spacer height={total - listEnd - SECTION_GAP} />
    </>
  );
}
