import {
  findCountryByPhoneNumber,
  formatNationalPhoneNumber,
} from "../../../auth/identifier";

/** `+919000000000` as `+91 90000 00000`. */
export function shownNumber(phoneNo: string): string {
  const country = findCountryByPhoneNumber(phoneNo);
  return country
    ? `${country.dialCode} ${formatNationalPhoneNumber(phoneNo, country)}`
    : phoneNo;
}
