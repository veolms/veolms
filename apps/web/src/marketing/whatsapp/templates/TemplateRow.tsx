import type { WhatsAppTemplateSummary } from "@veolms/contracts";
import { CopyIcon as Copy } from "@phosphor-icons/react/Copy";
import { DotsThreeIcon as Dots } from "@phosphor-icons/react/DotsThree";
import { LockSimpleIcon as Lock } from "@phosphor-icons/react/LockSimple";
import { PaperPlaneRightIcon as Send } from "@phosphor-icons/react/PaperPlaneRight";
import { PencilSimpleIcon as Pencil } from "@phosphor-icons/react/PencilSimple";
import { TranslateIcon as Translate } from "@phosphor-icons/react/Translate";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../../components/ui/dropdown-menu";
import {
  CATEGORY_LABELS,
  canEditTemplate,
  formatWhen,
  languageName,
  templateStatusLabel,
  templateStatusTone,
} from "../whatsappHelpers";
import { StatusChip } from "../whatsappUi";
import type { TemplateDialog } from "./TemplateDialogs";

/** The columns of the wide list; the header row uses the same. */
export const templateColumnsClass =
  "@3xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1fr)]";

export interface TemplateRowProps {
  template: WhatsAppTemplateSummary;
  onOpen: () => void;
  onEdit: () => void;
  onUse: () => void;
  onDialog: (dialog: TemplateDialog) => void;
}

function RowMenu({
  template,
  onEdit,
  onUse,
  onDialog,
}: Omit<TemplateRowProps, "onOpen">) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Actions for ${template.name}`}
        className="grid size-10 cursor-pointer place-items-center rounded-lg border-none bg-transparent text-(--muted) hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
      >
        <Dots size={20} weight="bold" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {canEditTemplate(template) ? (
          <DropdownMenuItem dismissBeforeClick onClick={onEdit}>
            <Pencil />
            Edit
          </DropdownMenuItem>
        ) : null}
        {template.editable ? (
          <>
            <DropdownMenuItem
              dismissBeforeClick
              onClick={() => onDialog({ kind: "duplicate", template })}
            >
              <Copy />
              Duplicate
            </DropdownMenuItem>
            <DropdownMenuItem
              dismissBeforeClick
              onClick={() => onDialog({ kind: "language", template })}
            >
              <Translate />
              Add a language
            </DropdownMenuItem>
          </>
        ) : null}
        {template.status === "approved" ? (
          <DropdownMenuItem dismissBeforeClick onClick={onUse}>
            <Send />
            Use in a message
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          dismissBeforeClick
          onClick={() => onDialog({ kind: "delete", template })}
          className="text-rose-500 data-highlighted:text-rose-500"
        >
          <Trash />
          Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TemplateRow({ onOpen, ...props }: TemplateRowProps) {
  const { template } = props;
  return (
    <li className="relative flex items-center gap-1 pr-2 sm:pr-4">
      <button
        type="button"
        onClick={onOpen}
        className={`grid min-w-0 flex-1 cursor-pointer gap-x-4 gap-y-1 border-none bg-transparent py-3.5 pr-1 pl-4 text-left transition-colors hover:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--text)_4%,transparent)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent) sm:pl-7 @3xl:items-center ${templateColumnsClass}`}
      >
        <span className="min-w-0">
          <span className="block text-sm font-semibold break-all text-(--text)">
            {template.name || "Untitled template"}
          </span>
          {template.locked ? (
            <span className="mt-0.5 flex items-center gap-1 text-xs text-(--muted)">
              <Lock size={12} aria-hidden="true" />
              Used for sign-in codes
            </span>
          ) : !template.editable ? (
            <span className="mt-0.5 block text-xs text-(--muted)">
              View only
            </span>
          ) : null}
        </span>
        <span className="text-xs text-(--muted) @3xl:text-[13px]">
          <span className="sr-only">Category: </span>
          {CATEGORY_LABELS[template.category]}
        </span>
        <span className="text-xs text-(--muted) @3xl:text-[13px]">
          <span className="sr-only">Language: </span>
          {languageName(template.language)}
        </span>
        <span className="flex min-w-0">
          <StatusChip
            tone={templateStatusTone(template.status, template.quality)}
          >
            {templateStatusLabel(template.status, template.quality)}
          </StatusChip>
        </span>
        <span className="text-xs text-(--muted)">
          <span className="@3xl:sr-only">Edited </span>
          {formatWhen(template.updatedAt)}
        </span>
      </button>
      <span className="grid w-10 shrink-0 place-items-center">
        {template.locked ? null : <RowMenu {...props} />}
      </span>
    </li>
  );
}
