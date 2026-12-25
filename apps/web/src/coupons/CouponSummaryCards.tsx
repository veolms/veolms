import type { ReactNode } from "react";
import type { CouponSummary } from "@veolms/contracts";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { HourglassIcon as Hourglass } from "@phosphor-icons/react/Hourglass";
import { TagIcon as Tag } from "@phosphor-icons/react/Tag";
import { UsersIcon as Users } from "@phosphor-icons/react/Users";

import { surfaceClass } from "./couponHelpers";

/**
 * One figure: a card of its own in a wide column, a quarter of one card in
 * a narrow one (a phone), where the icon stands beside the label.
 */
function CouponStat({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: number | undefined;
}) {
  return (
    <div
      data-fixed-radius
      className={`${surfaceClass} grid h-17.5 grid-cols-[auto_minmax(0,1fr)] content-center items-center gap-x-1.5 gap-y-1 px-3 group-data-compact/coupons:rounded-none! group-data-compact/coupons:shadow-none! group-data-wide/coupons:h-18 group-data-wide/coupons:gap-x-2.75 group-data-wide/coupons:gap-y-0.5 @min-[60rem]/coupons:gap-x-3.5 @min-[60rem]/coupons:px-4.5`}
    >
      <span
        aria-hidden="true"
        className="grid place-items-center text-sm group-data-wide/coupons:row-span-2 group-data-wide/coupons:size-9 group-data-wide/coupons:rounded-full group-data-wide/coupons:bg-[color-mix(in_srgb,var(--text)_9%,transparent)] group-data-wide/coupons:text-xl"
      >
        {icon}
      </span>
      <dt className="truncate text-xs leading-4 font-medium text-(--muted)">
        {label}
      </dt>
      <dd className="m-0 text-[1.375rem] leading-[1.15] font-bold tracking-[-0.03em] text-(--text) tabular-nums group-data-compact/coupons:col-span-2">
        {value === undefined ? "–" : value.toLocaleString("en-IN")}
      </dd>
    </div>
  );
}

/** The whole library's figures, whatever is searched or filtered. */
export function CouponSummaryCards({ summary }: { summary?: CouponSummary }) {
  return (
    <dl className="m-0 grid grid-cols-2 gap-px overflow-hidden rounded-2xl bg-[color-mix(in_srgb,var(--text)_10%,transparent)] group-data-wide/coupons:grid-cols-4 group-data-wide/coupons:gap-3 group-data-wide/coupons:overflow-visible group-data-wide/coupons:bg-transparent">
      <CouponStat
        icon={<Tag size="1em" weight="fill" className="text-[#fbbf24]" />}
        label="Total coupons"
        value={summary?.totalCount}
      />
      <CouponStat
        icon={
          <CheckCircle size="1em" weight="fill" className="text-emerald-500" />
        }
        label="Active now"
        value={summary?.activeCount}
      />
      <CouponStat
        icon={<Users size="1em" weight="fill" className="text-blue-400" />}
        label="Redemptions"
        value={summary?.totalRedemptions}
      />
      <CouponStat
        icon={<Hourglass size="1em" className="text-orange-400" />}
        label="Ending soon"
        value={summary?.endingSoonCount}
      />
    </dl>
  );
}
