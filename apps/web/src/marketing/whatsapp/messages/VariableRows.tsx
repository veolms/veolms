import {
  WHATSAPP_COPY_CODE_KEY,
  whatsAppTrackedLinks,
  whatsAppVariables,
  type WhatsAppTemplateDraft,
  type WhatsAppVariableValue,
} from "@veolms/contracts";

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
  takesOfferCode,
  variableTitle,
  type LocationFields,
  type MessageValues,
  type ValueSource,
} from "./messageFields";

const SOURCES: readonly (readonly [ValueSource | "", string])[] = [
  ["", "Choose what goes here"],
  ["first_name", "First name"],
  ["full_name", "Full name"],
  ["academy_name", "Academy name"],
  ["text", "My own words"],
];

function valueFor(source: ValueSource): WhatsAppVariableValue {
  if (source === "academy_name") return { source };
  return source === "text"
    ? { source, value: "" }
    : { source, fallback: "there" };
}

function VariableRow({
  id,
  title,
  value,
  onChange,
}: {
  id: string;
  title: string;
  value: WhatsAppVariableValue | undefined;
  onChange: (value: WhatsAppVariableValue | undefined) => void;
}) {
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <div className="min-w-0">
        <FieldLabel htmlFor={id}>{title}</FieldLabel>
        <div className={`${fieldClass} flex w-full items-center`}>
          <ThemedSelect<ValueSource | "">
            id={id}
            value={value?.source ?? ""}
            onValueChange={(source) =>
              onChange(source ? valueFor(source) : undefined)
            }
            options={SOURCES}
            ariaLabel={title}
            triggerClassName={selectTriggerClass}
          />
        </div>
      </div>
      {value?.source === "text" ? (
        <div className="min-w-0">
          <FieldLabel htmlFor={`${id}-words`}>Words</FieldLabel>
          <input
            id={`${id}-words`}
            value={value.value}
            maxLength={1024}
            onChange={(event) =>
              onChange({ source: "text", value: event.target.value })
            }
            className={`${fieldClass} w-full`}
          />
        </div>
      ) : value && value.source !== "academy_name" ? (
        <div className="min-w-0">
          <FieldLabel htmlFor={`${id}-fallback`}>
            If the name is missing
          </FieldLabel>
          <input
            id={`${id}-fallback`}
            value={value.fallback}
            maxLength={1024}
            onChange={(event) =>
              onChange({ ...value, fallback: event.target.value })
            }
            className={`${fieldClass} w-full`}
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
          value={typed.values[variable.key]}
          onChange={(value) => set(variable.key, value)}
        />
      ))}
      <LinkRows
        draft={draft}
        links={typed.links}
        onChange={(links) => onChange({ links })}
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
