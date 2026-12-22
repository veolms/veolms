import { useState } from "react";
import type { CouponListItem } from "@veolms/contracts";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { TagIcon as Tag } from "@phosphor-icons/react/Tag";
import { ToggleLeftIcon as ToggleLeft } from "@phosphor-icons/react/ToggleLeft";
import { ToggleRightIcon as ToggleRight } from "@phosphor-icons/react/ToggleRight";
import { Button } from "../components/Button";
import { PanelRowButton } from "../components/PanelRowButton";
import { InfiniteListEnd } from "../components/InfiniteListEnd";
import { CouponsTableLoadingRows } from "./CouponsTableLoadingRows";
import {
  couponCampaignTitle,
  couponStatusClass,
  couponStatusLabel,
  formatCouponDate,
  formatCouponDiscount,
  getCouponStatus,
} from "./couponHelpers";

export interface CouponsTableProps {
  coupons: CouponListItem[];
  /** The one open in the side panel. */
  openCouponId?: string | null;
  isLoading: boolean;
  hasNextPage?: boolean;
  isFetchingNextPage?: boolean;
  isFetchNextPageError?: boolean;
  fetchNextPage: () => unknown;
  /** Left out for someone who may read coupons but not change them. */
  /** Presses on a coupon open it with this. */
  onEditCoupon?: (coupon: CouponListItem) => void;
  onToggleStatus?: (coupon: CouponListItem) => void;
  onCreateNew?: () => void;
  setNotice?: (message: string) => void;
}

export function CouponsTable({
  coupons,
  openCouponId = null,
  isLoading,
  hasNextPage = false,
  isFetchingNextPage = false,
  isFetchNextPageError,
  fetchNextPage,
  onEditCoupon,
  onToggleStatus,
  onCreateNew,
  setNotice,
}: CouponsTableProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopyCode = async (coupon: CouponListItem) => {
    await navigator.clipboard.writeText(coupon.code);
    setCopiedId(coupon.id);
    setNotice?.(`Copied ${coupon.code}.`);
    window.setTimeout(() => setCopiedId(null), 2000);
  };

  if (isLoading) {
    return <CouponsTableLoadingRows />;
  }

  if (coupons.length === 0) {
    return (
      <div className="grid place-items-center p-6 sm:p-12 text-center">
        <span className="flex size-10 sm:size-11 items-center justify-center rounded-xl bg-(--accent)/10 text-(--accent-ink,var(--accent))">
          <Tag size={22} weight="bold" />
        </span>
        <h3 className="mt-2.5 sm:mt-3 text-sm font-semibold">
          No coupons found
        </h3>
        <p className="mt-1 max-w-sm text-xs leading-5 text-(--muted)">
          Create a coupon to start offering discounts, or adjust the filters to
          see more of your library.
        </p>
        <div className="mt-3.5 sm:mt-4">
          {onCreateNew ? (
            <Button onClick={onCreateNew}>Create coupon</Button>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="divide-y divide-(--border) overflow-hidden rounded-b-[inherit]">
      {coupons.map((coupon) => {
        const status = getCouponStatus(coupon);
        const redemptionCount = coupon.redemptionCount ?? 0;
        const usageLimit = coupon.globalUsageLimit;
        const hasUsageLimit = usageLimit != null && usageLimit > 0;
        const usagePercent = hasUsageLimit
          ? Math.min(100, Math.round((redemptionCount / usageLimit) * 100))
          : 0;

        return (
          <div
            key={coupon.id}
            data-open={coupon.id === openCouponId ? "" : undefined}
            className="item-look relative flex flex-col gap-3 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:px-7 sm:py-4"
          >
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <div className="flex size-9 sm:size-10 shrink-0 items-center justify-center rounded-xl bg-(--accent)/10 text-(--accent-ink,var(--accent))">
                <Tag size={18} weight="bold" />
              </div>
              <div className="min-w-0">
                <p className="truncate font-semibold text-sm sm:text-base">
                  {onEditCoupon ? (
                    <PanelRowButton
                      open={coupon.id === openCouponId}
                      onOpen={() => onEditCoupon(coupon)}
                    >
                      {coupon.code}
                    </PanelRowButton>
                  ) : (
                    coupon.code
                  )}
                </p>
                <p className="mt-0.5 sm:mt-1 truncate text-[0.72rem] sm:text-xs text-(--muted)">
                  {couponCampaignTitle(coupon)} · {formatCouponDiscount(coupon)}{" "}
                  · {formatCouponDate(coupon.startsAt, true)} –{" "}
                  {formatCouponDate(coupon.expiresAt, true)}
                </p>
                {hasUsageLimit ? (
                  <div className="mt-2 flex items-center gap-2.5">
                    <div
                      role="progressbar"
                      aria-valuenow={redemptionCount}
                      aria-valuemin={0}
                      aria-valuemax={usageLimit}
                      aria-label={`Coupon limit usage: ${redemptionCount} of ${usageLimit} uses (${usagePercent}%)`}
                      className="relative h-1.5 w-28 sm:w-36 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                    >
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          usagePercent >= 100 ? "bg-rose-500" : "bg-(--accent)"
                        }`}
                        style={{ width: `${usagePercent}%` }}
                      />
                    </div>
                    <span className="text-[0.7rem] sm:text-[0.75rem] font-medium text-(--muted)">
                      {redemptionCount.toLocaleString("en-IN")} /{" "}
                      {usageLimit.toLocaleString("en-IN")} used ({usagePercent}
                      %)
                    </span>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="relative flex items-center justify-between gap-2 sm:justify-end sm:gap-3 sm:shrink-0">
              <span
                className={`rounded-full px-2.5 py-0.5 sm:py-1 text-[0.65rem] sm:text-[0.68rem] font-bold uppercase tracking-[0.08em] ${couponStatusClass(status)}`}
              >
                {couponStatusLabel(status)}
              </span>
              <button
                type="button"
                onClick={() => handleCopyCode(coupon)}
                title="Copy code"
                className="inline-flex size-8 sm:size-9 items-center justify-center rounded-[8px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--surface)_80%,var(--canvas))] text-(--text) shadow-[var(--card-compact-shadow)] hover:bg-(--hover) cursor-pointer"
              >
                {copiedId === coupon.id ? (
                  <Check size={15} weight="bold" className="text-emerald-500" />
                ) : (
                  <Copy size={15} weight="bold" />
                )}
              </button>
              {onToggleStatus ? (
                <button
                  type="button"
                  onClick={() => onToggleStatus(coupon)}
                  title={coupon.isActive ? "Deactivate" : "Activate"}
                  className="inline-flex size-8 sm:size-9 items-center justify-center rounded-[8px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--surface)_80%,var(--canvas))] text-(--text) shadow-[var(--card-compact-shadow)] hover:bg-(--hover) cursor-pointer"
                >
                  {coupon.isActive ? (
                    <ToggleRight
                      size={16}
                      weight="bold"
                      className="text-emerald-500"
                    />
                  ) : (
                    <ToggleLeft
                      size={16}
                      weight="bold"
                      className="text-(--muted)"
                    />
                  )}
                </button>
              ) : null}
            </div>
          </div>
        );
      })}

      <InfiniteListEnd
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        isFetchNextPageError={isFetchNextPageError}
        fetchNextPage={fetchNextPage}
        label="coupons"
      />
    </div>
  );
}
