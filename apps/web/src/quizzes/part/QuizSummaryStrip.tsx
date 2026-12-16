import type { Icon } from "@phosphor-icons/react";
import { CheckCircleIcon } from "@phosphor-icons/react/CheckCircle";
import { LightningIcon } from "@phosphor-icons/react/Lightning";
import { ListChecksIcon } from "@phosphor-icons/react/ListChecks";
import { LockKeyIcon } from "@phosphor-icons/react/LockKey";
import { TargetIcon } from "@phosphor-icons/react/Target";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { CATEGORY_LOOK } from "../categoryLook";

/** A soft glow in a colour; only these summary icons carry one. */
const glowOf = (colour: string) =>
  `0 0 14px color-mix(in srgb, ${colour} 40%, transparent)`;

function SummaryCard({
  icon: Glyph,
  label,
  value,
  colour,
  edge,
  onClick,
}: {
  icon: Icon;
  label: string;
  value: string;
  /** The icon badge's colour (a CSS colour value). */
  colour: string;
  /** A coloured edge on the card's left. */
  edge?: string;
  /** Makes the card a button (the count leads to the thing it counts). */
  onClick?: () => void;
}) {
  const Root = onClick ? "button" : "div";
  return (
    <Root
      type={onClick ? "button" : undefined}
      onClick={onClick}
      // Pressed while a question is open, it must not close that question.
      data-keeps-question-open={onClick ? "" : undefined}
      className={`le-card flex min-w-0 items-center gap-2.5 rounded-xl bg-(--le-card) px-3 py-2.5 ${
        onClick
          ? "cursor-pointer text-left transition-colors motion-reduce:transition-none hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
          : ""
      }`}
      style={edge ? { boxShadow: `inset 3px 0 0 ${edge}` } : undefined}
    >
      <span
        aria-hidden="true"
        className="inline-grid h-8 w-8 shrink-0 place-items-center rounded-full"
        style={{
          color: colour,
          background: `color-mix(in srgb, ${colour} 16%, transparent)`,
          boxShadow: glowOf(colour),
        }}
      >
        <Glyph size={16} weight="bold" />
      </span>
      <span className="grid min-w-0">
        <span className="truncate text-[0.6875rem] font-semibold text-(--le-text-4)">
          {label}
        </span>
        <span className="text-[1.0625rem] leading-tight font-bold text-(--text) tabular-nums">
          {value}
        </span>
      </span>
    </Root>
  );
}

/**
 * Five counts above the question list: how many questions and points, how
 * many a learner must know, whether the quiz is required, and how many
 * questions still need work.
 */
export function QuizSummaryStrip({
  questions,
  points,
  mustKnow,
  required,
  needsWork,
  onNeedsWork,
}: {
  questions: number;
  points: number;
  mustKnow: number;
  /** Left out when the quiz has no Required setting (a note's quiz). */
  required?: boolean;
  needsWork: number;
  /** Jumps to the first question that needs work. */
  onNeedsWork?: () => void;
}) {
  const core = CATEGORY_LOOK.core;
  return (
    <section
      aria-label="Quiz summary"
      className={`grid grid-cols-2 gap-2.5 ${
        // Four cards: two rows of two, then one row, never a lone card.
        required === undefined
          ? "sm:grid-cols-2 md:grid-cols-4"
          : "sm:grid-cols-3 xl:grid-cols-5"
      }`}
    >
      <SummaryCard
        icon={ListChecksIcon}
        label="Questions"
        value={String(questions)}
        colour="var(--accent)"
      />
      <SummaryCard
        icon={TargetIcon}
        label="Points"
        value={String(points)}
        colour="var(--part-quiz)"
      />
      <SummaryCard
        icon={LightningIcon}
        label="Must know"
        value={String(mustKnow)}
        colour={core.text}
        edge={core.bar}
      />
      {required === undefined ? null : (
        <SummaryCard
          icon={LockKeyIcon}
          label="Required"
          value={required ? "Yes" : "No"}
          colour="var(--accent)"
        />
      )}
      <SummaryCard
        icon={needsWork > 0 ? WarningIcon : CheckCircleIcon}
        label="Needs work"
        value={String(needsWork)}
        colour={needsWork > 0 ? "var(--status-changes)" : "var(--status-live)"}
        onClick={needsWork > 0 ? onNeedsWork : undefined}
      />
    </section>
  );
}
