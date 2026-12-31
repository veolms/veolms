import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { ArrowRightIcon as ArrowRight } from "@phosphor-icons/react/ArrowRight";
import { ArrowsInSimpleIcon as ArrowsIn } from "@phosphor-icons/react/ArrowsInSimple";
import { ArrowsOutSimpleIcon as ArrowsOut } from "@phosphor-icons/react/ArrowsOutSimple";
import { CheckCircleIcon as CheckCircle } from "@phosphor-icons/react/CheckCircle";
import { Button } from "../../components/Button";
import { FOCUS_RING, HAIRLINE, IconAction } from "../shared/ui";
import {
  CHECKING_TEXT,
  DIFFERENT_TEXT,
  EARLIER_PASSED_TEXT,
  keptWords,
} from "./serverCheck";
import type { WorkspacePane } from "./useWorkspaceLayout";
import type { useSubmitWithRetry } from "./useSubmitWithRetry";

const PANE_NAMES: Record<WorkspacePane, string> = {
  problem: "the problem",
  editor: "the code editor",
  results: "the results",
};

/** Maximise or restore one pane (wider screens; a phone shows one at a time). */
export function MaximizeButton({
  pane,
  maximized,
  onToggle,
}: {
  pane: WorkspacePane;
  maximized: WorkspacePane | null;
  onToggle: (pane: WorkspacePane) => void;
}) {
  const isMax = maximized === pane;
  return (
    <span className="@max-2xl:hidden">
      <IconAction
        label={
          isMax ? `Restore ${PANE_NAMES[pane]}` : `Maximise ${PANE_NAMES[pane]}`
        }
        onClick={() => onToggle(pane)}
      >
        {isMax ? (
          <ArrowsIn size={15} weight="bold" aria-hidden="true" />
        ) : (
          <ArrowsOut size={15} weight="bold" aria-hidden="true" />
        )}
      </IconAction>
    </span>
  );
}

/** A bar between two panes that is dragged (or moved with arrow keys). */
export function Divider({
  axis,
  value,
  min,
  max,
  label,
  className,
  onPointerDown,
  onKeyDown,
  onReset,
  quiet = false,
}: {
  axis: "width" | "height";
  value: number;
  min: number;
  max: number;
  label: string;
  className: string;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  onReset: () => void;
  /** No line until it is touched. */
  quiet?: boolean;
}) {
  const vertical = axis === "width";
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={vertical ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(value)}
      aria-valuemin={min}
      aria-valuemax={max}
      title="Drag to resize. Double-click to reset."
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={onReset}
      className={`group relative z-[1] shrink-0 touch-none select-none ${FOCUS_RING} ${
        vertical ? "w-1.5 cursor-col-resize" : "h-1.5 cursor-row-resize"
      } ${className}`}
    >
      <span
        aria-hidden="true"
        className={`absolute ${quiet ? "" : "bg-[color-mix(in_srgb,var(--text)_9%,transparent)]"} transition-colors group-hover:bg-(--accent) group-focus-visible:bg-(--accent) group-active:bg-(--accent) ${
          vertical
            ? "inset-y-0 left-1/2 w-px -translate-x-1/2 group-hover:w-0.5"
            : "inset-x-0 top-1/2 h-px -translate-y-1/2 group-hover:h-0.5"
        }`}
      />
    </div>
  );
}

/** Over a preview: what staff are looking at, and that nothing is kept. */
export function PreviewBanner() {
  return (
    <div
      role="note"
      className="flex items-center gap-2.5 border-b border-[color-mix(in_srgb,var(--code-warn)_30%,transparent)] bg-[color-mix(in_srgb,var(--code-warn)_12%,transparent)] px-3.5 py-2 text-[0.8125rem] sm:px-5"
    >
      <Eye
        size={16}
        weight="bold"
        aria-hidden="true"
        className="shrink-0 text-(--code-warn)"
      />
      <p className="min-w-0 flex-1 text-(--text)">
        <b className="font-semibold">Student preview.</b>{" "}
        <span className="text-(--text-secondary)">
          The newest version, as a student will see it. Run and Submit work;
          nothing is saved, and students see it only once it is published.
        </span>
      </p>
    </div>
  );
}

export function OutcomeBar({
  outcome,
  onContinue,
  onReload,
}: {
  outcome: ReturnType<typeof useSubmitWithRetry>["outcome"];
  onContinue?: () => void;
  onReload: () => void;
}) {
  if (!outcome) return null;
  const base = `flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2.5 text-sm sm:px-5 ${HAIRLINE}`;
  if (outcome.kind === "passed" || outcome.kind === "earlierPassed") {
    return (
      <div
        className={`${base} bg-[color-mix(in_srgb,var(--code-pass)_11%,transparent)]`}
      >
        <CheckCircle
          size={18}
          weight="fill"
          aria-hidden="true"
          className="text-(--code-pass)"
        />
        <span
          className={`font-semibold text-(--text) ${outcome.kind === "earlierPassed" ? "min-w-0 flex-1" : ""}`}
        >
          {outcome.kind === "earlierPassed"
            ? EARLIER_PASSED_TEXT
            : outcome.response.totalCount === 0
              ? "Marked as done. Run it again any time."
              : `All ${outcome.response.totalCount} tests passed. Practice done.`}
        </span>
        {onContinue ? (
          <Button className="ml-auto h-9" onClick={onContinue}>
            Next lesson
            <ArrowRight size={16} weight="bold" aria-hidden="true" />
          </Button>
        ) : null}
      </div>
    );
  }
  if (outcome.kind === "checking") {
    return (
      <div
        role="status"
        className={`${base} bg-[color-mix(in_srgb,var(--text)_5%,transparent)]`}
      >
        <span className="font-semibold text-(--text)">{CHECKING_TEXT}</span>
      </div>
    );
  }
  if (outcome.kind === "failed" || outcome.kind === "different") {
    return (
      <div
        className={`${base} bg-[color-mix(in_srgb,var(--code-fail)_9%,transparent)]`}
      >
        <span className="font-semibold text-(--text)">
          {outcome.response.passedCount} of {outcome.response.totalCount} tests
          passed.
        </span>
        <span className="text-(--text-secondary)">
          {outcome.kind === "different"
            ? DIFFERENT_TEXT
            : "Fix the failing tests and submit again."}
        </span>
      </div>
    );
  }
  if (outcome.kind === "saving") {
    return (
      <div
        role="status"
        className={`${base} bg-[color-mix(in_srgb,var(--code-warn)_10%,transparent)]`}
      >
        <span className="font-semibold text-(--text)">
          {keptWords(outcome).title}
        </span>
        <span className="text-(--text-secondary)">
          {keptWords(outcome).text}
        </span>
      </div>
    );
  }
  if (outcome.kind === "updated") {
    return (
      <div
        role="alert"
        className={`${base} bg-[color-mix(in_srgb,var(--code-warn)_10%,transparent)]`}
      >
        <span className="text-(--text)">
          This exercise was just updated. Reload it to get the new tests; your
          code is kept.
        </span>
        <Button
          variant="quiet"
          elevation="flat"
          className="h-9"
          onClick={onReload}
        >
          Reload
        </Button>
      </div>
    );
  }
  return (
    <div
      role="alert"
      className={`${base} bg-[color-mix(in_srgb,var(--code-fail)_9%,transparent)]`}
    >
      <span className="text-(--text)">{outcome.message}</span>
    </div>
  );
}
