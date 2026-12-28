import { getDefaultCountry } from "../../auth/CountryCodeSelect";
import {
  findCountryByPhoneNumber,
  toInternationalPhoneNumber,
  validateMobile,
} from "../../auth/identifier";

/** The mobile number someone typed, with its country code; else null. */
export function typedNumber(text: string): string | null {
  if (!/^\+?[\d\s()-]+$/.test(text)) return null;
  const country = findCountryByPhoneNumber(text) ?? getDefaultCountry();
  return validateMobile(text, country)
    ? null
    : toInternationalPhoneNumber(text, country);
}
