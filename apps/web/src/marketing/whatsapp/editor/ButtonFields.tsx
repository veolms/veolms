import {
  WHATSAPP_TEMPLATE_LIMITS as LIMITS,
  whatsAppVariableNames,
  type WhatsAppButton,
  type WhatsAppParameterFormat,
} from "@veolms/contracts";

import { ThemedSelect } from "../../../ThemedSelect";
import {
  fieldClass,
  selectTriggerClass,
} from "../../../workshops/workshopHelpers";
import { FieldLabel } from "../whatsappUi";
import { Field } from "./problems";

export interface ButtonFieldsProps {
  button: WhatsAppButton;
  /** The problems' path of this button: "buttons.0". */
  path: string;
  labelMax: number;
  codeMax: number;
  format: WhatsAppParameterFormat;
  onChange: (button: WhatsAppButton) => void;
}

function TextInput({
  path,
  label,
  value,
  max,
  placeholder,
  type = "text",
  onChange,
}: {
  path: string;
  label: string;
  value: string;
  max: number;
  placeholder?: string;
  type?: "text" | "tel" | "url";
  onChange: (value: string) => void;
}) {
  const id = `whatsapp-${path}`;
  return (
    <Field name={path}>
      {(field) => (
        <>
          <FieldLabel htmlFor={id} hint={`${value.length}/${max}`}>
            {label}
          </FieldLabel>
          <input
            id={id}
            type={type}
            value={value}
            maxLength={max}
            placeholder={placeholder}
            aria-invalid={field.invalid}
            aria-describedby={field.describedBy}
            onChange={(event) => onChange(event.target.value)}
            className={`${fieldClass} w-full`}
          />
        </>
      )}
    </Field>
  );
}

/** The fields a button of each type has. */
export function ButtonFields({
  button,
  path,
  labelMax,
  codeMax,
  format,
  onChange,
}: ButtonFieldsProps) {
  if (button.type === "copy_code") {
    return (
      <TextInput
        path={`${path}.sample`}
        label="Example offer code"
        value={button.sample}
        max={codeMax}
        placeholder="SAVE20"
        onChange={(sample) => onChange({ ...button, sample })}
      />
    );
  }
  const dynamic =
    button.type === "url" && whatsAppVariableNames(button.url).length > 0;
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
      <TextInput
        path={`${path}.text`}
        label="Button text"
        value={button.text}
        max={labelMax}
        onChange={(text) => onChange({ ...button, text })}
      />
      {button.type === "phone" ? (
        <TextInput
          path={`${path}.phoneNumber`}
          label="Phone number"
          type="tel"
          value={button.phoneNumber}
          max={LIMITS.phoneNumber}
          placeholder="+919876543210"
          onChange={(phoneNumber) =>
            onChange({
              ...button,
              phoneNumber: phoneNumber.replace(/[^\d+]/gu, ""),
            })
          }
        />
      ) : null}
      {button.type === "url" ? (
        <>
          <div className="min-w-0">
            <FieldLabel htmlFor={`whatsapp-${path}-kind`}>URL type</FieldLabel>
            <div className={`${fieldClass} flex w-full items-center`}>
              <ThemedSelect
                id={`whatsapp-${path}-kind`}
                value={dynamic ? "dynamic" : "static"}
                onValueChange={(next) => {
                  const base = button.url.replace(/\{\{[^{}]*\}\}/gu, "");
                  const variable = format === "named" ? "{{link}}" : "{{1}}";
                  onChange({
                    ...button,
                    url: next === "dynamic" ? `${base}${variable}` : base,
                    sample: next === "dynamic" ? button.sample : undefined,
                  });
                }}
                options={[
                  ["static", "Static"],
                  ["dynamic", "Dynamic"],
                ]}
                ariaLabel="URL type"
                triggerClassName={selectTriggerClass}
              />
            </div>
          </div>
          <div className="min-w-0 sm:col-span-2">
            <TextInput
              path={`${path}.url`}
              label="Website URL"
              type="url"
              value={button.url}
              max={LIMITS.buttonUrl}
              placeholder="https://"
              onChange={(url) => onChange({ ...button, url })}
            />
          </div>
          {dynamic ? (
            <div className="min-w-0 sm:col-span-2">
              <TextInput
                path={`${path}.sample`}
                label="Example for the URL variable"
                value={button.sample ?? ""}
                max={1024}
                placeholder="web-development"
                onChange={(sample) => onChange({ ...button, sample })}
              />
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
