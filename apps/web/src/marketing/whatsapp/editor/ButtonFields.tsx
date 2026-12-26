import {
  WHATSAPP_TEMPLATE_LIMITS as LIMITS,
  whatsAppVariableNames,
  type WhatsAppButton,
} from "@veolms/contracts";
import { useState, type ReactNode } from "react";

import {
  CountryCodeSelect,
  getDefaultCountry,
} from "../../../auth/CountryCodeSelect";
import {
  findCountry,
  findCountryByPhoneNumber,
  toNationalNumber,
} from "../../../auth/identifier";
import { cn } from "../../../lib/utils";
import { ThemedSelect, type ThemedSelectOption } from "../../../ThemedSelect";
import {
  fieldClass,
  selectTriggerClass,
} from "../../../workshops/workshopHelpers";
import { FieldLabel } from "../../marketingUi";
import { CountedInput } from "./CountedInput";
import { InfoHint } from "./InfoHint";
import { Field } from "./problems";

/** Side by side where there is room, under each other where there isn't. */
const cellClass = "min-w-0 basis-full @lg:basis-0";
const smallCell = `${cellClass} @lg:basis-32 @lg:grow-0 @lg:shrink-0`;

function Cell({
  path,
  id,
  label,
  info,
  className,
  children,
}: {
  path?: string;
  id: string;
  label: string;
  info?: ReactNode;
  className: string;
  children: (field: {
    "aria-invalid": boolean | undefined;
    "aria-describedby": string | undefined;
  }) => ReactNode;
}) {
  return (
    <Field name={path ?? id} className={className}>
      {(field) => (
        <>
          <FieldLabel htmlFor={id} info={info}>
            {label}
          </FieldLabel>
          {children({
            "aria-invalid": field.invalid,
            "aria-describedby": field.describedBy,
          })}
        </>
      )}
    </Field>
  );
}

function Select<Value extends string>({
  id,
  label,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  value: Value;
  options: readonly ThemedSelectOption<Value>[];
  onChange: (value: Value) => void;
}) {
  return (
    <div className={`${fieldClass} flex w-full items-center`}>
      <ThemedSelect<Value>
        id={id}
        value={value}
        onValueChange={onChange}
        options={options}
        ariaLabel={label}
        triggerClassName={selectTriggerClass}
      />
    </div>
  );
}

