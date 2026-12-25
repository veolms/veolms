import type { Coupon } from "@veolms/contracts";
import { formatMoney } from "@veolms/contracts/commerce/money";

import { elevatedCardClasses } from "../components/ElevatedCard";
export type CouponStatus = "active" | "scheduled" | "expired" | "draft";
export type CouponTabFilter = "all" | CouponStatus;
export type CouponSortOption =
  "newest" | "oldest" | "discount_high" | "expiring_soon";

export const surfaceClass = `${elevatedCardClasses} overflow-hidden text-(--text)`;

export { inputClass } from "../components/formStyles";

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

export function couponStatusLabel(status: CouponStatus) {
  if (status === "active") return "Active";
  if (status === "scheduled") return "Scheduled";
  if (status === "expired") return "Expired";
  return "Inactive";
}

export function couponStatusClass(status: CouponStatus) {
  if (status === "active") {
    return "bg-emerald-500/12 text-emerald-500 border border-emerald-500/20";
  }
  if (status === "scheduled") {
    return "bg-(--accent)/12 text-(--accent) border border-(--accent)/20";
  }
  if (status === "expired") {
    return "bg-rose-500/12 text-rose-500 border border-rose-500/20";
  }
  return "bg-(--canvas) text-(--muted) border border-[color-mix(in_srgb,var(--text)_12%,transparent)]";
}

/**
 * A coupon's configured amounts (fixed discount, minimum order, maximum
 * discount) are list values in major units, like course prices.
 */
export function formatRupees(amount: number) {
  return formatMoney(amount, { unit: "major" });
}

/** Discounts actually given are transacted money: minor units. */
export function formatPaiseAsRupees(paise: number) {
  return formatMoney(paise);
}

/** "25% off", "₹750 off", or "Up to 55% off" when courses' rates differ. */
export function formatCouponDiscount(coupon: {
  discountType: Coupon["discountType"];
  discountValue: number;
  upToPercent?: number | null;
}) {
  if (coupon.upToPercent) return `Up to ${coupon.upToPercent}% off`;
  if (coupon.discountType === "percentage") {
    return `${coupon.discountValue}% off`;
  }
  return `${formatRupees(coupon.discountValue)} off`;
}

/** Whole days on the calendar from today to `value`: 0 is later today. */
export function couponCalendarDaysLeft(value: string | Date) {
  const midnight = (date: Date) =>
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return Math.round(
    (midnight(new Date(value)) - midnight(new Date())) / 86_400_000,
  );
}

export function formatCouponDate(value: string | Date, includeTime = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, {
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

const PACKED_COUPON_COPY_V1_PREFIX = "__v1__:";

export function packCouponCopy(
  title: string,
  description: string,
): string | undefined {
  const nextTitle = title.trim();
  const nextDescription = description.trim();
  if (!nextTitle && !nextDescription) return undefined;
  return `${PACKED_COUPON_COPY_V1_PREFIX}${JSON.stringify({ t: nextTitle, d: nextDescription })}`;
}

export function unpackCouponCopy(raw?: string | null): {
  title: string;
  description: string;
} {
  if (!raw?.trim()) return { title: "", description: "" };
  const str = raw.trim();
  if (str.startsWith(PACKED_COUPON_COPY_V1_PREFIX)) {
    try {
      const parsed = JSON.parse(str.slice(PACKED_COUPON_COPY_V1_PREFIX.length));
      return {
        title: typeof parsed?.t === "string" ? parsed.t : "",
        description: typeof parsed?.d === "string" ? parsed.d : "",
      };
    } catch {
      // Fall back to legacy parsing
    }
  }
  const splitAt = str.indexOf(". ");
  if (splitAt === -1) return { title: str, description: "" };
  return {
    title: str.slice(0, splitAt),
    description: str.slice(splitAt + 2),
  };
}

export function couponCampaignTitle(
  coupon: Pick<Coupon, "code" | "description">,
) {
  const { title } = unpackCouponCopy(coupon.description);
  if (title) return title;
  const description = coupon.description?.trim();
  if (!description) {
    return `${coupon.code} offer`;
  }
  return description.split(".")[0] || description;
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
  const str = String(value);
  const digitsOnly = str.replace(/[^0-9]/g, "");
  if (!digitsOnly) return "";
  const stripped = digitsOnly.replace(/^0+(?=\d)/, "");
  let num = parseInt(stripped, 10);
  if (Number.isNaN(num)) return "";
  if (options?.max !== undefined && num > options.max) {
    num = options.max;
  }
  if (options?.min !== undefined && num < options.min) {
    num = options.min;
  }
  return num;
}
