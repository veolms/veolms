import type { ReactNode } from "react";
import type { Icon } from "@phosphor-icons/react";
import { IconTile } from "../../components/lesson-editor/IconTile";
import type { TileColour } from "../../components/lesson-editor/partIdentity";

/**
 * The look coding practice shares with the lesson quiz: no card inside the
 * lesson card, hairlines from the text colour, status colours mixed with
 * the text colour so they read on every palette in light and dark.
 */
export const HAIRLINE =
  "border-[color-mix(in_srgb,var(--text)_9%,transparent)]";
export const CODE_TONES =
  "[--code-pass:color-mix(in_srgb,var(--success,#22c55e)_50%,var(--text))] [--code-fail:color-mix(in_srgb,var(--danger,#f43f5e)_68%,var(--text))] [--code-warn:color-mix(in_srgb,#f59e0b_50%,var(--text))]";
export const EYEBROW =
  "text-[0.6875rem] font-bold uppercase tracking-[0.14em] text-(--accent-ink,var(--accent))";
export const RAISED =
  "bg-(--card-surface-raised,var(--surface-strong)) ring-1 ring-inset ring-[color-mix(in_srgb,var(--text)_7%,transparent)]";
export const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)";
export const MONO = "font-mono";

export interface PanelTab<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
  /** Rail look: a small solid tile before the label. */
  tile?: { colour: TileColour; icon: Icon };
  /** Rail look: a count after the label, hidden from the tab's name. */
  count?: number;
  /** A count or status after the label ("3/5"). */
  badge?: ReactNode;
  disabled?: boolean;
}

const TAB_LOOKS = {
  underline: {
    strip: "min-h-11 gap-1 px-2 [scrollbar-width:none]",
    tab: "h-8 gap-1.5 rounded-md px-2.5",
    selected:
      "bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-(--text)",
    resting: "text-(--text-secondary) hover:bg-(--hover) hover:text-(--text)",
  },
  // The challenge's solving screen: words on a line, the open one underlined.
  calm: {
    strip: "gap-1 px-3.5 pt-2 [scrollbar-width:none] @max-[47.5rem]:px-2",
    tab: "relative min-h-11.5 px-2.5 text-[0.9375rem]!",
    selected:
      "text-(--text) after:absolute after:inset-x-2.5 after:bottom-0 after:h-0.75 after:rounded-t-[3px] after:bg-(--accent)",
    resting: "text-(--soft) hover:text-(--text)",
  },
  rail: {
    strip: "gap-1 overflow-y-hidden p-2 [scrollbar-width:thin]",
    tab: "h-9 gap-2.25 rounded-[10px] pr-3 pl-1.75 duration-150 motion-reduce:transition-none",
    selected: "bg-(--selected) text-(--text)",
    resting: "text-(--le-text-2) hover:bg-(--hover) hover:text-(--text)",
  },
} as const;

/**
 * A row of tabs. Arrow keys move between them, as screen-reader users
 * expect of a tablist; the panel it controls is `${idPrefix}-panel`.
 * "underline" is the learner's look; "rail" draws each tab as a pill with
 * a small tile, the open one filled like the open part in the left rail,
 * and scrolls sideways when the strip is too narrow.
 */
