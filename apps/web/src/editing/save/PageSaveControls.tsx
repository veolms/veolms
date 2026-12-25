import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { FloppyDiskIcon as FloppyDisk } from "@phosphor-icons/react/FloppyDisk";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { useState } from "react";
import { Button, buttonClassName } from "../../components/Button";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "../../components/ui/popover";
import { cn } from "../../lib/utils";
import { usePageHistory } from "../history";
import { usePageSave, usePageSaveInternals } from "./PageSaveProvider";
import type { PageSaveState } from "./types";

export interface PageSaveControlsProps {
  layout?: "bar" | "undoOnly" | "saveOnly";
  /** Hides Undo/Redo below `sm` when the part header shows `undoOnly`. */
  splitOnPhone?: boolean;
  className?: string;
}

/** Below `sm` each state is its icon only: the words stay as its name. */
const SAVE_BUTTON_CLASS =
  "h-8.5 px-3 text-[0.84rem] max-sm:size-11 max-sm:px-0";
const PHONE_HIDDEN_WORDS = "max-sm:sr-only";

const HISTORY_BUTTON_CLASS =
  "inline-flex size-8.5 shrink-0 cursor-pointer items-center justify-center rounded-lg text-(--text-secondary) transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:pointer-events-none disabled:opacity-40 max-sm:size-11";

function statusAnnouncement(state: PageSaveState): string {
  switch (state.kind) {
    case "saved":
      return "Saved";
    case "notKept":
      return "Not saved yet";
    case "unsaved":
      return `${state.count} ${state.count === 1 ? "unsaved change" : "unsaved changes"}`;
    case "saving":
      return "Saving…";
    case "failed":
      return "Save failed";
    case "changedElsewhere":
      return "Changed elsewhere";
  }
}

/**
 * Header Undo, Redo and Save cluster (or its halves for the phone layout:
 * Save in the top bar, Undo/Redo in the part header).
 */
