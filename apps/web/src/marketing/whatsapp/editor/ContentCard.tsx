import {
  WHATSAPP_TEMPLATE_LIMITS as LIMITS,
  whatsAppVariableNames,
  type WhatsAppHeader,
  type WhatsAppParameterFormat,
  type WhatsAppTemplateDraft,
} from "@veolms/contracts";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { useState } from "react";

import { ThemedSelect } from "../../../ThemedSelect";
import {
  fieldClass,
  selectTriggerClass,
} from "../../../workshops/workshopHelpers";
import { languageName } from "../whatsappHelpers";
import { EditorCard, FieldLabel, TextLink } from "../../marketingUi";
import { BodyField, addVariableClass } from "./BodyField";
import { CountedInput } from "./CountedInput";
import { HeaderMediaField } from "./HeaderMediaField";
import { InfoHint } from "./InfoHint";
import { Field } from "./problems";
import { emptyHeader, insertVariable } from "./templateDraft";
import { VariableSamples } from "./VariableSamples";

type MediaSample = Exclude<WhatsAppHeader["type"], "text">;

const MEDIA_LABELS: readonly (readonly [MediaSample, string])[] = [
  ["none", "None"],
  ["image", "Image"],
  ["video", "Video"],
  ["document", "Document"],
  ["location", "Location"],
];

export interface DraftCardProps {
  draft: WhatsAppTemplateDraft;
  onChange: (changes: Partial<WhatsAppTemplateDraft>) => void;
}

const headerOf = (text: string): WhatsAppHeader =>
  text ? { type: "text", text } : { type: "none" };

/** The header is a file or a line of text: a file turns the line off. */
function HeaderFields({ draft, onChange }: DraftCardProps) {
  const header = draft.header;
  const offer = draft.kind === "limited_time_offer";
  // Words typed before a file was chosen come back when it is taken away.
  const [heldText, setHeldText] = useState("");
  const text = header.type === "text" ? header.text : "";
  const hasMedia = header.type !== "none" && header.type !== "text";
  const setText = (next: string) => onChange({ header: headerOf(next) });
  const choices = MEDIA_LABELS.filter(
    ([type]) => !offer || ["none", "image", "video"].includes(type),
  );

  return (
    <>
      <div className="min-w-0">
        <FieldLabel htmlFor="whatsapp-media" optional>
          Media sample
        </FieldLabel>
        <div className={`${fieldClass} flex w-full items-center sm:max-w-52`}>
          <ThemedSelect<MediaSample>
            id="whatsapp-media"
            value={header.type === "text" ? "none" : header.type}
            onValueChange={(type) => {
              if (type === "none") {
                onChange({ header: headerOf(offer ? "" : heldText) });
                return;
              }
              if (text) setHeldText(text);
              onChange({ header: emptyHeader(type) });
            }}
            options={choices}
            ariaLabel="Media sample"
            triggerClassName={selectTriggerClass}
          />
        </div>
        {header.type === "location" ? (
          <p className="mt-2 mb-0 text-[13px] text-(--muted)">
            You pick the place when you send.
          </p>
        ) : null}
        {header.type === "image" ||
        header.type === "video" ||
        header.type === "document" ? (
          <Field name="header" className="mt-3">
            {(field) => (
              <HeaderMediaField
                key={header.type}
                id="whatsapp-header-file"
                slot="header"
                header={header}
                field={field}
                onChange={(next) => onChange({ header: next })}
              />
            )}
          </Field>
        ) : null}
      </div>
      {offer ? null : (
        <Field name={hasMedia ? "header-text" : "header"}>
          {(field) => (
            <>
              <FieldLabel htmlFor="whatsapp-header-text" optional>
                Header
              </FieldLabel>
              <CountedInput
                id="whatsapp-header-text"
                value={text}
                max={LIMITS.headerText}
                disabled={hasMedia}
                title={
                  hasMedia
                    ? "A message has a file or header text, not both."
                    : undefined
                }
                aria-invalid={field.invalid}
                aria-describedby={field.describedBy}
                onChange={(event) => setText(event.target.value)}
                placeholder={`Header text in ${languageName(draft.language)}`}
              />
              {hasMedia ? null : (
                <div className="mt-1 flex items-center justify-end gap-1">
                  <button
                    type="button"
                    disabled={whatsAppVariableNames(text).length > 0}
                    onClick={() => {
                      const next = insertVariable(
                        text,
                        text.length,
                        text.length,
                        draft.parameterFormat,
                      ).value;
                      if (next.length <= LIMITS.headerText) setText(next);
                    }}
                    className={addVariableClass}
                  >
                    <Plus size={14} weight="bold" aria-hidden="true" />
                    Add variable
                  </button>
                  <InfoHint
                    about="header variables"
                    text="A variable is a word that changes for each person, such as their name. The header can have one."
                  />
                </div>
              )}
            </>
          )}
        </Field>
      )}
    </>
  );
}

export function ContentCard({ draft, onChange }: DraftCardProps) {
  const carousel = draft.kind === "carousel";
  const offer = draft.kind === "limited_time_offer";
  return (
    <EditorCard
      title="Content"
      description={
        <>
          Meta reviews this before you can send it.{" "}
          <TextLink href="https://developers.facebook.com/docs/whatsapp/message-templates/guidelines/">
            About templates
          </TextLink>
        </>
      }
    >
      <div>
        <FieldLabel
          htmlFor="whatsapp-variable-type"
          info={
            <InfoHint
              about="the type of variable"
              text="Number writes variables as {{1}} and {{2}}. Name writes them as {{first_name}}, which is easier to read when you fill them in."
            />
          }
        >
          Type of variable
        </FieldLabel>
        <div className={`${fieldClass} flex w-full items-center sm:max-w-52`}>
          <ThemedSelect<WhatsAppParameterFormat>
            id="whatsapp-variable-type"
            value={draft.parameterFormat}
            onValueChange={(parameterFormat) => onChange({ parameterFormat })}
            options={[
              ["named", "Name"],
              ["positional", "Number"],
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
        placeholder={`Your message in ${languageName(draft.language)}`}
        value={draft.body}
        max={offer ? LIMITS.offerBody : LIMITS.body}
        format={draft.parameterFormat}
        onChange={(body) => onChange({ body })}
      />
      <VariableSamples draft={draft} onChange={onChange} />
      {carousel || offer ? null : (
        <Field name="footer">
          {(field) => (
            <>
              <FieldLabel htmlFor="whatsapp-footer" optional>
                Footer
              </FieldLabel>
              <CountedInput
                id="whatsapp-footer"
                value={draft.footer}
                max={LIMITS.footer}
                aria-invalid={field.invalid}
                aria-describedby={field.describedBy}
                onChange={(event) => onChange({ footer: event.target.value })}
                placeholder={`Footer text in ${languageName(draft.language)}`}
              />
            </>
          )}
        </Field>
      )}
    </EditorCard>
  );
}
