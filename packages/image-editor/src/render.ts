/**
 * Draws a picture with its edits: for the screen while editing, and once at
 * full quality when it is sent. The same code does both, in the page or in
 * a worker.
 */
import { applyLook, lookOf, sharpenRadius, type Look } from "./colour.ts";
import { cropRect, viewMatrix } from "./frame.ts";
import type { AnyCanvas, GlLook } from "./gl.ts";
import { compose, scaleOf, viewAngle, type Matrix } from "./matrix.ts";
import { isLineShape, traceShape } from "./shapes.ts";
import { tracePoints } from "./stroke.ts";
import {
  isBitmapLayer,
  type Adjustments,
  type BlurLayer,
  type ImageEdits,
  type Layer,
  type Rect,
  type ShapeLayer,
  type Size,
  type StrokeLayer,
} from "./types.ts";

export type Context =
  CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export type MakeCanvas = (width: number, height: number) => AnyCanvas;

/** Text, an emoji or a sticker, drawn beforehand by the page. */
export type LayerBitmaps = ReadonlyMap<string, CanvasImageSource>;

export function contextOf(
  canvas: AnyCanvas,
  options?: CanvasRenderingContext2DSettings,
): Context {
  const context = (canvas as HTMLCanvasElement).getContext("2d", options);
  if (!context) throw new Error("No canvas is left on this device.");
  return context;
}

/** Gives the memory back at once (Safari counts every canvas together). */
export function freeCanvas(canvas: AnyCanvas | null | undefined) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

export interface DrawOptions {
  source: Size;
  edits: ImageEdits;
  /** The result's size in pixels. */
  width: number;
  height: number;
  makeCanvas: MakeCanvas;
  gl: GlLook | null;
  /** Left out of the drawing (the one being typed in). */
  without?: string | null;
}

/** The result's pixels from the picture's pixels. */
export function outputMatrix(
  source: Size,
  edits: ImageEdits,
  width: number,
): Matrix {
  const crop = cropRect(source, edits.frame);
  return viewMatrix(source, edits.frame, width / crop.width);
}

