import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from "react";
import { CaretLeftIcon as CaretLeft } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { CaretUpIcon as CaretUp } from "@phosphor-icons/react/CaretUp";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { FilterDropdown } from "../components/FilterDropdown";
import { useMobileBottomNavHidden } from "../shell/mobileBottomNavHidden";
import {
  DISCUSSION_MAX_PER_PAGE,
  discussionPageNumbers,
} from "./discussionPaging";

const numberFormat = new Intl.NumberFormat("en-IN");
export const formatDiscussionCount = (value: number) =>
  numberFormat.format(value);

const PER_PAGE_PRESETS = [10, 20, 30, 50, 100] as const;

/** Previous and Next: arrows only, square (their names are for screen readers). */
const stepButtonClasses =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-[10px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-transparent text-(--text) transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent group-data-narrow/pagebar:size-10 group-data-narrow/pagebar:rounded-xl";

interface PerPageMenuProps {
  value: number;
  onChange: (perPage: number) => void;
}

/** "Per page" and its menu: the usual sizes, or any number up to 100. */
function DiscussionPerPageMenu({ value, onChange }: PerPageMenuProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const labelId = useId();
  const inputId = useId();
  const hintId = useId();

  const openChange = (next: boolean) => {
    if (next) {
      setDraft("");
      setError(null);
    }
    setOpen(next);
  };

  useEffect(() => {
    if (error) inputRef.current?.focus();
  }, [error]);

  const choose = (perPage: number) => {
    setOpen(false);
    if (perPage !== value) onChange(perPage);
  };

  const applyCustom = (event: FormEvent) => {
    event.preventDefault();
    const raw = draft.trim();
    const parsed = Number(raw);
    if (!raw || !Number.isInteger(parsed) || parsed < 1) {
      setError(`Enter a whole number from 1 to ${DISCUSSION_MAX_PER_PAGE}.`);
      return;
    }
    if (parsed > DISCUSSION_MAX_PER_PAGE) {
      setError(`The most you can show is ${DISCUSSION_MAX_PER_PAGE}.`);
      return;
    }
    choose(parsed);
  };

  return (
    <div className="flex items-center gap-2.5">
      <span
        id={labelId}
        className="text-[0.8125rem] whitespace-nowrap text-(--muted)"
      >
        Per page
      </span>
      <FilterDropdown
        open={open}
        onOpenChange={openChange}
        label={`Per page: ${value}`}
        side="top"
        align="start"
        hideCaret
        triggerClassName="h-9! min-w-[4.5rem] justify-between gap-2! rounded-[10px]! pr-2.5! pl-3! font-bold! tabular-nums group-data-narrow/pagebar:h-10! group-data-narrow/pagebar:rounded-xl! border-0! bg-[color-mix(in_srgb,var(--surface-strong)_72%,var(--canvas))]! shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--accent)_20%,transparent)]!"
        contentClassName="w-[14.75rem]"
        trigger={
          <>
            <span className="tabular-nums">{value}</span>
            <CaretUp
              size={15}
              weight="bold"
              aria-hidden="true"
              className="shrink-0 text-(--muted)"
            />
          </>
        }
      >
        <div className="p-1.5">
          <div role="menu" aria-labelledby={labelId}>
            {PER_PAGE_PRESETS.map((preset) => {
              const active = preset === value;
              return (
                <button
                  key={preset}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => choose(preset)}
                  className={`flex h-[2.375rem] w-full items-center justify-between rounded-[9px] pr-2.5 pl-3 text-sm font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-(--accent) max-[780px]:h-11 ${
                    active
                      ? "bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] text-(--text)"
                      : "text-(--text-secondary,var(--text)) hover:bg-(--hover)"
                  }`}
                >
                  <span>{preset} per page</span>
                  {active ? (
                    <Check
                      size={16}
                      weight="bold"
                      aria-hidden="true"
                      className="text-(--accent-ink,var(--accent))"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
          <form
            noValidate
            onSubmit={applyCustom}
            className="mx-1 mt-1.5 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)] px-0.5 pt-2.5 pb-1.5"
          >
            <label
              htmlFor={inputId}
              className="block text-xs font-bold text-(--text-secondary,var(--text))"
            >
              Custom
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                ref={inputRef}
                id={inputId}
                type="number"
                min={1}
                max={DISCUSSION_MAX_PER_PAGE}
                step={1}
                inputMode="numeric"
                placeholder="e.g. 45"
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  if (error) setError(null);
                }}
                aria-invalid={error ? true : undefined}
                aria-describedby={hintId}
                className={`h-[2.375rem] min-w-0 flex-1 rounded-[9px] border bg-(--card-ground,var(--main-surface)) px-[11px] text-sm text-(--text) tabular-nums outline-none focus:border-(--accent) max-[780px]:h-11 ${
                  error
                    ? "border-(--danger)"
                    : "border-[color-mix(in_srgb,var(--accent)_20%,transparent)]"
                }`}
              />
              <button
                type="submit"
                className="h-[2.375rem] shrink-0 rounded-[9px] bg-(--accent) px-3.5 text-[0.84375rem] font-bold text-(--on-accent,#fff) hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) max-[780px]:h-11"
              >
                Apply
              </button>
            </div>
            <p
              id={hintId}
              role="status"
              className={`m-0 mt-[7px] text-[0.71875rem] ${
                error ? "text-(--danger)" : "text-(--muted)"
              }`}
            >
              {error ?? `Any number from 1 to ${DISCUSSION_MAX_PER_PAGE}.`}
            </p>
          </form>
        </div>
      </FilterDropdown>
    </div>
  );
}

/**
 * The page's "scroll to the bottom" button sits about 200px up; with the
 * page bar along the bottom (and, on a phone, the bottom menu under it)
 * it would land on the bar, so it goes above the bar while the bar shows.
 */
function useRaisePageScrollButton(
  barRef: RefObject<HTMLElement | null>,
  showing: boolean,
) {
  useEffect(() => {
    const bar = barRef.current;
    if (!showing || !bar) return undefined;
    const root = document.documentElement;
    const phone = window.matchMedia("(max-width: 640px)");
    const place = () => {
      const below = bar.offsetHeight + (phone.matches ? 58 : 0) + 52;
      root.style.setProperty(
        PAGE_SCROLL_BUTTON_CLEARANCE,
        `max(clamp(96px, 28dvh, 200px), ${below}px)`,
      );
    };
    place();
    const sizes = new ResizeObserver(place);
    sizes.observe(bar);
    phone.addEventListener("change", place);
    return () => {
      sizes.disconnect();
      phone.removeEventListener("change", place);
      root.style.removeProperty(PAGE_SCROLL_BUTTON_CLEARANCE);
    };
  }, [barRef, showing]);
}

/**
 * The bar stacks into two rows (pages over the per-page control, as on a
 * phone) when the panel is too narrow for one row: a phone, a tablet, or
 * the list beside an open discussion. It goes by its own width.
 */
const NARROW_PAGE_BAR_WIDTH = 820;

function useNarrowPageBar(
  barRef: RefObject<HTMLElement | null>,
  showing: boolean,
) {
  const [narrow, setNarrow] = useState(
    () =>
      typeof window !== "undefined" &&
      window.innerWidth <= NARROW_PAGE_BAR_WIDTH,
  );
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!showing || !bar) return undefined;
    const measure = () =>
      setNarrow(bar.getBoundingClientRect().width <= NARROW_PAGE_BAR_WIDTH);
    measure();
    const sizes = new ResizeObserver(measure);
    sizes.observe(bar);
    return () => sizes.disconnect();
  }, [barRef, showing]);
  return narrow;
}

/**
 * A phone has little room to read in, so the bar slides away while the
 * learner scrolls down through the list and comes back as soon as they
 * scroll up, at the top of the page, and at its end (where the next page
 * is the next step). Wider screens keep it in view.
 */
const PAGE_BAR_TUCK_QUERY = "(max-width: 640px)";
const PAGE_BAR_SCROLL_STEP = 6;
const PAGE_BAR_EDGE = 96;

function useTuckAwayWhileReading(showing: boolean) {
  const [tuckedAway, setTuckedAway] = useState(false);
  useEffect(() => {
    if (!showing) return undefined;
    const phone = window.matchMedia(PAGE_BAR_TUCK_QUERY);
    let lastY = window.scrollY;
    let frame = 0;
    const update = () => {
      frame = 0;
      const y = window.scrollY;
      const delta = y - lastY;
      const pageEnd =
        document.documentElement.scrollHeight - window.innerHeight;
      if (!phone.matches || y < PAGE_BAR_EDGE || y > pageEnd - PAGE_BAR_EDGE) {
        setTuckedAway(false);
        lastY = y;
      } else if (delta > PAGE_BAR_SCROLL_STEP) {
        setTuckedAway(true);
        lastY = y;
      } else if (delta < -PAGE_BAR_SCROLL_STEP) {
        setTuckedAway(false);
        lastY = y;
      }
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    const onScreenChange = () => {
      if (!phone.matches) setTuckedAway(false);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    phone.addEventListener("change", onScreenChange);
    return () => {
      window.removeEventListener("scroll", onScroll);
      phone.removeEventListener("change", onScreenChange);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [showing]);
  const showAgain = () => setTuckedAway(false);
  return [tuckedAway, showAgain] as const;
}

/** Read by the shell's page scroll button (`ShellMainFrame`). */
const PAGE_SCROLL_BUTTON_CLEARANCE = "--page-elastic-scroller-clearance";

export interface DiscussionPageBarProps {
  page: number;
  perPage: number;
  total: number;
  onPageChange: (page: number) => void;
  onPerPageChange: (perPage: number) => void;
}

/**
 * The bar along the bottom of the Discussions panel, edge to edge: how many
 * to show on a page, which of them are showing, and the pages. On a phone
 * the pages are Previous and Next around "Page 2 of 13", over Per page and
 * the range.
 */
export function DiscussionPageBar({
  page,
  perPage,
  total,
  onPageChange,
  onPerPageChange,
}: DiscussionPageBarProps) {
  const barRef = useRef<HTMLElement>(null);
  const bottomNavHidden = useMobileBottomNavHidden();
  const showing = total > 0;
  useRaisePageScrollButton(barRef, showing);
  const narrow = useNarrowPageBar(barRef, showing);
  const [tuckedAway, showAgain] = useTuckAwayWhileReading(showing);
  // After a click the numbers move along (the current page stays in the
  // middle), so another number slides under the pointer. It is not lit
  // as hovered until the pointer moves: it looked like a second choice.
  const [hoverPaused, setHoverPaused] = useState(false);
  const goTo = (number: number) => {
    setHoverPaused(true);
    onPageChange(number);
  };

  if (!showing) return null;
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const first = (page - 1) * perPage + 1;
  const last = Math.min(page * perPage, total);
  const range = `${formatDiscussionCount(first)}–${formatDiscussionCount(last)} of ${formatDiscussionCount(total)}`;

  return (
    <footer
      ref={barRef}
      // Edge to edge along the bottom of the panel, through the page gutter
      // and the hub's own side padding (phones), down over the page's bottom
      // padding, and kept in view while the list scrolls. On a phone it
      // stands on the bottom menu and drops with it when the menu hides.
      // Framed, the panel scrolls and its bottom padding holds a sticky bar
      // up, so the bar goes down by that much; the window has none.
      className={`group/pagebar sticky bottom-0 z-20 min-[641px]:in-data-[content-layout=framed]:bottom-[calc(-1*var(--application-page-block-end,0px))] -mx-[calc(var(--application-page-inline-gutter,0px)+var(--discussion-hub-inline-padding,0px))] -mb-(--application-page-block-end) flex items-center justify-between gap-x-4 border-t border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-[color-mix(in_srgb,var(--text)_2%,var(--card-ground,var(--main-surface)))] px-[calc(var(--application-page-inline-gutter,0px)+var(--discussion-hub-inline-padding,0px))] py-2 max-[640px]:transition-[bottom,translate] max-[640px]:duration-220 max-[640px]:ease-[cubic-bezier(0.16,1,0.3,1)] ${
        bottomNavHidden
          ? "max-[640px]:bottom-(--app-inset-bottom)"
          : "max-[640px]:bottom-[calc(58px+var(--app-inset-bottom))]"
      } ${
        // Slides down behind the bottom menu (which sits above it).
        tuckedAway
          ? "max-[640px]:translate-y-[calc(100%+58px+var(--app-inset-bottom))]"
          : ""
      }`}
      aria-label="Discussion pages"
      data-narrow={narrow ? "" : undefined}
      onFocus={showAgain}
    >
      <DiscussionPerPageMenu value={perPage} onChange={onPerPageChange} />

      <p className="m-0 text-[0.84375rem] text-(--text-secondary,var(--text)) tabular-nums group-data-narrow/pagebar:hidden">
        {range}
      </p>

      <nav
        aria-label="Pages"
        className="group/pages flex items-center gap-1 group-data-narrow/pagebar:gap-2"
        data-hover-paused={hoverPaused ? "" : undefined}
        onPointerMove={() => {
          if (hoverPaused) setHoverPaused(false);
        }}
      >
        <button
          type="button"
          aria-label="Previous page"
          title="Previous page"
          className={stepButtonClasses}
          disabled={page <= 1}
          onClick={() => goTo(page - 1)}
        >
          <CaretLeft size={16} weight="bold" aria-hidden="true" />
        </button>
        {discussionPageNumbers(page, totalPages).map((number, index) =>
          number === null ? (
            <span
              key={`gap-${index}`}
              aria-hidden="true"
              className="w-7 text-center text-sm text-(--muted) group-data-narrow/pagebar:hidden"
            >
              …
            </span>
          ) : (
            <button
              key={number}
              type="button"
              aria-label={
                number === page
                  ? `Page ${number}, current page`
                  : `Go to page ${number}`
              }
              aria-current={number === page ? "page" : undefined}
              onClick={() => goTo(number)}
              className={`h-9 min-w-9 rounded-[10px] border px-2 text-[0.84375rem] font-bold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) group-data-narrow/pagebar:hidden ${
                number === page
                  ? // The page shown: solid, nothing else looks like it.
                    "border-(--accent) bg-(--accent) text-(--on-accent,#fff)"
                  : "border-transparent bg-transparent text-(--text-secondary,var(--text)) hover:bg-(--hover) hover:text-(--text) group-data-hover-paused/pages:hover:bg-transparent group-data-hover-paused/pages:hover:text-(--text-secondary,var(--text))"
              }`}
            >
              {formatDiscussionCount(number)}
            </button>
          ),
        )}
        <span className="hidden min-w-14 text-center text-sm whitespace-nowrap text-(--text-secondary,var(--text)) tabular-nums group-data-narrow/pagebar:inline">
          <span className="sr-only">Page </span>
          <strong className="text-(--text)">
            {formatDiscussionCount(page)}
          </strong>{" "}
          of {formatDiscussionCount(totalPages)}
        </span>
        <button
          type="button"
          aria-label="Next page"
          title="Next page"
          className={stepButtonClasses}
          disabled={page >= totalPages}
          onClick={() => goTo(page + 1)}
        >
          <CaretRight size={16} weight="bold" aria-hidden="true" />
        </button>
      </nav>
    </footer>
  );
}

const TAB_NOUNS: Record<string, [string, string]> = {
  all: ["discussion", "discussions"],
  comments: ["comment", "comments"],
  notes: ["note", "notes"],
  "q-and-a": ["question", "questions"],
  mentions: ["mention", "mentions"],
  following: ["followed discussion", "followed discussions"],
  saved: ["bookmark", "bookmarks"],
};

export interface DiscussionListCountProps {
  tab: string;
  /** Unknown until the first page of this list is in. */
  total: number | undefined;
  page: number;
  perPage: number;
  search: string;
  onClearSearch: () => void;
}

/** Above the list: how many there are, and which are showing. */
export function DiscussionListCount({
  tab,
  total,
  page,
  perPage,
  search,
  onClearSearch,
}: DiscussionListCountProps) {
  if (total === undefined) {
    // Takes the line's room, as the count does once it is in, so what sits
    // after it (the phone's filter button) is already where it stays.
    return (
      <span aria-hidden="true" className="flex min-w-0 flex-1 self-center">
        <span className="block h-6 w-36 animate-pulse rounded-md bg-(--hover)" />
      </span>
    );
  }
  const [one, many] = TAB_NOUNS[tab] ?? TAB_NOUNS.all!;
  const first = (page - 1) * perPage + 1;
  const last = Math.min(page * perPage, total);
  return (
    <p
      aria-live="polite"
      className="m-0 flex min-w-0 flex-1 items-baseline gap-2 self-center text-[0.95rem] text-(--text-secondary,var(--text))"
    >
      <strong className="text-xl font-extrabold text-(--text) tabular-nums">
        {formatDiscussionCount(total)}
      </strong>
      {search ? (
        <>
          <span className="truncate">
            {total === 1 ? "result" : "results"} for “{search}”
          </span>
          <button
            type="button"
            onClick={onClearSearch}
            className="shrink-0 border-0 bg-transparent p-0 text-sm font-bold whitespace-nowrap text-(--accent-ink,var(--accent)) hover:underline"
          >
            Clear search
          </button>
        </>
      ) : (
        <>
          <span className="whitespace-nowrap">{total === 1 ? one : many}</span>
          {total > 0 ? (
            <span className="truncate text-[0.8rem] text-(--muted) tabular-nums max-[780px]:hidden">
              · showing {formatDiscussionCount(first)}–
              {formatDiscussionCount(last)}
            </span>
          ) : null}
        </>
      )}
    </p>
  );
}
