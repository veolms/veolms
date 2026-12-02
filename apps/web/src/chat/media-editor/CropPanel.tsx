import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { FlipHorizontalIcon as FlipHorizontal } from "@phosphor-icons/react/FlipHorizontal";
import {
  cropRect,
  flipFrame,
  frameChanged,
  largestCrop,
  MAX_ANGLE,
  NO_FRAME,
  rotateFrame,
  settleCrop,
  straightenFrame,
  turnedSize,
  type Frame,
  type ImageEdits,
  type Rect,
  type Size,
} from "@veolms/image-editor";
import { useRef } from "react";

import { FilterChips } from "../../components/FilterChips";
import { cn } from "../../lib/utils";
import {
  Panel,
  PanelDivider,
  PanelGroup,
  PanelRow,
  PanelSlider,
  ToolButton,
} from "./controls";

export const CROP_RATIOS = [
  { id: "free", label: "Free", ratio: null },
  { id: "original", label: "Original", ratio: "original" },
  { id: "square", label: "Square", ratio: 1 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
  { id: "3:2", label: "3:2", ratio: 3 / 2 },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "3:4", label: "3:4", ratio: 3 / 4 },
  { id: "2:3", label: "2:3", ratio: 2 / 3 },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
] as const;
export type CropRatioId = (typeof CROP_RATIOS)[number]["id"];

/** Width ÷ height of a choice on this picture; null for any. */
export function ratioOf(
  id: CropRatioId,
  source: Size,
  frame: Frame,
): number | null {
  const ratio = CROP_RATIOS.find((item) => item.id === id)?.ratio ?? null;
  if (ratio !== "original") return ratio;
  const turned = turnedSize(source, frame);
  return turned.width / turned.height;
}

export function CropPanel({
  source,
  edits,
  ratio,
  onRatio,
  onCommit,
  onSeal,
}: {
  source: Size;
  edits: ImageEdits;
  ratio: CropRatioId;
  onRatio: (id: CropRatioId) => void;
  onCommit: (edits: ImageEdits, mergeKey?: string | null) => void;
  onSeal: () => void;
}) {
  const { frame } = edits;
  /** The crop when the straighten slider was taken hold of. */
  const base = useRef<Rect | null>(null);
  const setFrame = (next: Frame, mergeKey: string | null = null) =>
    onCommit({ ...edits, frame: next }, mergeKey);

  return (
    <Panel label="Crop and rotate">
      <PanelRow>
        <PanelGroup>
          <ToolButton
            label="Rotate left"
            onClick={() => setFrame(rotateFrame(source, frame, -1))}
          >
            <ArrowCounterClockwise size={20} />
          </ToolButton>
          <ToolButton
            label="Rotate right"
            onClick={() => setFrame(rotateFrame(source, frame, 1))}
          >
            <ArrowClockwise size={20} />
          </ToolButton>
          <ToolButton
            label="Flip"
            pressed={frame.flip}
            onClick={() => setFrame(flipFrame(source, frame))}
          >
            <FlipHorizontal size={20} />
          </ToolButton>
        </PanelGroup>
        <PanelDivider />
        <button
          type="button"
          disabled={!frameChanged(frame)}
          onClick={() => {
            onRatio("free");
            setFrame(NO_FRAME);
          }}
          className={cn(
            "h-9 shrink-0 cursor-pointer rounded-full border-0 bg-transparent px-3.5 text-[0.85rem] font-semibold text-(--accent-ink) hover:bg-(--chat-hover) focus-visible:outline-2 focus-visible:outline-(--accent)",
            "disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent",
          )}
        >
          Reset
        </button>
      </PanelRow>
      <FilterChips
        className="max-w-full px-0.5"
        ariaLabel="Crop shape"
        items={CROP_RATIOS.map(({ id, label }) => ({ id, label }))}
        value={ratio}
        onChange={(id) => {
          onRatio(id);
          const aspect = ratioOf(id, source, frame);
          if (aspect === null) return;
          setFrame({
            ...frame,
            crop: settleCrop(source, frame, largestCrop(source, frame, aspect)),
          });
        }}
      />
      <PanelSlider
        label="Straighten"
        min={-MAX_ANGLE}
        max={MAX_ANGLE}
        rest={0}
        value={Math.round(frame.angle)}
        format={(value) => `${value}°`}
        onChange={(angle) => {
          base.current ??= cropRect(source, frame);
          const next = straightenFrame(source, frame, angle, base.current);
          setFrame(
            next.crop
              ? { ...next, crop: settleCrop(source, next, next.crop) }
              : next,
            "straighten",
          );
        }}
        onEnd={() => {
          base.current = null;
          onSeal();
        }}
      />
    </Panel>
  );
}
