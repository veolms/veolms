import { LockIcon } from "@phosphor-icons/react/Lock";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { CERTIFICATE_MIN_THRESHOLD_PERCENT } from "@veolms/contracts/certificate";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

import {
  playPassMarkThock,
  playPassMarkTick,
  primePassMarkSound,
} from "./passMarkSound";

const LOWEST = CERTIFICATE_MIN_THRESHOLD_PERCENT;
const HIGHEST = 100;
/** The mosaic saves this long after the last change. */
const COMMIT_DELAY_MS = 600;
/** Shown while the saved share loads: the academy's usual share. */
const LOADING_SHARE = 80;
/** Under this share a quiet amber line says how few lessons it asks for. */
const LOW_BAR = 70;
/** The 50% message closes by itself after this long. */
const MESSAGE_MS = 3000;
/** A finger that moves less than this (px) taps; sideways past it, it sweeps. */
const TOUCH_SLOP = 8;
/** Space between squares, in px. */
const GAP = 5;
/** The academy-wide view draws the always-needed first half as this many locked squares. */
const ACADEMY_LOCKED_SQUARES = 4;
/**
 * More lessons than this are grouped into this many equal shares of the
 * course, so there are at most this many squares in all (locked ones
 * included) and each is at least 2.5%: a whole share can always point at it.
 */
const MOST_SQUARES = 40;
const HINT = "Click a square to set the share";
/** The academy-wide view: 10 squares of 5% after the locked 50%. */
const ACADEMY_SQUARES = 10;
const ACADEMY_STEP = 5;
const MINIMUM_MESSAGE =
  "Minimum is 50%. Below that, a certificate means little.";

const clampShare = (share: number) =>
  Math.min(HIGHEST, Math.max(LOWEST, Math.round(share)));

const STEP_KEYS: Record<string, (from: number) => number> = {
  ArrowUp: (from) => from + 1,
  ArrowRight: (from) => from + 1,
  ArrowDown: (from) => from - 1,
  ArrowLeft: (from) => from - 1,
  PageUp: (from) => from + 10,
  PageDown: (from) => from - 10,
  Home: () => LOWEST,
  End: () => HIGHEST,
};

/** How the mosaic is drawn for a number of lessons. */
type Layout = {
  /** Locked squares: the always-needed first half. */
  locked: number;
  /** Choosable squares after the locked ones. */
  squares: number;
  /** Square size in px. */
  size: number;
  /** The name of locked square `index` (0-based). */
  lockedTitle: (index: number) => string;
  /** The name of choosable square `square` (1-based), if any. */
  squareTitle: (square: number) => string | undefined;
  /** The share clicking square `square` (1-based) sets. */
  shareFor: (square: number) => number;
  /** The square where the certificate unlocks at `share`; 0 is the last locked square. */
  goalFor: (share: number) => number;
  readout: (share: number) => string;
  lowBar: (share: number) => string;
};

/** Square size by how many choosable squares there are. */
const sizeFor = (squares: number) =>
  squares <= 12 ? 36 : squares <= 30 ? 30 : 24;

/**
 * One square per published lesson: the always-needed first half locked,
 * the rest choosable, the last one 100%. No count (Platform) or no
 * published lessons: 4 locked squares and 10 squares of 5% each. More than
 * 40 lessons: 40 squares, each an equal share of the course.
 */
