import { REVENUE_DISPLAY_CURRENCIES } from "@veolms/contracts";
import { config } from "../../../config.ts";

/**
 * The automatic price for buyers outside India: a course's rupee prices at
 * the day's exchange rate, rounded up to the next whole dollar less a cent
 * ($5.99, $64.99), so it never comes to less than the rupee price. $1.99 at
 * the least. The marked price is worked out the same way; with no discount
 * in rupees there is none in dollars either.
 */
export function automaticInternationalPrice(input: {
  /** What the course sells for, in whole rupees. */
  salePrice: number;
  /** Its marked price, in whole rupees (equal to `salePrice` for no discount). */
  price: number;
  inrPerUsd: number;
}): { currency: "USD"; priceMinor: number; salePriceMinor: number } {
  const toCents = (rupees: number) =>
    Math.max(2, Math.ceil(rupees / input.inrPerUsd)) * 100 - 1;
  const salePriceMinor = toCents(input.salePrice);
  const priceMinor =
    input.price > input.salePrice
      ? Math.max(salePriceMinor, toCents(input.price))
      : salePriceMinor;
  return { currency: "USD", priceMinor, salePriceMinor };
}

/** How long a fetched rate is used before it is asked for again. */
const RATE_KEPT_MS = 6 * 60 * 60 * 1000;
const RATE_REQUEST_TIMEOUT_MS = 5000;

/**
 * Public sources of the day's rates, asked in turn. Each answers
 * `{ rates: { INR: 88.1, ... } }`, units per dollar.
 */
const RATE_SOURCES: readonly string[] = [
  // European Central Bank reference rates, through Frankfurter.
  `https://api.frankfurter.dev/v1/latest?base=USD&symbols=${REVENUE_DISPLAY_CURRENCIES.filter((code) => code !== "USD").join(",")}`,
  "https://open.er-api.com/v6/latest/USD",
];

/** A rate outside this range is a broken answer, not a market move. */
function isPlausibleRate(rate: unknown): rate is number {
  return typeof rate === "number" && rate > 40 && rate < 400;
}

export interface ExchangeRates {
  /**
   * Rupees per dollar today: INTERNATIONAL_PRICE_INR_PER_USD when set,
   * otherwise fetched (and kept for a few hours). Null when no source
   * answers and none was fetched before.
   */
  inrPerUsd(): Promise<number | null>;
  /**
   * The same for every currency revenue can be shown in, dollars included.
   * A currency without a rate is left out.
   */
  perUsd(): Promise<Record<string, number>>;
}

export function createExchangeRates({
  fixedRate = config.INTERNATIONAL_PRICE_INR_PER_USD,
  fetchImpl = fetch,
  now = () => Date.now(),
}: {
  fixedRate?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
} = {}): ExchangeRates {
  let kept: { rates: Record<string, number>; at: number } | null = null;

  async function fetchRates(): Promise<Record<string, number> | null> {
    for (const source of RATE_SOURCES) {
      try {
        const response = await fetchImpl(source, {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(RATE_REQUEST_TIMEOUT_MS),
        });
        if (!response.ok) continue;
        const answer = (
          (await response.json()) as { rates?: Record<string, unknown> } | null
        )?.rates;
        if (!answer || !isPlausibleRate(answer.INR)) continue;
        const rates: Record<string, number> = {};
        for (const code of REVENUE_DISPLAY_CURRENCIES) {
          const rate = code === "USD" ? 1 : answer[code];
          if (typeof rate === "number" && rate > 0) rates[code] = rate;
        }
        return rates;
      } catch {
        // The next source.
      }
    }
    return null;
  }

  async function currentRates(): Promise<Record<string, number> | null> {
    if (kept && now() - kept.at < RATE_KEPT_MS) return kept.rates;
    const rates = await fetchRates();
    if (rates) kept = { rates, at: now() };
    // Older rates are better than none.
    return kept?.rates ?? null;
  }

  return {
    async inrPerUsd() {
      return fixedRate ?? (await currentRates())?.INR ?? null;
    },
    async perUsd() {
      return {
        USD: 1,
        ...(await currentRates()),
        ...(fixedRate ? { INR: fixedRate } : {}),
      };
    },
  };
}

/** One per process, so the rate is fetched once for every course saved. */
export const exchangeRates: ExchangeRates = createExchangeRates();
