/** Drawn lines: smoothed between the points the finger passed. */
import type { Point, StrokeLayer } from "./types.ts";

type PathTarget = Pick<
  CanvasRenderingContext2D,
  "moveTo" | "lineTo" | "quadraticCurveTo"
>;

/** A smooth line through the points (curves between their middles). */
export function tracePoints(path: PathTarget, points: readonly number[]) {
  if (points.length < 2) return;
  path.moveTo(points[0]!, points[1]!);
  if (points.length === 2) {
    // A dot: a line of no length, which round caps draw as a circle.
    path.lineTo(points[0]!, points[1]!);
    return;
  }
  for (let i = 2; i + 3 < points.length; i += 2) {
    const x = points[i]!;
    const y = points[i + 1]!;
    path.quadraticCurveTo(
      x,
      y,
      (x + points[i + 2]!) / 2,
      (y + points[i + 3]!) / 2,
    );
  }
  path.lineTo(points[points.length - 2]!, points[points.length - 1]!);
}

/** A new point is kept only when it has moved enough to matter. */
export function addPoint(
  points: number[],
  next: Point,
  minimum: number,
): boolean {
  const x = points[points.length - 2];
  const y = points[points.length - 1];
  if (
    x !== undefined &&
    y !== undefined &&
    Math.hypot(next.x - x, next.y - y) < minimum
  ) {
    return false;
  }
  points.push(next.x, next.y);
  return true;
}

/** How far a point lies from a line from a to b. */
export function distanceToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const length = dx * dx + dy * dy;
  const t =
    length === 0
      ? 0
      : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Whether the eraser (a circle of `radius` at `at`) touches the line. */
export function strokeTouches(
  stroke: Pick<StrokeLayer, "points" | "size">,
  at: Point,
  radius: number,
): boolean {
  const { points } = stroke;
  const reach = radius + stroke.size / 2;
  if (points.length === 2) {
    return Math.hypot(at.x - points[0]!, at.y - points[1]!) <= reach;
  }
  for (let i = 0; i + 3 < points.length; i += 2) {
    if (
      distanceToSegment(
        at.x,
        at.y,
        points[i]!,
        points[i + 1]!,
        points[i + 2]!,
        points[i + 3]!,
      ) <= reach
    ) {
      return true;
    }
  }
  return false;
}
