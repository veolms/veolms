import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { Button } from "../../components/Button";
import { KeptWorkNotice } from "../../editing/drafts";
import type { LessonSaveProblem } from "./useLessonEditFields";

const BAR =
  "flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-2.5 text-sm";

export interface LessonEditNoticesProps {
  problem: LessonSaveProblem | null;
  onDismissProblem: () => void;
  /** Reloads the page; the unsaved fields are kept and offered back. */
  onReload: () => void;
}

/**
 * What the page has to say under the top bar: a save that was refused or
 * failed, and unsaved work kept on this computer (see `KeptWorkNotice`).
 */
export function LessonEditNotices({
  problem,
  onDismissProblem,
  onReload,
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
      <KeptWorkNotice />
    </>
  );
}
