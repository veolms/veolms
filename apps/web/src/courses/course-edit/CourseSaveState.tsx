import { SaveStateWords } from "./CourseEditTopBar";
import type { CourseSaveState as CourseSaveStateValue } from "./useCourseSaveState";

/**
 * The top bar's one save state for the whole course: "Saving…", "All
 * saved", "Save failed" (with "Try again" while a failed value is still
 * held) or "N changes waiting for you". Nothing before the course exists.
 */
export function CourseSaveState({ state }: { state: CourseSaveStateValue }) {
  if (state.kind === "none") return null;
  return (
    <span className="inline-flex items-center gap-2">
      <SaveStateWords status={state.kind} waiting={state.waiting} />
      {state.kind === "failed" && state.retry ? (
        <button
          type="button"
          onClick={state.retry}
          className="inline-flex h-7 shrink-0 items-center rounded-md px-2 text-[0.8125rem] font-semibold whitespace-nowrap text-(--accent) transition-colors duration-150 motion-reduce:transition-none hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) max-sm:h-11"
        >
          Try again
        </button>
      ) : null}
    </span>
  );
}
