import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { cn } from "../../lib/utils";
import { ConfirmActionModal } from "../../shell/ConfirmActionModal";
import type { PendingDelete, RenameLine } from "./types";
import { countOf, renameLine } from "./usesLines";

/** What Save asks about before sending anything. */
export interface SaveQuestion {
  deletes: readonly PendingDelete[];
  /** Renames that other places show (`shownIn` above 0). */
  renames: readonly RenameLine[];
}

interface SaveDeletesDialogProps {
  /** Nothing shows while it is null. */
  question: SaveQuestion | null;
  onAnswer: (yes: boolean) => void;
}

/**
 * The question at Save: "Save and delete 2 things?" with one line per
 * waiting delete, then one per rename others show. With renames only:
 * "Save 1 rename?". Cancel saves nothing.
 */
export function SaveDeletesDialog({
  question,
  onAnswer,
}: SaveDeletesDialogProps) {
  const deletes = question?.deletes ?? [];
  const renames = question?.renames ?? [];
  const deleting = deletes.length > 0;
  return (
    <ConfirmActionModal
      id="page-save-deletes"
      isOpen={question !== null}
      onClose={() => onAnswer(false)}
      onConfirm={() => onAnswer(true)}
      icon={deleting ? Trash : PencilSimple}
      title={
        deleting
          ? `Save and delete ${countOf(deletes.length, "thing")}?`
          : `Save ${countOf(renames.length, "rename")}?`
      }
      description={
        <>
          {deletes.map((pending) => (
            <span key={pending.key} className="block break-words">
              {pending.label}
            </span>
          ))}
          {renames.map((rename, index) => (
            <span
              key={rename.id}
              className={cn(
                "block break-words",
                deleting && index === 0 && "mt-2",
              )}
            >
              {renameLine(rename.from, rename.to, rename.shownIn)}
            </span>
          ))}
        </>
      }
      cancelLabel="Cancel"
      confirmLabel={deleting ? "Save and delete" : "Save"}
      pendingLabel="Saving…"
      tone={deleting ? "danger" : "accent"}
    />
  );
}
