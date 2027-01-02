// Pricing State Model & Normalization
import type { UpdateCoursePricingRequest } from "@veolms/contracts";

export type PricingType = "free" | "paid";

export interface PricingFormState {
  pricingType: PricingType;
  sellingPrice: string;
  originalPrice: string;
  currency: string;
  /** Show the discount as a badge on the course's cards. Off by default. */
  showDiscountBadge: boolean;
  /**
   * Had only through another course's link: no price, not sold, not listed.
   * The price fields are kept out of the save while it is on.
   */
  linkedOnly: boolean;
  /** EMI: off (0), in 2 or in 3. */
  emiParts: EmiPartCount;
  /**
   * The price for buyers outside India, in dollars as typed ("43.99").
   * Empty sells the course in rupees everywhere. The original price is
   * optional, as the rupee one is.
   */
  internationalSellingPrice: string;
  internationalOriginalPrice: string;
  /**
   * The international price is worked out by the server from the rupee
   * prices at the day's rate (rounded up to .99), and again when they
   * change. Typing a price turns it off. On for a course not priced yet.
   */
  internationalAuto: boolean;
}

export type PricingState = PricingFormState;

export type EmiPartCount = NonNullable<UpdateCoursePricingRequest["emiParts"]>;

/** The currency of a course's price for buyers outside India. */
export const INTERNATIONAL_PRICE_CURRENCY = "USD";

export const initialPricingState: PricingFormState = {
  pricingType: "paid",
  sellingPrice: "",
  originalPrice: "",
  currency: "INR",
  showDiscountBadge: false,
  linkedOnly: false,
  emiParts: 3,
  internationalSellingPrice: "",
  internationalOriginalPrice: "",
  internationalAuto: true,
};

/**
 * A course has one price. Selling it for zero is what makes it free: there
 * is no separate free/paid choice, so the type always follows the price.
 */
export const derivePricingType = (sellingPrice: string): PricingType =>
  parseFloat(sellingPrice.replace(/,/g, "").trim()) === 0 ? "free" : "paid";

export const normalizePricingState = (
  raw?: Partial<PricingFormState> | null,
): PricingFormState => {
  const sellingPrice = raw?.sellingPrice ? String(raw.sellingPrice).trim() : "";
  return {
    pricingType: derivePricingType(sellingPrice),
    sellingPrice,
    originalPrice: raw?.originalPrice ? String(raw.originalPrice).trim() : "",
    currency: raw?.currency ? String(raw.currency).trim() : "INR",
    showDiscountBadge: raw?.showDiscountBadge === true,
    linkedOnly: raw?.linkedOnly === true,
    emiParts: raw?.emiParts ?? 3,
    internationalSellingPrice: raw?.internationalSellingPrice
      ? String(raw.internationalSellingPrice).trim()
      : "",
    internationalOriginalPrice: raw?.internationalOriginalPrice
      ? String(raw.internationalOriginalPrice).trim()
      : "",
    internationalAuto: raw?.internationalAuto !== false,
  };
};

/** A dollar amount as typed ("43.99", "44"), in cents; null when empty or unreadable. */
export const dollarsToCents = (value: string): number | null => {
  const raw = value.replace(/,/g, "").trim();
  if (!/^\d+(?:\.\d{1,2})?$/u.test(raw)) return null;
  return Math.round(parseFloat(raw) * 100);
};

/** Cents as the field shows them: "44" for whole dollars, "43.99" otherwise. */
export const centsToDollars = (cents: number): string =>
  cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);

/**
 * What may be typed into a dollar field: digits and one point, with two
 * decimals at most.
 */
export const toDollarInput = (value: string): string => {
  const [whole = "", ...rest] = value.replace(/[^\d.]/g, "").split(".");
  return rest.length > 0 ? `${whole}.${rest.join("").slice(0, 2)}` : whole;
};

/**
 * The badge needs a discount to announce: it only counts while the course
 * has an original price above what it sells for (which is zero when free).
 */
export const hasDiscountBadge = (state: PricingFormState): boolean =>
  state.showDiscountBadge && state.originalPrice.trim() !== "";

export const isPricingEqual = (
  a: PricingFormState,
  b: PricingFormState,
): boolean => {
  const normA = normalizePricingState(a);
  const normB = normalizePricingState(b);

  if (normA.currency !== normB.currency) return false;
  if (normA.linkedOnly !== normB.linkedOnly) return false;
  if (normA.emiParts !== normB.emiParts) return false;
  // A linked-only course has no price to compare.
  if (normA.linkedOnly) return true;

  return (
    normA.sellingPrice === normB.sellingPrice &&
    normA.originalPrice === normB.originalPrice &&
    hasDiscountBadge(normA) === hasDiscountBadge(normB) &&
    normA.internationalAuto === normB.internationalAuto &&
    // An automatic price is the server's to work out: what the form shows
    // of it is not an edit.
    (normA.internationalAuto ||
      (dollarsToCents(normA.internationalSellingPrice) ===
        dollarsToCents(normB.internationalSellingPrice) &&
        dollarsToCents(normA.internationalOriginalPrice) ===
          dollarsToCents(normB.internationalOriginalPrice)))
  );
};

