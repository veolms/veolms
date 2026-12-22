import { useEffect, useMemo, useRef, useState } from "react";
import type { CouponDiscountType, CouponSort } from "@veolms/contracts";
import { useCouponsList } from "../services/coupons";
import { useDebounce } from "../hooks/useDebounce";
import { getCouponStatus, type CouponTabFilter } from "./couponHelpers";

/** How often the loaded coupons are held against the clock. */
const STATUS_CLOCK_INTERVAL_MS = 60_000;

export function useCouponsFilter(options?: {
  courseId?: string | null;
  enabled?: boolean;
}) {
  const enabled = options?.enabled ?? true;
  const [activeTab, setActiveTab] = useState<CouponTabFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<CouponSort>("newest");
  const [discountTypeFilter, setDiscountTypeFilter] = useState<
    "all" | CouponDiscountType
  >("all");
  const search = useDebounce(searchQuery.trim());

  // The server searches, filters and sorts, so all of it covers every
  // coupon, not only the pages loaded so far.
  const {
    data,
    isLoading,
    isError,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = useCouponsList({
    courseId: options?.courseId,
    filters: {
      search: search || undefined,
      status: activeTab === "all" ? undefined : activeTab,
      discountType:
        discountTypeFilter === "all" ? undefined : discountTypeFilter,
      sortBy,
    },
    limit: 10,
    enabled,
  });

  const coupons = useMemo(
    () => data?.pages.flatMap((page) => page.items) ?? [],
    [data],
  );

  // A coupon starts or ends while the page is open: only then is the list
  // read again, so its status, the counts and the filters still agree.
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
      if (turned) void refetch();
    }, STATUS_CLOCK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [coupons, refetch]);

  // The library-wide summary arrives with the first page only.
  const serverSummary = data?.pages[0]?.summary;

  const counts = useMemo(
    () => ({
      all: serverSummary?.totalCount ?? 0,
      active: serverSummary?.activeCount ?? 0,
      scheduled: serverSummary?.scheduledCount ?? 0,
      expired: serverSummary?.expiredCount ?? 0,
      draft: serverSummary?.inactiveCount ?? 0,
    }),
    [serverSummary],
  );

  const summaryMetrics = useMemo(
    () => ({
      totalCoupons: serverSummary?.totalCount ?? 0,
      totalRedemptions: serverSummary?.totalRedemptions ?? 0,
      totalDiscountGiven: serverSummary?.totalDiscountGiven,
      activeCoupons: serverSummary?.activeCount ?? 0,
      expiredCoupons: serverSummary?.expiredCount ?? 0,
      draftCoupons: serverSummary?.inactiveCount ?? 0,
      scheduledCoupons: serverSummary?.scheduledCount ?? 0,
    }),
    [serverSummary],
  );

  return {
    coupons,
    matchingCount: data?.pages[0]?.matchingCount,
    counts,
    summaryMetrics,
    activeTab,
    setActiveTab,
    searchQuery,
    setSearchQuery,
    sortBy,
    setSortBy,
    discountTypeFilter,
    setDiscountTypeFilter,
    isLoading,
    isError: isError && !data,
    error,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  };
}
