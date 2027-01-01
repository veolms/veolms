import type { Coupon, CouponSort, CouponStatus } from "@veolms/contracts";
import { formatMoney } from "@veolms/contracts/commerce/money";

import { elevatedCardClasses } from "../components/ElevatedCard";
export const surfaceClass = `${elevatedCardClasses} overflow-hidden text-(--text)`;

/**
 * The theme's grey, a little nearer to the text: for grey words on a lighter
 * ground than the page's (a ticket, a field), where some themes' own is faint.
 */
export const clearGreyClass =
  "text-[color-mix(in_srgb,var(--muted)_55%,var(--text))]";

export { lightInputClass as inputClass } from "../components/formStyles";

/** The server filters and counts by the same rule (`hasCouponStatus`). */
export function getCouponStatus(
  coupon: Pick<Coupon, "isActive" | "startsAt" | "expiresAt">,
  referenceTime: number = Date.now(),
): CouponStatus {
  if (!coupon.isActive) {
    return "draft";
  }
  const now = referenceTime;
  const startsAt = new Date(coupon.startsAt).getTime();
  const expiresAt = new Date(coupon.expiresAt).getTime();

  if (startsAt > now) {
    return "scheduled";
  }
  if (expiresAt < now) {
    return "expired";
  }
  return "active";
}

/** "Inactive" is what the server calls a draft: switched off. */
export const couponStatusOptions = [
  ["active", "Active"],
  ["scheduled", "Scheduled"],
  ["expired", "Expired"],
  ["draft", "Inactive"],
] as const satisfies readonly (readonly [CouponStatus, string])[];

export const couponTypeOptions = [
  ["percentage", "Percentage"],
  ["fixed", "Fixed amount"],
] as const satisfies readonly (readonly [Coupon["discountType"], string])[];

/** Each order and what it is called turned round. */
export const couponSortOptions = [
  ["newest", "Newest", "Oldest"],
  ["oldest", "Oldest", "Newest"],
  ["discount_high", "Highest discount", "Lowest discount"],
  ["expiring_soon", "Expiring soon", "Expiring last"],
] as const satisfies readonly (readonly [CouponSort, string, string])[];

export function couponStatusLabel(status: CouponStatus) {
  return couponStatusOptions.find(([id]) => id === status)![1];
}

/**
 * A coupon's configured amounts (fixed discount, minimum order, maximum
 * discount) are list values in major units, like course prices.
 */
export function formatRupees(amount: number) {
  return formatMoney(amount, { unit: "major" });
}

/** "25%" or "₹750". */
export function formatCouponAmount(coupon: {
  discountType: Coupon["discountType"];
  discountValue: number;
}) {
  return coupon.discountType === "percentage"
    ? `${coupon.discountValue}%`
    : formatRupees(coupon.discountValue);
}

/** "25% off", "₹750 off", or "Up to 55% off" when courses' rates differ. */
export function formatCouponDiscount(
  coupon: Parameters<typeof formatCouponAmount>[0] & {
    upToPercent?: number | null;
  },
) {
  if (coupon.upToPercent) return `Up to ${coupon.upToPercent}% off`;
  return `${formatCouponAmount(coupon)} off`;
}

/** Whole days on the calendar from today to `value`: 0 is later today. */
export function couponCalendarDaysLeft(value: string | Date) {
  const midnight = (date: Date) =>
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round(
    (midnight(new Date(value)) - midnight(new Date())) / 86_400_000,
  );
}

/** "20 Dec 2026, 05:30 am", or the day alone. */
export function formatCouponDate(value: string | Date, includeTime = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-IN", {
    month: "short",
    day: "numeric",
    year: "numeric",
    ...(includeTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  }).format(date);
}

export function toCouponMoneyPayload(input: {
  discountType: Coupon["discountType"];
  discountValue: number;
  minOrderAmountRupees?: number;
  maxDiscountAmountRupees?: number | null;
}) {
  const minOrderAmount = Math.max(0, input.minOrderAmountRupees ?? 0);
  const maxDiscountAmount =
    input.maxDiscountAmountRupees != null && input.maxDiscountAmountRupees > 0
      ? input.maxDiscountAmountRupees
      : undefined;

  return {
    discountValue: Math.round(input.discountValue),
    minOrderAmount,
    maxDiscountAmount,
  };
}

export function couponMoneyToForm(coupon: Coupon) {
  return {
    discountValue: coupon.discountValue,
    minOrderAmountRupees: coupon.minOrderAmount ?? 0,
    maxDiscountAmountRupees: coupon.maxDiscountAmount ?? "",
  };
}

export function padTimePart(value: number) {
  return String(value).padStart(2, "0");
}

export function toLocalDateTimeValue(
  date: Date = new Date(),
  time: "start" | "end" | "now" = "now",
) {
  let hour = date.getHours();
  let minute = date.getMinutes();
  if (time === "start") {
    hour = 0;
    minute = 0;
  } else if (time === "end") {
    hour = 23;
    minute = 59;
  }
  return `${date.getFullYear()}-${padTimePart(date.getMonth() + 1)}-${padTimePart(date.getDate())}T${padTimePart(hour)}:${padTimePart(minute)}`;
}

export function isoToLocalDateTimeValue(
  value: string | Date | null | undefined,
) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${padTimePart(date.getMonth() + 1)}-${padTimePart(date.getDate())}T${padTimePart(date.getHours())}:${padTimePart(date.getMinutes())}`;
}

export function parseLocalDateTime(
  value: string | Date | null | undefined,
): Date | null {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  const str = String(value).trim();
  if (str.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(str)) {
    const d = new Date(str);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const [datePart, timePart] = str.split("T");
  if (!datePart) return null;
  const [yearStr, monthStr, dayStr] = datePart.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (Number.isNaN(year) || Number.isNaN(month) || Number.isNaN(day)) {
    const d = new Date(str);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  let hour = 0;
  let minute = 0;
  if (timePart) {
    const [hourStr, minStr] = timePart.split(":");
    const h = Number(hourStr);
    const m = Number(minStr);
    if (!Number.isNaN(h)) hour = h;
    if (!Number.isNaN(m)) minute = m;
  }

  const result = new Date(year, month - 1, day, hour, minute, 0, 0);
  return Number.isNaN(result.getTime()) ? null : result;
}

export function sanitizeNumberInput(
  value: string | number,
  options?: { max?: number; min?: number },
): number | "" {
  if (value === "" || value === null || value === undefined) return "";
  // A decimal is kept as typed, also over the most allowed, and saving asks
  // for a whole number: without its point 12.5 would become 125.
  let num = Math.abs(Number(value));
  if (Number.isNaN(num)) return "";
  if (
    options?.max !== undefined &&
    num > options.max &&
    Number.isInteger(num)
  ) {
    num = options.max;
  }
  if (options?.min !== undefined && num < options.min) {
    num = options.min;
  }
  return num;
}
