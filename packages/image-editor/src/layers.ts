/** Finding, moving, sizing and turning what was put on a picture. */
import { apply, invert, pictureAngle, scaleOf, type Matrix } from "./matrix.ts";
import { isLineShape } from "./shapes.ts";
import { strokeTouches } from "./stroke.ts";
import {
  isBoxLayer,
  type BoxLayer,
  type ImageEdits,
  type Layer,
  type Point,
} from "./types.ts";

/** A box's four corners, clockwise from the top left, through `matrix`. */
export function boxCorners(
  box: Pick<BoxLayer, "x" | "y" | "width" | "height" | "rotation">,
  matrix: Matrix,
): Point[] {
  const cos = Math.cos(box.rotation);
  const sin = Math.sin(box.rotation);
  return (
    [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ] as const
  ).map(([sx, sy]) => {
    const px = (sx * box.width) / 2;
    const py = (sy * box.height) / 2;
    return apply(matrix, {
      x: box.x + px * cos - py * sin,
      y: box.y + px * sin + py * cos,
    });
  });
}

/** Whether a point of the picture is in the box (made larger by `slack`). */
export function inBox(
  box: Pick<BoxLayer, "x" | "y" | "width" | "height" | "rotation">,
  at: Point,
  slack: number,
): boolean {
  const cos = Math.cos(-box.rotation);
  const sin = Math.sin(-box.rotation);
  const dx = at.x - box.x;
  const dy = at.y - box.y;
  return (
    Math.abs(dx * cos - dy * sin) <= box.width / 2 + slack &&
    Math.abs(dx * sin + dy * cos) <= box.height / 2 + slack
  );
}

/** The layer on top at a point of the picture, among those `allowed`. */
export function layerAt(
  layers: readonly Layer[],
  at: Point,
  slack: number,
  allowed: (layer: Layer) => boolean = () => true,
): Layer | null {
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const layer = layers[i]!;
    if (!allowed(layer)) continue;
    const hit = isBoxLayer(layer)
      ? inBox(
          layer,
          at,
          layer.kind === "shape" && isLineShape(layer.shape)
            ? slack + layer.size / 2
            : slack,
        )
      : strokeTouches(layer, at, slack);
    if (hit) return layer;
  }
  return null;
}

export function moveBox<L extends BoxLayer>(
  layer: L,
  dx: number,
  dy: number,
): L {
  return { ...layer, x: layer.x + dx, y: layer.y + dy };
}

/** A box made `factor` times as large: its letters and lines with it. */
export function scaleBox<L extends BoxLayer>(layer: L, factor: number): L {
  const scaled = {
    ...layer,
    width: layer.width * factor,
    height: layer.height * factor,
  };
  if (scaled.kind === "text") {
    return {
      ...scaled,
      size: scaled.size * factor,
      wrap: scaled.wrap * factor,
    };
  }
  return scaled;
}

export function turnBox<L extends BoxLayer>(layer: L, radians: number): L {
  return { ...layer, rotation: tidyAngle(layer.rotation + radians) };
}

/** -π to π. */
export function tidyAngle(radians: number): number {
  const full = Math.PI * 2;
  const turn = ((radians % full) + full) % full;
  return turn > Math.PI ? turn - full : turn;
}

/**
 * The size of a factor a handle or pinch may reach: never so small it can't
 * be taken hold of, nor many times the picture.
 */
export function limitFactor(
  layer: Pick<BoxLayer, "width" | "height">,
  factor: number,
  smallest: number,
  largest: number,
): number {
  const side = Math.max(layer.width, layer.height);
  return Math.max(smallest / side, Math.min(largest / side, factor));
}

/**
 * A box with one corner (or side, for a shape or a blur) dragged to a point
 * of the picture, its opposite corner staying. `free` lets width and height
 * change apart; otherwise it keeps its shape.
 */