export function getCurrencyOptions(): Array<
  readonly [string, string, { searchKeywords?: string }?]
> {
  try {
    const displayNames = new Intl.DisplayNames(["en"], { type: "currency" });
    const codes =
      typeof Intl.supportedValuesOf === "function"
        ? Intl.supportedValuesOf("currency")
        : [
            "USD",
            "EUR",
            "GBP",
            "INR",
            "AUD",
            "CAD",
            "JPY",
            "CNY",
            "SGD",
            "NZD",
            "CHF",
            "AED",
          ];

    const list: Array<{ code: string; name: string; label: string }> = [];
    for (const code of codes) {
      try {
        const name = displayNames.of(code) || code;
        list.push({
          code,
          name,
          label: `${name} (${code})`,
        });
      } catch {
        list.push({
          code,
          name: code,
          label: `${code} (${code})`,
        });
      }
    }

    list.sort((a, b) => a.name.localeCompare(b.name));

    return list.map((item) => [
      item.code,
      item.label,
      { searchKeywords: `${item.code} ${item.name}` },
    ]);
  } catch {
    return [
      ["USD", "US Dollar (USD)", { searchKeywords: "USD US Dollar" }],
      ["EUR", "Euro (EUR)", { searchKeywords: "EUR Euro" }],
      ["GBP", "British Pound (GBP)", { searchKeywords: "GBP British Pound" }],
      ["INR", "Indian Rupee (INR)", { searchKeywords: "INR Indian Rupee" }],
    ];
  }
}

export function getCurrencySymbol(currencyCode: string): string {
  if (!currencyCode) return "₹";
  try {
    const parts = new Intl.NumberFormat("en", {
      style: "currency",
      currency: currencyCode,
      currencyDisplay: "narrowSymbol",
    }).formatToParts(0);
    const symbolPart = parts.find((p) => p.type === "currency");
    return symbolPart ? symbolPart.value : currencyCode;
  } catch {
    const map: Record<string, string> = {
      INR: "₹",
      USD: "$",
      EUR: "€",
      GBP: "£",
      JPY: "¥",
      AUD: "A$",
      CAD: "CA$",
    };
    return map[currencyCode.toUpperCase()] || currencyCode;
  }
}

/** A price field of the form, as `validatePricing` names the one at fault. */
export type PricingField =
  | "sellingPrice"
  | "originalPrice"
  | "internationalSellingPrice"
  | "internationalOriginalPrice";

export function validatePricing(pricing: PricingState): {
  isValid: boolean;
  error: string | null;
  /** The field the error belongs under. */
  field: PricingField | null;
} {
  // A linked-only course has no price.
  if (pricing.linkedOnly) return { isValid: true, error: null, field: null };

  const rawSell = pricing.sellingPrice.replace(/,/g, "").trim();
  const sellNum = parseFloat(rawSell);

  // Zero is a valid price: it makes the course free.
  if (!rawSell || isNaN(sellNum) || sellNum < 0) {
    return {
      isValid: false,
      error: "Please enter a selling price. Enter 0 to make the course free.",
      field: "sellingPrice",
    };
  }

  const rawOrig = pricing.originalPrice.replace(/,/g, "").trim();
  if (rawOrig) {
    const origNum = parseFloat(rawOrig);
    if (isNaN(origNum) || origNum <= 0) {
      return {
        isValid: false,
        error: "Original price must be a valid number greater than 0.",
        field: "originalPrice",
      };
    }
    if (sellNum > origNum) {
      return {
        isValid: false,
        error: "Sale price cannot be greater than original price.",
        field: "sellingPrice",
      };
    }
  }

  const intlSell = pricing.internationalSellingPrice.trim();
  const intlOrig = pricing.internationalOriginalPrice.trim();
  if (!pricing.internationalAuto && (intlSell || intlOrig)) {
    if (sellNum === 0) {
      return {
        isValid: false,
        error:
          "A free course is free everywhere: remove the international price, or give the course a price.",
        field: "internationalSellingPrice",
      };
    }
    const intlSellCents = dollarsToCents(intlSell);
    if (intlSellCents === null || intlSellCents < 100) {
      return {
        isValid: false,
        error:
          "Enter the international selling price in dollars, at least 1.00, or leave both international prices empty.",
        field: "internationalSellingPrice",
      };
    }
    if (intlOrig) {
      const intlOrigCents = dollarsToCents(intlOrig);
      if (intlOrigCents === null) {
        return {
          isValid: false,
          error:
            "International original price must be an amount such as 64.99.",
          field: "internationalOriginalPrice",
        };
      }
      if (intlSellCents > intlOrigCents) {
        return {
          isValid: false,
          error:
            "International selling price cannot be greater than its original price.",
          field: "internationalSellingPrice",
        };
      }
    }
  }

  return { isValid: true, error: null, field: null };
}

