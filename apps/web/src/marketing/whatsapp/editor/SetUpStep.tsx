import {
  WHATSAPP_STARTER_TEMPLATES,
  WHATSAPP_TEMPLATE_CATEGORIES,
  type WhatsAppTemplateDraft,
} from "@veolms/contracts";
import { NotePencilIcon as NotePencil } from "@phosphor-icons/react/NotePencil";
import { useState } from "react";

import { Button } from "../../../components/Button";
import { cn } from "../../../lib/utils";
import { surfaceClass } from "../../../workshops/workshopHelpers";
import { CATEGORY_LABELS } from "../whatsappHelpers";
import { EditorCard, TextLink } from "../../marketingUi";
import { ExamplesDialog } from "./ExamplesDialog";
import { withType } from "./templateDraft";
import {
  CATEGORY_ICONS,
  TEMPLATE_TYPES,
  type TemplateType,
} from "./templateTypes";

/** Meta's first step: the category as one joined bar, then its types. */
export function SetUpStep({
  draft,
  type,
  onChange,
  onType,
  onExample,
  locked,
}: {
  draft: WhatsAppTemplateDraft;
  type: TemplateType;
  onChange: (draft: WhatsAppTemplateDraft) => void;
  onType: (type: TemplateType) => void;
  onExample: (draft: WhatsAppTemplateDraft) => void;
  /** A template already sent to Meta keeps its category and type. */
  locked: boolean;
}) {
  const [browsing, setBrowsing] = useState(false);
  // A marketing template starts empty.
  const examples =
    draft.category === "marketing"
      ? []
      : WHATSAPP_STARTER_TEMPLATES.filter(
          (starter) => starter.draft.category === draft.category,
        );

  function choose(category: WhatsAppTemplateDraft["category"], id: string) {
    const next = TEMPLATE_TYPES[category].find((item) => item.id === id)!;
    onType(next);
    if (next.kind) onChange(withType(draft, category, next.kind));
  }

  return (
    <>
      <EditorCard
        title="Set up your template"
        description={
          locked ? (
            "Fixed once Meta has the template."
          ) : (
            <>
              Pick what fits your message.{" "}
              <TextLink href="https://developers.facebook.com/docs/whatsapp/updates-to-pricing/new-template-guidelines/">
                About categories
              </TextLink>
            </>
          )
        }
        className="gap-3"
      >
        <fieldset
          disabled={locked}
          className="m-0 flex min-w-0 overflow-hidden rounded-xl border border-solid border-[color-mix(in_srgb,var(--text)_16%,transparent)] p-0"
        >
          <legend className="sr-only">Category</legend>
          {WHATSAPP_TEMPLATE_CATEGORIES.map((category, index) => {
            const Icon = CATEGORY_ICONS[category];
            const checked = draft.category === category;
            return (
              <label
                key={category}
                className={cn(
                  "relative flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 px-1.5 text-[13px] font-semibold text-(--text) transition-colors sm:min-h-10 sm:text-sm",
                  "has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-(--accent)",
                  index > 0 &&
                    "border-l border-[color-mix(in_srgb,var(--text)_16%,transparent)]",
                  checked
                    ? "bg-[color-mix(in_srgb,var(--text)_14%,transparent)]"
                    : "hover:bg-(--hover)",
                  locked ? "opacity-60" : "cursor-pointer",
                )}
              >
                <input
                  type="radio"
                  name="whatsapp-category"
                  value={category}
                  checked={checked}
                  onChange={() =>
                    choose(category, TEMPLATE_TYPES[category][0]!.id)
                  }
                  className="absolute inset-0 m-0 size-full cursor-[inherit] opacity-0"
                />
                <Icon
                  size={18}
                  weight="fill"
                  aria-hidden="true"
                  className="hidden shrink-0 min-[400px]:block"
                />
                <span className="truncate">{CATEGORY_LABELS[category]}</span>
              </label>
            );
          })}
        </fieldset>
        <fieldset
          disabled={locked}
          className="-mx-2 my-0 grid min-w-0 gap-0.5 border-0 p-0"
        >
          <legend className="sr-only">Type of message</legend>
          {TEMPLATE_TYPES[draft.category].map((item) => {
            const checked = item.id === type.id;
            const hint = `whatsapp-type-${item.id}`;
            return (
              <label
                key={item.id}
                className={cn(
                  "relative flex min-w-0 items-center gap-2.5 rounded-lg px-2 py-2 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-(--accent)",
                  checked ? "bg-(--accent)/12" : "hover:bg-(--hover)",
                  locked ? "" : "cursor-pointer",
                )}
              >
                <input
                  type="radio"
                  name="whatsapp-type"
                  value={item.id}
                  checked={checked}
                  aria-describedby={hint}
                  onChange={() => choose(draft.category, item.id)}
                  className="absolute inset-0 m-0 size-full cursor-[inherit] opacity-0"
                />
                <span
                  aria-hidden="true"
                  className={cn(
                    "grid size-6 shrink-0 place-items-center rounded-full border border-solid",
                    checked
                      ? "border-(--accent) bg-(--accent)/15"
                      : "border-[color-mix(in_srgb,var(--text)_24%,transparent)]",
                  )}
                >
                  {checked ? (
                    <span className="size-3 rounded-full bg-(--accent)" />
                  ) : null}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm leading-5 text-(--text)">
                    {item.label}
                  </span>
                  <span
                    id={hint}
                    className="mt-0.5 block text-xs leading-4 text-(--muted)"
                  >
                    {item.line}
                    {checked && item.needs ? (
                      <span className="mt-1 block text-(--text)">
                        Needs {item.needs}. Make it in WhatsApp Manager, then
                        press Refresh on the template list.
                      </span>
                    ) : null}
                  </span>
                </span>
              </label>
            );
          })}
        </fieldset>
      </EditorCard>

      {!locked && examples.length ? (
        <section
          aria-labelledby="whatsapp-examples-title"
          className={cn(surfaceClass, "flex min-w-0 items-stretch")}
        >
          <span
            aria-hidden="true"
            className="hidden w-44 shrink-0 place-items-center bg-(--accent)/12 text-(--accent) sm:grid"
          >
            <NotePencil size={64} weight="duotone" />
          </span>
          <div className="grid min-w-0 flex-1 gap-3 p-4 sm:p-5">
            <div>
              <h2
                id="whatsapp-examples-title"
                className="m-0 text-base font-bold text-(--text)"
              >
                Start with a ready example
              </h2>
              <p className="mt-1.5 mb-0 text-sm leading-5 text-(--text)">
                Written for courses. Change any word.
              </p>
            </div>
            <Button
              variant="quiet"
              className="justify-self-end"
              onClick={() => setBrowsing(true)}
            >
              See examples
            </Button>
          </div>
        </section>
      ) : null}
      {browsing ? (
        <ExamplesDialog
          examples={examples}
          onClose={() => setBrowsing(false)}
          onPick={(example) => {
            setBrowsing(false);
            onExample(example);
          }}
        />
      ) : null}
    </>
  );
}
