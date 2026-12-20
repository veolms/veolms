/**
 * The Discussions page's numbered pages: which page is open (kept in the
 * address as `?page=`, so a reload or Back keeps it) and how many items a
 * page shows (remembered on this device).
 */

/** The tabs whose order is chosen here rather than by their own filters. */
export type ListSortTab = "mentions" | "following" | "saved";

export const DISCUSSION_PAGE_PARAM = "page";
/** The API's limit for one page. */
export const DISCUSSION_MAX_PER_PAGE = 100;
const DEFAULT_PER_PAGE = 20;
const PER_PAGE_STORAGE_KEY = "veolms.discussions.perPage";

export function readDiscussionPerPage(): number {
  if (typeof window === "undefined") return DEFAULT_PER_PAGE;
  try {
    const stored = Number(window.localStorage.getItem(PER_PAGE_STORAGE_KEY));
    return Number.isInteger(stored) &&
      stored >= 1 &&
      stored <= DISCUSSION_MAX_PER_PAGE
      ? stored
      : DEFAULT_PER_PAGE;
  } catch {
    return DEFAULT_PER_PAGE;
  }
}

export function rememberDiscussionPerPage(perPage: number) {
  try {
    window.localStorage.setItem(PER_PAGE_STORAGE_KEY, String(perPage));
  } catch {
    // Private mode or a full store: the size still applies until reload.
  }
}

export function readDiscussionPageParam(): number {
  if (typeof window === "undefined") return 1;
  const page = Number(
    new URLSearchParams(window.location.search).get(DISCUSSION_PAGE_PARAM),
  );
  return Number.isInteger(page) && page >= 1 ? page : 1;
}

/**
 * The page numbers to show, with `null` for a gap: every page when there
 * are seven or fewer, otherwise the first, the last and those around the
 * open one.
 */
export function discussionPageNumbers(
  page: number,
  totalPages: number,
): Array<number | null> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }
  if (page <= 4) return [1, 2, 3, 4, 5, null, totalPages];
  if (page >= totalPages - 3) {
    return [
      1,
      null,
      totalPages - 4,
      totalPages - 3,
      totalPages - 2,
      totalPages - 1,
      totalPages,
    ];
  }
  return [1, null, page - 1, page, page + 1, null, totalPages];
}
