import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { Button } from "../../components/Button";
import type { LessonSaveProblem } from "./useLessonEditFields";

const BAR =
  "flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5 text-sm";

function formatSavedAt(savedAt: string) {
  const date = new Date(savedAt);
  return Number.isNaN(date.getTime())
    ? savedAt
    : date.toLocaleString(undefined, {
        dateStyle: "medium",
        timeStyle: "short",
      });
}

export interface LessonEditNoticesProps {
  problem: LessonSaveProblem | null;
  onDismissProblem: () => void;
  /** Reloads the page; the unsaved fields are kept and offered back. */
  onReload: () => void;
  outdatedDraft: { savedAt: string } | null;
  onRestoreDraft: () => void;
  onDiscardDraft: () => void;
}

/**
 * What the page has to say about the lesson fields, under the top bar: a
 * save that was refused or failed, and unsaved changes kept in this browser
 * from before someone else saved.
 */
export function LessonEditNotices({
  problem,
  onDismissProblem,
  onReload,
  outdatedDraft,
  onRestoreDraft,
  onDiscardDraft,
}: LessonEditNoticesProps) {
  return (
    <>
      {problem ? (
        <div
          role="alert"
          className={`${BAR} border-rose-500/25 bg-rose-500/10 text-(--text)`}
        >
          <WarningCircle
            size={18}
            weight="bold"
            className="shrink-0 text-rose-500"
            aria-hidden="true"
          />
          <p className="m-0 min-w-0 flex-1">{problem.message}</p>
          {problem.kind === "changedElsewhere" ? (
            <Button className="h-8 px-3" onClick={onReload}>
              Reload
            </Button>
          ) : null}
          <Button
            className="h-8 px-3"
            variant="quiet"
            elevation="flat"
            onClick={onDismissProblem}
          >
            Dismiss
          </Button>
        </div>
      ) : null}
      {outdatedDraft ? (
        <div
          role="status"
          className={`${BAR} border-(--border) bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] text-(--text)`}
        >
          <p className="m-0 min-w-0 flex-1">
            {`You have unsaved changes from ${formatSavedAt(outdatedDraft.savedAt)}, made before someone else saved. Restore them?`}
          </p>
          <Button className="h-8 px-3" onClick={onRestoreDraft}>
            Restore
          </Button>
          <Button
            className="h-8 px-3"
            variant="quiet"
            elevation="flat"
            onClick={onDiscardDraft}
          >
            Discard
          </Button>
        </div>
      ) : null}
    </>
  );
}
