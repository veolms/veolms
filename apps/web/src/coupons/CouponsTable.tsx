import type { ReactNode } from "react";
import type { CouponListItem, CouponStatus } from "@veolms/contracts";
import { TagIcon as Tag } from "@phosphor-icons/react/Tag";

import { Button } from "../components/Button";
import { InfiniteListEnd } from "../components/InfiniteListEnd";
import {
  openRowLineClasses,
  PanelRowArrow,
  PanelRowButton,
} from "../components/PanelRowButton";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { CouponCopyButton } from "./CouponCopyButton";
import { CouponStatusIcon } from "./CouponStatusIcon";
import { CouponsTableLoadingRows } from "./CouponsTableLoadingRows";
import { CouponTicketStub } from "./CouponTicket";
import {
  couponStatusLabel,
  formatCouponDiscount,
  formatCouponDate,
  getCouponStatus,
} from "./couponHelpers";

/** The one date that matters now, for a phone. */
function nextDate(coupon: CouponListItem, status: CouponStatus) {
  if (status === "scheduled")
    return `starts ${formatCouponDate(coupon.startsAt)}`;
  const over = new Date(coupon.expiresAt).getTime() < Date.now();
  return `${over ? "ended" : "ends"} ${formatCouponDate(coupon.expiresAt)}`;
}

function CouponStatusWord({ status }: { status: CouponStatus }) {
  return (
    <span className="flex items-center gap-2 text-sm/5.5 font-medium text-(--text) group-data-compact/coupons:text-[0.8125rem]/5">
      <CouponStatusIcon status={status} />
      {couponStatusLabel(status)}
    </span>
  );
}

