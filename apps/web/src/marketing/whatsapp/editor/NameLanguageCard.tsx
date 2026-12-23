import { WHATSAPP_TEMPLATE_LIMITS as LIMITS } from "@veolms/contracts";

import { ThemedSelect } from "../../../ThemedSelect";
import {
  fieldClass,
  selectTriggerClass,
} from "../../../workshops/workshopHelpers";
import { LANGUAGE_OPTIONS } from "../whatsappHelpers";
import { EditorCard, FieldLabel } from "../whatsappUi";
import type { DraftCardProps } from "./ContentCard";
import { Field } from "./problems";
import { toTemplateName } from "./templateDraft";

export function NameLanguageCard({
  draft,
  onChange,
  locked,
}: DraftCardProps & {
  /** Meta keeps a submitted template's name and language. */
  locked: boolean;
}) {
  return (
    <EditorCard
      title="Template name and language"
      description={
        locked ? "These can't change once Meta has the template." : undefined
      }
    >
      <div className="grid min-w-0 gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Field name="name">
          {(field) => (
            <>
              <FieldLabel
                htmlFor="whatsapp-name"
                hint={`${draft.name.length}/${LIMITS.name}`}
              >
                Name
              </FieldLabel>
              <input
                id="whatsapp-name"
                value={draft.name}
                disabled={locked}
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                aria-invalid={field.invalid}
                aria-describedby={field.describedBy}
                onChange={(event) =>
                  onChange({ name: toTemplateName(event.target.value) })
                }
                placeholder="new_course_launch"
                className={`${fieldClass} w-full disabled:opacity-60`}
              />
            </>
          )}
        </Field>
        <Field name="language">
          <FieldLabel htmlFor="whatsapp-language">Language</FieldLabel>
          <div className={`${fieldClass} flex w-full items-center`}>
            <ThemedSelect
              id="whatsapp-language"
              value={draft.language}
              disabled={locked}
              onValueChange={(language) => onChange({ language })}
              options={LANGUAGE_OPTIONS}
              searchable
              searchPlaceholder="Search languages"
              ariaLabel="Language"
              triggerClassName={selectTriggerClass}
            />
          </div>
        </Field>
      </div>
    </EditorCard>
  );
}
