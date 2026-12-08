import { ClockCounterClockwiseIcon as ClockCounterClockwise } from "@phosphor-icons/react/ClockCounterClockwise";
import { CodeIcon as Code } from "@phosphor-icons/react/Code";
import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import { WarningIcon as Warning } from "@phosphor-icons/react/Warning";
import type { Icon } from "@phosphor-icons/react";
import type { NoteBlock } from "@veolms/contracts";

/**
 * The headings of a note in the ideas look. The notes standard names the
 * end of a note: "Recap" and "Check yourself", then the folds "Mistakes to
 * avoid" and "Practice". Those names get a grey icon; the folds also say
 * how much they hold. Any other heading is drawn plainly.
 */

/** The look of a heading by level: level 1 and 2 match an idea's question. */
export const IDEAS_HEADING_CLASS = {
  1: "text-[clamp(1.5rem,4vw,1.8rem)] leading-tight font-bold tracking-tight",
  2: "text-[clamp(1.5rem,4vw,1.8rem)] leading-tight font-bold tracking-tight",
  3: "text-[1.15rem] leading-snug font-bold",
} as const;

/** Space around a heading by level: 32px down to what it heads. */
export const IDEAS_HEADING_SPACE = {
  1: "mt-16 mb-6.5 first:mt-0",
  2: "mt-16 mb-6.5 first:mt-0",
  3: "mt-4 first:mt-0",
} as const;

/** A heading that folds (Mistakes to avoid, Practice): one quiet row. */
export const IDEAS_FOLD_HEADING_CLASS = "text-[1.05rem] leading-7 font-bold";

/** The rows of folds: a line above the first, a line under each. */
export const IDEAS_FOLD_CLASS = `mt-20 border-y border-[color-mix(in_srgb,var(--text)_14%,transparent)] [[data-note-fold]+&]:mt-0 [[data-note-fold]+&]:border-t-0`;

/** The inside of an open fold. */
export const IDEAS_FOLD_BODY_CLASS =
  "gap-6.5! pt-1 pb-7.5 pl-8 text-[0.97em] leading-[1.7]";

const ICON: Record<string, Icon> = {
  recap: ClockCounterClockwise,
  "check yourself": ListChecks,
  "mistakes to avoid": Warning,
  practice: Code,
};

/** The grey icon in front of a standard heading, or null. */
export function IdeasHeadingIcon({
  text,
  fold,
}: {
  text: string;
  fold: boolean;
}) {
  const key = text.trim().toLowerCase();
  // Own keys only: a heading such as "constructor" must not find Object.
  if (!Object.prototype.hasOwnProperty.call(ICON, key)) return null;
  const HeadingIcon = ICON[key]!;
  return (
    <HeadingIcon
      aria-hidden="true"
      className={
        fold
          ? "size-5 shrink-0 text-(--muted)"
          : "mr-[0.45em] inline-block size-[0.8em] align-[-0.08em] text-(--muted)"
      }
    />
  );
}

/** What a standard fold holds, shown on its right: "3", "1 lab". */
export function ideasFoldCount(
  text: string,
  children: readonly NoteBlock[] | undefined,
): string | null {
  const name = text.trim().toLowerCase();
  const blocks = children ?? [];
  if (name === "mistakes to avoid") {
    const mistakes = blocks.filter(
      (block) =>
        block.type === "callout" &&
        typeof block.icon === "string" &&
        block.icon.startsWith("⚠"),
    ).length;
    return mistakes ? String(mistakes) : null;
  }
  if (name === "practice") {
    const labs = blocks.filter((block) => block.type === "lab").length;
    return labs ? `${labs} ${labs === 1 ? "lab" : "labs"}` : null;
  }
  return null;
}
