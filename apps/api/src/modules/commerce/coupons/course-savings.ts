import type {
  CouponCoursePrice,
  CoursePricingSummary,
} from "@veolms/contracts";
import { minimumCardPayment } from "@veolms/contracts";

import { resolveCoursePricing } from "../pricing/purchasable.ts";
import {
  allocateCouponDiscount,
  type CouponDiscountTerms,
} from "../pricing/coupon-allocation.ts";
import { raiseToMinimumCharge } from "../pricing/pricing.amount.ts";
import type { listCouponRules } from "./coupon.repository.ts";

interface StoredTerms {
  discount_type: "percentage" | "fixed";
  discount_value: number | string;
  max_discount_amount: number | string | null;
}

export interface SavingsCoupon extends StoredTerms {
  min_order_amount: number | string;
  restricted_course_ids: string[] | null;
  restricted_bundle_ids: string[] | null;
}

type StoredRule = Omit<
  Awaited<ReturnType<typeof listCouponRules>>[number],
  "coupon_id"
>;

export interface PricedCourse {
  id: string;
  pricing: CoursePricingSummary;
}

const termsOf = (row: StoredTerms): CouponDiscountTerms => ({
  discountType: row.discount_type,
  discountValue: Number(row.discount_value),
  maxDiscountAmount:
    row.max_discount_amount === null ? null : Number(row.max_discount_amount),
});

/** The only courses a coupon is for: none when it is for bundles only. */
export function couponCourseIds(
  coupon: Pick<
    SavingsCoupon,
    "restricted_course_ids" | "restricted_bundle_ids"
  >,
): string[] | null {
  if (coupon.restricted_course_ids?.length) return coupon.restricted_course_ids;
  return coupon.restricted_bundle_ids?.length ? [] : null;
}

/** Whether some course or bundle has other terms than the coupon's own. */
export function ratesDiffer(
  coupon: StoredTerms,
  rules: readonly StoredRule[],
): boolean {
  return rules.some(
    (rule) =>
      rule.discount_type !== coupon.discount_type ||
      Number(rule.discount_value) !== Number(coupon.discount_value),
  );
}

/**
 * What each course costs, bought by itself with the coupon: the amounts
 * checkout charges, from the same functions. A course the coupon takes
 * nothing off is left out.
 */
export function couponCoursePrices(
  coupon: SavingsCoupon,
  rules: readonly StoredRule[],
  courses: readonly PricedCourse[],
): CouponCoursePrice[] {
  const only = couponCourseIds(coupon);
  const ruleByCourse = new Map(
    rules
      .filter((rule) => rule.target_type === "course")
      .map((rule) => [rule.target_id, termsOf(rule)]),
  );
  return courses.flatMap(({ id, pricing }) => {
    if (only && !only.includes(id)) return [];
    const { pricingType, catalogPrice } = resolveCoursePricing({
      pricing_type: pricing.pricingType,
      price: pricing.price,
      sale_price: pricing.salePrice,
    });
    if (pricingType !== "paid" || catalogPrice <= 0) return [];
    if (catalogPrice < Number(coupon.min_order_amount)) return [];

    const priceOf = (couponBase: number, minimum: number) => {
      const [discountAmount = 0] = allocateCouponDiscount({
        coupon: termsOf(coupon),
        items: [
          {
            couponBase,
            domesticCouponBase: catalogPrice,
            rule: ruleByCourse.get(id) ?? null,
          },
        ],
      });
      const item = { discountAmount, finalAmount: couponBase - discountAmount };
      raiseToMinimumCharge({
        totalAmount: item.finalAmount,
        discountAmount,
        minimum,
        items: [item],
      });
      return item.finalAmount;
    };

    const price = priceOf(catalogPrice, 0);
    const abroad = pricing.international;
    const priceAbroad = abroad
      ? priceOf(abroad.salePriceMinor, minimumCardPayment(abroad.currency))
      : null;
    // Rounding can leave a saving on one of the two only.
    const saves =
      price < catalogPrice ||
      (abroad && priceAbroad !== null && priceAbroad < abroad.salePriceMinor);
    if (!saves) return [];
    return [
      {
        courseId: id,
        price,
        listedPrice: catalogPrice,
        percentOff: Math.round(((catalogPrice - price) / catalogPrice) * 100),
        internationalPriceMinor: priceAbroad,
        internationalListedPriceMinor: abroad?.salePriceMinor ?? null,
      },
    ];
  });
}

/** The highest percentage off among these courses; null below 1%. */
export function highestPercentOff(
  prices: readonly CouponCoursePrice[],
): number | null {
  return Math.max(0, ...prices.map((price) => price.percentOff)) || null;
}
