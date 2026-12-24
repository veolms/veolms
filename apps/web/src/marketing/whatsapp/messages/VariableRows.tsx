import {
  WHATSAPP_COPY_CODE_KEY,
  whatsAppTrackedLinks,
  whatsAppVariables,
  type WhatsAppTemplateDraft,
  type WhatsAppVariableValue,
} from "@veolms/contracts";
import { useState } from "react";

import { ThemedDateTimePicker } from "../../../ThemedDateTimePicker";
import { ThemedSelect } from "../../../ThemedSelect";
import {
  fieldClass,
  selectTriggerClass,
} from "../../../workshops/workshopHelpers";
import { FieldLabel } from "../../marketingUi";
import { LinkRows } from "./LinkRows";
import { OfferCodeField } from "./OfferCodeField";
import {
  hasCopyCode,
  needsOfferEnd,
  sampleOf,
  takesOfferCode,
  variableTitle,
  withCourseName,
  type LocationFields,
  type MessageValues,
  type ValueSource,
} from "./messageFields";
import { defaultValue, takesOnlyWords } from "./variableNames";

const SOURCES: readonly (readonly [ValueSource, string])[] = [
  ["first_name", "First name"],
  ["full_name", "Full name"],
  ["academy_name", "Academy name"],
  ["text", "My own words"],
];
const NUMBERED_SOURCES: readonly (readonly [ValueSource | "", string])[] = [
  ["", "Choose what goes here"],
  ...SOURCES,
];

function valueFor(source: ValueSource): WhatsAppVariableValue {
  if (source === "academy_name") return { source };
  return source === "text"
    ? { source, value: "" }
    : { source, fallback: "there" };
}

/** The box for own words, or for the name used when a person has none. */
function ValueBox({
  id,
  label,
  example,
  value,
  onChange,
}: {
  id: string;
  label?: string | undefined;
  example: string;
  value: Exclude<WhatsAppVariableValue, { source: "academy_name" }>;
  onChange: (value: WhatsAppVariableValue) => void;
}) {
  const words = value.source === "text";
  return (
    <>
      {label ? <FieldLabel htmlFor={id}>{label}</FieldLabel> : null}
      <input
        id={id}
        value={words ? value.value : value.fallback}
        maxLength={1024}
        // Shown, never filled in: a sample must not reach students.
        placeholder={words && example ? `For example: ${example}` : undefined}
        onChange={(event) =>
          onChange(
            value.source === "text"
              ? { ...value, value: event.target.value }
              : { ...value, fallback: event.target.value },
          )
        }
        className={`${fieldClass} w-full`}
      />
    </>
  );
}

function VariableRow({
  id,
  title,
  name,
  example,
  value,
  onChange,
}: {
  id: string;
  title: string;
  name: string;
  example: string;
  value: WhatsAppVariableValue | undefined;
  onChange: (value: WhatsAppVariableValue | undefined) => void;
}) {
  const usual = defaultValue(name)?.source;
  const [opened, setOpened] = useState(false);
  const choosing = !usual || opened || Boolean(value && value.source !== usual);

  if (!choosing) {
    const other = takesOnlyWords(name) ? undefined : (
      <button
        type="button"
        onClick={() => setOpened(true)}
        className="cursor-pointer border-none bg-transparent p-0 text-[12px] text-(--muted) underline-offset-2 hover:text-(--text) hover:underline focus-visible:outline-2 focus-visible:outline-(--accent)"
      >
        Use something else
      </button>
    );
    return (
      <div className="min-w-0">
        <FieldLabel
          htmlFor={value?.source === "text" ? id : undefined}
          hint={other}
        >
          {title}
        </FieldLabel>
        {value?.source === "text" ? (
          <ValueBox
            id={id}
            example={example}
            value={value}
            onChange={onChange}
          />
        ) : (
          <>
            <p className="m-0 text-[12px] text-(--muted)">
              {value?.source === "academy_name"
                ? "Added for you"
                : "Added for each student"}
            </p>
            {value && value.source !== "academy_name" ? (
              <div className="mt-2">
                <ValueBox
                  id={id}
                  label="If the name is missing"
                  example={example}
                  value={value}
                  onChange={onChange}
                />
              </div>
            ) : null}
          </>
        )}
      </div>
    );
  }
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <div className="min-w-0">
        <FieldLabel htmlFor={id}>{title}</FieldLabel>
        <div className={`${fieldClass} flex w-full items-center`}>
          <ThemedSelect<ValueSource | "">
            id={id}
            value={value?.source ?? ""}
            onValueChange={(source) => {
              // Stays open when the usual one is picked again.
              setOpened(true);
              onChange(source ? valueFor(source) : undefined);
            }}
            options={usual ? SOURCES : NUMBERED_SOURCES}
            ariaLabel={title}
            triggerClassName={selectTriggerClass}
          />
        </div>
      </div>
      {value && value.source !== "academy_name" ? (
        <div className="min-w-0">
          <ValueBox
            id={`${id}-words`}
            label={value.source === "text" ? "Words" : "If the name is missing"}
            example={example}
            value={value}
            onChange={onChange}
          />
        </div>
      ) : null}
    </div>
  );
}

