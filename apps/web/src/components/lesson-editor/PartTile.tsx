import { IconTile } from "./IconTile";
import {
  PART_ICONS,
  PART_TILE_COLOURS,
  type LessonPartKind,
} from "./partIdentity";

/** A part's icon on its solid colour: in the rail and in its part header. */
export function PartTile({
  part,
  size,
}: {
  part: LessonPartKind;
  size: "sm" | "md" | "lg";
}) {
  return (
    <IconTile
      colour={PART_TILE_COLOURS[part]}
      icon={PART_ICONS[part]}
      size={size}
    />
  );
}
