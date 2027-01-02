/**
 * Money units, conversion and display — the single place every amount goes
 * through. Dependency-free on purpose so the web can import it from
 * `@veolms/contracts/commerce/money` without pulling in zod.
 *
 * Amounts are always whole numbers, in one of two units:
 *
 * - **minor** — the currency's smallest unit (49900 = ₹499.00). Everything
 *   that describes money that actually moved uses it, in storage and on the
 *   wire: orders, order items, coupon redemptions, payments, refunds,
 *   gateway and webhook amounts, credit notes, invoices, order statistics
 *   and revenue analytics. All arithmetic and all aggregates on transacted
 *   money are done in minor units.
 *
 * - **major** — whole currency units (499 = ₹499). List prices use it: course,
 *   bundle and quiz prices, coupon discount/min/max amounts and the checkout
 *   preview. Checkout converts them once, when it writes the order.
 *
 * Mixing the two without converting is how a partial refund once looked like
 * a full one and how invoices showed ₹4.99 for a ₹499 order. Convert with
 * {@link toMinorUnits} / {@link toMajorUnits}; show with {@link formatMoney}.
 * Never divide or multiply by 100 anywhere else.
 */

export type MoneyUnit = "minor" | "major";

/** ISO 4217 currencies that have no minor unit (1 major = 1 minor). */
const ZERO_DECIMAL_CURRENCIES: ReadonlySet<string> = new Set([
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "JPY",
  "KMF",
  "KRW",
  "MGA",
  "PYG",
  "RWF",
  "UGX",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
]);

/** How many minor units make one major unit: 100 for INR, 1 for JPY. */
export function minorUnitsPerMajor(currency: string): number {
  return ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase()) ? 1 : 100;
}

/**
 * The smallest card payment taken in a currency, in minor units, where it
 * is more than one minor unit. Razorpay creates a 10-cent USD order, but
 * its payment page shows $1 and refuses the payment as "different from
 * your order amount" (seen in production on 2026-11-02).
 */
const MINIMUM_CARD_PAYMENT_MINOR: Readonly<Record<string, number>> = {
  USD: 100,
};

/** The smallest card payment in `currency`, in minor units (0: none). */
export function minimumCardPayment(currency: string): number {
  return MINIMUM_CARD_PAYMENT_MINOR[currency.toUpperCase()] ?? 0;
}

/**
 * Converts a whole major-unit amount (a list price, a checkout preview) to
 * minor units. Throws on a negative, fractional or unsafe value rather than
 * guessing — a wrong amount here is a wrong charge.
 */
export function toMinorUnits(amountMajor: number, currency: string): number {
  if (!Number.isSafeInteger(amountMajor) || amountMajor < 0) {
    throw new Error(`Invalid order amount: ${amountMajor}`);
  }

  const minorUnits = amountMajor * minorUnitsPerMajor(currency);

  if (!Number.isSafeInteger(minorUnits)) {
    throw new Error(
      `Order amount is too large for gateway: ${amountMajor} ${currency}`,
    );
  }

  return minorUnits;
}

/**
 * An amount of a price calculation (a checkout preview) in minor units.
 * Such amounts are whole major units, converted here, except in a
 * calculation for a course bought at its price for buyers outside India,
 * which is already in minor units (cents) and is taken as it is.
 */
export function pricingAmountToMinorUnits(
  amount: number,
  currency: string,
  unit: MoneyUnit = "major",
): number {
  if (unit === "major") return toMinorUnits(amount, currency);
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new Error(`Invalid order amount: ${amount}`);
  }
  return amount;
}

/**
 * Converts minor units to major units for DISPLAY or for pre-filling an
 * input. The result can be fractional (10050 paise = 100.5), so it must not
 * be stored or used in further money arithmetic.
 */
export function toMajorUnits(amountMinor: number, currency: string): number {
  return amountMinor / minorUnitsPerMajor(currency);
}

/** Currencies staff can see their revenue in, the one it is kept in first. */
export const REVENUE_DISPLAY_CURRENCIES = [
  "INR",
  "USD",
  "EUR",
  "GBP",
  "CAD",
  "AUD",
  "SGD",
] as const;
export type RevenueDisplayCurrency =
  (typeof REVENUE_DISPLAY_CURRENCIES)[number];

export interface FormatMoneyOptions {
  /** ISO 4217 code. Defaults to INR. */
  currency?: string | undefined;
  /** Unit of the amount passed in. Defaults to minor units. */
  unit?: MoneyUnit | undefined;
  /**
   * - `"auto"` (default): no decimals for whole amounts (₹499), two when the
   *   amount has a fractional part (₹99.50).
   * - `"always"`: always the currency's decimals (₹499.00) — invoices.
   * - `"never"`: rounded to the whole unit (₹100) — compact summaries.
   */
  decimals?: "auto" | "always" | "never" | undefined;
  /** BCP 47 locale. Defaults to en-IN for INR, en-US otherwise. */
  locale?: string | undefined;
}

/**
 * Formats an amount for people to read. Takes minor units unless told
 * otherwise, so the usual call is `formatMoney(order.totalAmount, { currency })`.
 */
export function formatMoney(
  amount: number,
  options: FormatMoneyOptions = {},
): string {
  const currency = (options.currency ?? "INR").toUpperCase();
  const perMajor = minorUnitsPerMajor(currency);
  const value = options.unit === "major" ? amount : amount / perMajor;
  const currencyDecimals = perMajor === 1 ? 0 : 2;
  const decimals = options.decimals ?? "auto";

  const fractionDigits =
    decimals === "never"
      ? 0
      : decimals === "always"
        ? currencyDecimals
        : Number.isInteger(value)
          ? 0
          : currencyDecimals;

  return new Intl.NumberFormat(
    options.locale ?? (currency === "INR" ? "en-IN" : "en-US"),
    {
      style: "currency",
      currency,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    },
  ).format(value);
}