export function PageSaveControls({
  layout = "bar",
  splitOnPhone = false,
  className,
}: PageSaveControlsProps) {
  const { state, save } = usePageSave();
  const internals = usePageSaveInternals();
  const { canUndo, canRedo, undoLabel, redoLabel, undo, redo, said } =
    usePageHistory();
  const [failuresOpen, setFailuresOpen] = useState(false);
  // The list belongs to one failed save: it never opens again by itself.
  const [failedKind, setFailedKind] = useState(state.kind);
  if (failedKind !== state.kind) {
    setFailedKind(state.kind);
    if (state.kind !== "failed" && failuresOpen) setFailuresOpen(false);
  }

  const showUndo = layout !== "saveOnly";
  const showSave = layout !== "undoOnly";

  return (
    <div className={cn("flex shrink-0 items-center gap-1.5", className)}>
      {showUndo ? (
        <div
          // Undo and Redo work on the open question: pressing them must not
          // close it, or the person never sees the value come back.
          data-keeps-question-open
          className={cn(
            "flex items-center gap-0.5",
            splitOnPhone && "max-sm:hidden",
          )}
        >
          {said ? (
            <span
              role="status"
              aria-live="polite"
              className="mr-1 max-w-44 truncate text-[0.75rem] font-medium text-(--text-secondary) max-md:max-w-28"
            >
              {said}
            </span>
          ) : (
            <span role="status" aria-live="polite" className="sr-only" />
          )}
          <button
            type="button"
            aria-label="Undo"
            title={undoLabel ?? "Undo"}
            disabled={!canUndo}
            onClick={() => void undo()}
            className={HISTORY_BUTTON_CLASS}
          >
            <ArrowCounterClockwise size={16} weight="bold" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Redo"
            title={redoLabel ?? "Redo"}
            disabled={!canRedo}
            onClick={() => void redo()}
            className={HISTORY_BUTTON_CLASS}
          >
            <ArrowClockwise size={16} weight="bold" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {showSave ? (
        <div className="flex items-center gap-1.5">
          <span role="status" aria-label="Save state" className="sr-only">
            {statusAnnouncement(state)}
          </span>

          {state.kind === "saved" ? (
            <Button
              variant="resting"
              elevation="flat"
              disabled
              aria-label="Save"
              className={SAVE_BUTTON_CLASS}
            >
              <Check size={16} weight="bold" aria-hidden="true" />
              <span className={PHONE_HIDDEN_WORDS}>Saved</span>
            </Button>
          ) : state.kind === "notKept" ? (
            <Button
              variant="resting"
              elevation="flat"
              disabled
              aria-label="Not saved yet"
              className={SAVE_BUTTON_CLASS}
            >
              <WarningCircle size={16} weight="bold" aria-hidden="true" />
              <span className={PHONE_HIDDEN_WORDS}>Not saved yet</span>
            </Button>
          ) : state.kind === "unsaved" ? (
            <Button
              variant="primary"
              elevation="flat"
              aria-label="Save"
              onClick={() => void save()}
              className={cn(SAVE_BUTTON_CLASS, "relative")}
            >
              <FloppyDisk size={16} weight="bold" aria-hidden="true" />
              <span
                className={PHONE_HIDDEN_WORDS}
              >{`Save · ${state.count}`}</span>
              <span
                aria-hidden="true"
                className="absolute top-1 right-1 min-w-4 rounded-full bg-(--canvas) px-1 text-[0.62rem] leading-4 font-bold text-(--accent) sm:hidden"
              >
                {state.count}
              </span>
            </Button>
          ) : state.kind === "saving" ? (
            <Button
              variant="primary"
              elevation="flat"
              disabled
              aria-label="Save"
              className={SAVE_BUTTON_CLASS}
            >
              <LoadingSpinnerIcon size={16} />
              <span className={PHONE_HIDDEN_WORDS}>Saving…</span>
            </Button>
          ) : state.kind === "failed" ? (
            <>
              {/* Opens on a click; outside click or Escape closes it. */}
              <Popover
                open={failuresOpen}
                onOpenChange={setFailuresOpen}
                backDismiss={false}
              >
                <PopoverTrigger
                  aria-label="Save"
                  className={buttonClassName({
                    variant: "danger",
                    elevation: "flat",
                    className: cn(SAVE_BUTTON_CLASS, "cursor-pointer"),
                  })}
                >
                  <WarningCircle size={16} weight="bold" aria-hidden="true" />
                  <span className={PHONE_HIDDEN_WORDS}>Save failed</span>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-72 p-3">
                  <PopoverTitle className="mb-2 text-[0.84rem]">
                    Could not save everything
                  </PopoverTitle>
                  <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[0.8rem] text-(--text-secondary)">
                    {state.failures.map((failure, index) => (
                      <li key={`${failure.label}:${index}`}>
                        <span className="font-semibold text-(--text)">
                          {failure.label}:
                        </span>{" "}
                        {failure.reason}
                      </li>
                    ))}
                  </ul>
                </PopoverContent>
              </Popover>
              <Button
                variant="quiet"
                elevation="flat"
                aria-label="Try again"
                onClick={() => {
                  setFailuresOpen(false);
                  void save();
                }}
                className="h-8.5 px-2.5 text-[0.82rem] max-sm:size-11 max-sm:px-0"
              >
                <ArrowClockwise
                  size={16}
                  weight="bold"
                  aria-hidden="true"
                  className="sm:hidden"
                />
                <span className={PHONE_HIDDEN_WORDS}>Try again</span>
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="danger"
                elevation="flat"
                disabled
                aria-label="Changed elsewhere"
                className={SAVE_BUTTON_CLASS}
              >
                <WarningCircle size={16} weight="bold" aria-hidden="true" />
                <span className={PHONE_HIDDEN_WORDS}>Changed elsewhere</span>
              </Button>
              <Button
                variant="primary"
                elevation="flat"
                onClick={() => {
                  if (internals) internals.requestReload();
                  else window.location.reload();
                }}
                className="h-8.5 px-3 text-[0.84rem] max-sm:h-11 max-sm:px-2.5"
              >
                Reload
              </Button>
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}
