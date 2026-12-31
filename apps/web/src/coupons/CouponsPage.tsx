import { useEffect, useMemo } from "react";
import { useItemNavigate } from "../navigation/useItemNavigate";
import { usePageSearchShortcut } from "../hooks/usePageSearchShortcut";
import type { CouponListItem } from "@veolms/contracts";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { Button } from "../components/Button";
import { LoadError } from "../components/LoadError";
import { focusAfterClear } from "../lib/focusAfterClear";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { useCurrentUser } from "../services/auth";
import { useAuthStore } from "../store/auth.store";
import { useCapabilities } from "../services/authorization";
import type { NavigateTo } from "../routing/navigation";
import {
  usePendingCouponStatus,
  useSetCouponActive,
} from "../services/coupons";
import { getApiError } from "../lib/api-error";
import { CouponSummaryCards } from "./CouponSummaryCards";
import { CouponFiltersBar } from "./CouponFiltersBar";
import { CouponsTable } from "./CouponsTable";
import { CouponsAccessDenied } from "./CouponsAccessDenied";
import { SidePanel } from "../components/SidePanel";
import { shortId } from "../components/addressIds";
import { CouponForm, couponOpening } from "./CouponForm";
import { useCompactList } from "./useCompactList";
import { couponLinkPath, useCouponsFilter } from "./useCouponsFilter";
import { CopyShortLinkButton } from "../page-links/CopyShortLinkButton";

export interface CouponsPageProps {
  /** The coupon open in the panel, "create" for a new one; none when closed. */
  openCoupon?: string | null;
  onNavigatePage?: NavigateTo;
  setNotice?: (message: string) => void;
}