function layoutFor(lessonCount: number | null, titles?: string[]): Layout {
  if (!lessonCount) {
    const whose = lessonCount === null ? "each course's" : "the course's";
    return {
      locked: ACADEMY_LOCKED_SQUARES,
      squares: ACADEMY_SQUARES,
      size: sizeFor(ACADEMY_LOCKED_SQUARES + ACADEMY_SQUARES),
      lockedTitle: () => `Up to ${LOWEST}% is always needed`,
      squareTitle: () => undefined,
      shareFor: (square) => clampShare(LOWEST + square * ACADEMY_STEP),
      goalFor: (share) =>
        share <= LOWEST ? 0 : Math.ceil((share - LOWEST) / ACADEMY_STEP),
      readout: () => `of ${whose} lessons`,
      lowBar: (share) =>
        `Low bar: the certificate comes after only ${share}% of ${whose} lessons.`,
    };
  }
  const total = lessonCount;
  const needed = (share: number) => Math.ceil((total * share) / 100);
  const always = needed(LOWEST);
  /** All squares, locked ones included: one per lesson up to MOST_SQUARES. */
  const count = Math.min(total, MOST_SQUARES);
  /** The square (1-based, locked ones first) that holds lesson number `lessons`. */
  const squareOf = (lessons: number) => Math.ceil((lessons * count) / total);
  /** Lessons of square `k` (1-based) run from `firstOf(k)` to `lastOf(k)`. */
  const firstOf = (k: number) => Math.floor(((k - 1) * total) / count) + 1;
  const lastOf = (k: number) => Math.floor((k * total) / count);
  const locked = squareOf(always);
  const squares = count - locked;
  /** A lesson's title by its number, when the titles are known. */
  const named = (lesson: number) => titles?.[lesson - 1]?.trim() || null;
  /**
   * "Lesson 4 of 6: Streams", or "Lessons 7 to 12 of 300: Buffers to
   * Pipes" for a group (no names when the titles are not known).
   */
  const squareName = (k: number) => {
    const first = firstOf(k);
    const last = lastOf(k);
    if (first === last) {
      const name = named(first);
      return `Lesson ${first} of ${total}${name ? `: ${name}` : ""}`;
    }
    const from = named(first);
    const to = named(last);
    return `Lessons ${first} to ${last} of ${total}${from && to ? `: ${from} to ${to}` : ""}`;
  };
  return {
    locked,
    squares,
    size: sizeFor(count),
    lockedTitle: (index) =>
      `${squareName(index + 1)} (always needed: the ${LOWEST}% minimum)`,
    squareTitle: (square) => squareName(locked + square),
    // The highest whole share that ends in the square, so the last square
    // is 100%. Each square is at least 2.5%, so this share's lessons always
    // end in this square.
    shareFor: (square) =>
      clampShare(
        Math.floor((Math.min(total, lastOf(locked + square)) * 100) / total),
      ),
    goalFor: (share) => Math.max(0, squareOf(needed(share)) - locked),
    readout: (share) =>
      `${needed(share)} of ${total} lessons${total > count ? ` · each square is about ${Math.round(total / count)} lesson${Math.round(total / count) === 1 ? "" : "s"}` : ""}`,
    lowBar: (share) =>
      `Low bar: the certificate comes after only ${needed(share)} of ${total} lessons.`,
  };
}

/**
 * The certificate's "Completion required" as a lesson mosaic: one square
 * per published lesson, so staff see what the share means in lessons. The
 * first half is always needed: four locked squares stand for it; the gold
 * square is where the certificate unlocks. Click or sweep across the
 * squares, or focus it and use the arrow keys, Page Up/Down and Home/End.
 * Each whole percent ticks, letting go thocks, and the share saves on its
 * own about 0.6 s after the last change, or at once when focus leaves.
 */
