import type { ReactNode } from "react";
import type { CouponListItem, CouponStatus } from "@veolms/contracts";
import { TagIcon as Tag } from "@phosphor-icons/react/Tag";

import { Button } from "../components/Button";
import { InfiniteListEnd } from "../components/InfiniteListEnd";
import {
  openRowLineClasses,
  PanelRowButton,
} from "../components/PanelRowButton";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { CouponCopyButton } from "./CouponCopyButton";
import { CouponsTableLoadingRows } from "./CouponsTableLoadingRows";
import { CouponTicketStub } from "./CouponTicket";
import {
  couponStatusDotClass,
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
  const muted = status === "expired" || status === "draft";
  return (
    <span
      className={`flex items-center gap-2 text-[0.8125rem] leading-4.5 font-semibold ${muted ? "text-(--muted)" : "text-(--text)"}`}
    >
      <span
        aria-hidden="true"
        className={`size-2 shrink-0 rounded-full ${couponStatusDotClass[status]}`}
      />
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
      <div
        aria-hidden="true"
        className="hidden h-10 items-center gap-3.5 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--text)_3%,transparent)] px-5 text-[0.6875rem] font-bold tracking-[0.05em] text-(--muted) uppercase group-data-wide/coupons:flex"
      >
        <span className="flex-1">Coupon</span>
        <span className="w-26">Status</span>
        <span className="w-23.5 text-right">Action</span>
      </div>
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
              className={`item-look transition-colors hover:bg-[color-mix(in_srgb,var(--text)_9%,transparent)] data-open:bg-[color-mix(in_srgb,var(--text)_9%,transparent)] relative flex items-center gap-2.5 px-3 py-2.75 group-data-wide/coupons:gap-3.5 group-data-wide/coupons:px-5 ${openRowLineClasses}`}
            >
              <CouponTicketStub
                discountType={coupon.discountType}
                discountValue={coupon.discountValue}
                status={status}
              />
              <div className="min-w-0 flex-1">
                <p className="m-0 truncate text-sm leading-5.25 font-semibold text-(--text)">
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
                <p className="m-0 mt-0.5 truncate text-xs leading-4 text-(--muted) group-data-compact/coupons:hidden">
                  {discount} · {formatCouponDate(coupon.startsAt, true)} –{" "}
                  {formatCouponDate(coupon.expiresAt, true)}
                </p>
                <p className="m-0 mt-0.5 truncate text-xs leading-4 text-(--muted) group-data-wide/coupons:hidden">
                  {discount} · {nextDate(coupon, status)}
                </p>
                <div className="mt-1 group-data-wide/coupons:hidden">
                  <CouponStatusWord status={status} />
                </div>
              </div>
              <div className="w-26 shrink-0 group-data-compact/coupons:hidden">
                <CouponStatusWord status={status} />
              </div>
              <div className="relative flex shrink-0 items-center justify-end gap-1 group-data-wide/coupons:w-23.5 group-data-wide/coupons:gap-3.5">
                <CouponCopyButton code={coupon.code} setNotice={setNotice} />
                {onToggleStatus ? (
                  <ToggleSwitch
                    size="small"
                    checked={coupon.isActive}
                    onChange={() => onToggleStatus(coupon)}
                    label={`${coupon.code} active`}
                  />
                ) : null}
              </div>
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
