import { whatsAppVariables } from "@veolms/contracts";

import { fieldClass } from "../../../workshops/workshopHelpers";
import type { DraftCardProps } from "./ContentCard";
import { Field } from "./problems";

/**
 * One example for each variable, so Meta can judge the message: the header's
 * and body's, or with `card` those of one carousel card.
 */
export function VariableSamples({
  draft,
  onChange,
  card,
}: DraftCardProps & { card?: number }) {
  const inside = card === undefined ? "" : `card.${card}.`;
  const groups = (["header", "body"] as const)
    .map((part) => ({
      title: part === "header" ? "Header" : "Body",
      // A website button's example is typed beside its address.
      variables: whatsAppVariables(draft).filter((variable) =>
        variable.key.startsWith(`${inside}${part}.`),
      ),
    }))
    .filter((group) => group.variables.length);
  if (!groups.length) return null;
  return (
    <section
      aria-label="Variable samples"
      className="grid min-w-0 gap-3 rounded-xl bg-[color-mix(in_srgb,var(--text)_5%,transparent)] p-3.5 sm:p-4"
    >
      <div>
        <h3 className="m-0 text-[13px] font-semibold text-(--text)">
          Variable samples
        </h3>
        <p className="mt-1 mb-0 text-[13px] leading-5 text-(--text)">
          Examples for Meta’s review only. Don’t use real student details.
        </p>
      </div>
      {groups.map(({ title, variables }) => (
        <fieldset key={title} className="m-0 grid min-w-0 gap-2 border-0 p-0">
          <legend className="mb-1.5 p-0 text-[13px] font-semibold text-(--text)">
            {title}
          </legend>
          {variables.map((variable) => {
            const name = `{{${variable.name}}}`;
            return (
              <Field key={variable.key} name={`samples.${variable.key}`}>
                {(field) => (
                  <div className="grid grid-cols-[minmax(4.5rem,1fr)_minmax(0,2.5fr)] gap-2">
                    <span
                      aria-hidden="true"
                      title={name}
                      className={`${fieldClass} flex items-center bg-transparent opacity-65`}
                    >
                      <span className="truncate">{name}</span>
                    </span>
                    <input
                      id={`whatsapp-sample-${variable.key}`}
                      value={draft.samples[variable.key] ?? ""}
                      maxLength={1024}
                      aria-label={`Sample for ${name}`}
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
                      placeholder={`Enter content for ${name}`}
                      className={`${fieldClass} w-full min-w-0`}
                    />
                  </div>
                )}
              </Field>
            );
          })}
        </fieldset>
      ))}
    </section>
  );
}
