import { Button } from "../components/Button";
import type { WaitingChange } from "./workshopWaitingChange";

/** The panel's foot while a new time, session or price waits to go out. */
export function WorkshopWaitingFoot({
  change,
  problem,
  canSave,
  isBusy,
  isSaving,
  onSave,
  onPutBack,
}: {
  change: WaitingChange;
  /** What the waiting change still lacks. */
  problem: string | null;
  canSave: boolean;
  isBusy: boolean;
  isSaving: boolean;
  onSave: () => void;
  onPutBack: () => void;
}) {
  return (
    <section aria-label={change.title} className="grid gap-3">
      <div className="text-[13px] leading-5 text-(--muted)">
        <p className="m-0 mb-0.5 text-sm font-semibold text-(--text)">
          {change.title}
        </p>
        <p className="m-0">{problem ?? change.text}</p>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          variant="quiet"
          elevation="flat"
          className="bg-transparent! px-2.5! hover:bg-(--hover)!"
          onClick={onPutBack}
          disabled={isBusy}
        >
          Put it back
        </Button>
        <Button onClick={onSave} disabled={isBusy || !canSave}>
          {isSaving
            ? "Saving…"
            : change.tells > 0
              ? `Save and tell ${change.tells} ${change.tells === 1 ? "learner" : "learners"}`
              : "Save"}
        </Button>
      </div>
    </section>
  );
}