export function CouponsPage({
  openCoupon = null,
  onNavigatePage,
  setNotice,
}: CouponsPageProps) {
  const navigateItem = useItemNavigate();
  const { data: authUser, isFetched: authUserFetched } = useCurrentUser();
  const storeUser = useAuthStore((s) => s.user);
  const isAuthReady = Boolean(storeUser) || authUserFetched;
  const user = authUserFetched ? authUser : storeUser;
  const { can } = useCapabilities({ enabled: Boolean(user) });
  const isAuthorized = Boolean(user && can("coupon.read"));
  // Reading coupons and changing them are separate permissions.
  const managesCoupons = can("coupon.manage");

  const {
    coupons,
    summary,
    matchingCount,
    searchQuery,
    setSearchQuery,
    filters,
    setFilters,
    clearAll,
    isLoading,
    isError,
    error,
    refetch,
    isFetching,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
  } = useCouponsFilter({ enabled: isAuthorized, openCoupon });

  const setActive = useSetCouponActive();
  const pendingStatus = usePendingCouponStatus();
  // A switch shows what was pressed at once, not what was last read.
  const shownCoupons = coupons.map((coupon) => {
    const isActive = pendingStatus.get(coupon.id);
    return isActive === undefined ? coupon : { ...coupon, isActive };
  });

  usePageSearchShortcut("coupons-search-input");

  const showCoupon = (id: string | null) => {
    const search = new URLSearchParams(window.location.search);
    // It was for the new coupon's form only.
    search.delete("courseId");
    navigateItem(
      {
        pathname: id ? `/coupons/${shortId(id)}` : "/coupons",
        search: search.toString(),
      },
      { open: openCoupon !== null, closes: id === null },
    );
  };
  const handleOpenCreate = () => showCoupon("create");
  const openIndex = coupons.findIndex((coupon) => coupon.id === openCoupon);
  const stepTo = (index: number) => {
    const coupon = coupons[index];
    if (coupon) showCoupon(coupon.id);
  };

  const openingRef = useMemo(
    () => ({ current: couponOpening(openCoupon) }),
    [openCoupon],
  );

  // Next goes on past the coupons loaded so far.
  const onLastLoaded = openIndex >= 0 && openIndex === coupons.length - 1;
  useEffect(() => {
    if (onLastLoaded && hasNextPage && !isFetching && !isFetchNextPageError)
      void fetchNextPage();
  }, [
    onLastLoaded,
    hasNextPage,
    isFetching,
    isFetchNextPageError,
    fetchNextPage,
  ]);

  const { ref: listRef, filterBarRef, compact } = useCompactList();

  const handleToggleStatus = async (coupon: CouponListItem) => {
    try {
      await setActive.mutateAsync({
        id: coupon.id,
        isActive: !coupon.isActive,
      });
      setNotice?.(`${coupon.code} is ${coupon.isActive ? "off" : "on"}`);
    } catch (err) {
      setNotice?.(getApiError(err).message);
    }
  };

  if (!isAuthReady) {
    return (
      <main data-coupon-surface="" className="mx-auto w-full max-w-[1320px]">
        <CenteredLoadingSpinner
          label="Loading promotions workspace"
          className="min-h-52 py-24"
        />
      </main>
    );
  }

  if (!isAuthorized) {
    return <CouponsAccessDenied onNavigatePage={onNavigatePage} />;
  }

  return (
    <main
      ref={listRef}
      data-coupon-surface=""
      data-compact={compact ? "" : undefined}
      data-wide={compact ? undefined : ""}
      className="group/coupons @container/coupons mx-auto grid w-full max-w-[1800px] grid-cols-1 gap-4.5 data-compact:gap-3.5"
      aria-labelledby="coupons-page-title"
    >
      <header className="flex flex-col gap-3.5 pt-2 sm:flex-row sm:items-start sm:justify-between sm:gap-5 sm:pt-0 group-data-compact/coupons:sm:grid group-data-compact/coupons:sm:grid-cols-[minmax(0,1fr)_auto] group-data-compact/coupons:sm:items-center group-data-compact/coupons:sm:gap-x-3 group-data-compact/coupons:sm:gap-y-1.5">
        {/* In a narrow list on a laptop the button stays beside the title and
            the sentence takes the whole line under both. */}
        <div className="group-data-compact/coupons:sm:contents">
          <h1
            id="coupons-page-title"
            className="text-[clamp(1.8rem,2.4vw,2.15rem)] font-bold leading-tight tracking-[-0.035em] text-(--text) group-data-compact/coupons:text-[1.8rem]"
          >
            Coupons
          </h1>
          <p className="mt-1.5 max-w-2xl text-[0.88rem] leading-6 text-[color-mix(in_srgb,var(--muted)_55%,var(--text))] group-data-compact/coupons:sm:order-1 group-data-compact/coupons:sm:col-span-full group-data-compact/coupons:sm:mt-0 group-data-compact/coupons:sm:max-w-none">
            Create discount codes, schedule campaigns, and track redemptions
            from one library.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <CopyShortLinkButton
            variant="page"
            // Beside an open coupon the list can be too narrow for the title
            // and the words: the tick alone says it there.
            wordsClassName="sm:@max-[32rem]/coupons:sr-only"
            path={() => couponLinkPath("/coupons", searchQuery)}
            setNotice={setNotice}
          />
          {managesCoupons ? (
            <Button onClick={handleOpenCreate}>
              <Plus size={16} weight="bold" />
              Create coupon
            </Button>
          ) : null}
        </div>
      </header>

      <CouponSummaryCards summary={summary} />

      <CouponFiltersBar
        ref={filterBarRef}
        compact={compact}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        filters={filters}
        onChange={setFilters}
        matchingCount={matchingCount}
        totalCount={summary?.totalCount}
      />

      <section
        data-fixed-radius
        className="overflow-clip rounded-2xl bg-(--card-surface) text-(--text) shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--text)_8%,transparent)]"
        aria-label="Coupons"
      >
        {isError ? (
          <LoadError
            subject="the coupons"
            error={error}
            onRetry={() => void refetch()}
            retrying={isFetching}
          />
        ) : (
          <CouponsTable
            coupons={shownCoupons}
            savingIds={pendingStatus}
            isLoading={isLoading}
            isFiltered={(summary?.totalCount ?? 0) > 0}
            onClearFilters={() => {
              focusAfterClear("coupons-search-input");
              clearAll();
            }}
            hasNextPage={hasNextPage}
            isFetchingNextPage={isFetchingNextPage}
            isFetchNextPageError={isFetchNextPageError}
            fetchNextPage={fetchNextPage}
            openCouponId={openCoupon}
            onEditCoupon={
              managesCoupons ? (coupon) => showCoupon(coupon.id) : undefined
            }
            onToggleStatus={managesCoupons ? handleToggleStatus : undefined}
            onCreateNew={managesCoupons ? handleOpenCreate : undefined}
            setNotice={setNotice}
          />
        )}
      </section>

      {managesCoupons ? (
        <SidePanel
          itemId={openCoupon}
          noun="coupon"
          storageKey="veolms-coupon-panel-width"
          onTablet="beside"
          onClose={() => showCoupon(null)}
          onReopen={showCoupon}
          step={
            openCoupon === "create"
              ? undefined
              : {
                  hasPrev: openIndex > 0,
                  hasNext: openIndex >= 0 && openIndex < coupons.length - 1,
                  onPrev: () => stepTo(openIndex - 1),
                  onNext: () => stepTo(openIndex + 1),
                }
          }
        >
          {openCoupon ? (
            <CouponForm
              key={openCoupon}
              couponId={openCoupon}
              setNotice={setNotice}
              openingRef={openingRef}
              listSearch={searchQuery}
            />
          ) : null}
        </SidePanel>
      ) : null}
    </main>
  );
}
