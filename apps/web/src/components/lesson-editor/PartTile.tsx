import "./lesson-editor.css";
import {
  PART_ICONS,
  PART_TILE_COLOURS,
  type LessonPartKind,
} from "./partIdentity";

const SIZES = {
  sm: { box: "h-6 w-6 rounded-[7px]", icon: 14 },
  md: { box: "h-8 w-8 rounded-[9px]", icon: 16 },
  lg: { box: "h-10 w-10 rounded-[11px]", icon: 20 },
} as const;

/** A part's icon on its solid colour: in the rail and in its part header. */
export function PartTile({
  part,
  size,
}: {
  part: LessonPartKind;
  size: "sm" | "md" | "lg";
}) {
  const Glyph = PART_ICONS[part];
  const { box, icon } = SIZES[size];
  return (
    <span
      aria-hidden="true"
      className={`inline-grid shrink-0 place-items-center text-(--part-glyph) ${box} ${PART_TILE_COLOURS[part]}`}
    >
      <Glyph size={icon} weight="bold" />
    </span>
  );
}
