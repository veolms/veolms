import type {
  WhatsAppStarterTemplate,
  WhatsAppTemplateDraft,
} from "@veolms/contracts";
import { NotePencilIcon as NotePencil } from "@phosphor-icons/react/NotePencil";
import { useState } from "react";

import { cn } from "../../../lib/utils";
import { ConfirmActionModal } from "../../../shell/ConfirmActionModal";
import { WhatsAppPreview } from "../preview/WhatsAppPreview";

/** Choose a ready message, seeing it as a student would. */
export function ExamplesDialog({
  examples,
  onClose,
  onPick,
}: {
  examples: readonly WhatsAppStarterTemplate[];
  onClose: () => void;
  onPick: (draft: WhatsAppTemplateDraft) => void;
}) {
  const [chosenId, setChosenId] = useState(examples[0]?.id);
  const chosen = examples.find((example) => example.id === chosenId);
  if (!chosen) return null;
  return (
    <ConfirmActionModal
      id="whatsapp-examples"
      isOpen
      onClose={onClose}
      onConfirm={() => onPick(chosen.draft)}
      icon={NotePencil}
      title="Start with an example"
      description="You can change every word."
      cancelLabel="Cancel"
      confirmLabel="Use this example"
      pendingLabel="Opening…"
    >
      <fieldset className="m-0 grid max-h-52 min-w-0 gap-1 overflow-y-auto overscroll-contain border-0 p-0">
        <legend className="sr-only">Examples</legend>
        {examples.map((example) => (
          <label
            key={example.id}
            className={cn(
              "relative block min-h-11 cursor-pointer rounded-lg px-3 py-1.5 text-left has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-(--accent)",
              example.id === chosen.id
                ? "bg-(--accent)/12"
                : "hover:bg-(--hover)",
            )}
          >
            <input
              type="radio"
              name="whatsapp-example"
              checked={example.id === chosen.id}
              onChange={() => setChosenId(example.id)}
              className="absolute inset-0 m-0 size-full cursor-pointer opacity-0"
            />
            <span className="block text-[13px] font-semibold text-(--text)">
              {example.title}
            </span>
            <span className="block text-[12px] text-(--muted)">
              {example.description}
            </span>
          </label>
        ))}
      </fieldset>
      <WhatsAppPreview draft={chosen.draft} className="mx-auto" />
    </ConfirmActionModal>
  );
}
