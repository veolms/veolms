import { useEffect, useRef, type ReactNode } from "react";

import { LoadingSpinnerIcon } from "./LoadingSpinner";

/**
 * The end of an infinite list (as the coupons, students and support lists
 * load more): when it scrolls near the screen the next page loads, with a
 * small spinner while it does. The button is there for a page whose end
 * never scrolls into view by itself (a short list in a tall window, or a
 * browser without IntersectionObserver). Nothing shows once all is loaded.
 * After a failed page it waits for "Try again" instead of asking by itself.
 */
export function InfiniteListEnd({
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError = false,
  fetchNextPage,
  label,
  loading,
}: {
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  /** The last page asked for did not load; the rows above stay. */
  isFetchNextPageError?: boolean;
  fetchNextPage: () => unknown;
  /** What is loading, for screen readers and the button ("students"). */
  label: string;
  /** What stands in for the next page while it loads, in place of the spinner. */
  loading?: ReactNode;
}) {
  const endRef = useRef<HTMLDivElement>(null);
  const fetchRef = useRef(fetchNextPage);
  fetchRef.current = fetchNextPage;

  useEffect(() => {
    const end = endRef.current;
    if (!end || !hasNextPage || isFetchingNextPage || isFetchNextPageError)
      return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void fetchRef.current();
      },
      { rootMargin: "300px 0px" },
    );
    observer.observe(end);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError]);

  if (!hasNextPage) return null;
  if (isFetchingNextPage && loading) return <div ref={endRef}>{loading}</div>;
  return (
    <div
      ref={endRef}
      className="flex flex-wrap items-center justify-center gap-3 p-4"
    >
      {isFetchNextPageError && !isFetchingNextPage ? (
        <p role="alert" className="text-xs text-(--muted)">
          We couldn&rsquo;t load more {label}.
        </p>
      ) : null}
      {isFetchingNextPage ? (
        <span role="status" aria-label={`Loading more ${label}`}>
          <LoadingSpinnerIcon size={18} />
        </span>
      ) : (
        <button
          type="button"
          onClick={() => void fetchNextPage()}
          className="cursor-pointer rounded-xl border border-(--border) bg-(--card-surface) px-4 py-2 text-xs font-medium text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text)"
          style={{ boxShadow: "var(--card-shadow)" }}
        >
          {isFetchNextPageError ? "Try again" : `Load more ${label}`}
        </button>
      )}
    </div>
  );
}
