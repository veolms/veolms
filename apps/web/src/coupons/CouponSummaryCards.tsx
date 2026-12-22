import { TagIcon as Tag } from "@phosphor-icons/react/Tag";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";
import { CurrencyInrIcon as CurrencyInr } from "@phosphor-icons/react/CurrencyInr";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import type { ReactNode } from "react";
import {
  analyticsCardClasses,
  KPI_TONE_CLASSES,
  type KpiTone,
} from "@veolms/analytics-ui";

import { formatPaiseAsRupees } from "./couponHelpers";

export interface CouponSummaryMetrics {
  totalCoupons: number;
  totalRedemptions: number;
  /** Admins only: the API leaves it out for every other team member. */
  totalDiscountGiven?: number;
  activeCoupons: number;
  expiredCoupons: number;
  draftCoupons: number;
  scheduledCoupons?: number;
}

export interface CouponSummaryCardsProps {
  metrics: CouponSummaryMetrics;
}

/**
 * One figure, drawn as the analytics page's KPI tiles are (the design
 * system's card surface, a tone-coloured icon chip, a neutral number), so
 * Coupons reads like the rest of the admin area.
 */
function CouponStat({
  icon,
  label,
  value,
  detail,
  tone,
  wide = false,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  detail?: string;
  tone: KpiTone;
  /** Fills the row on phones (the last of an odd number of tiles). */
  wide?: boolean;
}) {
  return (
    <div
      data-fixed-radius
      className={`${analyticsCardClasses} flex flex-col p-2.5 text-left sm:p-5 ${wide ? "col-span-2 lg:col-span-1" : ""}`}
    >
      <span className="flex items-start justify-between gap-1.5 sm:gap-2">
        <span className="text-[0.7rem] font-semibold leading-snug tracking-wide text-(--muted) sm:text-xs">
          {label}
        </span>
        <span
          className={`flex size-6 shrink-0 items-center justify-center rounded-lg sm:size-7 ${KPI_TONE_CLASSES[tone]}`}
        >
          {icon}
        </span>
      </span>
      <span className="mt-1.5 block text-xl font-bold tracking-tight text-(--text) tabular-nums sm:mt-2.5 sm:text-[1.75rem]">
        {value}
      </span>
      {detail ? (
        <span className="mt-0.5 block truncate text-[0.68rem] text-(--muted) sm:mt-1 sm:text-xs">
          {detail}
        </span>
      ) : null}
    </div>
  );
}

export function CouponSummaryCards({ metrics }: CouponSummaryCardsProps) {
  const activeShare =
    metrics.totalCoupons > 0
      ? `${Math.round((metrics.activeCoupons / metrics.totalCoupons) * 100)}% of library`
      : "No coupons yet";
  const showsDiscount = metrics.totalDiscountGiven !== undefined;

  return (
    <div
      className={`grid grid-cols-2 gap-2.5 sm:gap-3 ${
        showsDiscount ? "xl:grid-cols-4" : "lg:grid-cols-3"
      }`}
    >
      <CouponStat
        icon={<Tag size={16} weight="bold" />}
        label="Total coupons"
        value={metrics.totalCoupons.toLocaleString("en-IN")}
        detail={`${metrics.draftCoupons} inactive · ${metrics.scheduledCoupons ?? 0} scheduled`}
        tone="accent"
      />
      <CouponStat
        icon={<CheckCircle size={16} weight="bold" />}
        label="Active now"
        value={metrics.activeCoupons.toLocaleString("en-IN")}
        detail={activeShare}
        tone="emerald"
      />
      <CouponStat
        icon={<Users size={16} weight="bold" />}
        label="Redemptions"
        value={metrics.totalRedemptions.toLocaleString("en-IN")}
        detail="Completed checkouts"
        tone="blue"
        wide={!showsDiscount}
      />
      {showsDiscount ? (
        <CouponStat
          icon={<CurrencyInr size={16} weight="bold" />}
          label="Discount given"
          value={formatPaiseAsRupees(metrics.totalDiscountGiven ?? 0)}
          detail="Across redeemed orders"
          tone="amber"
        />
      ) : null}
    </div>
  );
}
