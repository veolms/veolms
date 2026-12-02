/**
 * A picture's edits: a list of what was done, never the pixels. The
 * original file stays as it is; the edits are drawn over it for the screen
 * while editing and once, at full quality, when it is sent.
 *
 * Positions and sizes are in the original picture's own pixels (after its
 * EXIF orientation), so the same edits draw alike at any size.
 */

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect extends Point, Size {}

/** How the picture is turned and cut. */
export interface Frame {
  /** Quarter turns clockwise, applied first. */
  turns: 0 | 1 | 2 | 3;
  /** Mirrored left to right, after the turns. */
  flip: boolean;
  /** Straighten: degrees clockwise about the middle, -45 to 45. */
  angle: number;
  /**
   * What is kept, in the turned picture's pixels (before straightening);
   * null keeps all of it.
   */
  crop: Rect | null;
}

export const FILTER_IDS = [
  "none",
  "vivid",
  "bright",
  "warm",
  "cool",
  "film",
  "fade",
  "sepia",
  "mono",
  "noir",
] as const;
export type FilterId = (typeof FILTER_IDS)[number];

/** -100 to 100 unless said otherwise; 0 leaves the picture as it is. */
export interface Adjustments {
  brightness: number;
  contrast: number;
  saturation: number;
  warmth: number;
  tint: number;
  highlights: number;
  shadows: number;
  /** 0 to 100. */
  sharpness: number;
  /** 0 to 100. */
  vignette: number;
  /** 0 to 100; 100 is solid. */
  opacity: number;
  filter: FilterId;
  /** 0 to 100. */
  filterStrength: number;
}

interface LayerBase {
  id: string;
  /** 0 to 1. */
  opacity: number;
}

/** A layer with a box: its middle, its size and its turn (radians). */
export interface BoxLayerBase extends LayerBase {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export const STROKE_TOOLS = ["pen", "marker"] as const;
export type StrokeTool = (typeof STROKE_TOOLS)[number];

export interface StrokeLayer extends LayerBase {
  kind: "stroke";
  tool: StrokeTool;
  color: string;
  /** Line width. */
  size: number;
  /** x, y, x, y, … */
  points: number[];
}

export const SHAPE_KINDS = [
  "arrow",
  "line",
  "rectangle",
  "rounded",
  "ellipse",
  "triangle",
  "star",
  "heart",
  "bubble",
] as const;
export type ShapeKind = (typeof SHAPE_KINDS)[number];

export interface ShapeLayer extends BoxLayerBase {
  kind: "shape";
  shape: ShapeKind;
  color: string;
  filled: boolean;
  /** Outline width. */
  size: number;
}

export const TEXT_FONTS = ["sans", "serif", "mono", "hand", "poster"] as const;
export type TextFont = (typeof TEXT_FONTS)[number];
export type TextAlign = "left" | "center" | "right";
export type TextBackground = "none" | "solid" | "soft";

export interface TextLayer extends BoxLayerBase {
  kind: "text";
  text: string;
  font: TextFont;
  align: TextAlign;
  color: string;
  background: TextBackground;
  /** Letter size. */
  size: number;
  /** Lines break at this width. */
  wrap: number;
}

export interface EmojiLayer extends BoxLayerBase {
  kind: "emoji";
  emoji: string;
}

export interface StickerLayer extends BoxLayerBase {
  kind: "sticker";
  /** The sticker's address, from whichever source it was picked. */
  src: string;
  label: string;
}

export const BLUR_EFFECTS = ["blur", "pixelate", "cover"] as const;
export type BlurEffect = (typeof BLUR_EFFECTS)[number];

export interface BlurLayer extends BoxLayerBase {
  kind: "blur";
  effect: BlurEffect;
  region: "rectangle" | "ellipse";
  /** 0 to 100. */
  strength: number;
}

export type BoxLayer =
  ShapeLayer | TextLayer | EmojiLayer | StickerLayer | BlurLayer;
export type Layer = StrokeLayer | BoxLayer;
/** Drawn beforehand as a small picture, so its font is the page's own. */
export type BitmapLayer = TextLayer | EmojiLayer | StickerLayer;

export interface ImageEdits {
  frame: Frame;
  adjust: Adjustments;
  /** Drawn in this order, the last on top. */
  layers: Layer[];
}

export const NO_FRAME: Frame = { turns: 0, flip: false, angle: 0, crop: null };

export const NO_ADJUSTMENTS: Adjustments = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  warmth: 0,
  tint: 0,
  highlights: 0,
  shadows: 0,
  sharpness: 0,
  vignette: 0,
  opacity: 100,
  filter: "none",
  filterStrength: 100,
};

export const NO_EDITS: ImageEdits = {
  frame: NO_FRAME,
  adjust: NO_ADJUSTMENTS,
  layers: [],
};

export function isBoxLayer(layer: Layer): layer is BoxLayer {
  return layer.kind !== "stroke";
}

export function isBitmapLayer(layer: Layer): layer is BitmapLayer {
  return (
    layer.kind === "text" || layer.kind === "emoji" || layer.kind === "sticker"
  );
}

export function frameChanged(frame: Frame): boolean {
  return (
    frame.turns !== 0 || frame.flip || frame.angle !== 0 || frame.crop !== null
  );
}

/** Whether the colours change (a filter at no strength doesn't). */
export function coloursChanged(adjust: Adjustments): boolean {
  return (
    (adjust.filter !== "none" && adjust.filterStrength > 0) ||
    adjust.brightness !== 0 ||
    adjust.contrast !== 0 ||
    adjust.saturation !== 0 ||
    adjust.warmth !== 0 ||
    adjust.tint !== 0 ||
    adjust.highlights !== 0 ||
    adjust.shadows !== 0 ||
    adjust.sharpness !== 0
  );
}

export function hasEdits(edits: ImageEdits | null | undefined): boolean {
  if (!edits) return false;
  return (
    edits.layers.length > 0 ||
    frameChanged(edits.frame) ||
    coloursChanged(edits.adjust) ||
    edits.adjust.vignette !== 0 ||
    edits.adjust.opacity !== 100
  );
}
