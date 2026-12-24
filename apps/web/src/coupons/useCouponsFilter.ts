import { useEffect, useMemo, useRef, useState } from "react";
import type { CouponSort } from "@veolms/contracts";
import type { MultiSelectValue } from "../components/MultiSelectFilter";
import { useCouponsList } from "../services/coupons";
import { useDebounce } from "../hooks/useDebounce";
import {
  couponSortOptions,
  couponStatusOptions,
  couponTypeOptions,
  getCouponStatus,
} from "./couponHelpers";

/** How often the loaded coupons are held against the clock. */
const STATUS_CLOCK_INTERVAL_MS = 60_000;

export interface CouponFilters {
  status: MultiSelectValue;
  type: MultiSelectValue;
  sortBy: CouponSort;
  reverse: boolean;
}

export const NO_SELECTION: MultiSelectValue = { selected: [], mode: "include" };
export const DEFAULT_COUPON_FILTERS: CouponFilters = {
  status: NO_SELECTION,
  type: NO_SELECTION,
  sortBy: "newest",
  reverse: false,
};

/** How many of the three (status, type, sort) are not as they start. */
export const couponFiltersInUse = (filters: CouponFilters) =>
  Number(filters.status.selected.length > 0) +
  Number(filters.type.selected.length > 0) +
  Number(filters.sortBy !== "newest" || filters.reverse);

// Kept for the tab, so a reload shows the same coupons again.
const STORAGE_KEY = "veolms-coupon-filters";

/** What was kept, without anything this page does not know. */
function readKept(): { search: string; filters: CouponFilters } {
  const none = { search: "", filters: DEFAULT_COUPON_FILTERS };
  if (typeof window === "undefined") return none;
  try {
    const kept = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? "null");
    if (!kept) return none;
    const selection = (
      value: Partial<MultiSelectValue> | undefined,
      options: readonly (readonly [string, string])[],
    ): MultiSelectValue => ({
      selected: options
        .map(([id]) => id)
        .filter((id) => value?.selected?.includes(id)),
      mode: value?.mode === "exclude" ? "exclude" : "include",
    });
    return {
      search: typeof kept.search === "string" ? kept.search : "",
      filters: {
        status: selection(kept.filters?.status, couponStatusOptions),
        type: selection(kept.filters?.type, couponTypeOptions),
        sortBy:
          couponSortOptions.find(([id]) => id === kept.filters?.sortBy)?.[0] ??
          "newest",
        reverse: kept.filters?.reverse === true,
      },
    };
  } catch {
    return none;
  }
}

/** Nothing ticked is no filter, whichever way the switch stands. */
const listOf = ({ selected }: MultiSelectValue) =>
  selected.length > 0 ? selected.join() : undefined;
const modeOf = ({ selected, mode }: MultiSelectValue) =>
  selected.length > 0 && mode === "exclude" ? mode : undefined;

export function useCouponsFilter({ enabled }: { enabled: boolean }) {
  const [kept] = useState(readKept);
  const [searchQuery, setSearchQuery] = useState(kept.search);
  const [filters, setFilters] = useState(kept.filters);
  const search = useDebounce(searchQuery.trim());
  useEffect(() => {
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ search, filters }));
    } catch {
      // Storage unavailable: they last until the page is left.
    }
  }, [search, filters]);

  // The server searches, filters and sorts, so all of it covers every
  // coupon, not only the pages loaded so far.
  const { data, isError, refetch, ...list } = useCouponsList({
    filters: {
      search: search || undefined,
      statuses: listOf(filters.status),
      statusMode: modeOf(filters.status),
      discountTypes: listOf(filters.type),
      discountTypeMode: modeOf(filters.type),
      sortBy: filters.sortBy,
      reverse: filters.reverse ? "true" : undefined,
    },
    limit: 10,
    enabled,
  });

  const coupons = useMemo(
    () => data?.pages.flatMap((page) => page.items) ?? [],
    [data],
  );

  // A coupon starts or ends while the page is open: only then is the list
  // read again, so its status, the counts and the filters still agree. With a
  // status filter it may be one that is not in the list yet.
  const hiddenMayTurn = filters.status.selected.length > 0;
  const checkedAt = useRef(Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      const turned = coupons.some(
        (coupon) =>
          getCouponStatus(coupon, checkedAt.current) !==
          getCouponStatus(coupon, now),
      );
      checkedAt.current = now;
      if (turned || (hiddenMayTurn && !document.hidden)) void refetch();
    }, STATUS_CLOCK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [coupons, hiddenMayTurn, refetch]);

  return {
    ...list,
    coupons,
    /** The library-wide figures arrive with the first page only. */
    summary: data?.pages[0]?.summary,
    matchingCount: data?.pages[0]?.matchingCount,
    searchQuery,
    setSearchQuery,
    filters,
    setFilters,
    clearAll: () => {
      setSearchQuery("");
      setFilters(DEFAULT_COUPON_FILTERS);
    },
    isError: isError && !data,
    refetch,
  };
}
