import { useLayoutEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";

/** Sections drawn in the very frame they open in, when they are in view. */
const DRAWN_AT_ONCE = 3;
/** How long nothing must have been touched before the rest is drawn. */
const UNTOUCHED_MS = 1_500;
/** Between two sections of the rest. */
const REST_INTERVAL_MS = 250;
/** What counts as touching the page. */
const TOUCHES = [
  "pointermove",
  "pointerdown",
  "wheel",
  "keydown",
  "scroll",
] as const;

interface Waiting {
  place: HTMLElement;
  draw: () => void;
}

/**
 * The open sections of one list whose lessons are not drawn yet. They are
 * watched together, and drawn as they come near what can be seen.
 */
class WaitingSections {
  readonly #entries = new Map<Element, Waiting>();
  readonly #observer: IntersectionObserver;
  #idleTimer = 0;
  #touchedAt = 0;
  /** How many were drawn at once in the commit that is going on. */
  #drawnNow = 0;

  constructor(scrollport: HTMLElement) {
    this.#observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) this.#draw(entry.target);
        }
      },
      // A screen and a half on either side of the list's own.
      { root: scrollport, rootMargin: "150% 0px" },
    );
  }

  /** Whether one more may be drawn in this commit, before it is painted. */
  claimNow() {
    if (this.#drawnNow === 0) {
      queueMicrotask(() => {
        this.#drawnNow = 0;
      });
    }
    this.#drawnNow += 1;
    return this.#drawnNow <= DRAWN_AT_ONCE;
  }

  add(entry: Waiting) {
    this.#entries.set(entry.place, entry);
    this.#observer.observe(entry.place);
    this.#drawRestWhenIdle();
    return () => {
      this.#entries.delete(entry.place);
      this.#observer.unobserve(entry.place);
    };
  }

  #draw(place: Element) {
    const entry = this.#entries.get(place);
    if (!entry) return;
    this.#entries.delete(place);
    this.#observer.unobserve(place);
    entry.draw();
  }

  readonly #touched = () => {
    this.#touchedAt = performance.now();
  };

  /**
   * On a computer with room for it, the rest is drawn too, a section at a
   * time while nothing is being touched, so that the browser's own "find in
   * page" finds every lesson of an open section. Not on a phone or a small
   * machine, where what is in the page is what makes it slow.
   */
  #drawRestWhenIdle() {
    if (this.#idleTimer || !hasRoomForAll()) return;
    this.#touched();
    for (const type of TOUCHES) {
      window.addEventListener(type, this.#touched, {
        capture: true,
        passive: true,
      });
    }
    const step = () => {
      const [place] = this.#entries.keys();
      if (!place) {
        this.#idleTimer = 0;
        for (const type of TOUCHES) {
          window.removeEventListener(type, this.#touched, true);
        }
        return;
      }
      const untouchedFor = performance.now() - this.#touchedAt;
      if (untouchedFor >= UNTOUCHED_MS && !document.hidden) this.#draw(place);
      this.#idleTimer = window.setTimeout(
        step,
        Math.max(REST_INTERVAL_MS, UNTOUCHED_MS - untouchedFor),
      );
    };
    this.#idleTimer = window.setTimeout(step, UNTOUCHED_MS);
  }
}

function hasRoomForAll() {
  const { deviceMemory } = navigator as Navigator & { deviceMemory?: number };
  return (
    window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
    (deviceMemory ?? 8) >= 8 &&
    navigator.hardwareConcurrency >= 8
  );
}

const waitingByList = new WeakMap<HTMLElement, WaitingSections>();

function waitingSectionsOf(scrollport: HTMLElement) {
  let waiting = waitingByList.get(scrollport);
  if (!waiting) {
    waiting = new WaitingSections(scrollport);
    waitingByList.set(scrollport, waiting);
  }
  return waiting;
}

/**
 * Only in Chrome's own engine (Android's browsers and apps, Chrome, Edge).
 * Safari's moved the list by up to a whole section when rows took the place
 * of what stood for them above the screen, and before version 18 it has no
 * `content-visibility`, by which the two are equally tall.
 */
const canWait = () =>
  navigator.vendor === "Google Inc." &&
  CSS.supports("content-visibility", "auto");

/** The page's first render agrees with the one it was built with. */
const isHydrated = () =>
  typeof document !== "undefined" &&
  document.documentElement.dataset.appHydrated === "true";

interface DeferredSectionLessonsProps {
  /** Drawn whatever its place: the section of the lesson being played. */
  immediate: boolean;
  /** What the lessons come to undrawn (`lessonListHeight`). */
  height: number;
  scrollportRef: RefObject<HTMLElement | null>;
  children: ReactNode;
}

/**
 * The lessons of an open section, drawn once they are near what can be
 * seen. "Expand all" on a course of 600 lessons drew all of them in one go
 * (0.6 s on a laptop, 2 to 3 s on a budget phone with the page frozen), and
 * from then on every change of the page went through 15,000 elements.
 *
 * Until it is drawn, a section stands at the height its lessons are given
 * anyway while they are out of sight (the list's `content-visibility`
 * placeholder, CurriculumLessonRows), so nothing moves when they come. A
 * section once drawn stays drawn while it is open: a card may hold a
 * download's progress.
 */
export function DeferredSectionLessons({
  immediate,
  height,
  scrollportRef,
  children,
}: DeferredSectionLessonsProps) {
  const [drawn, setDrawn] = useState(
    () => immediate || !isHydrated() || !canWait(),
  );
  const placeRef = useRef<HTMLDivElement>(null);
  if (immediate && !drawn) setDrawn(true);

  useLayoutEffect(() => {
    const place = placeRef.current;
    const scrollport = scrollportRef.current;
    if (drawn || !place) return undefined;
    if (!scrollport || typeof IntersectionObserver === "undefined") {
      setDrawn(true);
      return undefined;
    }
    const waiting = waitingSectionsOf(scrollport);
    // In sight as it opens: drawn before the frame is painted.
    const box = place.getBoundingClientRect();
    const view = scrollport.getBoundingClientRect();
    if (
      box.bottom >= view.top &&
      box.top <= view.bottom &&
      waiting.claimNow()
    ) {
      setDrawn(true);
      return undefined;
    }
    return waiting.add({ place, draw: () => setDrawn(true) });
  }, [drawn, scrollportRef]);

  return drawn ? (
    children
  ) : (
    <div ref={placeRef} style={{ height }} data-lessons-not-drawn="" />
  );
}
