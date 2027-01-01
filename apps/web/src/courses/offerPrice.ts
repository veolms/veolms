import type {
  CouponCoursePrice,
  CoursePricingSummary,
  LinkOffer,
} from "@veolms/contracts";
import { formatMoney } from "@veolms/contracts/commerce/money";

import type { CoursePricing } from "./catalogue";
import { formatPriceWithCurrency } from "./overview/coursePriceFormat";

type PriceLine = Pick<
  CoursePricing,
  "price" | "originalPrice" | "discount" | "coupon"
>;

/** Each course's price with a link's coupon, by course id. */
export function offerPriceMap(
  offer: LinkOffer | null,
): ReadonlyMap<string, CouponCoursePrice> | null {
  return offer?.coupon
    ? new Map(offer.coupon.coursePrices.map((price) => [price.courseId, price]))
    : null;
}

function couponLine(
  before: number,
  after: number,
  was: string,
  code: string,
  format: (amount: number) => string,
): PriceLine | null {
  if (after >= before) return null;
  const percent = Math.round(((before - after) / before) * 100);
  const saving = format(before - after);
  return {
    price: after === 0 ? "Free" : format(after),
    originalPrice: was,
    discount: percent >= 1 ? `${percent}% off` : `${saving} off`,
    coupon: { code, saving },
  };
}

/**
 * A card's price line with a link's coupon taken off: today's price struck
 * through, what checkout will charge, and the saving between the two. A sale
 * price is the one struck, so the three figures always add up. Each region's
 * line stands for itself, and one whose price has changed since the coupon's
 * was worked out keeps its usual price until the offer is asked for again.
 */
export function withOfferPrice(
  line: CoursePricing | undefined,
  pricing: CoursePricingSummary,
  offer: CouponCoursePrice | undefined,
  code: string | undefined,
): CoursePricing | undefined {
  if (!line || !offer || !code || pricing.pricingType !== "paid") return line;
  const listed = pricing.salePrice ?? pricing.price;
  const domestic =
    listed === offer.listedPrice
      ? couponLine(listed, offer.price, line.price, code, (amount) =>
          formatPriceWithCurrency(amount, pricing.currency),
        )
      : null;
  const abroad = pricing.international;
  const international =
    line.international &&
    abroad &&
    offer.internationalPriceMinor !== null &&
    abroad.salePriceMinor === offer.internationalListedPriceMinor
      ? couponLine(
          abroad.salePriceMinor,
          offer.internationalPriceMinor,
          line.international.price,
          code,
          (amount) => formatMoney(amount, { currency: abroad.currency }),
        )
      : null;
  if (!domestic && !international) return line;
  return {
    ...line,
    ...domestic,
    ...(line.international
      ? { international: international ?? line.international }
      : {}),
  };
}
