import type { ReactNode } from "react";
import type { Icon } from "@phosphor-icons/react";
import { IconTile } from "./IconTile";
import { LESSON_EDITOR_HAIRLINE, type TileColour } from "./partIdentity";

/**
 * The top of a section inside a card (a lab tab, say): a 32px solid tile,
 * the section's name, one line that says what it is for, then a hairline.
 * Anything `trailing` sits at the right of the bar; with
 * `trailingBelowOnPhone` it drops under the name on a phone (under 640
 * px). The name is an `h4` (it sits under a lab's `h3` title) unless
 * `level` says otherwise.
 */
export function SectionBar({
  colour,
  icon,
  title,
  purpose,
  trailing,
  level = 4,
  trailingBelowOnPhone = false,
}: {
  colour: TileColour;
  icon: Icon;
  title: string;
  purpose: ReactNode;
  trailing?: ReactNode;
  level?: 3 | 4;
  /** On a phone, `trailing` takes its own line under the name. */
  trailingBelowOnPhone?: boolean;
}) {
  const Heading = level === 3 ? "h3" : "h4";
  return (
    <div
      className={`flex items-center border-b ${trailingBelowOnPhone ? "flex-wrap gap-x-3.25 gap-y-3" : "gap-3.25"} px-4.5 py-3.75 ${LESSON_EDITOR_HAIRLINE}`}
    >
      <IconTile colour={colour} icon={icon} size="md" />
      <div className="min-w-0 flex-1">
        <Heading className="m-0 text-[calc(0.9375rem*var(--le-scale,1))] leading-snug font-bold text-(--text)">
          {title}
        </Heading>
        <p className="m-0 mt-0.5 text-[calc(0.84375rem*var(--le-scale,1))] leading-normal text-(--le-text-2)">
          {purpose}
        </p>
      </div>
      {trailing ? (
        <div
          className={`flex shrink-0 items-center gap-2 ${trailingBelowOnPhone ? "max-sm:w-full max-sm:pl-11.25" : ""}`}
        >
          {trailing}
        </div>
      ) : null}
    </div>
  );
}
