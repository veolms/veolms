import {
  addLayer,
  addPoint,
  apply,
  applyVector,
  cropRect,
  dragCorner,
  invert,
  isBoxLayer,
  isLineShape,
  layerAt,
  lineBetween,
  moveBox,
  removeLayers,
  replaceLayer,
  scaleBox,
  scaleOf,
  strokeTouches,
  thinPoints,
  determinant,
  turnBox,
  viewAngle,
  viewMatrix,
  limitFactor,
  type BoxLayer,
  type ImageEdits,
  type Layer,
  type Point,
  type Size,
  type StrokeLayer,
  type TextLayer,
} from "@veolms/image-editor";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { cn } from "../../lib/utils";
import {
  drawnBlur,
  drawnShape,
  layerId,
  layerName,
  lineSize,
  newText,
  type Tool,
  type ToolSettings,
} from "./editorTools";
import { fitText } from "./layerBitmaps";
import type { Preview } from "./previewImage";
import { SelectionBox, type CornerHandle } from "./SelectionBox";
import { TextEntry } from "./TextEntry";
import { usePictureCanvas } from "./usePictureCanvas";

/** Moved less than this, a press is a tap. */
const TAP_SLOP = 6;
/** Fingers are less exact than a mouse. */
const TOUCH_SLACK = 12;
const MOUSE_SLACK = 4;
/** A middle this near the picture's is put exactly on it. */
const SNAP = 6;

type Gesture =
  | { kind: "stroke"; layer: StrokeLayer }
  | { kind: "erase"; gone: Set<string>; last: Point }
  | {
      kind: "move";
      layer: BoxLayer;
      from: Point;
      moved: boolean;
      wasSelected: boolean;
    }
  | {
      kind: "pinch";
      layer: BoxLayer;
      distance: number;
      angle: number;
      mid: Point;
    }
  | {
      kind: "draw-box";
      id: string;
      from: Point;
      fromClient: Point;
      live: boolean;
    }
  | {
      kind: "corner";
      layer: BoxLayer;
      handle: CornerHandle;
      from: Point;
      corner: Point;
    }
  | { kind: "turn"; layer: BoxLayer }
  | { kind: "tap"; fromClient: Point; moved: boolean };

export interface EditorStageProps {
  source: Size;
  edits: ImageEdits;
  preview: Preview;
  /** The room there is, in CSS pixels. */
  area: Size;
  tool: Tool | null;
  settings: ToolSettings;
  selectedId: string | null;
  /** The text being typed. */
  typing: TextLayer | null;
  label: string;
  onSelect: (layer: Layer | null) => void;
  /** Types in a text (a new one, or one on the picture); null ends it. */
  onTyping: (layer: TextLayer | null) => void;
  onTypeText: (layer: TextLayer) => void;
  onCommit: (edits: ImageEdits, mergeKey?: string | null) => void;
  onSeal: () => void;
}

/** The size a picture is shown at: all of it, small ones somewhat enlarged. */
export function fitPicture(picture: Size, area: Size): number {
  const fit = Math.min(
    area.width / picture.width,
    area.height / picture.height,
  );
  const enlarge = Math.max(1, 280 / Math.max(picture.width, picture.height, 1));
  return Math.max(0.001, Math.min(fit, enlarge));
}

/**
 * The picture being edited: draws it, and turns presses, drags and pinches
 * into edits (whichever tool is open).
 */