export function PanelTabs<T extends string>({
  tabs,
  active,
  onChange,
  idPrefix,
  label,
  className = "",
  trailing,
  look = "underline",
}: {
  tabs: PanelTab<T>[];
  active: T;
  onChange: (id: T) => void;
  idPrefix: string;
  label: string;
  className?: string;
  trailing?: ReactNode;
  look?: keyof typeof TAB_LOOKS;
}) {
  const enabled = tabs.filter((tab) => !tab.disabled);
  const styles = TAB_LOOKS[look];
  return (
    <div
      className={`flex items-center overflow-x-auto border-b ${styles.strip} ${HAIRLINE} ${className}`}
    >
      <div
        role="tablist"
        aria-label={label}
        className="flex items-center gap-1"
      >
        {tabs.map((tab) => {
          const selected = tab.id === active;
          return (
            <button
              key={tab.id}
              id={`${idPrefix}-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`${idPrefix}-panel`}
              tabIndex={selected ? 0 : -1}
              disabled={tab.disabled}
              onClick={() => onChange(tab.id)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowRight" && event.key !== "ArrowLeft")
                  return;
                event.preventDefault();
                const index = enabled.findIndex((item) => item.id === active);
                const next =
                  enabled[
                    (index +
                      (event.key === "ArrowRight" ? 1 : -1) +
                      enabled.length) %
                      enabled.length
                  ];
                if (next) {
                  onChange(next.id);
                  document
                    .getElementById(`${idPrefix}-tab-${next.id}`)
                    ?.focus();
                }
              }}
              className={`inline-flex shrink-0 cursor-pointer items-center text-[0.8125rem]! font-semibold! whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${styles.tab} ${FOCUS_RING} ${
                selected ? styles.selected : styles.resting
              }`}
            >
              {tab.tile ? (
                <IconTile
                  colour={tab.tile.colour}
                  icon={tab.tile.icon}
                  size="xs"
                />
              ) : null}
              {tab.icon}
              <span>{tab.label}</span>
              {tab.count !== undefined ? (
                <span
                  aria-hidden="true"
                  className="rounded-md bg-[color-mix(in_srgb,var(--text)_7%,transparent)] px-1.5 py-px text-[0.6875rem] text-(--muted) tabular-nums"
                >
                  {tab.count}
                </span>
              ) : null}
              {tab.badge}
            </button>
          );
        })}
      </div>
      {trailing ? (
        <div className="ml-auto flex items-center gap-1">{trailing}</div>
      ) : null}
    </div>
  );
}

/** A small round icon button, as the lesson toolbar's. */
export function IconAction({
  label,
  onClick,
  children,
  disabled,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text) disabled:cursor-not-allowed disabled:opacity-45 ${FOCUS_RING}`}
    >
      {children}
    </button>
  );
}

export function DifficultyLabel({
  difficulty,
}: {
  difficulty: "easy" | "medium" | "hard";
}) {
  const tone =
    difficulty === "easy"
      ? "text-(--code-pass) bg-[color-mix(in_srgb,var(--code-pass)_13%,transparent)]"
      : difficulty === "medium"
        ? "text-(--code-warn) bg-[color-mix(in_srgb,var(--code-warn)_14%,transparent)]"
        : "text-(--code-fail) bg-[color-mix(in_srgb,var(--code-fail)_13%,transparent)]";
  return (
    <span
      className={`inline-flex h-6 items-center rounded-full px-2 text-xs font-semibold capitalize ${CODE_TONES} ${tone}`}
    >
      {difficulty}
    </span>
  );
}

/**
 * The app's text field, as the quiz builder and course editor draw it. The
 * size needs `!`: a global `button, input { font: inherit }` outranks
 * utilities. 16px on phones stops iOS zooming in on focus.
 */
export const FIELD =
  "w-full rounded-[10px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] px-3 text-base! sm:text-sm! text-(--text) outline-none transition-[border-color,box-shadow] placeholder:text-(--muted) focus:border-(--accent) focus:ring-2 focus:ring-(--accent)/20 disabled:opacity-60";

/**
 * A text field of the lab editor (tests, hints, the starter's function):
 * the field colours of the Edit lesson page, one step darker than the card,
 * with their outline, hover and focus ring (`le-field`).
 */
export const LAB_FIELD =
  "le-field w-full rounded-[10px] px-3 text-base! text-(--text) outline-none placeholder:text-(--le-text-4) sm:text-[0.8125rem]!";

/** The words over a field of the lab editor. */
export const LAB_LABEL =
  "grid gap-1.5 text-xs font-semibold text-(--le-text-2)";

/** Trigger of a ThemedSelect, matching FIELD (it otherwise takes the font of its parent). */
export const SELECT_TRIGGER =
  "h-10! rounded-[10px]! border! border-[color-mix(in_srgb,var(--text)_12%,transparent)]! bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))]! px-3! text-sm! font-medium! text-(--text)! focus:border-(--accent)!";

export const KIND_LABELS = {
  function: "Function (tested with calls)",
  web: "Web page (HTML, CSS, JS)",
  react: "React component",
  node: "Node.js (modules, events, fs)",
} as const;

/** Short labels for lists. */
export const KIND_SHORT = {
  function: "Function",
  web: "Web page",
  react: "React",
  node: "Node.js",
} as const;

/** What the language of an exercise is, from its entry file. */
export function languageOf(entryFile: string) {
  return /\.tsx?$/.test(entryFile) ? "TypeScript" : "JavaScript";
}

/**
 * Beside a question students cannot see yet: staff who manage the course
 * see their drafts in the lists and open them as a preview.
 */
export function DraftLabel() {
  return (
    <span
      title="Not published: only staff see it"
      className={`ml-1.5 inline-flex h-5 shrink-0 items-center rounded-full bg-[color-mix(in_srgb,var(--code-warn)_15%,transparent)] px-1.5 align-middle text-[0.6875rem] font-bold text-(--code-warn) ${CODE_TONES}`}
    >
      Draft
    </span>
  );
}

/** Under a box whose text does not parse: the last value that did is kept. */
export function InvalidValue({ id }: { id: string }) {
  return (
    <span
      id={id}
      className="text-xs font-normal leading-normal text-(--danger)"
    >
      Not a valid value yet, so it will not be saved.
    </span>
  );
}
