import type { Icon } from "@phosphor-icons/react";
import "./lesson-editor.css";
import { TILE_FILLS, type TileColour } from "./partIdentity";

const SIZES = {
  xs: { box: "h-5 w-5 rounded-md", icon: 12 },
  sm: { box: "h-6 w-6 rounded-[7px]", icon: 14 },
  md: { box: "h-8 w-8 rounded-[9px]", icon: 16 },
  lg: { box: "h-10 w-10 rounded-[11px]", icon: 20 },
} as const;

/**
 * An icon on a solid tile of the family's colours: the tile is filled, the
 * icon on it is dark (`--part-glyph`; white in the light themes). 20, 24,
 * 32 or 40px. Decorative: the words beside it name the thing.
 */
export function IconTile({
  colour,
  icon: Glyph,
  size,
}: {
  colour: TileColour;
  icon: Icon;
  size: "xs" | "sm" | "md" | "lg";
}) {
  const { box, icon } = SIZES[size];
  return (
    <span
      aria-hidden="true"
      className={`inline-grid shrink-0 place-items-center text-(--part-glyph) ${box} ${TILE_FILLS[colour]}`}
    >
      <Glyph size={icon} weight="bold" />
    </span>
  );
}
