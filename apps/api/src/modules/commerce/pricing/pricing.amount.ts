import { MAX_VOLUNTARY_AMOUNT, MIN_VOLUNTARY_AMOUNT } from "@veolms/contracts";
import { CommerceErrors } from "../shared/commerce.errors.ts";

export interface CourseCharge {
  /** Amount the student will be charged for the item, before coupon. */
  unitPrice: number;
  /** Catalog portion eligible for coupons. Excludes any voluntary tip. */
  couponBase: number;
}

/**
 * Resolves what to charge for a course and how much of that charge coupons
 * may discount. Voluntary `customAmount` may raise the charge above catalog
 * price; it must never lower a paid course, and it is never coupon-eligible.
 */
export function resolveCourseCharge(input: {
  isPaidCourse: boolean;
  catalogPrice: number;
  customAmount?: number | null;
  currency: string;
}): CourseCharge {
  const { isPaidCourse, catalogPrice, customAmount, currency } = input;
  const catalog = isPaidCourse ? Math.max(0, catalogPrice) : 0;

  if (customAmount === undefined || customAmount === null) {
    return { unitPrice: catalog, couponBase: catalog };
  }

  if (!Number.isInteger(customAmount)) {
    throw CommerceErrors.PRICE_CALCULATION_FAILED(
      "Custom amount must be a whole integer.",
    );
  }

  if (isPaidCourse) {
    if (customAmount < catalog) {
      throw CommerceErrors.PRICE_CALCULATION_FAILED(
        `Custom amount cannot be less than the course price (${catalog} ${currency}).`,
      );
    }
    if (customAmount > MAX_VOLUNTARY_AMOUNT) {
      throw CommerceErrors.PRICE_CALCULATION_FAILED(
        `Custom amount cannot exceed ${MAX_VOLUNTARY_AMOUNT} ${currency}.`,
      );
    }
    return { unitPrice: customAmount, couponBase: catalog };
  }

  if (
    customAmount < MIN_VOLUNTARY_AMOUNT ||
    customAmount > MAX_VOLUNTARY_AMOUNT
  ) {
    throw CommerceErrors.PRICE_CALCULATION_FAILED(
      `Voluntary amount must be an integer between ${MIN_VOLUNTARY_AMOUNT} and ${MAX_VOLUNTARY_AMOUNT} ${currency}.`,
    );
  }

  return { unitPrice: customAmount, couponBase: 0 };
}

/**
 * What a buyer outside India is charged for a paid course that has a price
 * for buyers there, in that price's minor units, when they may also have
 * sent a voluntary amount.
 *
 * `customAmount` is always in the course's own currency (rupees), whole
 * units, as it is for a buyer in India: it is checked by the same rules
 * (resolveCourseCharge: never under the rupee price, never over the most a
 * voluntary amount may be). What it adds over the rupee price is the
 * voluntary part; it is converted at the course's own rate (its price for
 * buyers abroad against its rupee price, as upgrade credit is) and added to
 * the international price. The international price is what the buyer pays
 * at the least, and the only part coupons may discount.
 */
export function internationalChargeWithExtra(input: {
  international: { currency: string; salePriceMinor: number };
  /** The rupee price, in whole units. */
  catalogPrice: number;
  customAmount?: number | null;
  domesticCurrency: string;
}): CourseCharge {
  const { international, catalogPrice, customAmount, domesticCurrency } = input;
  const base = international.salePriceMinor;
  if (customAmount === undefined || customAmount === null) {
    return { unitPrice: base, couponBase: base };
  }
  if (catalogPrice <= 0) {
    throw CommerceErrors.PRICE_CALCULATION_FAILED(
      "A voluntary amount cannot be added to this course.",
    );
  }
  const domestic = resolveCourseCharge({
    isPaidCourse: true,
    catalogPrice,
    customAmount,
    currency: domesticCurrency,
  });
  const extraDomestic = domestic.unitPrice - catalogPrice;
  const extra = Math.round((extraDomestic * base) / catalogPrice);
  return { unitPrice: base + extra, couponBase: base };
}

/**
 * Coupon discounts apply only to `eligibleCatalogSubtotal` (catalog prices of
 * coupon-eligible items). Tips are added after the discount.
 */
export function computeCouponDiscount(input: {
  discountType: "percentage" | "fixed";
  discountValue: number;
  maxDiscountAmount?: number | null;
  eligibleCatalogSubtotal: number;
}): number {
  const {
    discountType,
    discountValue,
    maxDiscountAmount,
    eligibleCatalogSubtotal,
  } = input;

  if (eligibleCatalogSubtotal <= 0) {
    return 0;
  }

  let totalDiscount: number;
  if (discountType === "percentage") {
    const calculated = Math.floor(
      (eligibleCatalogSubtotal * discountValue) / 100,
    );
    totalDiscount = maxDiscountAmount
      ? Math.min(calculated, maxDiscountAmount)
      : calculated;
  } else {
    totalDiscount = Math.min(discountValue, eligibleCatalogSubtotal);
  }

  return Math.min(totalDiscount, eligibleCatalogSubtotal);
}

/**
 * Raises a total that discounts brought under the smallest card payment back
 * up to it, taking the difference off the items' discounts (the last item's
 * first). A total of nothing stays free, and a price under the minimum
 * before any discount is left as it is. Returns how much was put back.
 */
export function raiseToMinimumCharge(input: {
  totalAmount: number;
  discountAmount: number;
  minimum: number;
  items: Array<{ discountAmount: number; finalAmount: number }>;
}): number {
  const { totalAmount, discountAmount, minimum, items } = input;
  if (totalAmount <= 0 || totalAmount >= minimum) return 0;

  const wanted = Math.min(minimum - totalAmount, discountAmount);
  let left = wanted;
  for (let i = items.length - 1; i >= 0 && left > 0; i--) {
    const item = items[i]!;
    const back = Math.min(left, item.discountAmount);
    item.discountAmount -= back;
    item.finalAmount += back;
    left -= back;
  }
  return wanted - left;
}
