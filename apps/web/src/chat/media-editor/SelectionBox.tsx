import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { XIcon as X } from "@phosphor-icons/react/X";
import { isLineShape, type BoxLayer, type Point } from "@veolms/image-editor";
import {
  useEffect,
  useRef,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

import { cn } from "../../lib/utils";

export interface CornerHandle {
  sx: -1 | 0 | 1;
  sy: -1 | 0 | 1;
}

const CORNERS: CornerHandle[] = [
  { sx: -1, sy: -1 },
  { sx: 1, sy: -1 },
  { sx: 1, sy: 1 },
  { sx: -1, sy: 1 },
];
const SIDES: CornerHandle[] = [
  { sx: 0, sy: -1 },
  { sx: 1, sy: 0 },
  { sx: 0, sy: 1 },
  { sx: -1, sy: 0 },
];
const ENDS: CornerHandle[] = [
  { sx: -1, sy: 0 },
  { sx: 1, sy: 0 },
];

/** Room between a small layer's handles, so each can be taken hold of. */
const MIN_BOX = 30;

/**
 * The box round what is selected: corners size it, the round arrow turns
 * it, the cross removes it. It takes the focus, so the keys work on it.
 */
export function SelectionBox({
  layer,
  label,
  centre,
  angle,
  width,
  height,
  mirrored,
  onCorner,
  onTurn,
  onDelete,
  onKeyDown,
  onKeyUp,
}: {
  layer: BoxLayer;
  label: string;
  centre: Point;
  angle: number;
  width: number;
  height: number;
  /** The picture is mirrored: the box's left is the layer's right. */
  mirrored: boolean;
  onCorner: (event: PointerEvent, handle: CornerHandle) => void;
  onTurn: (event: PointerEvent) => void;
  onDelete: () => void;
  onKeyDown: (event: KeyboardEvent) => void;
  onKeyUp: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
  }, []);
  const line = layer.kind === "shape" && isLineShape(layer.shape);
  const free = layer.kind === "blur" || (layer.kind === "shape" && !line);
  const boxWidth = Math.max(width, MIN_BOX);
  const boxHeight = Math.max(height, line ? 24 : MIN_BOX);
  const handles = line
    ? ENDS
    : free && boxWidth > 70 && boxHeight > 70
      ? [...CORNERS, ...SIDES]
      : CORNERS;
  return (
    <div
      ref={ref}
      tabIndex={0}
      role="group"
      aria-roledescription="selected item"
      aria-label={`${label}. Arrow keys move it, plus and minus change its size, square brackets turn it, Delete removes it${layer.kind === "text" ? ", Enter edits the text" : ""}.`}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      className={cn(
        "absolute top-0 left-0 cursor-move outline-2 outline-offset-1 outline-(--accent) outline-solid focus-visible:outline-3",
        line && "outline-dashed outline-1",
      )}
      style={{
        width: boxWidth,
        height: boxHeight,
        transform: `translate(${centre.x - boxWidth / 2}px, ${centre.y - boxHeight / 2}px) rotate(${angle}rad)`,
      }}
    >
      {handles.map(({ sx, sy }) => (
        <span
          key={`${sx},${sy}`}
          aria-hidden="true"
          data-handle={`${sx},${sy}`}
          onPointerDown={(event) =>
            onCorner(event, {
              sx: (mirrored ? -sx : sx) as CornerHandle["sx"],
              sy,
            })
          }
          // A finger's width to take hold of, round a small dot.
          className={cn(
            "absolute flex size-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center",
            sx * sy > 0
              ? "cursor-nwse-resize"
              : sx * sy < 0
                ? "cursor-nesw-resize"
                : sx === 0
                  ? "cursor-ns-resize"
                  : "cursor-ew-resize",
          )}
          style={{ left: `${(sx + 1) * 50}%`, top: `${(sy + 1) * 50}%` }}
        >
          <span className="size-3 rounded-full border-2 border-solid border-(--accent) bg-white shadow-[0_1px_4px_rgb(0_0_0/0.4)]" />
        </span>
      ))}
      {line ? null : (
        <span
          aria-hidden="true"
          data-handle="turn"
          onPointerDown={onTurn}
          className="absolute -top-9 left-1/2 flex size-7 -translate-x-1/2 cursor-grab items-center justify-center rounded-full bg-white text-black shadow-[0_1px_5px_rgb(0_0_0/0.4)] active:cursor-grabbing"
        >
          <ArrowClockwise size={15} weight="bold" />
        </span>
      )}
      <button
        type="button"
        aria-label={`Remove ${label}`}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={onDelete}
        className="absolute -right-8 -bottom-8 flex size-7 cursor-pointer items-center justify-center rounded-full border-0 bg-white p-0 text-black shadow-[0_1px_5px_rgb(0_0_0/0.4)]"
      >
        <X size={14} weight="bold" />
      </button>
    </div>
  );
}
