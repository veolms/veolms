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
      className={`${surfaceClass} grid h-17.5 grid-cols-[auto_minmax(0,1fr)] content-center items-center gap-x-1.5 gap-y-1 px-3 @max-[40rem]/coupons:rounded-none! @max-[40rem]/coupons:shadow-none! @min-[40rem]/coupons:h-18 @min-[40rem]/coupons:gap-x-2.75 @min-[40rem]/coupons:gap-y-0.5 @min-[60rem]/coupons:gap-x-3.5 @min-[60rem]/coupons:px-4.5`}
    >
      <span
        aria-hidden="true"
        className="grid place-items-center text-sm @min-[40rem]/coupons:row-span-2 @min-[40rem]/coupons:size-9 @min-[40rem]/coupons:rounded-full @min-[40rem]/coupons:bg-[color-mix(in_srgb,var(--text)_9%,transparent)] @min-[40rem]/coupons:text-xl"
      >
        {icon}
      </span>
      <dt className="truncate text-xs leading-4 font-medium text-(--muted)">
        {label}
      </dt>
      <dd className="m-0 text-[1.375rem] leading-[1.15] font-bold tracking-[-0.03em] text-(--text) tabular-nums @max-[40rem]/coupons:col-span-2">
        {value === undefined ? "–" : value.toLocaleString("en-IN")}
      </dd>
    </div>
  );
}

/** The whole library's figures, whatever is searched or filtered. */
export function CouponSummaryCards({ summary }: { summary?: CouponSummary }) {
  return (
    <dl className="m-0 grid grid-cols-2 gap-px overflow-hidden rounded-2xl bg-[color-mix(in_srgb,var(--text)_10%,transparent)] @min-[40rem]/coupons:grid-cols-4 @min-[40rem]/coupons:gap-3 @min-[40rem]/coupons:overflow-visible @min-[40rem]/coupons:bg-transparent">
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
