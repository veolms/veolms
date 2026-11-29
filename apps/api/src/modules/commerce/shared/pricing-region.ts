import type { PricingRegion } from "@veolms/contracts";
import { config } from "../../../config.ts";

/**
 * Which of a course's prices a buyer from `country` sees and pays: the
 * rupee price in DOMESTIC_PRICING_COUNTRIES (India by default) and wherever
 * the country is not known (no header, Cloudflare's XX), the price for
 * buyers outside India everywhere else.
 *
 * Tor (Cloudflare's T1) is priced as outside India: a Tor exit says nothing
 * about where the buyer is, and taking it as India let anyone abroad choose
 * the rupee price by connecting through Tor.
 */
export function pricingRegionForCountry(
  country: string | null | undefined,
  domesticCountries: readonly string[] = config.DOMESTIC_PRICING_COUNTRIES,
): PricingRegion {
  if (!country || country === "XX") return "domestic";
  return domesticCountries.includes(country) ? "domestic" : "international";
}
