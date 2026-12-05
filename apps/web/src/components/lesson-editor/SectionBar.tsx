import type { ReactNode } from "react";
import type { Icon } from "@phosphor-icons/react";
import { IconTile } from "./IconTile";
import { LESSON_EDITOR_HAIRLINE, type TileColour } from "./partIdentity";

/**
 * The top of a section inside a card (a lab tab, say): a 32px solid tile,
 * the section's name, one line that says what it is for, then a hairline.
 * Anything `trailing` sits at the right of the bar.
 */
export function SectionBar({
  colour,
  icon,
  title,
  purpose,
  trailing,
}: {
  colour: TileColour;
  icon: Icon;
  title: string;
  purpose: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <div
      className={`flex items-center gap-3.25 border-b px-4.5 py-3.75 ${LESSON_EDITOR_HAIRLINE}`}
    >
      <IconTile colour={colour} icon={icon} size="md" />
      <div className="min-w-0 flex-1">
        <h3 className="m-0 text-[0.9375rem] leading-snug font-bold text-(--text)">
          {title}
        </h3>
        <p className="m-0 mt-0.5 text-[0.84375rem] leading-normal text-(--le-text-2)">
          {purpose}
        </p>
      </div>
      {trailing ? (
        <div className="flex shrink-0 items-center gap-2">{trailing}</div>
      ) : null}
    </div>
  );
}
