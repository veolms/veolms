import type { ReactNode } from "react";
import type { Icon } from "@phosphor-icons/react";
import { IconTile } from "./IconTile";
import {
  LESSON_EDITOR_HAIRLINE,
  LESSON_EDITOR_ICON_BUTTON,
  type TileColour,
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
 * last, the button for its panel, all on one line. With
 * `actionsBelowOnPhone`, a part with actions has them drop under its name
 * on a phone (under 640 px), so the purpose line keeps its width.
 */
export function PartHeader({
  tile,
  title,
  purpose,
  facts,
  actions,
  panelToggle,
  headingLevel = 2,
  actionsBelowOnPhone = false,
}: {
  /** The part's colour and icon (`partTile(part)` for a lesson part). */
  tile: { colour: TileColour; icon: Icon };
  title: string;
  /** What the part is for, in one plain line (PART_PURPOSES). */
  purpose: string;
  facts: ReactNode;
  actions?: ReactNode;
  panelToggle?: PanelToggleProps;
  /** The title's heading level; 2 unless the page has no heading above. */
  headingLevel?: 1 | 2;
  /** On a phone, the actions take their own line under the name. */
  actionsBelowOnPhone?: boolean;
}) {
  const Heading = headingLevel === 1 ? "h1" : "h2";
  return (
    <div
      className={`flex min-h-19 shrink-0 items-center border-b ${actionsBelowOnPhone ? "flex-wrap gap-x-3.5 gap-y-3" : "gap-3.5"} bg-(--main-surface) px-6 pt-4.5 pb-4 ${LESSON_EDITOR_HAIRLINE}`}
    >
      <IconTile colour={tile.colour} icon={tile.icon} size="lg" />
      <div className="min-w-0 flex-1">
        <Heading className="m-0 truncate text-lg leading-tight font-bold tracking-[-0.01em] text-(--text)">
          {title}
        </Heading>
        <div className="mt-0.75 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[calc(0.8125rem*var(--le-scale,1))] text-(--le-text-4)">
          <span className="text-(--le-text-2)">{purpose}</span>
          {facts}
        </div>
      </div>
      {actions || panelToggle ? (
        <div
          className={`flex shrink-0 flex-nowrap items-center gap-2 ${actionsBelowOnPhone && actions ? "max-sm:w-full max-sm:pl-13.5" : ""}`}
        >
          {actions}
          {panelToggle ? <PanelToggle {...panelToggle} /> : null}
        </div>
      ) : null}
    </div>
  );
}
