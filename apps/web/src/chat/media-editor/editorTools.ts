/** The editor's tools, their settings, and what they put on a picture. */
import {
  boxBetween,
  cropRect,
  isLineShape,
  lineBetween,
  pictureAngle,
  viewMatrix,
  apply,
  invert,
  type BlurEffect,
  type BlurLayer,
  type EmojiLayer,
  type ImageEdits,
  type Layer,
  type Matrix,
  type Point,
  type ShapeKind,
  type ShapeLayer,
  type Size,
  type StickerLayer,
  type StrokeTool,
  type TextAlign,
  type TextBackground,
  type TextFont,
  type TextLayer,
} from "@veolms/image-editor";

import { fitText } from "./layerBitmaps";

export type Tool =
  "crop" | "adjust" | "draw" | "text" | "shape" | "blur" | "emoji" | "sticker";

export const COLOURS: readonly { name: string; value: string }[] = [
  { name: "White", value: "#ffffff" },
  { name: "Black", value: "#000000" },
  { name: "Red", value: "#ff3b30" },
  { name: "Orange", value: "#ff9500" },
  { name: "Yellow", value: "#ffd60a" },
  { name: "Green", value: "#34c759" },
  { name: "Teal", value: "#30c8e0" },
  { name: "Blue", value: "#0a84ff" },
  { name: "Purple", value: "#af52de" },
  { name: "Pink", value: "#ff2d92" },
];

/** Line widths, as shares of the picture's longest side. */
const SIZE_SHARES = [0.005, 0.0095, 0.018, 0.034] as const;
export const SIZE_NAMES = ["Thin", "Medium", "Thick", "Extra thick"] as const;

export interface ToolSettings {
  color: string;
  /** Which of the four widths. */
  size: number;
  opacity: number;
  drawTool: StrokeTool | "eraser";
  shape: ShapeKind;
  filled: boolean;
  font: TextFont;
  align: TextAlign;
  background: TextBackground;
  blurEffect: BlurEffect;
  blurRegion: BlurLayer["region"];
  blurStrength: number;
}

export const DEFAULT_SETTINGS: ToolSettings = {
  color: "#ff3b30",
  size: 1,
  opacity: 1,
  drawTool: "pen",
  shape: "arrow",
  filled: false,
  font: "sans",
  align: "center",
  background: "none",
  blurEffect: "blur",
  blurRegion: "rectangle",
  blurStrength: 50,
};

/** A line width in the picture's pixels. */
export function lineSize(source: Size, size: number): number {
  return (
    Math.max(source.width, source.height) *
    (SIZE_SHARES[size] ?? SIZE_SHARES[1])
  );
}

/** Which of the four widths a line is nearest. */
export function sizeIndex(source: Size, width: number): number {
  const share = width / Math.max(source.width, source.height);
  let best = 0;
  SIZE_SHARES.forEach((value, i) => {
    if (Math.abs(value - share) < Math.abs(SIZE_SHARES[best]! - share)) {
      best = i;
    }
  });
  return best;
}

let lastLayer = 0;
export function layerId(): string {
  lastLayer += 1;
  return `layer-${Date.now().toString(36)}-${lastLayer}`;
}

/** The middle of what is shown, and the turn that looks upright there. */
function placement(source: Size, edits: ImageEdits, at: Point | null) {
  const matrix = viewMatrix(source, edits.frame);
  const crop = cropRect(source, edits.frame);
  const middle =
    at ?? apply(invert(matrix), { x: crop.width / 2, y: crop.height / 2 });
  return {
    x: middle.x,
    y: middle.y,
    rotation: pictureAngle(matrix, 0),
    shown: Math.min(crop.width, crop.height),
    width: crop.width,
  };
}

/** Each one put on the middle a little lower than the last. */
function nudged(edits: ImageEdits, place: { shown: number }): number {
  const same = edits.layers.length % 5;
  return same * place.shown * 0.035;
}

export function newText(
  source: Size,
  edits: ImageEdits,
  settings: ToolSettings,
  at: Point | null,
): TextLayer {
  const place = placement(source, edits, at);
  return fitText({
    id: layerId(),
    kind: "text",
    text: "",
    font: settings.font,
    align: settings.align,
    color: settings.color,
    background: settings.background,
    opacity: settings.opacity,
    size: place.shown * 0.085,
    wrap: place.width * 0.86,
    x: place.x,
    y: place.y,
    width: 0,
    height: 0,
    rotation: place.rotation,
  });
}

