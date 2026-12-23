import { ChatTextIcon as ChatText } from "@phosphor-icons/react/ChatText";
import { useState } from "react";

import { InfiniteListEnd } from "../../../components/InfiniteListEnd";
import { useDebounce } from "../../../hooks/useDebounce";
import { cn } from "../../../lib/utils";
import {
  useWhatsAppTemplate,
  useWhatsAppTemplates,
} from "../../../services/whatsapp-marketing";
import { ConfirmActionModal } from "../../../shell/ConfirmActionModal";
import { fieldClass } from "../../../workshops/workshopHelpers";
import { previewDraftOf } from "../editor/templateDraft";
import { WhatsAppPreview } from "../preview/WhatsAppPreview";
import {
  CATEGORY_LABELS,
  WHATSAPP_NEW_TEMPLATE_PATH,
  languageName,
} from "../whatsappHelpers";
import type { WhatsAppScreenProps } from "../whatsappTypes";

export interface PickedTemplate {
  id: string;
  name: string;
}

/** Choose an active template: search, a small preview, or make one. */
export function TemplatePickerDialog({
  isPending,
  confirmLabel,
  initialId = null,
  onClose,
  onPick,
  onNavigatePage,
}: Pick<WhatsAppScreenProps, "onNavigatePage"> & {
  isPending: boolean;
  confirmLabel: string;
  initialId?: string | null;
  onClose: () => void;
  onPick: (template: PickedTemplate) => void;
}) {
  const [search, setSearch] = useState("");
  const query = useDebounce(search, 300).trim();
  const list = useWhatsAppTemplates({
    status: "approved",
    search: query || undefined,
  });
  const templates = (
    list.data?.pages.flatMap((page) => page.templates) ?? []
  ).filter((template) => !template.locked);
  const [chosenId, setChosenId] = useState(initialId);
  const chosen = useWhatsAppTemplate(chosenId);

  return (
    <ConfirmActionModal
      id="whatsapp-template-picker"
      isOpen
      isPending={isPending}
      confirmDisabled={!chosen.data}
      onClose={onClose}
      onConfirm={() => {
        if (chosen.data) onPick(chosen.data);
      }}
      icon={ChatText}
      title="Choose a template"
      description="Only templates Meta has made active can be sent."
      cancelLabel="Cancel"
      confirmLabel={confirmLabel}
      pendingLabel="Just a moment…"
    >
      <input
        type="search"
        value={search}
        maxLength={100}
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Search active templates"
        aria-label="Search active templates"
        className={`${fieldClass} w-full`}
      />
      <div
        role="radiogroup"
        aria-label="Active templates"
        className="grid max-h-52 gap-1 overflow-y-auto overscroll-contain"
      >
        {templates.map((template) => (
          <button
            key={template.id}
            type="button"
            role="radio"
            aria-checked={chosenId === template.id}
            onClick={() => setChosenId(template.id)}
            className={cn(
              "min-h-11 cursor-pointer rounded-lg border px-3 py-1.5 text-left",
              chosenId === template.id
                ? "border-(--accent) bg-(--accent)/8"
                : "border-transparent bg-transparent hover:bg-(--hover)",
            )}
          >
            <span className="block text-[13px] font-semibold break-all text-(--text)">
              {template.name}
            </span>
            <span className="block text-[12px] text-(--muted)">
              {CATEGORY_LABELS[template.category]} ·{" "}
              {languageName(template.language)}
            </span>
          </button>
        ))}
        <InfiniteListEnd
          hasNextPage={list.hasNextPage}
          isFetchingNextPage={list.isFetchingNextPage}
          fetchNextPage={list.fetchNextPage}
          label="templates"
        />
      </div>
      {list.isPending ? (
        <p role="status" className="m-0 text-[13px] text-(--muted)">
          Loading templates…
        </p>
      ) : list.isError ? (
        <p role="alert" className="m-0 text-[13px] text-rose-500">
          The templates couldn’t load.
        </p>
      ) : templates.length === 0 ? (
        <p className="m-0 text-[13px] text-(--muted)">
          {query ? "No active template matches." : "No active template yet."}
        </p>
      ) : null}
      {chosen.data ? (
        <div className="max-h-56 overflow-y-auto rounded-2xl">
          <WhatsAppPreview
            draft={previewDraftOf(chosen.data)}
            headerUrl={chosen.data.headerMediaUrl}
            className="mx-auto"
          />
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => {
          onClose();
          // After the dialog's Back entry is gone.
          window.setTimeout(
            () => onNavigatePage?.(WHATSAPP_NEW_TEMPLATE_PATH),
            50,
          );
        }}
        className="min-h-10 cursor-pointer justify-self-start border-none bg-transparent p-0 text-[13px] font-semibold text-(--accent) hover:underline"
      >
        + Create template
      </button>
    </ConfirmActionModal>
  );
}
