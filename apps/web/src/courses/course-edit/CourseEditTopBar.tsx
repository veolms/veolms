import { useId, type ReactNode } from "react";
import { Link } from "react-router";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { CheckIcon as Check } from "@phosphor-icons/react/Check";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { ClockCountdownIcon as ClockCountdown } from "@phosphor-icons/react/ClockCountdown";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import { buttonClassName } from "../../components/Button";
import { StatusWord } from "../../components/lesson-editor/chips";
import { LESSON_EDITOR_HAIRLINE } from "../../components/lesson-editor/partIdentity";

/** A top bar action without a fill ("Courses"). */
const QUIET_ACTION =
  "inline-flex h-8.5 shrink-0 items-center gap-1.75 rounded-lg px-3 text-[0.84rem] font-semibold whitespace-nowrap text-(--text-secondary) no-underline transition-colors motion-reduce:transition-none hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) max-sm:h-11 max-sm:min-w-11 max-sm:justify-center max-sm:px-2.5";

export type SaveStatus = "saving" | "saved" | "failed" | "waiting";

const SAVE_WORDS: Record<Exclude<SaveStatus, "waiting">, string> = {
  saving: "Saving…",
  saved: "All saved",
  failed: "Save failed",
};

/** "1 change waiting for you", "2 changes waiting for you". */
function waitingWords(waiting: number): string {
  return `${waiting} ${waiting === 1 ? "change" : "changes"} waiting for you`;
}

/**
 * The page's save state in words: "Saving…", "All saved", "Save failed" or
 * "N changes waiting for you" (money changes waiting for their own Save).
 * The words cross-fade (150 ms) when they change.
 */
export function SaveStateWords({
  status,
  waiting = 0,
}: {
  status: SaveStatus;
  /** How many changes wait, with status "waiting". */
  waiting?: number;
}) {
  const reduced = useReducedMotion();
  const Glyph =
    status === "saving"
      ? CircleNotch
      : status === "failed"
        ? WarningCircle
        : status === "waiting"
          ? ClockCountdown
          : Check;
  const words =
    status === "waiting" ? waitingWords(waiting) : SAVE_WORDS[status];
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={words}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: reduced ? 0 : 0.15 }}
        className={`inline-flex items-center gap-1.5 text-[0.8125rem] font-semibold whitespace-nowrap ${
          status === "failed"
            ? "text-(--danger)"
            : status === "waiting"
              ? "text-(--status-changes)"
              : "text-(--text-secondary)"
        }`}
      >
        <Glyph
          size={14}
          weight="bold"
          aria-hidden="true"
          className={
            status === "saving"
              ? "animate-spin motion-reduce:animate-none"
              : undefined
          }
        />
        {words}
      </motion.span>
    </AnimatePresence>
  );
}

/**
 * The slot the save state sits in; its words are read out when they
 * change. The action beside them ("Try again") sits outside the live
 * region, so it is not read with every change.
 */
export function SaveStateSlot({
  children,
  action,
  className = "",
}: {
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex shrink-0 items-center gap-2 ${className}`}>
      <div role="status" aria-label="Save state" className="flex items-center">
        {children}
      </div>
      {action}
    </div>
  );
}

export interface CourseEditTopBarProps {
  /** The saved title; null before the course exists. */
  title: string | null;
  /** null before the course exists (no status word then). */
  isPublished: boolean | null;
  saveState: ReactNode;
  /** Beside the save state, outside its live region ("Try again"). */
  saveAction?: ReactNode;
  onPreview?: () => void;
  /** Why "Preview as learner" is off; it is on when this is not given. */
  previewOffReason?: string;
}

/**
 * The Edit Course top bar: back to the course list, the course's title,
 * its status, the save state and "Preview as learner".
 */
export function CourseEditTopBar({
  title,
  isPublished,
  saveState,
  saveAction,
  onPreview,
  previewOffReason,
}: CourseEditTopBarProps) {
  const reasonId = useId();
  const previewOff = Boolean(previewOffReason) || !onPreview;
  return (
    // An explicit banner: inside the shell's <main> a <header> is not one.
    <header
      role="banner"
      className={`lesson-editor-chrome flex h-14 shrink-0 items-center gap-2 border-b bg-(--header) pr-3 pl-2.5 sm:gap-3 ${LESSON_EDITOR_HAIRLINE}`}
    >
      <Link to="/courses" className={QUIET_ACTION}>
        <ArrowLeft size={16} weight="bold" aria-hidden="true" />
        <span className="max-sm:sr-only">Courses</span>
      </Link>
      <span
        aria-hidden="true"
        className="h-5 w-px shrink-0 bg-[color-mix(in_srgb,var(--text)_9%,transparent)]"
      />
      <div className="flex min-w-0 flex-1 items-center justify-center gap-3">
        <p className="m-0 min-w-0 truncate text-[0.9375rem] font-bold text-(--text)">
          {title || "New course"}
        </p>
      </div>
      {isPublished === null ? null : (
        <span className="flex shrink-0 items-center gap-3">
          {isPublished ? (
            <StatusWord tone="live">Published</StatusWord>
          ) : (
            <StatusWord tone="draft">Draft</StatusWord>
          )}
          {/* The hairline between the status and the save state (from
              1024 px, where the save state sits in this bar). */}
          <span
            aria-hidden="true"
            className="h-4 w-px bg-[color-mix(in_srgb,var(--text)_12%,transparent)] max-lg:hidden"
          />
        </span>
      )}
      {/* Below 1024 px the save state sits beside the parts button. */}
      <SaveStateSlot className="max-lg:hidden" action={saveAction}>
        {saveState}
      </SaveStateSlot>
      <button
        type="button"
        onClick={previewOff ? undefined : onPreview}
        disabled={previewOff}
        title={previewOffReason}
        aria-describedby={previewOffReason ? reasonId : undefined}
        data-control-radius-action
        className={buttonClassName({
          variant: "helper",
          elevation: "flat",
          className:
            "h-8.5 px-3 text-[0.84rem] max-sm:h-11 max-sm:w-11 max-sm:px-0",
        })}
      >
        <Eye size={16} weight="bold" aria-hidden="true" />
        <span className="max-md:sr-only">Preview as learner</span>
      </button>
      {previewOffReason ? (
        <span
          id={reasonId}
          className="shrink-0 text-[0.78rem] font-medium whitespace-nowrap text-(--muted) max-md:max-w-24 max-md:text-[0.72rem] max-md:leading-tight max-md:whitespace-normal"
        >
          {previewOffReason}
        </span>
      ) : null}
    </header>
  );
}