export function PassMarkMosaic({
  value,
  onCommit,
  onTurnStart,
  labelledBy,
  describedBy,
  disabled = false,
  lessonCount,
  lessonTitles,
}: {
  /** The saved share, or null while it loads. */
  value: number | null;
  /**
   * A settled whole number from 50 to 100, ~0.6 s after the last change
   * (or at once on blur/unmount when one is waiting). Every settled change
   * is handed on, even one that ends on the saved share, so a parent can
   * clear a failed save when the person goes back.
   */
  onCommit: (value: number) => void;
  /** The person starts or goes on with a change (pointer or key). */
  onTurnStart?: () => void;
  /** id of the visible "Completion required" text; the slider's name. */
  labelledBy: string;
  /** id of the note under the field; the readout's id is added here. */
  describedBy?: string;
  disabled?: boolean;
  /** Published lessons; null is the academy-wide view (Platform). */
  lessonCount: number | null;
  /** The published lessons' titles in course order, to name the squares. */
  lessonTitles?: string[];
}) {
  const loading = value === null;
  const still = loading || disabled;
  const layout = layoutFor(lessonCount, lessonTitles);
  const readoutId = useId();

  const [whole, setWhole] = useState(() => value ?? LOADING_SHARE);
  const [messageOpen, setMessageOpen] = useState(false);
  // The square under the pointer (0 = a locked one), and whether the mosaic has focus.
  const [hovered, setHovered] = useState<number | null>(null);
  // Which locked square is under the pointer, when `hovered` is 0.
  const [hoveredLocked, setHoveredLocked] = useState(0);
  const [focused, setFocused] = useState(false);

  const latest = useRef({ onCommit, onTurnStart, still, layout });
  useLayoutEffect(() => {
    latest.current = { onCommit, onTurnStart, still, layout };
  });
  const wholeRef = useRef(whole);
  const gridRef = useRef<HTMLDivElement>(null);
  const commitTimer = useRef<number | null>(null);
  const messageTimer = useRef<number | null>(null);
  const messageOpenRef = useRef(false);
  // True from the first touch until the chosen share is handed on.
  const busy = useRef(false);
  // The pointer is down on the mosaic and sweeping it.
  const held = useRef(false);
  // A finger is down but not yet a tap or a sideways sweep: it may still
  // turn out to be a page scroll, which must change nothing.
  const touch = useRef<{ id: number; x: number; y: number } | null>(null);

  const clearCommitTimer = () => {
    if (commitTimer.current !== null) window.clearTimeout(commitTimer.current);
    commitTimer.current = null;
  };

  /** Hands the chosen share on; the parent decides whether to save it. */
  const commitNow = () => {
    clearCommitTimer();
    if (!busy.current) return;
    busy.current = false;
    latest.current.onCommit(wholeRef.current);
  };

  /** The change is done for now: the save waits 0.6 s for more. */
  const settled = () => {
    if (!busy.current) return;
    clearCommitTimer();
    commitTimer.current = window.setTimeout(commitNow, COMMIT_DELAY_MS);
  };

  /** Every touch wakes the sound and holds back a waiting save. */
  const beginInput = () => {
    if (latest.current.still) return false;
    primePassMarkSound();
    clearCommitTimer();
    busy.current = true;
    latest.current.onTurnStart?.();
    return true;
  };

  /** Moves to a share, with one tick when the whole percent changes. */
  const moveTo = (share: number) => {
    const next = clampShare(share);
    if (next === wholeRef.current) return;
    wholeRef.current = next;
    setWhole(next);
    playPassMarkTick();
  };

  /**
   * A try to go below 50%: the message row opens (with a thock) and closes
   * after 3 s. Trying again while it shows only keeps it open longer.
   * Returns true when it opened (and thocked) just now.
   */
  const showMinimum = () => {
    const opening = !messageOpenRef.current;
    if (opening) {
      messageOpenRef.current = true;
      setMessageOpen(true);
      playPassMarkThock();
    }
    if (messageTimer.current !== null)
      window.clearTimeout(messageTimer.current);
    messageTimer.current = window.setTimeout(() => {
      messageTimer.current = null;
      messageOpenRef.current = false;
      setMessageOpen(false);
    }, MESSAGE_MS);
    return opening;
  };

  /** The square (0 for a locked one) under a point, or null over a gap. */
  const squareAt = (x: number, y: number) => {
    const target = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>("[data-square]");
    if (!target || !gridRef.current?.contains(target)) return null;
    return Number(target.dataset.square);
  };

  const pointTo = (x: number, y: number) => {
    const square = squareAt(x, y);
    if (square === null) return;
    // A course of one lesson has only its locked square: that square is
    // also the last, so it reaches 100% like the End key.
    if (square === 0 && latest.current.layout.squares === 0) {
      moveTo(HIGHEST);
      return;
    }
    if (square === 0) {
      moveTo(LOWEST);
      showMinimum();
      return;
    }
    moveTo(latest.current.layout.shareFor(square));
  };

  /** Starts a sweep: from here the share follows the pointer. */
  const startSweep = (
    element: HTMLDivElement,
    pointerId: number,
    x: number,
    y: number,
  ) => {
    if (!beginInput()) return;
    try {
      element.setPointerCapture(pointerId);
    } catch {
      // Without capture the sweep still follows while over the mosaic.
    }
    held.current = true;
    pointTo(x, y);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // A finger may be starting a page scroll: wait to see a tap or a
    // sideways move before changing anything.
    if (event.pointerType === "touch") {
      if (latest.current.still) return;
      touch.current = {
        id: event.pointerId,
        x: event.clientX,
        y: event.clientY,
      };
      return;
    }
    startSweep(
      event.currentTarget,
      event.pointerId,
      event.clientX,
      event.clientY,
    );
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const start = touch.current;
    if (start && start.id === event.pointerId) {
      const dx = Math.abs(event.clientX - start.x);
      const dy = Math.abs(event.clientY - start.y);
      if (dx > TOUCH_SLOP && dx > dy) {
        touch.current = null;
        startSweep(
          event.currentTarget,
          event.pointerId,
          event.clientX,
          event.clientY,
        );
      }
      return;
    }
    if (!held.current) return;
    pointTo(event.clientX, event.clientY);
  };

  /** Letting go: a sweep thocks and saves after the pause; a tap sets its square. */
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = touch.current;
    if (start && start.id === event.pointerId) {
      touch.current = null;
      const moved = Math.hypot(
        event.clientX - start.x,
        event.clientY - start.y,
      );
      if (moved >= TOUCH_SLOP || !beginInput()) return;
      pointTo(start.x, start.y);
      playPassMarkThock();
      settled();
      return;
    }
    if (!held.current) return;
    held.current = false;
    playPassMarkThock();
    settled();
  };

  /**
   * The browser took the gesture (a page scroll) or the pointer went away:
   * a finger that had not started a sweep changes nothing; a sweep ends
   * where it is, without the release thock.
   */
  const onPointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    if (touch.current?.id === event.pointerId) touch.current = null;
    if (!held.current) return;
    held.current = false;
    settled();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const pick = STEP_KEYS[event.key];
    if (!pick) return;
    event.preventDefault();
    if (!beginInput()) return;
    const target = pick(wholeRef.current);
    // The message's own thock stands in for the key's.
    const thocked = target < LOWEST && showMinimum();
    moveTo(target);
    if (!thocked) playPassMarkThock();
    settled();
  };

  // Leaving the page (or this part of it) within 0.6 s of a change still
  // saves the chosen share.
  const commitNowRef = useRef(commitNow);
  useLayoutEffect(() => {
    commitNowRef.current = commitNow;
  });
  useEffect(
    () => () => {
      if (messageTimer.current !== null)
        window.clearTimeout(messageTimer.current);
      commitNowRef.current();
    },
    [],
  );

  // A new saved share (loaded, saved, or "Use the academy's") moves the
  // mosaic quietly, unless the person is changing it right now.
  useEffect(() => {
    if (value === null || busy.current || held.current) return;
    wholeRef.current = value;
    setWhole(value);
  }, [value]);

  const share = loading ? LOADING_SHARE : whole;
  const goal = layout.goalFor(share);
  const { size } = layout;
  const GOLD = "bg-amber-400 ring-2 ring-amber-400/35";

  const squareClass = (square: number) =>
    square === goal
      ? GOLD
      : square < goal
        ? "bg-(--accent)"
        : "bg-[color-mix(in_srgb,var(--muted)_30%,transparent)]";

  // The always-needed first half: plain locked squares. At 50% the last of
  // them is gold, where the certificate unlocks.
  const lockedClass = (index: number) =>
    `${
      goal === 0 && index === layout.locked - 1
        ? GOLD
        : "bg-[color-mix(in_srgb,var(--accent)_35%,var(--surface-strong))]"
    } ${
      messageOpen
        ? "outline-2 outline-offset-1 outline-[color-mix(in_srgb,var(--accent)_45%,transparent)]"
        : ""
    }`;

  // The caption names the hovered square, else the one the share ends in.
  const captionSquare = hovered ?? (focused ? goal : null);
  const caption =
    captionSquare === null || loading
      ? HINT
      : captionSquare === 0
        ? layout.lockedTitle(hovered === 0 ? hoveredLocked : layout.locked - 1)
        : `${layout.squareTitle(captionSquare) ? `${layout.squareTitle(captionSquare)} · ` : ""}sets ${layout.shareFor(captionSquare)}%`;

  const squareStyle = { width: size, height: size, borderRadius: size / 4 };
  const grid = (
    <>
      {Array.from({ length: layout.locked }, (_, index) => (
        <div
          key={`locked-${index}`}
          data-square={0}
          data-locked-index={index}
          role="img"
          aria-label={layout.lockedTitle(index)}
          className={`shrink-0 transition-colors duration-120 motion-reduce:transition-none ${lockedClass(index)}`}
          style={squareStyle}
        />
      ))}
      {Array.from({ length: layout.squares }, (_, index) => index + 1).map(
        (square) => (
          <div
            key={square}
            data-square={square}
            role="img"
            aria-label={layout.squareTitle(square)}
            className={`shrink-0 transition-colors duration-120 motion-reduce:transition-none ${squareClass(square)} ${
              still
                ? ""
                : "hover:ring-2 hover:ring-(--text) group-focus-visible:data-goal:ring-2 group-focus-visible:data-goal:ring-(--text)"
            }`}
            data-goal={square === goal ? "" : undefined}
            style={squareStyle}
          />
        ),
      )}
    </>
  );

  const gridClass = `group flex flex-wrap rounded-lg p-0.5 select-none touch-pan-y ${
    still
      ? `cursor-not-allowed opacity-60 ${loading ? "animate-pulse motion-reduce:animate-none" : ""}`
      : "cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--accent)"
  }`;

  return (
    <div className="flex w-full max-w-160 flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
        <span className="text-[calc(2rem*var(--le-scale,1))] leading-none font-extrabold tracking-[-0.02em] text-(--text) tabular-nums">
          {share}%
        </span>
        <span
          id={readoutId}
          className="text-[calc(0.84rem*var(--le-scale,1))] font-semibold text-(--muted) tabular-nums"
        >
          {loading ? "Loading the share" : layout.readout(share)}
        </span>
      </div>

      {loading ? (
        <div className={gridClass} style={{ gap: GAP }} aria-busy="true">
          {grid}
        </div>
      ) : (
        <div
          ref={gridRef}
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-labelledby={labelledBy}
          aria-describedby={
            describedBy ? `${readoutId} ${describedBy}` : readoutId
          }
          aria-valuemin={LOWEST}
          aria-valuemax={HIGHEST}
          aria-valuenow={whole}
          aria-valuetext={`${whole} percent of lessons`}
          aria-disabled={disabled || undefined}
          className={gridClass}
          style={{ gap: GAP }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onLostPointerCapture={(event) => {
            // A finger's implicit capture on the square it landed on moves
            // to the grid when a sweep starts; only the grid's own loss
            // ends the sweep.
            if (event.target === event.currentTarget) onPointerUp(event);
          }}
          onKeyDown={onKeyDown}
          onPointerOver={(event) => {
            const target = (event.target as HTMLElement).closest<HTMLElement>(
              "[data-square]",
            );
            setHovered(target ? Number(target.dataset.square) : null);
            setHoveredLocked(Number(target?.dataset.lockedIndex ?? 0));
          }}
          onPointerLeave={() => setHovered(null)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            if (!held.current) commitNow();
          }}
        >
          {grid}
        </div>
      )}

      {!loading ? (
        <p
          aria-hidden="true"
          className="m-0 min-h-[1.4em] text-[0.8rem] leading-[1.4] font-semibold text-(--muted)"
        >
          {caption}
        </p>
      ) : null}

      {/* The 50% message: a row under the squares that opens and closes. */}
      <div
        aria-hidden="true"
        className={`grid transition-[grid-template-rows,margin] duration-200 ease-out motion-reduce:transition-none ${
          messageOpen ? "mt-0 grid-rows-[1fr]" : "-mt-3 grid-rows-[0fr]"
        }`}
      >
        <div className="overflow-hidden">
          <p className="m-0 flex items-center gap-2 rounded-[10px] bg-(--surface-strong) px-3 py-2.25 text-[calc(0.8rem*var(--le-scale,1))] leading-[1.4] font-semibold text-(--text-secondary)">
            <LockIcon
              size={14}
              weight="fill"
              className="shrink-0 text-(--muted)"
            />
            {MINIMUM_MESSAGE}
          </p>
        </div>
      </div>
      <span role="status" aria-live="polite" className="sr-only">
        {messageOpen ? MINIMUM_MESSAGE : ""}
      </span>

      {!loading && !messageOpen && share < LOW_BAR ? (
        <p className="m-0 flex items-center gap-1.5 text-[calc(0.8rem*var(--le-scale,1))] font-semibold text-[color-mix(in_srgb,var(--color-amber-500)_75%,var(--text))]">
          <WarningIcon size={14} weight="fill" className="shrink-0" />
          {layout.lowBar(share)}
        </p>
      ) : null}
    </div>
  );
}