/** Country and number apart, kept together as "+919876543210". */
function PhoneCells({
  path,
  value,
  onChange,
}: {
  path: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [countryId, setCountryId] = useState(
    () => (findCountryByPhoneNumber(value) ?? getDefaultCountry()).id,
  );
  const country = findCountry(countryId) ?? getDefaultCountry();
  const national = value ? toNationalNumber(value, country) : "";
  const id = `whatsapp-${path}`;
  return (
    <>
      <div className={smallCell}>
        <FieldLabel htmlFor={`${id}-country`}>Country</FieldLabel>
        <div className={`${fieldClass} flex w-full items-center`}>
          <CountryCodeSelect
            id={`${id}-country`}
            value={country.id}
            onCountryChange={(next) => {
              setCountryId(next.id);
              if (national) onChange(`${next.dialCode}${national}`);
            }}
            triggerClassName={selectTriggerClass}
          />
        </div>
      </div>
      <Cell
        path={path}
        id={id}
        label="Phone number"
        className={`${cellClass} grow-3 @lg:min-w-40`}
      >
        {(aria) => (
          <CountedInput
            {...aria}
            id={id}
            type="tel"
            inputMode="tel"
            value={national}
            max={LIMITS.phoneNumber - country.dialCode.length}
            onChange={(event) => {
              const digits = event.target.value.replace(/\D/gu, "");
              onChange(digits ? `${country.dialCode}${digits}` : "");
            }}
          />
        )}
      </Cell>
    </>
  );
}

const DAYS = Array.from(
  { length: LIMITS.callActiveDaysMax },
  (_, index) =>
    [String(index + 1), index ? `${index + 1} days` : "1 day"] as const,
);

/** The fields of one button, as Meta lines them up. */
export function ButtonFields({
  button,
  path,
  labelMax,
  codeMax,
  kindLabel,
  kindValue,
  kindOptions,
  onKind,
  onChange,
}: {
  button: WhatsAppButton;
  /** The problems' path of this button: "buttons.0". */
  path: string;
  labelMax: number;
  codeMax: number;
  /** "Type" of a quick reply, "Type of action" of the others. */
  kindLabel: string;
  kindValue: string;
  kindOptions: readonly ThemedSelectOption[];
  onKind: (id: string) => void;
  onChange: (button: WhatsAppButton) => void;
}) {
  const id = `whatsapp-${path}`;
  const url = button.type === "url" ? button : null;
  const dynamic = url
    ? !url.tracked && whatsAppVariableNames(url.url).length > 0
    : false;
  return (
    <div className="@container min-w-0">
      <div className="flex min-w-0 flex-wrap items-start gap-2.5">
        <div className={cn(cellClass, "@lg:w-46 @lg:basis-46 @lg:shrink-0")}>
          <FieldLabel htmlFor={`${id}-kind`}>{kindLabel}</FieldLabel>
          <Select
            id={`${id}-kind`}
            label={kindLabel}
            value={kindValue}
            options={kindOptions}
            onChange={onKind}
          />
        </div>
        {button.type === "copy_code" ? (
          <>
            <Cell
              id={`${id}-text`}
              label="Button text"
              className={`${cellClass} @lg:basis-36`}
            >
              {() => (
                <input
                  id={`${id}-text`}
                  value="Copy offer code"
                  disabled
                  readOnly
                  className={`${fieldClass} w-full opacity-60`}
                />
              )}
            </Cell>
            <Cell
              path={`${path}.sample`}
              id={`${id}-sample`}
              label="Offer code"
              className={`${cellClass} grow @lg:min-w-40`}
            >
              {(aria) => (
                <CountedInput
                  {...aria}
                  id={`${id}-sample`}
                  value={button.sample}
                  max={codeMax}
                  placeholder="Enter sample"
                  onChange={(event) =>
                    onChange({ ...button, sample: event.target.value })
                  }
                />
              )}
            </Cell>
          </>
        ) : (
          <Cell
            path={`${path}.text`}
            id={`${id}-text`}
            label="Button text"
            className={`${cellClass} grow @lg:min-w-40`}
          >
            {(aria) => (
              <CountedInput
                {...aria}
                id={`${id}-text`}
                value={button.text}
                max={labelMax}
                onChange={(event) =>
                  onChange({ ...button, text: event.target.value })
                }
              />
            )}
          </Cell>
        )}
        {url ? (
          <>
            <div className={smallCell}>
              <FieldLabel
                htmlFor={`${id}-url-type`}
                info={
                  <InfoHint
                    about="the URL type"
                    text="Tracked opens the page you choose when you send, and counts the clicks. Static opens the same page every time. Dynamic ends in a variable you fill in when you send."
                  />
                }
              >
                URL type
              </FieldLabel>
              <Select
                id={`${id}-url-type`}
                label="URL type"
                value={url.tracked ? "tracked" : dynamic ? "dynamic" : "static"}
                options={[
                  ["tracked", "Tracked"],
                  ["static", "Static"],
                  ["dynamic", "Dynamic"],
                ]}
                onChange={(next) => {
                  const base = url.tracked
                    ? ""
                    : url.url.replace(/\{\{[^{}]*\}\}/gu, "");
                  onChange({
                    ...url,
                    tracked: next === "tracked" || undefined,
                    // Meta numbers a link's variable, also with names.
                    url: next === "dynamic" ? `${base}{{1}}` : base,
                    sample: next === "dynamic" ? url.sample : undefined,
                  });
                }}
              />
            </div>
            {url.tracked ? (
              <p className="m-0 min-w-0 basis-full text-[13px] text-(--muted)">
                You choose the page when you send. Clicks are counted.
              </p>
            ) : (
              <Cell
                path={`${path}.url`}
                id={`${id}-url`}
                label="Website URL"
                className={`${cellClass} grow-2 @lg:min-w-56`}
              >
                {(aria) => (
                  <CountedInput
                    {...aria}
                    id={`${id}-url`}
                    type="url"
                    value={url.url}
                    max={LIMITS.buttonUrl}
                    placeholder="https://www.example.com"
                    onChange={(event) =>
                      onChange({ ...url, url: event.target.value })
                    }
                  />
                )}
              </Cell>
            )}
            {dynamic ? (
              <Cell
                path={`${path}.sample`}
                id={`${id}-sample`}
                label="Sample for the variable"
                className="min-w-0 basis-full"
              >
                {(aria) => (
                  <input
                    {...aria}
                    id={`${id}-sample`}
                    value={url.sample ?? ""}
                    maxLength={1024}
                    placeholder="Enter content for the variable, for example web-development"
                    onChange={(event) =>
                      onChange({ ...url, sample: event.target.value })
                    }
                    className={`${fieldClass} w-full`}
                  />
                )}
              </Cell>
            ) : null}
          </>
        ) : null}
        {button.type === "phone" ? (
          <PhoneCells
            path={`${path}.phoneNumber`}
            value={button.phoneNumber}
            onChange={(phoneNumber) => onChange({ ...button, phoneNumber })}
          />
        ) : null}
        {button.type === "whatsapp_call" ? (
          <div className={smallCell}>
            <FieldLabel
              htmlFor={`${id}-days`}
              info={
                <InfoHint
                  about="how long the button works"
                  text="How long a student can call from the message."
                />
              }
            >
              Active for
            </FieldLabel>
            <Select
              id={`${id}-days`}
              label="Active for"
              value={String(button.activeDays ?? 7)}
              options={DAYS}
              onChange={(days) =>
                onChange({ ...button, activeDays: Number(days) })
              }
            />
          </div>
        ) : null}
      </div>
      {button.type === "whatsapp_call" ? (
        <p className="mt-2.5 mb-0 rounded-lg bg-[color-mix(in_srgb,var(--text)_5%,transparent)] px-3 py-2.5 text-[13px] leading-5 text-(--text)">
          Turn calling on for your number in WhatsApp Manager first.
        </p>
      ) : null}
    </div>
  );
}