/** The price for buyers outside India the form asks for, or null for none. */
function internationalPricingPayload(state: PricingFormState) {
  const salePriceMinor = dollarsToCents(state.internationalSellingPrice);
  if (salePriceMinor === null) return null;
  const originalMinor = dollarsToCents(state.internationalOriginalPrice);
  return {
    currency: INTERNATIONAL_PRICE_CURRENCY,
    priceMinor:
      originalMinor !== null && originalMinor > salePriceMinor
        ? originalMinor
        : salePriceMinor,
    salePriceMinor,
  } as const;
}

/**
 * A course always stores both prices: `salePrice`, what a learner pays, and
 * `price`, the marked price it is struck through from. With no original
 * price in the form the two are the same (no discount); a selling price of
 * zero makes the course free.
 */
export function buildPricingPayload(state: PricingFormState) {
  if (state.linkedOnly) {
    return {
      pricingType: "free" as const,
      price: 0,
      salePrice: 0,
      currency: state.currency || "INR",
      showDiscountBadge: false,
      linkedOnly: true,
      emiParts: state.emiParts,
      internationalAuto: state.internationalAuto,
      international: null,
    };
  }

  const rawSell = state.sellingPrice.replace(/,/g, "").trim();
  const rawOrig = state.originalPrice.replace(/,/g, "").trim();
  const sellNum = Math.round(parseFloat(rawSell));
  const origNum = rawOrig ? Math.round(parseFloat(rawOrig)) : null;

  const salePrice = isNaN(sellNum) ? 0 : sellNum;
  const price = origNum && origNum > salePrice ? origNum : salePrice;

  return {
    pricingType: salePrice === 0 ? ("free" as const) : ("paid" as const),
    price,
    salePrice,
    currency: state.currency || "INR",
    // A badge needs a discount to announce.
    showDiscountBadge: price > salePrice && state.showDiscountBadge,
    linkedOnly: false,
    emiParts: state.emiParts,
    internationalAuto: state.internationalAuto,
    // An automatic price is worked out by the server; a typed one is sent.
    ...(state.internationalAuto
      ? {}
      : {
          international:
            salePrice === 0 ? null : internationalPricingPayload(state),
        }),
  };
}

/**
 * The form for a stored price. The original price is shown only when it is
 * above the selling price: equal ones mean no discount, and older rows that
 * stored the selling price alone are read the same way.
 */
export function pricingFormFromServer(pricing: {
  price: number;
  salePrice?: number | null;
  currency?: string | null;
  showDiscountBadge?: boolean | null;
  linkedOnly?: boolean | null;
  emiParts?: EmiPartCount | null;
  international?: { priceMinor: number; salePriceMinor: number } | null;
  internationalAuto?: boolean | null;
}): PricingFormState {
  // A linked-only course's stored zeros are not a price: the fields start
  // empty, so turning it off asks for one before anything is saved.
  if (pricing.linkedOnly === true) {
    return normalizePricingState({
      currency: pricing.currency || "INR",
      linkedOnly: true,
      emiParts: pricing.emiParts ?? 3,
      internationalAuto: pricing.internationalAuto !== false,
    });
  }
  const salePrice = pricing.salePrice ?? pricing.price;
  return normalizePricingState({
    sellingPrice: String(salePrice),
    originalPrice: pricing.price > salePrice ? String(pricing.price) : "",
    currency: pricing.currency || "INR",
    showDiscountBadge: pricing.showDiscountBadge === true,
    emiParts: pricing.emiParts ?? 3,
    internationalSellingPrice: pricing.international
      ? centsToDollars(pricing.international.salePriceMinor)
      : "",
    internationalOriginalPrice:
      pricing.international &&
      pricing.international.priceMinor > pricing.international.salePriceMinor
        ? centsToDollars(pricing.international.priceMinor)
        : "",
    internationalAuto: pricing.internationalAuto !== false,
  });
}

/**
 * What a saved price means for who opens the lessons, for the note on
 * Access Rules: free (a price of 0), not sold on its own, or neither.
 */
export function pricingSaleNote(
  saved: PricingFormState,
): "free" | "linked-only" | null {
  if (saved.linkedOnly) return "linked-only";
  return saved.sellingPrice.trim() !== "" &&
    derivePricingType(saved.sellingPrice) === "free"
    ? "free"
    : null;
}
