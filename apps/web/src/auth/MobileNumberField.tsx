import { FieldLabel } from "../marketing/marketingUi";
import { fieldClass, selectTriggerClass } from "../workshops/workshopHelpers";
import { CountryCodeSelect, getDefaultCountry } from "./CountryCodeSelect";
import {
  findCountry,
  formatNationalPhoneNumber,
  toNationalNumber,
} from "./identifier";

/** Someone's mobile number: the country code, then the digits. */
export function MobileNumberField({
  id,
  countryId,
  digits,
  onChange,
  onBlur,
  autoFocus = false,
  error,
}: {
  id: string;
  countryId: string;
  digits: string;
  onChange: (number: { countryId: string; digits: string }) => void;
  onBlur?: () => void;
  autoFocus?: boolean;
  /** Shown under the field. */
  error?: string | null;
}) {
  const country = findCountry(countryId) ?? getDefaultCountry();
  return (
    <div className="min-w-0">
      <FieldLabel htmlFor={id}>Mobile number</FieldLabel>
      <div className="flex min-w-0 gap-2">
        <div className={`${fieldClass} flex shrink-0 items-center`}>
          <CountryCodeSelect
            value={country.id}
            onCountryChange={(next) => onChange({ countryId: next.id, digits })}
            triggerClassName={selectTriggerClass}
          />
        </div>
        <input
          id={id}
          type="tel"
          inputMode="numeric"
          autoFocus={autoFocus}
          autoComplete="tel-national"
          value={formatNationalPhoneNumber(digits, country)}
          onChange={(event) =>
            onChange({
              countryId: country.id,
              digits: toNationalNumber(event.target.value, country),
            })
          }
          onBlur={onBlur}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className={`${fieldClass} w-full min-w-0`}
        />
      </div>
      {error ? (
        <p
          id={`${id}-error`}
          role="alert"
          className="mt-1 mb-0 text-[12px] text-amber-500"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
