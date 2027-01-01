import {
  CROP_HANDLES,
  cropRect,
  moveCrop,
  NO_ADJUSTMENTS,
  resizeCrop,
  settleCrop,
  turnedSize,
  type CropHandle,
  type ImageEdits,
  type Rect,
  type Size,
} from "@veolms/image-editor";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

import { cn } from "../../lib/utils";
import { fitPicture } from "./EditorStage";
import type { Preview } from "./previewImage";
import { usePictureCanvas } from "./usePictureCanvas";

const HANDLE_NAMES: Record<CropHandle, string> = {
  nw: "top left corner",
  n: "top edge",
  ne: "top right corner",
  e: "right edge",
  se: "bottom right corner",
  s: "bottom edge",
  sw: "bottom left corner",
  w: "left edge",
};

const CURSORS: Record<CropHandle, string> = {
  nw: "cursor-nwse-resize",
  se: "cursor-nwse-resize",
  ne: "cursor-nesw-resize",
  sw: "cursor-nesw-resize",
  n: "cursor-ns-resize",
  s: "cursor-ns-resize",
  e: "cursor-ew-resize",
  w: "cursor-ew-resize",
};

const KEYS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

/** Everything of the turned (and straightened) picture. */
function wholePicture(source: Size, edits: ImageEdits): Rect {
  const turned = turnedSize(source, edits.frame);
  const radians = (Math.abs(edits.frame.angle) * Math.PI) / 180;
  const width =
    turned.width * Math.cos(radians) + turned.height * Math.sin(radians);
  const height =
    turned.width * Math.sin(radians) + turned.height * Math.cos(radians);
  return {
    x: (turned.width - width) / 2,
    y: (turned.height - height) / 2,
    width,
    height,
  };
}

/**
 * Cropping: the whole picture, what is cut away darkened, with eight
 * handles and the middle to drag.
 */