export function EditorStage({
  source,
  edits,
  preview,
  area,
  tool,
  settings,
  selectedId,
  typing,
  label,
  onSelect,
  onTyping,
  onTypeText,
  onCommit,
  onSeal,
}: EditorStageProps) {
  // While a finger is down the edits are only shown; they count as a step
  // once it lifts.
  const [live, setLive] = useState<ImageEdits | null>(null);
  const [guides, setGuides] = useState({ x: false, y: false });
  const shown = live ?? edits;
  const crop = cropRect(source, shown.frame);
  const fit = fitPicture(crop, area);
  const box = { width: crop.width * fit, height: crop.height * fit };
  const matrix = viewMatrix(source, shown.frame, fit);
  const inverse = invert(matrix);
  const canvasRef = usePictureCanvas({
    source,
    edits: shown,
    preview,
    box,
    without: typing?.id ?? null,
  });

  const selected =
    shown.layers.find(
      (layer): layer is BoxLayer =>
        layer.id === selectedId && isBoxLayer(layer),
    ) ?? null;

  const gesture = useRef<Gesture | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const liveRef = useRef<ImageEdits | null>(null);
  const show = (next: ImageEdits | null) => {
    liveRef.current = next;
    setLive(next);
  };

  /** The place on the canvas, in CSS pixels, then on the picture. */
  const onCanvas = (event: { clientX: number; clientY: number }): Point => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const onPicture = (event: { clientX: number; clientY: number }): Point =>
    apply(inverse, onCanvas(event));

  const smallest = 18 / fit;
  const largest = Math.max(crop.width, crop.height) * 4;

  const finish = (commit: boolean) => {
    const done = liveRef.current;
    gesture.current = null;
    show(null);
    setGuides({ x: false, y: false });
    if (commit && done && done !== edits) onCommit(done);
  };

  function startGesture(event: ReactPointerEvent, next: Gesture) {
    gesture.current = next;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is already gone.
    }
  }

  function onPointerDown(event: ReactPointerEvent) {
    if (event.button !== 0 || tool === "crop") return;
    pointers.current.set(event.pointerId, onCanvas(event));
    if (typing) {
      // Beside the text: it is done.
      onTyping(null);
      return;
    }
    const at = onPicture(event);

    if (pointers.current.size === 2) {
      // Two fingers move, size and turn what is selected; a line begun by
      // the first finger is dropped.
      const layer = selected;
      const [a, b] = [...pointers.current.values()];
      show(null);
      gesture.current =
        layer && a && b && tool !== "draw"
          ? {
              kind: "pinch",
              layer,
              distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
              angle: Math.atan2(b.y - a.y, b.x - a.x),
              mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
            }
          : null;
      return;
    }
    if (pointers.current.size > 2) return;

    if (tool === "draw") {
      event.preventDefault();
      if (settings.drawTool === "eraser") {
        const gone = eraseAt(new Set(), at);
        startGesture(event, { kind: "erase", gone, last: at });
        show(removeLayers(edits, gone));
        return;
      }
      const layer: StrokeLayer = {
        id: layerId(),
        kind: "stroke",
        tool: settings.drawTool,
        color: settings.color,
        opacity: settings.opacity,
        size:
          lineSize(source, settings.size) *
          (settings.drawTool === "marker" ? 2.4 : 1),
        points: [at.x, at.y],
      };
      startGesture(event, { kind: "stroke", layer });
      show(addLayer(edits, layer));
      return;
    }

    const slack =
      (event.pointerType === "touch" ? TOUCH_SLACK : MOUSE_SLACK) / fit;
    const boxes = (layer: Layer) => isBoxLayer(layer);
    const hit =
      selected && layerAt([selected], at, slack)
        ? selected
        : layerAt(edits.layers, at, slack, boxes);
    if (hit && isBoxLayer(hit)) {
      const wasSelected = hit.id === selectedId;
      if (!wasSelected) onSelect(hit);
      startGesture(event, {
        kind: "move",
        layer: hit,
        from: at,
        moved: false,
        wasSelected,
      });
      return;
    }
    if (tool === "shape" || tool === "blur") {
      startGesture(event, {
        kind: "draw-box",
        id: layerId(),
        from: at,
        fromClient: { x: event.clientX, y: event.clientY },
        live: false,
      });
      return;
    }
    startGesture(event, {
      kind: "tap",
      fromClient: { x: event.clientX, y: event.clientY },
      moved: false,
    });
  }

  function eraseAt(gone: Set<string>, at: Point): Set<string> {
    const radius = Math.max(8 / fit, lineSize(source, settings.size));
    const next = new Set(gone);
    for (const layer of edits.layers) {
      if (
        layer.kind === "stroke" &&
        !next.has(layer.id) &&
        strokeTouches(layer, at, radius)
      ) {
        next.add(layer.id);
      }
    }
    return next;
  }

  function onPointerMove(event: ReactPointerEvent) {
    if (pointers.current.has(event.pointerId)) {
      pointers.current.set(event.pointerId, onCanvas(event));
    }
    const current = gesture.current;
    if (!current) return;

    if (current.kind === "stroke") {
      const points = current.layer.points;
      const minimum = 1.2 / fit;
      // Every place the finger was since the last frame, so a fast line
      // isn't made of corners.
      const moves =
        typeof event.nativeEvent.getCoalescedEvents === "function"
          ? event.nativeEvent.getCoalescedEvents()
          : [];
      let added = false;
      for (const move of moves.length > 0 ? moves : [event.nativeEvent]) {
        added = addPoint(points, onPicture(move), minimum) || added;
      }
      if (added) {
        current.layer = { ...current.layer, points };
        show(addLayer(edits, current.layer));
      }
      return;
    }
    if (current.kind === "erase") {
      const at = onPicture(event);
      // Along the way, not only where the events were.
      const steps = Math.max(
        1,
        Math.ceil(
          (Math.hypot(at.x - current.last.x, at.y - current.last.y) * fit) / 6,
        ),
      );
      let gone = current.gone;
      for (let i = 1; i <= steps; i += 1) {
        gone = eraseAt(gone, {
          x: current.last.x + ((at.x - current.last.x) * i) / steps,
          y: current.last.y + ((at.y - current.last.y) * i) / steps,
        });
      }
      current.last = at;
      if (gone.size !== current.gone.size) {
        current.gone = gone;
        show(removeLayers(edits, gone));
      }
      return;
    }
    if (current.kind === "move") {
      const at = onPicture(event);
      const dx = at.x - current.from.x;
      const dy = at.y - current.from.y;
      if (!current.moved && Math.hypot(dx, dy) * fit < TAP_SLOP) return;
      current.moved = true;
      let moved = moveBox(current.layer, dx, dy);
      const centre = apply(matrix, moved);
      const snapX = Math.abs(centre.x - box.width / 2) < SNAP;
      const snapY = Math.abs(centre.y - box.height / 2) < SNAP;
      if (snapX || snapY) {
        const on = apply(inverse, {
          x: snapX ? box.width / 2 : centre.x,
          y: snapY ? box.height / 2 : centre.y,
        });
        moved = { ...moved, ...on };
      }
      setGuides((had) =>
        had.x === snapX && had.y === snapY ? had : { x: snapX, y: snapY },
      );
      show(replaceLayer(edits, moved));
      return;
    }
    if (current.kind === "pinch") {
      const [a, b] = [...pointers.current.values()];
      if (!a || !b) return;
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const factor = limitFactor(
        current.layer,
        distance / current.distance,
        smallest,
        largest,
      );
      const turn = (angle - current.angle) * (determinant(matrix) < 0 ? -1 : 1);
      const move = applyVector(inverse, {
        x: mid.x - current.mid.x,
        y: mid.y - current.mid.y,
      });
      show(
        replaceLayer(
          edits,
          moveBox(
            turnBox(scaleBox(current.layer, factor), turn),
            move.x,
            move.y,
          ),
        ),
      );
      return;
    }
    if (current.kind === "draw-box") {
      const far = Math.hypot(
        event.clientX - current.fromClient.x,
        event.clientY - current.fromClient.y,
      );
      if (!current.live && far < TAP_SLOP) return;
      current.live = true;
      const at = onPicture(event);
      const layer =
        tool === "blur"
          ? drawnBlur(
              current.id,
              matrix,
              settings,
              current.from,
              at,
              event.shiftKey,
            )
          : drawnShape(
              current.id,
              source,
              matrix,
              settings,
              current.from,
              at,
              event.shiftKey,
            );
      show(addLayer(edits, layer));
      return;
    }
    if (current.kind === "tap") {
      const far = Math.hypot(
        event.clientX - current.fromClient.x,
        event.clientY - current.fromClient.y,
      );
      if (far >= TAP_SLOP) current.moved = true;
      return;
    }
    if (current.kind === "corner") {
      const at = onPicture(event);
      const to = {
        x: current.corner.x + at.x - current.from.x,
        y: current.corner.y + at.y - current.from.y,
      };
      const { layer, handle } = current;
      if (layer.kind === "shape" && isLineShape(layer.shape)) {
        // The other end stays; this one goes where the finger is.
        const cos = Math.cos(layer.rotation) * (layer.width / 2);
        const sin = Math.sin(layer.rotation) * (layer.width / 2);
        const start = { x: layer.x - cos, y: layer.y - sin };
        const end = { x: layer.x + cos, y: layer.y + sin };
        show(
          replaceLayer(edits, {
            ...layer,
            ...(handle.sx > 0
              ? lineBetween(start, to, layer.size)
              : lineBetween(to, end, layer.size)),
          }),
        );
        return;
      }
      const free =
        layer.kind === "blur" ||
        (layer.kind === "shape" && !event.shiftKey) ||
        handle.sx === 0 ||
        handle.sy === 0;
      show(replaceLayer(edits, dragCorner(layer, handle, to, free, smallest)));
      return;
    }
    if (current.kind === "turn") {
      const centre = apply(matrix, current.layer);
      const at = onCanvas(event);
      const angle = Math.atan2(at.y - centre.y, at.x - centre.x) + Math.PI / 2;
      const before = viewAngle(matrix, current.layer.rotation);
      let turn = angle - before;
      // Upright, on its side and in between are easy to find.
      const step = Math.PI / 4;
      const snapped = Math.round(angle / step) * step;
      if (Math.abs(angle - snapped) < (4 * Math.PI) / 180) {
        turn = snapped - before;
      }
      show(
        replaceLayer(
          edits,
          turnBox(current.layer, turn * (determinant(matrix) < 0 ? -1 : 1)),
        ),
      );
    }
  }

  function onPointerUp(event: ReactPointerEvent) {
    pointers.current.delete(event.pointerId);
    const current = gesture.current;
    if (!current) return;
    if (current.kind === "pinch") {
      if (pointers.current.size < 2) finish(true);
      return;
    }
    if (current.kind === "stroke") {
      const layer = {
        ...current.layer,
        points: thinPoints([...current.layer.points], 0.35 / fit),
      };
      gesture.current = null;
      show(null);
      onCommit(addLayer(edits, layer));
      return;
    }
    if (current.kind === "move" && !current.moved) {
      gesture.current = null;
      // A second tap on a text opens it for typing.
      if (current.wasSelected && current.layer.kind === "text") {
        onTyping(current.layer);
      }
      return;
    }
    if (current.kind === "draw-box") {
      const drawn = liveRef.current?.layers.at(-1) ?? null;
      const made = current.live && drawn?.id === current.id;
      finish(made);
      onSelect(made ? drawn : null);
      return;
    }
    if (current.kind === "tap") {
      gesture.current = null;
      if (current.moved) return;
      if (tool === "text" && !selectedId) {
        onTyping(newText(source, edits, settings, onPicture(event)));
      } else {
        onSelect(null);
      }
      return;
    }
    finish(true);
  }

  function onPointerCancel(event: ReactPointerEvent) {
    pointers.current.delete(event.pointerId);
    if (gesture.current) finish(false);
  }

  // The keys of what is selected (its box has the focus).
  function onLayerKey(event: ReactKeyboardEvent) {
    if (!selected || event.altKey) return;
    const key = event.key;
    const change = (next: Layer, what: string) => {
      event.preventDefault();
      event.stopPropagation();
      onCommit(replaceLayer(edits, next), `${what}:${selected.id}`);
    };
    const step = (event.shiftKey ? 20 : 4) / fit;
    const moves: Record<string, Point> = {
      ArrowLeft: { x: -1, y: 0 },
      ArrowRight: { x: 1, y: 0 },
      ArrowUp: { x: 0, y: -1 },
      ArrowDown: { x: 0, y: 1 },
    };
    const way = moves[key];
    if (way && !event.ctrlKey && !event.metaKey) {
      const move = applyVector(inverse, way);
      const length = Math.hypot(move.x, move.y) || 1;
      change(
        moveBox(selected, (move.x / length) * step, (move.y / length) * step),
        "move",
      );
    } else if (
      (key === "+" || key === "=") &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      change(
        scaleBox(selected, limitFactor(selected, 1.08, smallest, largest)),
        "size",
      );
    } else if (key === "-" && !event.ctrlKey && !event.metaKey) {
      change(
        scaleBox(selected, limitFactor(selected, 1 / 1.08, smallest, largest)),
        "size",
      );
    } else if (key === "[" || key === "]") {
      const turn = ((key === "[" ? -5 : 5) * Math.PI) / 180;
      change(
        turnBox(selected, turn * (determinant(matrix) < 0 ? -1 : 1)),
        "turn",
      );
    } else if (key === "Enter" && selected.kind === "text") {
      event.preventDefault();
      onTyping(selected);
    } else if (key === "Delete" || key === "Backspace") {
      event.preventDefault();
      event.stopPropagation();
      onSelect(null);
      onCommit(removeLayers(edits, new Set([selected.id])));
    }
  }

  // The picture must not scroll or zoom the page under a drawing finger.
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

  // A picture switched or a tool closed mid-gesture: nothing is left over.
  useEffect(() => {
    const down = pointers.current;
    return () => {
      gesture.current = null;
      liveRef.current = null;
      down.clear();
    };
  }, [tool]);

  const scale = scaleOf(matrix);
  return (
    <div
      ref={rootRef}
      className={cn(
        "relative shrink-0 touch-none select-none",
        tool === "draw" ? "cursor-crosshair" : "cursor-default",
      )}
      style={{ width: box.width, height: box.height }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onDragStart={(event) => event.preventDefault()}
    >
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={label}
        data-testid="media-editor-canvas"
        className="absolute inset-0 size-full rounded-lg"
      />
      {guides.x ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-(--accent)"
        />
      ) : null}
      {guides.y ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-(--accent)"
        />
      ) : null}
      {selected && !typing ? (
        <SelectionBox
          key={selected.id}
          layer={selected}
          label={layerName(selected)}
          centre={apply(matrix, selected)}
          angle={viewAngle(matrix, selected.rotation)}
          width={selected.width * scale}
          height={selected.height * scale}
          mirrored={determinant(matrix) < 0}
          onKeyDown={onLayerKey}
          onKeyUp={onSeal}
          onCorner={(event, handle) => {
            event.stopPropagation();
            pointers.current.set(event.pointerId, onCanvas(event));
            const cos = Math.cos(selected.rotation);
            const sin = Math.sin(selected.rotation);
            const lx = (handle.sx * selected.width) / 2;
            const ly = (handle.sy * selected.height) / 2;
            startGesture(event, {
              kind: "corner",
              layer: selected,
              handle,
              from: onPicture(event),
              corner: {
                x: selected.x + lx * cos - ly * sin,
                y: selected.y + lx * sin + ly * cos,
              },
            });
          }}
          onTurn={(event) => {
            event.stopPropagation();
            pointers.current.set(event.pointerId, onCanvas(event));
            startGesture(event, { kind: "turn", layer: selected });
          }}
          onDelete={() => {
            onSelect(null);
            onCommit(removeLayers(edits, new Set([selected.id])));
          }}
        />
      ) : null}
      {typing ? (
        <TextEntry
          key={typing.id}
          layer={typing}
          centre={apply(matrix, typing)}
          angle={viewAngle(matrix, typing.rotation)}
          scale={scale}
          onChange={(text) => onTypeText(fitText({ ...typing, text }))}
          onDone={() => onTyping(null)}
        />
      ) : null}
      {/* Everything on the picture, for a screen reader and the Tab key. */}
      <ul className="sr-only" aria-label="On the picture">
        {shown.layers.filter(isBoxLayer).map((layer) => (
          <li key={layer.id}>
            <button type="button" onClick={() => onSelect(layer)}>
              Select {layerName(layer)}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
