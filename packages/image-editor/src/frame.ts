/** Crop, turn, flip and straighten: the maths of a picture's frame. */
import {
  compose,
  composeAll,
  rotation,
  scaling,
  translation,
  type Matrix,
} from "./matrix.ts";
import type { Frame, Point, Rect, Size } from "./types.ts";

export const MAX_ANGLE = 45;
/** A crop is never smaller than this many pixels a side. */
export const MIN_CROP = 16;

export const CROP_HANDLES = [
  "nw",
  "n",
  "ne",
  "e",
  "se",
  "s",
  "sw",
  "w",
] as const;
export type CropHandle = (typeof CROP_HANDLES)[number];

/** The picture's size once turned. */
export function turnedSize(source: Size, frame: Pick<Frame, "turns">): Size {
  return frame.turns % 2 === 0
    ? { width: source.width, height: source.height }
    : { width: source.height, height: source.width };
}

/** What is kept, in the turned picture's pixels. */
export function cropRect(source: Size, frame: Frame): Rect {
  if (frame.crop) return frame.crop;
  return frame.angle === 0
    ? { x: 0, y: 0, ...turnedSize(source, frame) }
    : largestCrop(source, frame, null);
}

/** From the picture's pixels to the turned (and straightened) picture's. */
export function turnMatrix(source: Size, frame: Frame): Matrix {
  const { width: w, height: h } = source;
  const turned = turnedSize(source, frame);
  const turn: Matrix =
    frame.turns === 0
      ? [1, 0, 0, 1, 0, 0]
      : frame.turns === 1
        ? [0, 1, -1, 0, h, 0]
        : frame.turns === 2
          ? [-1, 0, 0, -1, w, h]
          : [0, -1, 1, 0, 0, w];
  let matrix = turn;
  if (frame.flip) matrix = compose(matrix, [-1, 0, 0, 1, turned.width, 0]);
  if (frame.angle !== 0) {
    matrix = composeAll(
      matrix,
      translation(-turned.width / 2, -turned.height / 2),
      rotation((frame.angle * Math.PI) / 180),
      translation(turned.width / 2, turned.height / 2),
    );
  }
  return matrix;
}

/** From the picture's pixels to the result's, drawn at `scale`. */
export function viewMatrix(source: Size, frame: Frame, scale = 1): Matrix {
  const crop = cropRect(source, frame);
  return composeAll(
    turnMatrix(source, frame),
    translation(-crop.x, -crop.y),
    scaling(scale),
  );
}

