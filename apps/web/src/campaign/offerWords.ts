import type { LinkOffer } from "@veolms/contracts";

import { formatPriceWithCurrency } from "../courses/overview/coursePriceFormat";

export type OfferCoupon = NonNullable<LinkOffer["coupon"]>;

/** "Up to 55% off", "40% off", "₹500 off". */
export function offerSaving(
  coupon: Pick<OfferCoupon, "discountType" | "discountValue" | "upToPercent">,
): string {
  if (coupon.upToPercent) return `Up to ${coupon.upToPercent}% off`;
  // No single amount would be true for every course.
  if (coupon.discountType === null || coupon.discountValue === null) {
    return "Your coupon";
  }
  return coupon.discountType === "percentage"
    ? `${coupon.discountValue}% off`
    : `${formatPriceWithCurrency(coupon.discountValue)} off`;
}
