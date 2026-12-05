import type { ReactNode } from "react";
import type { Icon } from "@phosphor-icons/react";
import { PartTile } from "./PartTile";
import {
  LESSON_EDITOR_HAIRLINE,
  LESSON_EDITOR_ICON_BUTTON,
  type LessonPartKind,
} from "./partIdentity";

/** The button in a part header that opens and closes the part's panel. */
export type PanelToggleProps = {
  /** The panel's `id`. */
  panelId: string;
  open: boolean;
  onToggle: () => void;
  label: string;
  icon: Icon;
};

function PanelToggle({
  panelId,
  open,
  onToggle,
  label,
  icon: Glyph,
}: PanelToggleProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-expanded={open}
      aria-controls={panelId}
      onClick={onToggle}
      className={`${LESSON_EDITOR_ICON_BUTTON} aria-expanded:bg-(--surface-strong) aria-expanded:text-(--text)`}
    >
      <Glyph size={18} weight="bold" aria-hidden="true" />
    </button>
  );
}

/**
 * The top of every part: its tile, its name, one line that says what the
 * part is for followed by its facts, then the part's own actions and,
 * last, the button for its panel, all on one line.
 */
export function PartHeader({
  part,
  title,
  purpose,
  facts,
  actions,
  panelToggle,
}: {
  part: LessonPartKind;
  title: string;
  /** What the part is for, in one plain line (PART_PURPOSES). */
  purpose: string;
  facts: ReactNode;
  actions?: ReactNode;
  panelToggle?: PanelToggleProps;
}) {
  return (
    <div
      className={`flex min-h-19 shrink-0 items-center gap-3.5 border-b bg-(--main-surface) px-6 pt-4.5 pb-4 ${LESSON_EDITOR_HAIRLINE}`}
    >
      <PartTile part={part} size="lg" />
      <div className="min-w-0 flex-1">
        <h2 className="m-0 truncate text-lg leading-tight font-bold tracking-[-0.01em] text-(--text)">
          {title}
        </h2>
        <div className="mt-0.75 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[0.8125rem] text-(--le-text-4)">
          <span className="text-(--le-text-2)">{purpose}</span>
          {facts}
        </div>
      </div>
      {actions || panelToggle ? (
        <div className="flex shrink-0 flex-nowrap items-center gap-2">
          {actions}
          {panelToggle ? <PanelToggle {...panelToggle} /> : null}
        </div>
      ) : null}
    </div>
  );
}