/** The picture turned and cut, its colours as they are. */
export function drawFrame(
  context: Context,
  picture: CanvasImageSource,
  { source, edits, width, height }: DrawOptions,
) {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.globalCompositeOperation = "source-over";
  context.clearRect(0, 0, width, height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.setTransform(...outputMatrix(source, edits, width));
  context.drawImage(picture, 0, 0, source.width, source.height);
  context.setTransform(1, 0, 0, 1, 0, 0);
}

/** Its filter and adjustments, on what drawFrame drew. */
export function drawColours(context: Context, options: DrawOptions) {
  const { edits, width, height } = options;
  const look = lookOf(edits.adjust);
  if (look) applyLookTo(context, width, height, look, options);
  finishColours(context, options);
}

/**
 * The same onto another canvas, from one drawFrame drew on: a slider moved
 * changes only the look, so the picture is neither drawn nor given to the
 * graphics card again (`same`).
 */
export function drawColoursFrom(
  context: Context,
  framed: AnyCanvas,
  options: DrawOptions,
  same: boolean,
) {
  const { edits, width, height, gl } = options;
  const look = lookOf(edits.adjust);
  const drawn =
    look && gl && width <= gl.maxSize && height <= gl.maxSize
      ? gl.draw(framed, width, height, look, sharpenRadius(width, height), same)
      : null;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.globalCompositeOperation = "copy";
  context.drawImage(drawn ?? framed, 0, 0);
  context.globalCompositeOperation = "source-over";
  if (look && !drawn) {
    applyLookTo(context, width, height, look, { ...options, gl: null });
  }
  finishColours(context, options);
}

function finishColours(
  context: Context,
  { edits, width, height }: Pick<DrawOptions, "edits" | "width" | "height">,
) {
  drawVignette(context, width, height, edits.adjust);
  if (edits.adjust.opacity < 100) {
    // What is there kept at a share of its strength.
    context.globalCompositeOperation = "destination-in";
    context.globalAlpha = Math.max(0, edits.adjust.opacity) / 100;
    context.fillStyle = "#000";
    context.fillRect(0, 0, width, height);
    context.globalAlpha = 1;
    context.globalCompositeOperation = "source-over";
  }
}

/** Rows drawn in one go: a strip's memory, not the whole picture's. */
const STRIP_ROWS = 512;

function applyLookTo(
  context: Context,
  width: number,
  height: number,
  look: Look,
  { gl, makeCanvas }: DrawOptions,
) {
  const radius = sharpenRadius(width, height);
  const apron = look.sharpness > 0 ? radius : 0;
  const useGl =
    gl !== null && width <= gl.maxSize && STRIP_ROWS + apron * 2 <= gl.maxSize;
  const strip = makeCanvas(width, Math.min(height, STRIP_ROWS + apron * 2));
  // The rows above, as they were before the strip over them was changed.
  const above = apron > 0 ? makeCanvas(width, apron) : null;
  const stripContext = contextOf(strip, { willReadFrequently: !useGl });
  const aboveContext = above ? contextOf(above) : null;
  try {
    for (let top = 0; top < height; top += STRIP_ROWS) {
      const rows = Math.min(STRIP_ROWS, height - top);
      const from = Math.max(0, top - apron);
      const to = Math.min(height, top + rows + apron);
      const high = to - from;
      if (strip.height !== high) strip.height = high;
      stripContext.globalCompositeOperation = "copy";
      stripContext.drawImage(
        context.canvas,
        0,
        from,
        width,
        high,
        0,
        0,
        width,
        high,
      );
      stripContext.globalCompositeOperation = "source-over";
      if (aboveContext && top > 0) {
        stripContext.clearRect(0, 0, width, top - from);
        stripContext.drawImage(aboveContext.canvas, 0, 0);
      }
      if (aboveContext) {
        aboveContext.globalCompositeOperation = "copy";
        aboveContext.drawImage(
          stripContext.canvas,
          0,
          top - from + rows - apron,
          width,
          apron,
          0,
          0,
          width,
          apron,
        );
      }
      const drawn = useGl ? gl.draw(strip, width, high, look, radius) : null;
      context.clearRect(0, top, width, rows);
      if (drawn) {
        context.drawImage(
          drawn,
          0,
          top - from,
          width,
          rows,
          0,
          top,
          width,
          rows,
        );
      } else {
        const pixels = stripContext.getImageData(0, 0, width, high);
        applyLook(
          pixels.data,
          width,
          high,
          look,
          radius,
          top - from,
          top - from + rows,
        );
        context.putImageData(pixels, 0, from, 0, top - from, width, rows);
      }
    }
  } finally {
    freeCanvas(strip);
    freeCanvas(above);
  }
}

function drawVignette(
  context: Context,
  width: number,
  height: number,
  adjust: Pick<Adjustments, "vignette">,
) {
  if (adjust.vignette <= 0) return;
  const strength = Math.min(1, adjust.vignette / 100) * 0.85;
  context.save();
  // Only where there is picture (a transparent one stays transparent).
  context.globalCompositeOperation = "source-atop";
  context.translate(width / 2, height / 2);
  context.scale(width / 2, height / 2);
  const gradient = context.createRadialGradient(0, 0, 0.45, 0, 0, 1.42);
  gradient.addColorStop(0, "rgba(0,0,0,0)");
  gradient.addColorStop(0.5, `rgba(0,0,0,${strength * 0.35})`);
  gradient.addColorStop(1, `rgba(0,0,0,${strength})`);
  context.fillStyle = gradient;
  context.fillRect(-1, -1, 2, 2);
  context.restore();
}

/** Everything put on the picture, in order. */
export function drawLayers(
  context: Context,
  bitmaps: LayerBitmaps,
  options: DrawOptions,
) {
  const { source, edits, width, height, without } = options;
  if (edits.layers.length === 0) return;
  const matrix = outputMatrix(source, edits, width);
  for (const layer of edits.layers) {
    if (layer.id === without) continue;
    drawLayer(context, layer, matrix, width, height, bitmaps, options);
  }
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
}

export function drawLayer(
  context: Context,
  layer: Layer,
  matrix: Matrix,
  width: number,
  height: number,
  bitmaps: LayerBitmaps,
  { source, makeCanvas }: Pick<DrawOptions, "source" | "makeCanvas">,
) {
  if (layer.kind === "stroke") drawStroke(context, layer, matrix);
  else if (layer.kind === "shape") drawShape(context, layer, matrix);
  else if (layer.kind === "blur") {
    drawBlur(context, layer, matrix, source, width, height, makeCanvas);
  } else if (isBitmapLayer(layer)) {
    const bitmap = bitmaps.get(layer.id);
    if (!bitmap) return;
    // Never mirrored: letters read forwards in a mirrored picture too.
    const scale = scaleOf(matrix);
    const cos = Math.cos(viewAngle(matrix, layer.rotation)) * scale;
    const sin = Math.sin(viewAngle(matrix, layer.rotation)) * scale;
    context.setTransform(
      cos,
      sin,
      -sin,
      cos,
      matrix[0] * layer.x + matrix[2] * layer.y + matrix[4],
      matrix[1] * layer.x + matrix[3] * layer.y + matrix[5],
    );
    context.globalAlpha = layer.opacity;
    context.imageSmoothingQuality = "high";
    context.drawImage(
      bitmap,
      -layer.width / 2,
      -layer.height / 2,
      layer.width,
      layer.height,
    );
    context.globalAlpha = 1;
  }
}

export function drawStroke(
  context: Context,
  stroke: StrokeLayer,
  matrix: Matrix,
) {
  context.setTransform(...matrix);
  context.beginPath();
  tracePoints(context, stroke.points);
  context.lineWidth = stroke.size;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.strokeStyle = stroke.color;
  context.globalAlpha =
    stroke.tool === "marker" ? stroke.opacity * 0.45 : stroke.opacity;
  context.stroke();
  context.globalAlpha = 1;
}

function drawShape(context: Context, shape: ShapeLayer, matrix: Matrix) {
  const cos = Math.cos(shape.rotation);
  const sin = Math.sin(shape.rotation);
  context.setTransform(
    ...compose([cos, sin, -sin, cos, shape.x, shape.y], matrix),
  );
  context.beginPath();
  traceShape(context, shape.shape, shape.width, shape.height, shape.size);
  context.globalAlpha = shape.opacity;
  context.lineCap = "round";
  context.lineJoin = "round";
  if (shape.filled && !isLineShape(shape.shape)) {
    context.fillStyle = shape.color;
    context.fill();
  } else {
    context.strokeStyle = shape.color;
    context.lineWidth = shape.size;
    context.stroke();
  }
  context.globalAlpha = 1;
}

/**
 * The squares (or the blur's reach), as a share of the longest side of the
 * whole picture: cropping it afterwards must not make what is hidden finer.
 */
export function blurBlock(strength: number, longest: number): number {
  const share = 0.008 + 0.042 * Math.max(0, Math.min(1, strength / 100));
  return Math.max(4, longest * share);
}

function drawBlur(
  context: Context,
  layer: BlurLayer,
  matrix: Matrix,
  source: Size,
  width: number,
  height: number,
  makeCanvas: MakeCanvas,
) {
  const cos = Math.cos(layer.rotation);
  const sin = Math.sin(layer.rotation);
  const local = compose([cos, sin, -sin, cos, layer.x, layer.y], matrix);
  const region = () => {
    context.setTransform(...local);
    context.beginPath();
    if (layer.region === "ellipse") {
      context.ellipse(
        0,
        0,
        layer.width / 2,
        layer.height / 2,
        0,
        0,
        Math.PI * 2,
      );
    } else {
      context.rect(
        -layer.width / 2,
        -layer.height / 2,
        layer.width,
        layer.height,
      );
    }
  };
  if (layer.effect === "cover") {
    region();
    context.fillStyle = "#000";
    context.fill();
    return;
  }
  const block = blurBlock(
    layer.strength,
    Math.max(source.width, source.height) * scaleOf(matrix),
  );
  const box = coveredBox(local, layer.width, layer.height, width, height);
  if (!box) return;
  // Drawn small and back up: what was under it is really gone, and it needs
  // no canvas filter (Safari has none).
  const cells = {
    width: Math.max(1, Math.round(box.width / block)),
    height: Math.max(1, Math.round(box.height / block)),
  };
  const small = shrink(context.canvas, box, cells, makeCanvas);
  try {
    context.save();
    region();
    context.clip();
    context.setTransform(1, 0, 0, 1, 0, 0);
    if (layer.effect === "pixelate") {
      context.imageSmoothingEnabled = false;
      context.drawImage(small, box.x, box.y, box.width, box.height);
    } else {
      smoothUp(context, small, box, makeCanvas);
    }
    context.restore();
    context.imageSmoothingEnabled = true;
  } finally {
    freeCanvas(small);
  }
}

/** The whole pixels of the result a turned box covers; null when none. */
export function coveredBox(
  local: Matrix,
  boxWidth: number,
  boxHeight: number,
  width: number,
  height: number,
): Rect | null {
  const w = boxWidth / 2;
  const h = boxHeight / 2;
  const reachX = Math.abs(local[0]) * w + Math.abs(local[2]) * h;
  const reachY = Math.abs(local[1]) * w + Math.abs(local[3]) * h;
  const left = Math.max(0, Math.floor(local[4] - reachX));
  const top = Math.max(0, Math.floor(local[5] - reachY));
  const right = Math.min(width, Math.ceil(local[4] + reachX));
  const bottom = Math.min(height, Math.ceil(local[5] + reachY));
  if (right <= left || bottom <= top) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** `box` of a canvas made small by halves, so every pixel counts in it. */
function shrink(
  from: AnyCanvas,
  box: Rect,
  size: Size,
  makeCanvas: MakeCanvas,
): AnyCanvas {
  let current: AnyCanvas = from;
  let part: Rect = box;
  for (;;) {
    const width = Math.max(size.width, Math.ceil(part.width / 2));
    const height = Math.max(size.height, Math.ceil(part.height / 2));
    const next = makeCanvas(width, height);
    const context = contextOf(next);
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(
      current,
      part.x,
      part.y,
      part.width,
      part.height,
      0,
      0,
      width,
      height,
    );
    if (current !== from) freeCanvas(current);
    current = next;
    part = { x: 0, y: 0, width, height };
    if (width === size.width && height === size.height) return current;
  }
}

/** A small picture drawn large in smooth steps (no squares to be seen). */
function smoothUp(
  context: Context,
  small: AnyCanvas,
  box: Rect,
  makeCanvas: MakeCanvas,
) {
  let current = small;
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  for (let step = 0; step < 3; step += 1) {
    const width = Math.min(box.width, current.width * 2);
    const height = Math.min(box.height, current.height * 2);
    const next = makeCanvas(width, height);
    const nextContext = contextOf(next);
    nextContext.imageSmoothingEnabled = true;
    nextContext.imageSmoothingQuality = "high";
    nextContext.drawImage(current, 0, 0, width, height);
    if (current !== small) freeCanvas(current);
    current = next;
  }
  context.drawImage(current, box.x, box.y, box.width, box.height);
  if (current !== small) freeCanvas(current);
}
