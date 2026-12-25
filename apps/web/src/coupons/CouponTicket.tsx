import { COUPON_ENDING_SOON_DAYS, type CouponStatus } from "@veolms/contracts";

import { CouponCopyButton } from "./CouponCopyButton";
import {
  clearGreyClass,
  couponCalendarDaysLeft,
  formatCouponAmount,
  formatCouponDate,
} from "./couponHelpers";

interface TicketDiscount {
  discountType: "percentage" | "fixed";
  discountValue: number;
  status: CouponStatus;
}

/** Yellow while a coupon works or will; grey once it is over or off. */
const isLive = (status: CouponStatus) =>
  status === "active" || status === "scheduled";
const liveFace = "bg-[#fbbf24] text-[#1a1405]";
const greyFace =
  "bg-[color-mix(in_srgb,var(--text)_22%,var(--surface))] text-(--text-secondary)";

/** Longer amounts are written smaller, so ₹1,00,000 still fits the stub. */
const smallAmountSize = (length: number) =>
  length <= 3
    ? "text-[1rem]"
    : length === 4
      ? "text-[0.9375rem]"
      : length <= 6
        ? "text-[0.8125rem]"
        : length === 7
          ? "text-[0.6875rem]"
          : "text-[0.5625rem]";
const largeAmountSize = (length: number) =>
  length <= 4
    ? "text-[2.125rem]"
    : length <= 6
      ? "text-[1.6875rem]"
      : length === 7
        ? "text-[1.4375rem]"
        : "text-[1.1875rem]";

/**
 * The ticket at the start of a list row: the amount, a row of small holes
 * and "OFF" along the stub. The holes and the two notches are cut out, so
 * the row's own ground shows through. The row's words say the same.
 */
export function CouponTicketStub({
  discountType,
  discountValue,
  status,
}: TicketDiscount) {
  const amount = formatCouponAmount({ discountType, discountValue });
  const live = isLive(status);
  return (
    <span
      aria-hidden="true"
      className="flex h-10 w-19 shrink-0 overflow-hidden rounded-[10px] bg-[color-mix(in_srgb,var(--text)_13%,transparent)] [mask:radial-gradient(circle_1px_at_54px_50%,transparent_94%,#000)_0_0/100%_5px_repeat-y_intersect,radial-gradient(circle_4px_at_54px_50%,transparent_94%,#000)_0_20px/100%_40px_repeat-y]"
    >
      <span
        className={`grid w-13.5 shrink-0 place-items-center leading-5 font-extrabold tracking-[-0.045em] ${smallAmountSize(amount.length)} ${live ? liveFace : greyFace}`}
      >
        {amount}
      </span>
      <span
        className={`grid flex-1 rotate-180 place-items-center pl-px text-[0.625rem] leading-3 font-extrabold tracking-[0.06em] [writing-mode:vertical-rl] ${live ? "text-[#fbbf24] [:root[data-theme=light]_&]:text-(--text)" : clearGreyClass}`}
      >
        OFF
      </span>
    </span>
  );
}

/** "Ends in 13 days" while it is near, the day itself while it is not. */
function endOf(expiresAt: string, status: CouponStatus) {
  const day = formatCouponDate(expiresAt);
  if (!day) return { text: "No end date yet", soon: false };
  if (new Date(expiresAt).getTime() < Date.now())
    return { text: `Ended ${day}`, soon: false };
  const days = couponCalendarDaysLeft(expiresAt);
  // As the server counts "Ending soon": whole days from this moment.
  const near =
    new Date(expiresAt).getTime() - Date.now() <=
    COUPON_ENDING_SOON_DAYS * 86_400_000;
  if (status !== "active" || !near) return { text: `Ends ${day}`, soon: false };
  if (days === 0) return { text: "Ends today", soon: true };
  return { text: `Ends in ${days} ${days === 1 ? "day" : "days"}`, soon: true };
}

/** The large ticket above the form; it follows what is typed below it. */
export function CouponTicket({
  code,
  worksOn,
  expiresAt,
  setNotice,
  ...discount
}: TicketDiscount & {
  code: string;
  /** "All courses, 2 at their own discount". */
  worksOn: string;
  expiresAt: string;
  setNotice?: (message: string) => void;
}) {
  const amount = formatCouponAmount(discount);
  const end = endOf(expiresAt, discount.status);
  return (
    <div className="flex h-26 overflow-hidden rounded-2xl bg-[color-mix(in_srgb,var(--text)_8%,transparent)] [mask:repeating-linear-gradient(#000_0_4px,transparent_4px_8px)_110px_0/2px_100%_no-repeat_exclude,radial-gradient(circle_8px_at_111px_50%,transparent_94%,#000)_0_52px/100%_104px_repeat-y]">
      <div
        className={`flex w-28 shrink-0 flex-col items-center justify-center ${isLive(discount.status) ? liveFace : greyFace}`}
      >
        <strong
          className={`leading-9 font-extrabold tracking-[-0.05em] ${largeAmountSize(amount.length)}`}
        >
          {amount}
        </strong>
        <span className="text-[0.8125rem] leading-4.5 font-bold">off</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-0.75 pr-3 pl-5 text-[0.78125rem] leading-4.5">
        <div className="flex items-center justify-between gap-2">
          <strong className="truncate text-lg leading-6.25 font-bold tracking-[0.01em] text-(--text)">
            {code || "YOURCODE"}
          </strong>
          {code ? <CouponCopyButton code={code} setNotice={setNotice} /> : null}
        </div>
        <span className="truncate text-(--text-secondary)" title={worksOn}>
          {worksOn}
        </span>
        <span
          className={
            end.soon
              ? "text-orange-400 [:root[data-theme=light]_&]:text-orange-700"
              : clearGreyClass
          }
        >
          {end.text}
        </span>
      </div>
    </div>
  );
}

/** How often a coupon was used, with a bar when it may be used up. */
export function CouponUsage({ used, limit }: { used: number; limit?: number }) {
  const percent = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div className="mt-3.5 flex items-center gap-3 text-[0.78125rem] leading-4.5">
      <span className="shrink-0 font-medium text-(--text)">Used so far</span>
      {limit ? (
        <div
          role="progressbar"
          aria-valuenow={Math.min(used, limit)}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuetext={`${used} of ${limit} uses`}
          aria-label="Used so far"
          className="h-1.5 flex-1 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--text)_12%,transparent)]"
        >
          <div
            className={`h-full rounded-full ${percent >= 100 ? "bg-rose-500" : "bg-(--accent)"}`}
            style={{ width: `${percent}%` }}
          />
        </div>
      ) : null}
      <span className="ml-auto shrink-0 text-(--muted) tabular-nums">
        {used.toLocaleString("en-IN")}
        {limit ? ` / ${limit.toLocaleString("en-IN")} (${percent}%)` : null}
      </span>
    </div>
  );
}
