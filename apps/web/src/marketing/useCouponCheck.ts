import { useCouponsList } from "../services/coupons";

/**
 * Says what is wrong with a code in a message: no coupon has it, or the
 * coupon is off or over. Null while it is fine or not known yet.
 */
export function useCouponCheck(): (code: string) => string | null {
  const list = useCouponsList({ limit: 100 });
  return (code) => {
    if (!code || !list.data) return null;
    const coupon = list.data.pages
      .flatMap((page) => page.items)
      .find((item) => item.code === code.toUpperCase());
    if (!coupon) {
      return list.hasNextPage ? null : `No coupon has the code ${code}.`;
    }
    if (!coupon.isActive) return `The coupon ${code} is switched off.`;
    if (new Date(coupon.expiresAt).getTime() <= Date.now()) {
      return `The coupon ${code} has ended.`;
    }
    return null;
  };
}