export function newEmoji(
  source: Size,
  edits: ImageEdits,
  emoji: string,
): EmojiLayer {
  const place = placement(source, edits, null);
  const side = place.shown * 0.24;
  const down = nudged(edits, place);
  return {
    id: layerId(),
    kind: "emoji",
    emoji,
    opacity: 1,
    x: place.x + down,
    y: place.y + down,
    width: side,
    height: side,
    rotation: place.rotation,
  };
}

export function newSticker(
  source: Size,
  edits: ImageEdits,
  sticker: { src: string; label: string; ratio: number },
): StickerLayer {
  const place = placement(source, edits, null);
  const side = place.shown * 0.36;
  const down = nudged(edits, place);
  return {
    id: layerId(),
    kind: "sticker",
    src: sticker.src,
    label: sticker.label,
    opacity: 1,
    x: place.x + down,
    y: place.y + down,
    width: sticker.ratio >= 1 ? side : side * sticker.ratio,
    height: sticker.ratio >= 1 ? side / sticker.ratio : side,
    rotation: place.rotation,
  };
}

export function newShape(
  source: Size,
  edits: ImageEdits,
  settings: ToolSettings,
  shape: ShapeKind,
): ShapeLayer {
  const place = placement(source, edits, null);
  const down = nudged(edits, place);
  const size = lineSize(source, settings.size);
  const side = place.shown * 0.38;
  const line = isLineShape(shape);
  const wide = shape === "rectangle" || shape === "rounded";
  return {
    id: layerId(),
    kind: "shape",
    shape,
    color: settings.color,
    filled: settings.filled && !line,
    size,
    opacity: settings.opacity,
    x: place.x + down,
    y: place.y + down,
    width: wide || shape === "bubble" ? side * 1.3 : side,
    height: line ? size * 3 : wide ? side * 0.85 : side,
    rotation: place.rotation,
  };
}

/** A shape dragged out from one point of the picture to another. */
export function drawnShape(
  id: string,
  source: Size,
  matrix: Matrix,
  settings: ToolSettings,
  from: Point,
  to: Point,
  square: boolean,
): ShapeLayer {
  const size = lineSize(source, settings.size);
  const line = isLineShape(settings.shape);
  return {
    id,
    kind: "shape",
    shape: settings.shape,
    color: settings.color,
    filled: settings.filled && !line,
    size,
    opacity: settings.opacity,
    ...(line
      ? lineBetween(from, to, size)
      : boxBetween(from, to, matrix, square)),
  };
}

export function newBlur(
  source: Size,
  edits: ImageEdits,
  settings: ToolSettings,
): BlurLayer {
  const place = placement(source, edits, null);
  const down = nudged(edits, place);
  return {
    id: layerId(),
    kind: "blur",
    effect: settings.blurEffect,
    region: settings.blurRegion,
    strength: settings.blurStrength,
    opacity: 1,
    x: place.x + down,
    y: place.y + down,
    width: place.shown * 0.45,
    height: place.shown * 0.28,
    rotation: place.rotation,
  };
}

export function drawnBlur(
  id: string,
  matrix: Matrix,
  settings: ToolSettings,
  from: Point,
  to: Point,
  square: boolean,
): BlurLayer {
  return {
    id,
    kind: "blur",
    effect: settings.blurEffect,
    region: settings.blurRegion,
    strength: settings.blurStrength,
    opacity: 1,
    ...boxBetween(from, to, matrix, square),
  };
}

/** The tool a layer is changed with; emoji and stickers need none open. */
export function toolOf(layer: Layer): Tool | null {
  if (layer.kind === "text") return "text";
  if (layer.kind === "shape") return "shape";
  if (layer.kind === "blur") return "blur";
  return null;
}

const SHAPE_NAMES: Record<ShapeKind, string> = {
  arrow: "Arrow",
  line: "Line",
  rectangle: "Rectangle",
  rounded: "Rounded rectangle",
  ellipse: "Circle",
  triangle: "Triangle",
  star: "Star",
  heart: "Heart",
  bubble: "Speech bubble",
};

export function shapeName(shape: ShapeKind): string {
  return SHAPE_NAMES[shape];
}

/** What a screen reader calls a layer. */
export function layerName(layer: Layer): string {
  switch (layer.kind) {
    case "text":
      return `Text: ${layer.text.slice(0, 60)}`;
    case "shape":
      return shapeName(layer.shape);
    case "blur":
      return layer.effect === "cover" ? "Covered area" : "Blurred area";
    case "emoji":
      return `Emoji ${layer.emoji}`;
    case "sticker":
      return `Sticker ${layer.label}`;
    case "stroke":
      return "Drawing";
  }
}
