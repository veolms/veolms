import {
  WHATSAPP_STARTER_TEMPLATES,
  WHATSAPP_TEMPLATE_CATEGORIES,
  type WhatsAppTemplateCategory,
  type WhatsAppTemplateDraft,
  type WhatsAppTemplateKind,
} from "@veolms/contracts";
import { BellIcon as Bell } from "@phosphor-icons/react/Bell";
import { KeyIcon as Key } from "@phosphor-icons/react/Key";
import { MegaphoneIcon as Megaphone } from "@phosphor-icons/react/Megaphone";

import { handleRovingTabKeyDown } from "../../../accessibility/rovingTabFocus";
import { cn } from "../../../lib/utils";
import { CATEGORY_LABELS, KIND_LABELS } from "../whatsappHelpers";
import { EditorCard } from "../whatsappUi";
import { withType } from "./templateDraft";

const CATEGORIES = {
  marketing: [Megaphone, "Offers, news and announcements."],
  utility: [Bell, "Updates about a course, order or account."],
  authentication: [Key, "Codes to verify a person."],
} as const;

const TYPES: Record<
  WhatsAppTemplateCategory,
  readonly (readonly [WhatsAppTemplateKind, string])[]
> = {
  marketing: [
    [
      "standard",
      "Send messages with media and customised buttons to engage your students.",
    ],
    ["limited_time_offer", "Show a countdown and an offer code."],
    ["carousel", "2 to 10 cards with pictures and buttons."],
  ],
  utility: [
    ["standard", "Send messages about an existing course, order or account."],
  ],
  authentication: [
    ["one_time_passcode", "Send codes to verify a sign-in or purchase."],
  ],
};

const choiceClass = (checked: boolean) =>
  cn(
    "cursor-pointer rounded-xl border text-left transition-colors focus-visible:outline-2 focus-visible:outline-(--accent)",
    checked
      ? "border-(--accent) bg-(--accent)/8"
      : "border-[color-mix(in_srgb,var(--text)_10%,transparent)] bg-transparent hover:border-(--accent)/40",
  );

export function SetUpStep({
  draft,
  onChange,
  onExample,
  locked,
}: {
  draft: WhatsAppTemplateDraft;
  onChange: (draft: WhatsAppTemplateDraft) => void;
  onExample: (draft: WhatsAppTemplateDraft) => void;
  /** A template already sent to Meta keeps its category and type. */
  locked: boolean;
}) {
  const examples = WHATSAPP_STARTER_TEMPLATES.filter(
    (starter) => starter.draft.category === draft.category,
  );
  return (
    <>
      <EditorCard
        title="Set up your template"
        description={
          locked
            ? "The category and type can't change once Meta has the template."
            : "Choose the category that matches what you are sending."
        }
      >
        <div
          role="radiogroup"
          aria-label="Category"
          className="grid gap-2 sm:grid-cols-3"
        >
          {WHATSAPP_TEMPLATE_CATEGORIES.map((category) => {
            const [Icon, line] = CATEGORIES[category];
            const checked = draft.category === category;
            return (
              <button
                key={category}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                disabled={locked}
                onKeyDown={handleRovingTabKeyDown}
                onClick={() =>
                  !checked &&
                  onChange(withType(draft, category, TYPES[category][0]![0]))
                }
                className={cn(
                  choiceClass(checked),
                  "grid content-start gap-1.5 p-3.5 disabled:cursor-default",
                )}
              >
                <Icon size={22} weight="duotone" className="text-(--accent)" />
                <span className="text-sm font-semibold text-(--text)">
                  {CATEGORY_LABELS[category]}
                </span>
                <span className="text-[12px] leading-snug text-(--muted)">
                  {line}
                </span>
              </button>
            );
          })}
        </div>
        <div role="radiogroup" aria-label="Type" className="grid gap-2">
          {TYPES[draft.category].map(([kind, line]) => {
            const checked = draft.kind === kind;
            return (
              <button
                key={kind}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                disabled={locked}
                onKeyDown={handleRovingTabKeyDown}
                onClick={() =>
                  !checked && onChange(withType(draft, draft.category, kind))
                }
                className={cn(
                  choiceClass(checked),
                  "flex items-start gap-3 px-3.5 py-3 disabled:cursor-default",
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "mt-0.5 size-4 shrink-0 rounded-full border-2",
                    checked
                      ? "border-(--accent) bg-(--accent) shadow-[inset_0_0_0_3px_var(--surface)]"
                      : "border-[color-mix(in_srgb,var(--text)_28%,transparent)]",
                  )}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-(--text)">
                    {KIND_LABELS[kind]}
                  </span>
                  <span className="block text-[12px] leading-snug text-(--muted)">
                    {line}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </EditorCard>

      {!locked && examples.length ? (
        <EditorCard
          title="Or start from an example"
          description="It fills the next step. You can change every word."
        >
          <ul className="m-0 grid list-none gap-2 p-0 sm:grid-cols-2">
            {examples.map((starter) => (
              <li key={starter.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onExample(starter.draft)}
                  className={cn(
                    choiceClass(false),
                    "grid size-full content-start gap-1 p-3",
                  )}
                >
                  <span className="text-[13px] font-semibold text-(--text)">
                    {starter.title}
                  </span>
                  <span className="text-[12px] leading-snug text-(--muted)">
                    {starter.description}
                  </span>
                  <span className="mt-1 line-clamp-3 rounded-lg bg-[color-mix(in_srgb,var(--text)_5%,transparent)] px-2.5 py-2 text-[12px] leading-snug text-(--text-secondary,var(--text))">
                    {starter.draft.body}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </EditorCard>
      ) : null}
    </>
  );
}