export function dragCorner<L extends BoxLayer>(
  layer: L,
  corner: { sx: -1 | 0 | 1; sy: -1 | 0 | 1 },
  to: Point,
  free: boolean,
  smallest: number,
): L {
  const cos = Math.cos(layer.rotation);
  const sin = Math.sin(layer.rotation);
  // The opposite corner, in the picture.
  const ox = (-corner.sx * layer.width) / 2;
  const oy = (-corner.sy * layer.height) / 2;
  const anchor = {
    x: layer.x + ox * cos - oy * sin,
    y: layer.y + ox * sin + oy * cos,
  };
  // The dragged point, in the box's own directions from there.
  const dx = to.x - anchor.x;
  const dy = to.y - anchor.y;
  const localX = dx * cos + dy * sin;
  const localY = -dx * sin + dy * cos;
  let width = corner.sx === 0 ? layer.width : localX * corner.sx;
  let height = corner.sy === 0 ? layer.height : localY * corner.sy;
  if (free) {
    width = Math.max(smallest, width);
    height = Math.max(
      layer.kind === "shape" && isLineShape(layer.shape)
        ? layer.height
        : smallest,
      height,
    );
  } else {
    const factor = limitFactor(
      layer,
      (width / layer.width + height / layer.height) / 2,
      smallest,
      Number.POSITIVE_INFINITY,
    );
    width = layer.width * factor;
    height = layer.height * factor;
  }
  const mx = (corner.sx * width) / 2;
  const my = (corner.sy * height) / 2;
  const base =
    free || layer.width === 0
      ? { ...layer, width, height }
      : scaleBox(layer, width / layer.width);
  return {
    ...base,
    x: anchor.x + mx * cos - my * sin,
    y: anchor.y + mx * sin + my * cos,
  };
}

/** A shape or a blur drawn from one point of the picture to another. */
export function boxBetween(
  from: Point,
  to: Point,
  matrix: Matrix,
  square: boolean,
): Pick<BoxLayer, "x" | "y" | "width" | "height" | "rotation"> {
  // Upright on screen: measured there, kept in the picture.
  const a = apply(matrix, from);
  const b = apply(matrix, to);
  let width = Math.abs(b.x - a.x);
  let height = Math.abs(b.y - a.y);
  if (square) {
    width = Math.max(width, height);
    height = width;
  }
  const middle = apply(invert(matrix), {
    x: a.x + (Math.sign(b.x - a.x) * width) / 2,
    y: a.y + (Math.sign(b.y - a.y) * height) / 2,
  });
  const scale = scaleOf(matrix);
  return {
    ...middle,
    width: width / scale,
    height: height / scale,
    rotation: tidyAngle(pictureAngle(matrix, 0)),
  };
}

/** A line or an arrow from one point of the picture to another. */
export function lineBetween(
  from: Point,
  to: Point,
  size: number,
): Pick<BoxLayer, "x" | "y" | "width" | "height" | "rotation"> {
  return {
    x: (from.x + to.x) / 2,
    y: (from.y + to.y) / 2,
    width: Math.max(1, Math.hypot(to.x - from.x, to.y - from.y)),
    height: size * 3,
    rotation: Math.atan2(to.y - from.y, to.x - from.x),
  };
}

export function replaceLayer(edits: ImageEdits, layer: Layer): ImageEdits {
  return {
    ...edits,
    layers: edits.layers.map((item) => (item.id === layer.id ? layer : item)),
  };
}

export function addLayer(edits: ImageEdits, layer: Layer): ImageEdits {
  return { ...edits, layers: [...edits.layers, layer] };
}

export function removeLayers(
  edits: ImageEdits,
  ids: ReadonlySet<string>,
): ImageEdits {
  const layers = edits.layers.filter((layer) => !ids.has(layer.id));
  return layers.length === edits.layers.length ? edits : { ...edits, layers };
}

/** Moved to the top, over everything else. */
export function raiseLayer(edits: ImageEdits, id: string): ImageEdits {
  const layer = edits.layers.find((item) => item.id === id);
  if (!layer || edits.layers.at(-1) === layer) return edits;
  return {
    ...edits,
    layers: [...edits.layers.filter((item) => item !== layer), layer],
  };
}
