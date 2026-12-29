import { useEffect, useRef } from "react";

import {
  ADDRESS_KEYS,
  useAddressFilters,
  useSearchBox,
} from "../components/useAddressFilters";
import type { DiscussionTab } from "../routing/tabSessionState";
import { DISCUSSION_PAGE_PARAM } from "./discussionPaging";

export type DiscussionSort = "activity" | "latest" | "oldest" | "replies";
/** Q&A only. Answered: the team replied; unanswered: not yet. */
export type DiscussionStatusFilter = "all" | "team_answered" | "unanswered";

/** The address parameter that names the discussion open in the panel. */
export const OPEN_DISCUSSION_PARAM = "discussion";
/** The page writes the open discussion itself, past the router. */
const WRITTEN_BY_PAGE = [OPEN_DISCUSSION_PARAM];

const ADDRESS_NAMES = [
  ADDRESS_KEYS.search,
  ADDRESS_KEYS.course,
  ADDRESS_KEYS.status,
  ADDRESS_KEYS.sort,
  DISCUSSION_PAGE_PARAM,
] as const;

/** The orders a tab offers; the first is the one it opens with. */
const TAB_SORTS: Record<
  DiscussionTab,
  readonly [DiscussionSort, ...DiscussionSort[]]
> = {
  all: ["latest", "activity", "replies", "oldest"],
  comments: ["latest", "activity", "replies", "oldest"],
  "q-and-a": ["latest", "activity", "replies", "oldest"],
  notes: ["activity", "latest", "oldest"],
  following: ["activity", "latest", "oldest"],
  mentions: ["latest", "oldest"],
  saved: ["latest", "oldest"],
};
/** All and Comments share one order. */
const sortGroup = (tab: DiscussionTab) => (tab === "comments" ? "all" : tab);

export interface DiscussionFilterValues {
  search: string;
  /** "all", one course id, or several joined by commas. */
  course: string;
  status: DiscussionStatusFilter;
  sort: DiscussionSort;
}

/** Puts these filters in an address; one at its default is left out. */
function writeFilters(
  params: URLSearchParams,
  tab: DiscussionTab,
  { search, course, status, sort }: Partial<DiscussionFilterValues>,
) {
  const write = (name: string, value: string | undefined, initial: string) => {
    if (value === undefined) return;
    if (value === initial) params.delete(name);
    else params.set(name, value);
  };
  write(ADDRESS_KEYS.search, search, "");
  write(ADDRESS_KEYS.course, course, "all");
  write(ADDRESS_KEYS.status, status, "all");
  write(ADDRESS_KEYS.sort, sort, TAB_SORTS[tab][0]);
  return params;
}

const withQuery = (path: string, params: URLSearchParams) =>
  params.size > 0 ? `${path}?${params}` : path;

/**
 * The Discussions list's search, course, Q&A status, order and page, kept in
 * the address: a reload, Back, a shared link and the menu bring the same list
 * back. `openList` replaces the address when a filter changed.
 */
export function useDiscussionFilters(
  tab: DiscussionTab,
  openList: (
    path: string,
    before: DiscussionFilterValues,
    after: DiscussionFilterValues,
  ) => void,
) {
  const [address, setAddress] = useAddressFilters(ADDRESS_NAMES);
  const search = address.q.trim();
  const course = address.course || "all";
  const status: DiscussionStatusFilter =
    tab === "q-and-a" &&
    (address.status === "team_answered" || address.status === "unanswered")
      ? address.status
      : "all";
  const defaultSort = TAB_SORTS[tab][0];
  const sort = TAB_SORTS[tab].find((id) => id === address.sort) ?? defaultSort;
  const pageNumber = Number(address[DISCUSSION_PAGE_PARAM]);
  const page = Number.isInteger(pageNumber) && pageNumber >= 1 ? pageNumber : 1;

  // Each tab keeps its own order, and Q&A its status, while the page is open.
  const chosen = useRef<{
    sorts: Partial<Record<DiscussionTab, DiscussionSort>>;
    status: DiscussionStatusFilter;
  }>({ sorts: {}, status: "all" });
  useEffect(() => {
    chosen.current.sorts[sortGroup(tab)] = sort;
    if (tab === "q-and-a") chosen.current.status = status;
  }, [sort, status, tab]);

  /** Another filter is another list, which starts on its first page. */
  const change = (values: Partial<DiscussionFilterValues>) => {
    // The bar, not the last render, which is behind for a moment.
    const { hash, pathname, search: query } = window.location;
    const params = writeFilters(new URLSearchParams(query), tab, values);
    params.delete(DISCUSSION_PAGE_PARAM);
    const before = { search, course, status, sort };
    openList(`${withQuery(pathname, params)}${hash}`, before, {
      ...before,
      ...values,
    });
  };
  const searchBox = useSearchBox(
    search,
    (typed) => change({ search: typed }),
    WRITTEN_BY_PAGE,
  );

  return {
    search,
    searchBox,
    course,
    status,
    sort,
    defaultSort,
    page,
    setPage: (next: number) =>
      setAddress({ [DISCUSSION_PAGE_PARAM]: next > 1 ? String(next) : "" }),
    change,
    /** Another tab: the same search and course, and that tab's own choices. */
    inTab: (id: DiscussionTab) => {
      const values: DiscussionFilterValues = {
        search: searchBox.text.trim(),
        course,
        status: id === "q-and-a" ? chosen.current.status : "all",
        sort: chosen.current.sorts[sortGroup(id)] ?? TAB_SORTS[id][0],
      };
      return {
        values,
        path: withQuery(
          `/discussions/${id}`,
          writeFilters(new URLSearchParams(), id, values),
        ),
      };
    },
  };
}
