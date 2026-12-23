import {
  WHATSAPP_TEMPLATE_LIMITS as LIMITS,
  whatsAppVariableNames,
  type WhatsAppHeader,
  type WhatsAppParameterFormat,
  type WhatsAppTemplateDraft,
} from "@veolms/contracts";

import { ThemedSelect } from "../../../ThemedSelect";
import {
  fieldClass,
  selectTriggerClass,
} from "../../../workshops/workshopHelpers";
import { EditorCard, FieldLabel } from "../whatsappUi";
import { BodyField } from "./BodyField";
import { HeaderMediaField } from "./HeaderMediaField";
import { Field } from "./problems";
import { emptyHeader, insertVariable } from "./templateDraft";

const HEADER_LABELS: Record<WhatsAppHeader["type"], string> = {
  none: "None",
  text: "Text",
  image: "Image",
  video: "Video",
  document: "Document",
  location: "Location",
};

export interface DraftCardProps {
  draft: WhatsAppTemplateDraft;
  onChange: (changes: Partial<WhatsAppTemplateDraft>) => void;
}

function HeaderFields({ draft, onChange }: DraftCardProps) {
  const header = draft.header;
  const types = (Object.keys(HEADER_LABELS) as WhatsAppHeader["type"][]).filter(
    (type) =>
      draft.kind !== "limited_time_offer" ||
      type === "none" ||
      type === "image" ||
      type === "video",
  );
  return (
    <div className="grid gap-3">
      <div className="min-w-0">
        <FieldLabel htmlFor="whatsapp-header" hint="Optional">
          Header
        </FieldLabel>
        <div className={`${fieldClass} flex w-full items-center sm:max-w-60`}>
          <ThemedSelect
            id="whatsapp-header"
            value={header.type}
            onValueChange={(type) => onChange({ header: emptyHeader(type) })}
            options={types.map((type) => [type, HEADER_LABELS[type]] as const)}
            ariaLabel="Header"
            triggerClassName={selectTriggerClass}
          />
        </div>
      </div>
      <Field name="header">
        {(field) =>
          header.type === "text" ? (
            <>
              <FieldLabel
                htmlFor="whatsapp-header-text"
                hint={`${header.text.length}/${LIMITS.headerText}`}
              >
                Header text
              </FieldLabel>
              <input
                id="whatsapp-header-text"
                value={header.text}
                maxLength={LIMITS.headerText}
                aria-invalid={field.invalid}
                aria-describedby={field.describedBy}
                onChange={(event) =>
                  onChange({
                    header: { type: "text", text: event.target.value },
                  })
                }
                className={`${fieldClass} w-full`}
              />
              {whatsAppVariableNames(header.text).length === 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    const end = header.text.length;
                    const text = insertVariable(
                      header.text,
                      end,
                      end,
                      draft.parameterFormat,
                    ).value.slice(0, LIMITS.headerText);
                    onChange({ header: { type: "text", text } });
                  }}
                  className="mt-1 inline-flex min-h-9 cursor-pointer items-center rounded-lg border-none bg-transparent px-2 text-[13px] font-semibold text-(--accent) hover:bg-(--accent)/10"
                >
                  + Add variable
                </button>
              ) : null}
            </>
          ) : header.type === "image" ||
            header.type === "video" ||
            header.type === "document" ? (
            <HeaderMediaField
              key={header.type}
              id="whatsapp-header-file"
              header={header}
              field={field}
              onChange={(next) => onChange({ header: next })}
            />
          ) : header.type === "location" ? (
            <p className="m-0 text-[13px] text-(--muted)">
              You choose the place when you send a message with this template.
            </p>
          ) : null
        }
      </Field>
    </div>
  );
}

export function ContentCard({ draft, onChange }: DraftCardProps) {
  const carousel = draft.kind === "carousel";
  const offer = draft.kind === "limited_time_offer";
  return (
    <EditorCard
      title="Content"
      description={
        carousel
          ? "The message above the cards."
          : "Add a header, body and footer for your template."
      }
    >
      <div>
        <FieldLabel id="whatsapp-variable-type">Type of variable</FieldLabel>
        <div className={`${fieldClass} flex w-full items-center sm:max-w-60`}>
          <ThemedSelect<WhatsAppParameterFormat>
            value={draft.parameterFormat}
            onValueChange={(parameterFormat) => onChange({ parameterFormat })}
            options={[
              ["positional", "Number", { description: "{{1}}, {{2}}" }],
              ["named", "Name", { description: "{{first_name}}" }],
            ]}
            ariaLabel="Type of variable"
            triggerClassName={selectTriggerClass}
          />
        </div>
      </div>
      {carousel ? null : <HeaderFields draft={draft} onChange={onChange} />}
      <BodyField
        id="whatsapp-body"
        name="body"
        label="Body"
        value={draft.body}
        max={offer ? LIMITS.offerBody : LIMITS.body}
        format={draft.parameterFormat}
        onChange={(body) => onChange({ body })}
      />
      {carousel || offer ? null : (
        <Field name="footer">
          {(field) => (
            <>
              <FieldLabel
                htmlFor="whatsapp-footer"
                hint={`Optional · ${draft.footer.length}/${LIMITS.footer}`}
              >
                Footer
              </FieldLabel>
              <input
                id="whatsapp-footer"
                value={draft.footer}
                maxLength={LIMITS.footer}
                aria-invalid={field.invalid}
                aria-describedby={field.describedBy}
                onChange={(event) => onChange({ footer: event.target.value })}
                placeholder="Reply STOP to stop offers"
                className={`${fieldClass} w-full`}
              />
            </>
          )}
        </Field>
      )}
    </EditorCard>
  );
}
