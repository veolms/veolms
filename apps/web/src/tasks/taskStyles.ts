// `!` on type: foundation.css has an unlayered `font: inherit` for controls.
/** A grey circle a step off the ground it sits on, or it has no circle. */
export const taskCircleClasses =
  "bg-[color-mix(in_srgb,var(--text)_14%,var(--surface-strong))]";
/** The same, around a `PersonFace`. */
export const taskFaceClasses =
  "flex *:bg-[color-mix(in_srgb,var(--text)_14%,var(--surface-strong))]!";

export const taskFieldShape =
  "h-11 w-full rounded-xl border-0 px-4 text-[0.95rem]! text-(--text) outline-none ring-1 ring-[color-mix(in_srgb,var(--text)_10%,transparent)] ring-inset placeholder:text-(--muted) focus-visible:ring-2 focus-visible:ring-(--accent) supports-[-webkit-touch-callout:none]:text-base!";
export const taskFieldClasses = `${taskFieldShape} bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))]`;

export const taskLabelClasses = "text-xs font-semibold text-(--text-secondary)";

export const taskIconButtonClasses =
  "grid size-8 shrink-0 place-items-center rounded-lg text-(--muted) transition-colors hover:bg-(--hover) hover:text-(--text) disabled:pointer-events-none disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-(--accent)";

export const taskSendClasses =
  "inline-flex h-10 shrink-0 items-center gap-2 rounded-lg bg-(--accent) px-4 text-sm! font-semibold! text-(--on-accent) transition-[background-color,opacity] hover:bg-(--accent-hover) disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";

export const taskQuietClasses =
  "inline-flex h-10 shrink-0 items-center gap-2 rounded-lg bg-(--surface) px-3.5 text-sm! font-semibold! text-(--text-secondary) ring-1 ring-[color-mix(in_srgb,var(--text)_10%,transparent)] ring-inset transition-colors hover:bg-(--hover) hover:text-(--text) disabled:cursor-not-allowed disabled:opacity-45";

/**
 * A control of a task that is being saved. It keeps its place and the focus,
 * and dims only if the answer is slow.
 */
export const taskRestingClasses =
  "aria-disabled:cursor-progress aria-disabled:opacity-55 aria-disabled:transition-opacity aria-disabled:delay-300";