export function CropStage({
  source,
  edits,
  preview,
  area,
  aspect,
  onCommit,
  onSeal,
}: {
  source: Size;
  edits: ImageEdits;
  preview: Preview;
  area: Size;
  /** Width ÷ height to keep; null for any. */
  aspect: number | null;
  onCommit: (edits: ImageEdits, mergeKey?: string | null) => void;
  onSeal: () => void;
}) {
  const [live, setLive] = useState<Rect | null>(null);
  const liveRef = useRef<Rect | null>(null);
  const gesture = useRef<{
    handle: CropHandle | "move";
    x: number;
    y: number;
    crop: Rect;
  } | null>(null);

  const whole = wholePicture(source, edits);
  const fit = fitPicture(whole, area);
  const box = { width: whole.width * fit, height: whole.height * fit };
  const turned = turnedSize(source, edits.frame);
  const crop = live ?? cropRect(source, edits.frame);

  // Without its vignette, which belongs to the crop, not to the whole.
  const [drawn, setDrawn] = useState<ImageEdits>(() => uncropped(edits, whole));
  const wholeKey = `${whole.x},${whole.y},${whole.width},${whole.height}`;
  const { frame, adjust, layers } = edits;
  useEffect(() => {
    setDrawn(uncropped({ frame, adjust, layers }, whole));
    // The frame's own parts; a new crop alone draws nothing again.
  }, [frame.turns, frame.flip, frame.angle, adjust, layers, wholeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const canvasRef = usePictureCanvas({
    source,
    edits: drawn,
    preview,
    box,
    without: null,
  });

  function commit(next: Rect, mergeKey: string | null) {
    const settled = settleCrop(source, edits.frame, next);
    onCommit({ ...edits, frame: { ...edits.frame, crop: settled } }, mergeKey);
  }

  function start(event: PointerEvent, handle: CropHandle | "move") {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    gesture.current = { handle, x: event.clientX, y: event.clientY, crop };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is already gone.
    }
  }

  function changed(
    from: Rect,
    handle: CropHandle | "move",
    dx: number,
    dy: number,
  ): Rect {
    return handle === "move"
      ? moveCrop(from, dx, dy, turned, edits.frame.angle)
      : resizeCrop(from, handle, dx, dy, turned, edits.frame.angle, aspect);
  }

  function move(event: PointerEvent) {
    const current = gesture.current;
    if (!current) return;
    const next = changed(
      current.crop,
      current.handle,
      (event.clientX - current.x) / fit,
      (event.clientY - current.y) / fit,
    );
    liveRef.current = next;
    setLive(next);
  }

  function end(event: PointerEvent, keep: boolean) {
    event.stopPropagation();
    const next = liveRef.current;
    gesture.current = null;
    liveRef.current = null;
    setLive(null);
    if (keep && next) commit(next, null);
  }

  function onKey(event: KeyboardEvent, handle: CropHandle | "move") {
    const way = KEYS[event.key];
    if (!way || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    const step =
      (event.shiftKey ? 0.05 : 0.01) * Math.max(turned.width, turned.height);
    commit(
      changed(crop, handle, way[0] * step, way[1] * step),
      `crop:${handle}`,
    );
  }

  const left = (crop.x - whole.x) * fit;
  const top = (crop.y - whole.y) * fit;
  const width = crop.width * fit;
  const height = crop.height * fit;
  const moves = {
    onPointerMove: move,
    onPointerUp: (event: PointerEvent) => end(event, true),
    onPointerCancel: (event: PointerEvent) => end(event, false),
  };

  // The page must not scroll under a dragging finger.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const stop = (event: Event) => event.preventDefault();
    root.addEventListener("touchmove", stop, { passive: false });
    root.addEventListener("gesturestart", stop);
    return () => {
      root.removeEventListener("touchmove", stop);
      root.removeEventListener("gesturestart", stop);
    };
  }, []);

  return (
    <div
      ref={rootRef}
      className="relative shrink-0 touch-none select-none"
      style={{ width: box.width, height: box.height }}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="absolute inset-0 size-full"
      />
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="absolute shadow-[0_0_0_9999px_rgb(0_0_0/0.55)]"
          style={{ left, top, width, height }}
        />
      </div>
      <div
        role="group"
        tabIndex={0}
        aria-label={`Crop area, ${Math.round(crop.width)} by ${Math.round(crop.height)} pixels. Arrow keys move it.`}
        className="absolute cursor-move outline-2 -outline-offset-1 outline-white outline-solid focus-visible:outline-(--accent)"
        style={{ left, top, width, height }}
        onPointerDown={(event) => start(event, "move")}
        onKeyDown={(event) => onKey(event, "move")}
        onKeyUp={onSeal}
        {...moves}
      >
        {/* Thirds, as a camera shows them. */}
        {[1, 2].map((third) => (
          <span key={third} aria-hidden="true">
            <span
              className="absolute inset-y-0 w-px bg-white/35"
              style={{ left: `${third * 33.333}%` }}
            />
            <span
              className="absolute inset-x-0 h-px bg-white/35"
              style={{ top: `${third * 33.333}%` }}
            />
          </span>
        ))}
        {CROP_HANDLES.map((handle) => {
          const corner = handle.length === 2;
          return (
            <button
              key={handle}
              type="button"
              aria-label={`Crop ${HANDLE_NAMES[handle]}. Arrow keys move it.`}
              onPointerDown={(event) => start(event, handle)}
              onKeyDown={(event) => onKey(event, handle)}
              onKeyUp={onSeal}
              {...moves}
              className={cn(
                "absolute flex -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-(--accent)",
                corner ? "z-10 size-10" : "size-9",
                CURSORS[handle],
              )}
              style={{
                left: handle.includes("w")
                  ? 0
                  : handle.includes("e")
                    ? "100%"
                    : "50%",
                top: handle.includes("n")
                  ? 0
                  : handle.includes("s")
                    ? "100%"
                    : "50%",
              }}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "rounded-full bg-white shadow-[0_0_4px_rgb(0_0_0/0.5)]",
                  corner
                    ? "size-3.5"
                    : handle === "n" || handle === "s"
                      ? "h-1 w-6"
                      : "h-6 w-1",
                )}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function uncropped(edits: ImageEdits, whole: Rect): ImageEdits {
  return {
    frame: { ...edits.frame, crop: whole },
    adjust:
      edits.adjust === NO_ADJUSTMENTS
        ? NO_ADJUSTMENTS
        : { ...edits.adjust, vignette: 0 },
    layers: edits.layers,
  };
}
