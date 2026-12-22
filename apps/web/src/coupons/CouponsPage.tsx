import { useNavigate } from "react-router";
import { usePageSearchShortcut } from "../hooks/usePageSearchShortcut";
import type { CouponListItem } from "@veolms/contracts";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TagIcon as Tag } from "@phosphor-icons/react/Tag";
import { Button } from "../components/Button";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { useCurrentUser } from "../services/auth";
import { useAuthStore } from "../store/auth.store";
import { useCapabilities } from "../services/authorization";
import type { NavigateTo } from "../routing/navigation";
import { useUpdateCoupon } from "../services/coupons";
import { getApiError } from "../lib/api-error";
import { CouponSummaryCards } from "./CouponSummaryCards";
import { CouponFiltersBar } from "./CouponFiltersBar";
import { CouponsTable } from "./CouponsTable";
import { CouponsAccessDenied } from "./CouponsAccessDenied";
import { SidePanel } from "../components/SidePanel";
import { withKeepScroll } from "../shell/applicationScroll";
import { CouponForm } from "./CouponForm";
import { useCouponsFilter } from "./useCouponsFilter";
import { surfaceClass } from "./couponHelpers";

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
  const navigate = useNavigate();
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
    isError,
    error,
    refetch,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useCouponsFilter({ enabled: isAuthorized });

  const updateMutation = useUpdateCoupon();

  usePageSearchShortcut("coupons-search-input");

  // Opening adds a step for Back; moving on and closing replace it.
  const showCoupon = (id: string | null) =>
    void navigate(id ? `/coupons/${id}` : "/coupons", {
      replace: openCoupon !== null,
      state: withKeepScroll(null),
    });
  const handleOpenCreate = () => showCoupon("create");
  const openIndex = coupons.findIndex((coupon) => coupon.id === openCoupon);
  const stepTo = (index: number) => {
    const coupon = coupons[index];
    if (coupon) showCoupon(coupon.id);
  };

  const handleToggleStatus = async (coupon: CouponListItem) => {
    try {
      await updateMutation.mutateAsync({
        id: coupon.id,
        payload: { isActive: !coupon.isActive },
      });
      setNotice?.(
        coupon.isActive
          ? `${coupon.code} is now inactive.`
          : `${coupon.code} is now active.`,
      );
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
      data-coupon-surface=""
      className="mx-auto grid w-full max-w-[1800px] gap-6"
      aria-labelledby="coupons-page-title"
    >
      <header className="flex flex-col gap-3.5 border-b border-(--border) pt-2 pb-4.5 sm:gap-5 sm:pt-0 sm:pb-7 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1
            id="coupons-page-title"
            className="text-[clamp(1.8rem,2.4vw,2.15rem)] font-bold leading-tight tracking-[-0.035em] text-(--text)"
          >
            Coupons
          </h1>
          <p className="mt-1.5 max-w-2xl text-[0.88rem] leading-6 text-(--muted)">
            Create discount codes, schedule campaigns, and track redemptions
            from one library.
          </p>
        </div>
        {managesCoupons ? (
          <div className="shrink-0 pt-2 pb-0.5 sm:py-0">
            <Button onClick={handleOpenCreate}>
              <Plus size={16} weight="bold" />
              Create coupon
            </Button>
          </div>
        ) : null}
      </header>

      <CouponSummaryCards
        metrics={summaryMetrics}
        activeTab={activeTab}
        onFilterTab={setActiveTab}
      />

      <section className={surfaceClass} aria-label="Coupon library">
        <div className="flex items-start justify-between gap-3 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] px-3 py-2.5 sm:p-7">
          <div>
            <h2 className="text-base font-bold tracking-tight text-(--text) sm:text-lg">
              Coupon library
            </h2>
            <p className="mt-0.5 text-xs text-(--muted)">
              {managesCoupons
                ? "Search, filter, and open any coupon to edit it."
                : "Search and filter the academy's coupons."}
            </p>
          </div>
          {managesCoupons ? (
            <Button
              className="hidden sm:inline-flex"
              onClick={handleOpenCreate}
            >
              <Plus size={16} weight="bold" />
              New coupon
            </Button>
          ) : null}
        </div>

        <CouponFiltersBar
          activeTab={activeTab}
          onTabChange={setActiveTab}
          counts={counts}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          sortBy={sortBy}
          onSortChange={setSortBy}
          discountTypeFilter={discountTypeFilter}
          onDiscountTypeFilterChange={setDiscountTypeFilter}
        />

        {isError ? (
          <div className="grid place-items-center p-6 sm:p-12 text-center">
            <span className="flex size-10 items-center justify-center rounded-xl bg-rose-500/10 text-rose-500">
              <Tag size={22} weight="bold" />
            </span>
            <h3 className="mt-3 text-sm font-semibold">
              Could not load coupons
            </h3>
            <p className="mt-1 max-w-sm text-xs leading-5 text-(--muted)">
              {error?.message || "Try again in a moment."}
            </p>
            <div className="mt-4">
              <Button onClick={() => refetch()}>Retry</Button>
            </div>
          </div>
        ) : (
          <CouponsTable
            coupons={coupons}
            isLoading={isLoading}
            hasNextPage={hasNextPage}
            isFetchingNextPage={isFetchingNextPage}
            fetchNextPage={fetchNextPage}
            autoLoadMore={
              activeTab === "all" &&
              discountTypeFilter === "all" &&
              !searchQuery.trim()
            }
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
          onClose={() => showCoupon(null)}
          onReopen={showCoupon}
          wideList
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
              onDone={() => showCoupon(null)}
              setNotice={setNotice}
            />
          ) : null}
        </SidePanel>
      ) : null}
    </main>
  );
}