const LOCATION_FIELDS: readonly (readonly [keyof LocationFields, string])[] = [
  ["name", "Place name"],
  ["address", "Address"],
  ["latitude", "Latitude"],
  ["longitude", "Longitude"],
];

/** One row for everything the template leaves to fill in. */
export function VariableRows({
  draft,
  typed,
  onChange,
}: {
  draft: WhatsAppTemplateDraft;
  typed: MessageValues;
  onChange: (changes: Partial<MessageValues>) => void;
}) {
  const variables = whatsAppVariables(draft);
  const location = draft.header.type === "location";
  const offerEnd = needsOfferEnd(draft);
  const code = typed.values[WHATSAPP_COPY_CODE_KEY];

  function set(key: string, value: WhatsAppVariableValue | undefined) {
    const values = { ...typed.values };
    if (value) values[key] = value;
    else delete values[key];
    onChange({ values });
  }

  if (
    !variables.length &&
    !location &&
    !offerEnd &&
    !hasCopyCode(draft) &&
    !whatsAppTrackedLinks(draft).length
  ) {
    return (
      <p className="m-0 text-[13px] text-(--muted)">
        This template has nothing to fill in.
      </p>
    );
  }
  return (
    <div className="grid min-w-0 gap-4">
      {variables.map((variable) => (
        <VariableRow
          key={variable.key}
          id={`whatsapp-value-${variable.key}`}
          title={variableTitle(variable)}
          name={variable.name}
          example={sampleOf(draft, variable)}
          value={typed.values[variable.key]}
          onChange={(value) => set(variable.key, value)}
        />
      ))}
      <LinkRows
        draft={draft}
        links={typed.links}
        onChange={(links, course) =>
          onChange({
            links,
            ...(course
              ? {
                  values: withCourseName(
                    draft,
                    typed.values,
                    course.key,
                    course.title,
                    course.previous,
                  ),
                }
              : {}),
          })
        }
      />
      {takesOfferCode(draft, typed) ? (
        <OfferCodeField
          value={code?.source === "text" ? code.value : ""}
          max={
            !hasCopyCode(draft)
              ? 50
              : draft.kind === "limited_time_offer"
                ? 15
                : 20
          }
          required={hasCopyCode(draft)}
          onChange={(next) =>
            set(
              WHATSAPP_COPY_CODE_KEY,
              next ? { source: "text", value: next } : undefined,
            )
          }
        />
      ) : null}
      {offerEnd ? (
        <div className="min-w-0">
          <FieldLabel htmlFor="whatsapp-offer-end">Offer ends</FieldLabel>
          <ThemedDateTimePicker
            id="whatsapp-offer-end"
            ariaLabel="Offer ends"
            placeholder="Choose date and time"
            value={toLocalValue(typed.offerExpiresAt)}
            onChange={(value) =>
              onChange({
                offerExpiresAt: value ? new Date(value).toISOString() : "",
              })
            }
          />
        </div>
      ) : null}
      {location ? (
        <div className="grid min-w-0 gap-3 sm:grid-cols-2">
          {LOCATION_FIELDS.map(([key, label]) => (
            <div key={key} className="min-w-0">
              <FieldLabel htmlFor={`whatsapp-location-${key}`}>
                {label}
              </FieldLabel>
              <input
                id={`whatsapp-location-${key}`}
                inputMode={
                  key === "latitude" || key === "longitude" ? "decimal" : "text"
                }
                value={typed.location[key]}
                maxLength={1024}
                onChange={(event) =>
                  onChange({
                    location: { ...typed.location, [key]: event.target.value },
                  })
                }
                className={`${fieldClass} w-full`}
              />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** An instant as the date picker writes local time. */
export function toLocalValue(iso: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
