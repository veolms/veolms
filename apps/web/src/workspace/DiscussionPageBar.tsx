import { CaretLeftIcon as CaretLeft } from "@phosphor-icons/react/CaretLeft";
import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { RowsPerPageControl } from "../components/RowsPerPageControl";
import {
  DISCUSSION_MAX_PER_PAGE,
  discussionPageNumbers,
} from "./discussionPaging";

const numberFormat = new Intl.NumberFormat("en-IN");
export const formatDiscussionCount = (value: number) =>
  numberFormat.format(value);

const stepButtonClasses =
  "inline-flex h-10 items-center gap-1.5 rounded-xl border border-(--border) bg-transparent px-3 text-sm font-semibold text-(--text) transition-colors hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent max-[780px]:h-11";

export interface DiscussionPageBarProps {
  page: number;
  perPage: number;
  total: number;
  onPageChange: (page: number) => void;
  onPerPageChange: (perPage: number) => void;
}

/**
 * Under the Discussions list: how many to show on a page, which of them are
 * showing, and the pages. On a phone the pages are Previous and Next around
 * "Page 2 of 13".
 */
export function DiscussionPageBar({
  page,
  perPage,
  total,
  onPageChange,
  onPerPageChange,
}: DiscussionPageBarProps) {
  if (total <= 0) return null;
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const first = (page - 1) * perPage + 1;
  const last = Math.min(page * perPage, total);
  const range = `${formatDiscussionCount(first)}–${formatDiscussionCount(last)} of ${formatDiscussionCount(total)}`;

  return (
    <footer
      className="sticky bottom-[calc(-1*var(--application-page-block-end,0px))] z-20 -mx-px flex flex-wrap items-center justify-between gap-x-5 gap-y-2.5 border-t border-(--border) bg-(--card-ground,var(--main-surface)) py-3 max-[780px]:static max-[780px]:flex-col max-[780px]:items-stretch"
      aria-label="Discussion pages"
    >
      <div className="flex items-center justify-between gap-4 max-[780px]:order-2">
        <RowsPerPageControl
          label="Per page"
          max={DISCUSSION_MAX_PER_PAGE}
          value={perPage}
          onChange={onPerPageChange}
        />
        <p className="m-0 text-sm text-(--text-secondary,var(--text)) tabular-nums min-[781px]:hidden">
          {range}
        </p>
      </div>

      <p className="m-0 text-sm text-(--text-secondary,var(--text)) tabular-nums max-[780px]:hidden">
        {range}
      </p>

      <nav
        aria-label="Pages"
        className="flex items-center gap-1.5 max-[780px]:order-1 max-[780px]:justify-between"
      >
        <button
          type="button"
          className={`${stepButtonClasses} pl-2.5`}
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <CaretLeft size={15} weight="bold" aria-hidden="true" />
          Previous
        </button>
        {discussionPageNumbers(page, totalPages).map((number, index) =>
          number === null ? (
            <span
              key={`gap-${index}`}
              aria-hidden="true"
              className="w-7 text-center text-sm text-(--muted) max-[780px]:hidden"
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
              onClick={() => onPageChange(number)}
              className={`h-10 min-w-10 rounded-xl border px-2 text-sm font-bold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) max-[780px]:hidden ${
                number === page
                  ? "border-[color-mix(in_srgb,var(--accent)_55%,transparent)] bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-(--accent-ink,var(--accent))"
                  : "border-transparent bg-transparent text-(--text) hover:bg-(--hover)"
              }`}
            >
              {formatDiscussionCount(number)}
            </button>
          ),
        )}
        <span className="text-sm text-(--text-secondary,var(--text)) min-[781px]:hidden">
          Page{" "}
          <strong className="text-(--text) tabular-nums">
            {formatDiscussionCount(page)}
          </strong>{" "}
          of {formatDiscussionCount(totalPages)}
        </span>
        <button
          type="button"
          className={`${stepButtonClasses} pr-2.5`}
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next
          <CaretRight size={15} weight="bold" aria-hidden="true" />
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
    return (
      <span
        aria-hidden="true"
        className="block h-6 w-36 animate-pulse self-center rounded-md bg-(--hover)"
      />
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
