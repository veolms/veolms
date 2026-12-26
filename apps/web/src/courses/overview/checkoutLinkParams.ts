import { readPastedCouponCode } from "../pastedCouponCode.ts";

/**
 * What a link asks of the course page: open ready to buy (`checkout=1`, as
 * checkout reminders do) and apply a coupon code (`coupon`, with or without
 * it). A code that cannot be one is ignored.
 */
export function readCheckoutLinkParams(search: string): {
  checkout: boolean;
  coupon: string | null;
} {
  const params = new URLSearchParams(search);
  return {
    checkout: params.get("checkout") === "1",
    coupon: readPastedCouponCode(params.get("coupon")),
  };
}
