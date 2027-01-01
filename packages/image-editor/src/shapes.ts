/** The outlines of shapes, in a box about (0, 0). */
import type { ShapeKind } from "./types.ts";

export type Path = Pick<
  CanvasRenderingContext2D,
  | "moveTo"
  | "lineTo"
  | "quadraticCurveTo"
  | "bezierCurveTo"
  | "ellipse"
  | "closePath"
>;

/** A line (no inside): it is only ever outlined. */
export function isLineShape(shape: ShapeKind): boolean {
  return shape === "line" || shape === "arrow";
}

export function roundedBox(
  path: Path,
  width: number,
  height: number,
  radius: number,
) {
  const x = -width / 2;
  const y = -height / 2;
  const r = Math.min(radius, width / 2, height / 2);
  path.moveTo(x + r, y);
  path.lineTo(x + width - r, y);
  path.quadraticCurveTo(x + width, y, x + width, y + r);
  path.lineTo(x + width, y + height - r);
  path.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  path.lineTo(x + r, y + height);
  path.quadraticCurveTo(x, y + height, x, y + height - r);
  path.lineTo(x, y + r);
  path.quadraticCurveTo(x, y, x + r, y);
  path.closePath();
}

/** Draws the shape's outline, `width` by `height` about the middle. */
export function traceShape(
  path: Path,
  shape: ShapeKind,
  width: number,
  height: number,
  size: number,
) {
  const w = width / 2;
  const h = height / 2;
  switch (shape) {
    case "line":
      path.moveTo(-w, 0);
      path.lineTo(w, 0);
      return;
    case "arrow": {
      const head = Math.min(width * 0.5, size * 4);
      path.moveTo(-w, 0);
      path.lineTo(w, 0);
      path.moveTo(w - head, -head * 0.62);
      path.lineTo(w, 0);
      path.lineTo(w - head, head * 0.62);
      return;
    }
    case "rectangle":
      path.moveTo(-w, -h);
      path.lineTo(w, -h);
      path.lineTo(w, h);
      path.lineTo(-w, h);
      path.closePath();
      return;
    case "rounded":
      roundedBox(path, width, height, Math.min(width, height) * 0.22);
      return;
    case "ellipse":
      path.ellipse(0, 0, w, h, 0, 0, Math.PI * 2);
      path.closePath();
      return;
    case "triangle":
      path.moveTo(0, -h);
      path.lineTo(w, h);
      path.lineTo(-w, h);
      path.closePath();
      return;
    case "star":
      for (let i = 0; i < 10; i += 1) {
        const reach = i % 2 === 0 ? 1 : 0.4;
        const turn = (i * Math.PI) / 5 - Math.PI / 2;
        const x = Math.cos(turn) * reach * w;
        const y = Math.sin(turn) * reach * h;
        if (i === 0) path.moveTo(x, y);
        else path.lineTo(x, y);
      }
      path.closePath();
      return;
    case "heart":
      path.moveTo(0, h);
      path.bezierCurveTo(-w * 0.35, h * 0.55, -w, h * 0.15, -w, -h * 0.35);
      path.bezierCurveTo(-w, -h * 1.12, -w * 0.12, -h * 1.12, 0, -h * 0.42);
      path.bezierCurveTo(w * 0.12, -h * 1.12, w, -h * 1.12, w, -h * 0.35);
      path.bezierCurveTo(w, h * 0.15, w * 0.35, h * 0.55, 0, h);
      path.closePath();
      return;
    case "bubble": {
      const bottom = h * 0.62;
      const r = Math.min(w, (h + bottom) / 2) * 0.35;
      path.moveTo(-w + r, -h);
      path.lineTo(w - r, -h);
      path.quadraticCurveTo(w, -h, w, -h + r);
      path.lineTo(w, bottom - r);
      path.quadraticCurveTo(w, bottom, w - r, bottom);
      path.lineTo(-w * 0.15, bottom);
      path.lineTo(-w * 0.6, h);
      path.lineTo(-w * 0.5, bottom);
      path.lineTo(-w + r, bottom);
      path.quadraticCurveTo(-w, bottom, -w, bottom - r);
      path.lineTo(-w, -h + r);
      path.quadraticCurveTo(-w, -h, -w + r, -h);
      path.closePath();
      return;
    }
  }
}
