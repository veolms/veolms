import { useEffect, useMemo, useRef } from "react";
import type { CouponSort } from "@veolms/contracts";
import type { MultiSelectValue } from "../components/MultiSelectFilter";
import { shortId } from "../components/addressIds";
import { useCouponsList } from "../services/coupons";
import {
  ADDRESS_KEYS,
  readSelection,
  useAddressFilters,
  useSearchBox,
  writeSelection,
} from "../components/useAddressFilters";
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

const ADDRESS_NAMES = [
  ADDRESS_KEYS.search,
  ADDRESS_KEYS.status,
  ADDRESS_KEYS.exceptStatus,
  ADDRESS_KEYS.type,
  ADDRESS_KEYS.exceptType,
  ADDRESS_KEYS.sort,
] as const;
/**
 * The address a short link to the coupons is made for: the list's search and
 * filters and nothing else, always in one order, so the same view gets the same
 * link. `typed` is what the search box holds, which the address may trail.
 */
export function couponLinkPath(pathname: string, typed?: string) {
  const now = new URLSearchParams(window.location.search);
  const kept = new URLSearchParams();
  for (const name of ADDRESS_NAMES) {
    const value =
      name === ADDRESS_KEYS.search && typed !== undefined
        ? typed.trim().slice(0, 200)
        : now.get(name);
    if (value) kept.set(name, value);
  }
  return kept.size > 0 ? `${pathname}?${kept}` : pathname;
}

const statusIds = couponStatusOptions.map(([id]) => id);
const typeIds = couponTypeOptions.map(([id]) => id);

/** The filters an address holds, without anything this page does not know. */
function readFilters(
  address: Record<(typeof ADDRESS_NAMES)[number], string>,
): CouponFilters {
  const reversed = address.sort.startsWith("-");
  const sort = address.sort.slice(reversed ? 1 : 0);
  const sortBy = couponSortOptions.find(([id]) => id === sort)?.[0];
  return {
    status: readSelection(address.status, address.xs, statusIds),
    type: readSelection(address.type, address.xt, typeIds),
    sortBy: sortBy ?? "newest",
    reverse: Boolean(sortBy) && reversed,
  };
}

function writeFilters({ status, type, sortBy, reverse }: CouponFilters) {
  const { chosen, except } = writeSelection(status);
  const types = writeSelection(type);
  return {
    status: chosen,
    xs: except,
    type: types.chosen,
    xt: types.except,
    sort: reverse ? `-${sortBy}` : sortBy === "newest" ? "" : sortBy,
  };
}

/** Nothing ticked is no filter, whichever way the switch stands. */
const listOf = ({ selected }: MultiSelectValue) =>
  selected.length > 0 ? selected.join() : undefined;
const modeOf = ({ selected, mode }: MultiSelectValue) =>
  selected.length > 0 && mode === "exclude" ? mode : undefined;

export function useCouponsFilter({
  enabled,
  openCoupon,
}: {
  enabled: boolean;
  /** The coupon open in the panel; "create" is not brought back by the menu. */
  openCoupon: string | null;
}) {
  const [address, setAddress] = useAddressFilters(ADDRESS_NAMES, {
    path:
      openCoupon && openCoupon !== "create"
        ? `/coupons/${shortId(openCoupon)}`
        : "/coupons",
    list: "/coupons",
  });
  const filters = readFilters(address);
  const search = address.q.slice(0, 200).trim();
  const searchBox = useSearchBox(search, (q) => setAddress({ q }));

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
    searchQuery: searchBox.text,
    setSearchQuery: searchBox.type,
    filters,
    // Only what differs: another filter set a moment ago is not in `filters` yet.
    setFilters: (next: CouponFilters) => {
      const before = writeFilters(filters);
      setAddress(
        Object.fromEntries(
          Object.entries(writeFilters(next)).filter(
            ([name, value]) => value !== before[name as keyof typeof before],
          ),
        ),
      );
    },
    clearAll: () => {
      searchBox.empty();
      // The order hides nothing, so it stays.
      setAddress({
        q: "",
        ...writeFilters({
          ...DEFAULT_COUPON_FILTERS,
          sortBy: filters.sortBy,
          reverse: filters.reverse,
        }),
      });
    },
    isError: isError && !data,
    refetch,
  };
}