/** The four corners of `crop`, in the turned picture before straightening. */
function unstraightened(crop: Rect, turned: Size, angle: number): Point[] {
  const radians = (-angle * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const cx = turned.width / 2;
  const cy = turned.height / 2;
  return [
    { x: crop.x, y: crop.y },
    { x: crop.x + crop.width, y: crop.y },
    { x: crop.x + crop.width, y: crop.y + crop.height },
    { x: crop.x, y: crop.y + crop.height },
  ].map((p) => ({
    x: cx + (p.x - cx) * cos - (p.y - cy) * sin,
    y: cy + (p.x - cx) * sin + (p.y - cy) * cos,
  }));
}

/** Whether the whole of `crop` lies on the picture (no empty corners). */
export function cropFits(
  crop: Rect,
  turned: Size,
  angle: number,
  slack = 0.01,
): boolean {
  return unstraightened(crop, turned, angle).every(
    (p) =>
      p.x >= -slack &&
      p.y >= -slack &&
      p.x <= turned.width + slack &&
      p.y <= turned.height + slack,
  );
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function mixRect(from: Rect, to: Rect, t: number): Rect {
  return {
    x: mix(from.x, to.x, t),
    y: mix(from.y, to.y, t),
    width: mix(from.width, to.width, t),
    height: mix(from.height, to.height, t),
  };
}

/** The furthest from `from` (which fits) towards `to` that still fits. */
function furthest(from: Rect, to: Rect, turned: Size, angle: number): Rect {
  if (cropFits(to, turned, angle)) return to;
  let low = 0;
  let high = 1;
  // The crops that fit are a convex set, so halving finds its edge.
  for (let step = 0; step < 24; step += 1) {
    const middle = (low + high) / 2;
    if (cropFits(mixRect(from, to, middle), turned, angle)) low = middle;
    else high = middle;
  }
  return mixRect(from, to, low);
}

/** The largest crop of a shape (width ÷ height; null: the picture's own). */
export function largestCrop(
  source: Size,
  frame: Pick<Frame, "turns" | "angle">,
  aspect: number | null,
): Rect {
  const turned = turnedSize(source, frame);
  const ratio = aspect ?? turned.width / turned.height;
  // The box a crop 1 high takes on the picture before it is straightened.
  const radians = (Math.abs(frame.angle) * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const boxWidth = ratio * cos + sin;
  const boxHeight = ratio * sin + cos;
  const height = Math.min(turned.width / boxWidth, turned.height / boxHeight);
  const width = height * ratio;
  return {
    x: (turned.width - width) / 2,
    y: (turned.height - height) / 2,
    width,
    height,
  };
}

/** The crop moved by (dx, dy), kept on the picture. */
export function moveCrop(
  crop: Rect,
  dx: number,
  dy: number,
  turned: Size,
  angle: number,
): Rect {
  // One way at a time, so it slides along an edge.
  const across = furthest(crop, { ...crop, x: crop.x + dx }, turned, angle);
  return furthest(across, { ...across, y: across.y + dy }, turned, angle);
}

/**
 * The crop with one handle dragged by (dx, dy). The opposite side or corner
 * stays; with a shape (`aspect`) it keeps that shape.
 */
export function resizeCrop(
  crop: Rect,
  handle: CropHandle,
  dx: number,
  dy: number,
  turned: Size,
  angle: number,
  aspect: number | null,
): Rect {
  const west = handle.includes("w");
  const east = handle.includes("e");
  const north = handle.includes("n");
  const south = handle.includes("s");
  const minimum = Math.min(MIN_CROP, crop.width, crop.height);

  const build = (moveX: number, moveY: number): Rect => {
    let left = crop.x + (west ? moveX : 0);
    let top = crop.y + (north ? moveY : 0);
    let right = crop.x + crop.width + (east ? moveX : 0);
    let bottom = crop.y + crop.height + (south ? moveY : 0);
    if (west) left = Math.min(left, right - minimum);
    if (east) right = Math.max(right, left + minimum);
    if (north) top = Math.min(top, bottom - minimum);
    if (south) bottom = Math.max(bottom, top + minimum);
    return { x: left, y: top, width: right - left, height: bottom - top };
  };

  if (aspect !== null) {
    let { width, height } = build(dx, dy);
    if (!west && !east) width = height * aspect;
    else if (!north && !south) height = width / aspect;
    else if (width / height > aspect) height = width / aspect;
    else width = height * aspect;
    // About the side or corner that stays.
    const x = west
      ? crop.x + crop.width - width
      : east
        ? crop.x
        : crop.x + (crop.width - width) / 2;
    const y = north
      ? crop.y + crop.height - height
      : south
        ? crop.y
        : crop.y + (crop.height - height) / 2;
    return furthest(crop, { x, y, width, height }, turned, angle);
  }
  // A corner's two sides are moved one after the other, so one that has
  // reached the picture's edge doesn't hold the other back.
  const across = furthest(crop, build(dx, 0), turned, angle);
  const down = build(dx, dy);
  return furthest(
    across,
    { ...across, y: down.y, height: down.height },
    turned,
    angle,
  );
}

/** A frame turned a quarter on screen: 1 clockwise, -1 the other way. */
export function rotateFrame(
  source: Size,
  frame: Frame,
  direction: 1 | -1,
): Frame {
  const turned = turnedSize(source, frame);
  // Turning a mirrored picture clockwise is turning it the other way
  // before it is mirrored.
  const step = frame.flip ? -direction : direction;
  const crop = frame.crop;
  return {
    ...frame,
    turns: ((frame.turns + step + 4) % 4) as Frame["turns"],
    crop: crop
      ? direction === 1
        ? {
            x: turned.height - crop.y - crop.height,
            y: crop.x,
            width: crop.height,
            height: crop.width,
          }
        : {
            x: crop.y,
            y: turned.width - crop.x - crop.width,
            width: crop.height,
            height: crop.width,
          }
      : null,
  };
}

/** A frame mirrored left to right on screen. */
export function flipFrame(source: Size, frame: Frame): Frame {
  const turned = turnedSize(source, frame);
  return {
    ...frame,
    flip: !frame.flip,
    angle: frame.angle === 0 ? 0 : -frame.angle,
    crop: frame.crop
      ? { ...frame.crop, x: turned.width - frame.crop.x - frame.crop.width }
      : null,
  };
}

/**
 * A frame straightened to `angle`. `base` is the crop when the slider was
 * taken hold of: it is kept where it fits and made smaller where the turned
 * picture no longer covers it, so moving the slider back brings it back.
 */
export function straightenFrame(
  source: Size,
  frame: Frame,
  angle: number,
  base: Rect,
): Frame {
  const next = Math.max(-MAX_ANGLE, Math.min(MAX_ANGLE, angle));
  const turned = turnedSize(source, frame);
  const whole =
    base.width >= turned.width - 0.5 && base.height >= turned.height - 0.5;
  if (whole && next === 0) return { ...frame, angle: 0, crop: null };
  if (cropFits(base, turned, next)) {
    return { ...frame, angle: next, crop: base };
  }
  // Shrunk about its own middle, or the picture's when that one is off it.
  let cx = base.x + base.width / 2;
  let cy = base.y + base.height / 2;
  if (!cropFits({ x: cx, y: cy, width: 0, height: 0 }, turned, next)) {
    cx = turned.width / 2;
    cy = turned.height / 2;
  }
  const point: Rect = { x: cx, y: cy, width: 0, height: 0 };
  const centred: Rect = {
    x: cx - base.width / 2,
    y: cy - base.height / 2,
    width: base.width,
    height: base.height,
  };
  return {
    ...frame,
    angle: next,
    crop: furthest(point, centred, turned, next),
  };
}

/** A crop of whole pixels on the picture; null when it keeps everything. */
export function settleCrop(
  source: Size,
  frame: Pick<Frame, "turns" | "angle">,
  crop: Rect,
): Rect | null {
  const turned = turnedSize(source, frame);
  // Straightened, inwards: half a pixel out would show an empty corner.
  const straight = frame.angle === 0;
  const low = (value: number) =>
    straight ? Math.round(value) : Math.ceil(value - 0.01);
  const high = (value: number) =>
    straight ? Math.round(value) : Math.floor(value + 0.01);
  const left = Math.max(0, Math.min(turned.width - 1, low(crop.x)));
  const top = Math.max(0, Math.min(turned.height - 1, low(crop.y)));
  const right = Math.max(
    left + 1,
    Math.min(turned.width, high(crop.x + crop.width)),
  );
  const bottom = Math.max(
    top + 1,
    Math.min(turned.height, high(crop.y + crop.height)),
  );
  if (
    frame.angle === 0 &&
    left === 0 &&
    top === 0 &&
    right === turned.width &&
    bottom === turned.height
  ) {
    return null;
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** The size of the result whose longest side is at most `edge`. */
export function outputSize(source: Size, frame: Frame, edge: number): Size {
  const crop = cropRect(source, frame);
  const scale = Math.min(1, edge / Math.max(crop.width, crop.height));
  return {
    width: Math.max(1, Math.round(crop.width * scale)),
    height: Math.max(1, Math.round(crop.height * scale)),
  };
}
