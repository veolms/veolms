import { whatsAppVariables } from "@veolms/contracts";

import { fieldClass } from "../../../workshops/workshopHelpers";
import { EditorCard, FieldLabel } from "../whatsappUi";
import type { DraftCardProps } from "./ContentCard";
import { Field } from "./problems";

const GROUPS = [
  ["header", "Header"],
  ["body", "Body"],
  ["url", "Buttons"],
] as const;

/** One example for each variable, so Meta can judge the message. */
export function SamplesCard({ draft, onChange }: DraftCardProps) {
  // Website button examples are typed beside their address.
  const variables = whatsAppVariables(draft).filter(
    (variable) => variable.part !== "url",
  );
  if (!variables.length) return null;
  return (
    <EditorCard
      title="Variable samples"
      description="Include samples to help Meta review your template. Don't use real student details."
    >
      {GROUPS.map(([part, title]) => {
        const group = variables.filter((variable) => variable.part === part);
        if (!group.length) return null;
        return (
          <fieldset key={part} className="m-0 grid min-w-0 gap-3 border-0 p-0">
            <legend className="mb-2 p-0 text-[12px] font-bold text-(--muted) uppercase">
              {title}
            </legend>
            {group.map((variable) => {
              const card = /^card\.(\d+)\./u.exec(variable.key)?.[1];
              const id = `whatsapp-sample-${variable.key}`;
              return (
                <Field key={variable.key} name={`samples.${variable.key}`}>
                  {(field) => (
                    <>
                      <FieldLabel htmlFor={id}>
                        {card ? `Card ${Number(card) + 1} · ` : ""}
                        {`{{${variable.name}}}`}
                      </FieldLabel>
                      <input
                        id={id}
                        value={draft.samples[variable.key] ?? ""}
                        maxLength={1024}
                        aria-invalid={field.invalid}
                        aria-describedby={field.describedBy}
                        onChange={(event) =>
                          onChange({
                            samples: {
                              ...draft.samples,
                              [variable.key]: event.target.value,
                            },
                          })
                        }
                        placeholder="Example"
                        className={`${fieldClass} w-full`}
                      />
                    </>
                  )}
                </Field>
              );
            })}
          </fieldset>
        );
      })}
    </EditorCard>
  );
}
