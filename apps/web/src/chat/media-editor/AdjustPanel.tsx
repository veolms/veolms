import { SparkleIcon as Sparkle } from "@phosphor-icons/react/Sparkle";
import {
  applyLook,
  autoAdjust,
  contextOf,
  FILTER_IDS,
  lookOf,
  NO_ADJUSTMENTS,
  type Adjustments,
  type FilterId,
  type ImageEdits,
} from "@veolms/image-editor";
import { useEffect, useMemo, useRef, useState } from "react";

import { FilterChips } from "../../components/FilterChips";
import { cn } from "../../lib/utils";
import { Panel, PanelRow, PanelSlider } from "./controls";
import type { Preview } from "./previewImage";

const FILTER_NAMES: Record<FilterId, string> = {
  none: "Original",
  vivid: "Vivid",
  bright: "Bright",
  warm: "Warm",
  cool: "Cool",
  film: "Film",
  fade: "Fade",
  sepia: "Sepia",
  mono: "Mono",
  noir: "Noir",
};

type Amount = Exclude<keyof Adjustments, "filter" | "filterStrength">;

const AMOUNTS: readonly { id: Amount; label: string; from: number }[] = [
  { id: "brightness", label: "Brightness", from: -100 },
  { id: "contrast", label: "Contrast", from: -100 },
  { id: "saturation", label: "Saturation", from: -100 },
  { id: "warmth", label: "Warmth", from: -100 },
  { id: "tint", label: "Tint", from: -100 },
  { id: "highlights", label: "Highlights", from: -100 },
  { id: "shadows", label: "Shadows", from: -100 },
  { id: "sharpness", label: "Sharpness", from: 0 },
  { id: "vignette", label: "Vignette", from: 0 },
  { id: "opacity", label: "Opacity", from: 5 },
];

const THUMB = 64;

/** A small square of the picture's middle, as pixels. */
function useThumbPixels(preview: Preview | null): ImageData | null {
  return useMemo(() => {
    if (!preview) return null;
    const canvas = document.createElement("canvas");
    canvas.width = THUMB;
    canvas.height = THUMB;
    const context = contextOf(canvas, { willReadFrequently: true });
    const scale = THUMB / Math.min(preview.width, preview.height);
    context.imageSmoothingQuality = "high";
    context.drawImage(
      preview,
      (THUMB - preview.width * scale) / 2,
      (THUMB - preview.height * scale) / 2,
      preview.width * scale,
      preview.height * scale,
    );
    const pixels = context.getImageData(0, 0, THUMB, THUMB);
    canvas.width = 0;
    return pixels;
  }, [preview]);
}

function FilterThumb({
  pixels,
  filter,
}: {
  pixels: ImageData | null;
  filter: FilterId;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !pixels) return;
    const copy = new ImageData(
      new Uint8ClampedArray(pixels.data),
      pixels.width,
      pixels.height,
    );
    const look = lookOf({ ...NO_ADJUSTMENTS, filter });
    if (look) applyLook(copy.data, copy.width, copy.height, look, 1);
    canvas.getContext("2d")?.putImageData(copy, 0, 0);
  }, [pixels, filter]);
  return (
    <canvas
      ref={ref}
      width={THUMB}
      height={THUMB}
      aria-hidden="true"
      className="size-14 rounded-lg bg-(--chat-in)"
    />
  );
}

/** Looks and adjustments: what the magic wand opens. */
export function AdjustPanel({
  edits,
  preview,
  onCommit,
  onSeal,
}: {
  edits: ImageEdits;
  preview: Preview | null;
  onCommit: (edits: ImageEdits, mergeKey?: string | null) => void;
  onSeal: () => void;
}) {
  const [tab, setTab] = useState<"filters" | "adjust">("filters");
  const [amount, setAmount] = useState<Amount>("brightness");
  const pixels = useThumbPixels(preview);
  const { adjust } = edits;
  const set = (change: Partial<Adjustments>, mergeKey: string | null = null) =>
    onCommit({ ...edits, adjust: { ...adjust, ...change } }, mergeKey);
  const chosen = AMOUNTS.find((item) => item.id === amount)!;
  const rest = NO_ADJUSTMENTS[amount];

  return (
    <Panel label="Filters and adjustments">
      <FilterChips
        ariaLabel="Filters or adjustments"
        items={[
          { id: "filters", label: "Filters" },
          { id: "adjust", label: "Adjust" },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === "filters" ? (
        <>
          <PanelRow scroll className="gap-2 px-1 py-1">
            {FILTER_IDS.map((filter) => (
              <button
                key={filter}
                type="button"
                aria-label={`${FILTER_NAMES[filter]} filter`}
                aria-pressed={adjust.filter === filter}
                onClick={() => set({ filter, filterStrength: 100 })}
                className="group/filter flex shrink-0 cursor-pointer flex-col items-center gap-1 border-0 bg-transparent p-0 focus-visible:outline-none"
              >
                <span
                  className={cn(
                    "rounded-[0.7rem] p-0.5 group-focus-visible/filter:outline-2 group-focus-visible/filter:outline-(--accent)",
                    adjust.filter === filter && "bg-(--accent)",
                  )}
                >
                  <FilterThumb pixels={pixels} filter={filter} />
                </span>
                <span
                  className={cn(
                    "text-[0.72rem]",
                    adjust.filter === filter
                      ? "font-semibold text-(--text)"
                      : "text-(--muted)",
                  )}
                >
                  {FILTER_NAMES[filter]}
                </span>
              </button>
            ))}
          </PanelRow>
          {adjust.filter === "none" ? null : (
            <PanelSlider
              label="Strength"
              value={adjust.filterStrength}
              rest={100}
              onChange={(filterStrength) =>
                set({ filterStrength }, "filterStrength")
              }
              onEnd={onSeal}
            />
          )}
        </>
      ) : (
        <>
          <div className="flex w-full max-w-full items-center justify-center gap-2">
            <button
              type="button"
              disabled={!pixels}
              onClick={() => {
                if (pixels) set(autoAdjust(pixels.data));
              }}
              className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-solid border-(--chat-line-strong) bg-transparent px-3.5 text-[0.82rem] font-semibold text-(--accent-ink) hover:bg-(--chat-hover) focus-visible:outline-2 focus-visible:outline-(--accent) disabled:opacity-40"
            >
              <Sparkle size={16} aria-hidden="true" />
              Auto
            </button>
            <FilterChips
              className="px-0.5"
              ariaLabel="What to adjust"
              items={AMOUNTS.map(({ id, label }) => ({
                id,
                label:
                  adjust[id] === NO_ADJUSTMENTS[id] ? (
                    label
                  ) : (
                    // Changed ones are marked, as their values are hidden.
                    <>
                      {label}
                      <span aria-hidden="true"> •</span>
                    </>
                  ),
              }))}
              value={amount}
              onChange={setAmount}
            />
          </div>
          <PanelSlider
            key={amount}
            label={chosen.label}
            min={chosen.from}
            max={100}
            rest={rest}
            value={adjust[amount]}
            onChange={(value) => set({ [amount]: value }, amount)}
            onEnd={onSeal}
          />
        </>
      )}
    </Panel>
  );
}