function EmptyList({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="grid place-items-center px-6 py-12 text-center">
      <span className="flex size-11 items-center justify-center rounded-xl bg-(--accent)/10 text-(--accent-ink,var(--accent))">
        <Tag size={22} weight="bold" />
      </span>
      <h2 className="mt-3 text-sm font-semibold">{title}</h2>
      <p className="mt-1 max-w-sm text-xs leading-5 text-(--muted)">
        {children}
      </p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export interface CouponsTableProps {
  coupons: CouponListItem[];
  /** The one open in the side panel. */
  openCouponId?: string | null;
  isLoading: boolean;
  /** Coupons there are, but none that match. */
  isFiltered: boolean;
  onClearFilters: () => void;
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  isFetchNextPageError?: boolean;
  fetchNextPage: () => unknown;
  /**
   * These three are left out for someone who may read coupons but not
   * change them. A press on a coupon opens it with this one.
   */
  onEditCoupon?: (coupon: CouponListItem) => void;
  onToggleStatus?: (coupon: CouponListItem) => void;
  /** The coupons whose switch is being saved. */
  savingIds?: ReadonlyMap<string, boolean>;
  onCreateNew?: () => void;
  setNotice?: (message: string) => void;
}

export function CouponsTable({
  coupons,
  openCouponId = null,
  isLoading,
  isFiltered,
  onClearFilters,
  hasNextPage,
  isFetchingNextPage,
  isFetchNextPageError,
  fetchNextPage,
  onEditCoupon,
  onToggleStatus,
  savingIds,
  onCreateNew,
  setNotice,
}: CouponsTableProps) {
  if (isLoading) return <CouponsTableLoadingRows />;

  if (coupons.length === 0) {
    return isFiltered ? (
      <EmptyList
        title="No coupons found"
        action={<Button onClick={onClearFilters}>Clear filters</Button>}
      >
        Nothing matches your search or filters.
      </EmptyList>
    ) : (
      <EmptyList
        title="No coupons yet"
        action={
          onCreateNew ? (
            <Button onClick={onCreateNew}>Create coupon</Button>
          ) : null
        }
      >
        {onCreateNew
          ? "Create your first coupon to give learners a discount."
          : "Coupons show here once someone creates one."}
      </EmptyList>
    );
  }

  return (
    <>
      <ul className="m-0 list-none divide-y divide-[color-mix(in_srgb,var(--text)_8%,transparent)] p-0">
        {coupons.map((coupon) => {
          const status = getCouponStatus(coupon);
          const open = coupon.id === openCouponId;
          const discount = formatCouponDiscount(coupon);
          return (
            <li
              key={coupon.id}
              data-open={open ? "" : undefined}
              // `item-look` marks a list row for SidePanel and the menus.
              className={`item-look relative flex items-center gap-4.5 px-5.5 py-3.5 transition-colors hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] data-open:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] @max-[750px]/coupons:gap-3.5 @max-[750px]/coupons:px-4.5 group-data-compact/coupons:gap-3 group-data-compact/coupons:px-3.5 @max-[370px]/coupons:gap-2.5! @max-[370px]/coupons:p-3! @max-[310px]/coupons:gap-1.75! @max-[310px]/coupons:px-2.25! ${openRowLineClasses}`}
            >
              <CouponTicketStub
                discountType={
                  coupon.upToPercent ? "percentage" : coupon.discountType
                }
                discountValue={coupon.upToPercent ?? coupon.discountValue}
                status={status}
              />
              <div className="min-w-0 flex-1">
                <p className="m-0 truncate text-base/6.25 font-semibold text-(--text) @max-[310px]/coupons:text-[0.8125rem]/5">
                  {onEditCoupon ? (
                    <PanelRowButton
                      open={open}
                      onOpen={() => onEditCoupon(coupon)}
                    >
                      {coupon.code}
                    </PanelRowButton>
                  ) : (
                    coupon.code
                  )}
                </p>
                <p className="m-0 truncate text-sm/5.5 text-(--muted) in-data-open:text-[color-mix(in_srgb,var(--muted)_55%,var(--text))] group-data-compact/coupons:hidden @max-[750px]/coupons:text-[0.8125rem]">
                  {discount} · {formatCouponDate(coupon.startsAt, true)} –{" "}
                  {formatCouponDate(coupon.expiresAt, true)}
                </p>
                <p className="m-0 truncate text-[0.8125rem]/5 text-(--muted) in-data-open:text-[color-mix(in_srgb,var(--muted)_55%,var(--text))] group-data-wide/coupons:hidden @max-[370px]/coupons:text-[0.71875rem]/5 @max-[310px]/coupons:text-[0.6875rem]/5">
                  {/* The ticket says it too, so where the row is short it goes. */}
                  <span className="@max-[335px]/coupons:hidden">
                    {discount} ·{" "}
                  </span>
                  {nextDate(coupon, status)}
                </p>
                <div className="mt-1 group-data-wide/coupons:hidden">
                  <CouponStatusWord status={status} />
                </div>
              </div>
              <div className="w-28 shrink-0 group-data-compact/coupons:hidden">
                <CouponStatusWord status={status} />
              </div>
              <div className="relative flex shrink-0 items-center justify-end gap-1 group-data-wide/coupons:gap-4.5">
                <CouponCopyButton code={coupon.code} setNotice={setNotice} />
                {onToggleStatus ? (
                  <ToggleSwitch
                    size="small"
                    checked={coupon.isActive}
                    onChange={() => onToggleStatus(coupon)}
                    label={`${coupon.code} active`}
                    busy={savingIds?.has(coupon.id)}
                  />
                ) : null}
              </div>
              {onEditCoupon ? (
                <span className="shrink-0 group-data-compact/coupons:hidden @max-[700px]/coupons:hidden">
                  <PanelRowArrow />
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
      <InfiniteListEnd
        hasNextPage={hasNextPage}
        isFetchingNextPage={isFetchingNextPage}
        isFetchNextPageError={isFetchNextPageError}
        fetchNextPage={fetchNextPage}
        label="coupons"
      />
    </>
  );
}
