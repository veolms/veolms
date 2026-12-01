/** Drawn lines: smoothed as they are drawn, thinned when they are done. */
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

/** Points that make no visible difference dropped (Ramer, Douglas, Peucker). */
export function thinPoints(points: number[], tolerance: number): number[] {
  const count = points.length / 2;
  if (count <= 2) return points;
  const keep = new Uint8Array(count);
  keep[0] = 1;
  keep[count - 1] = 1;
  const parts: [number, number][] = [[0, count - 1]];
  while (parts.length > 0) {
    const [from, to] = parts.pop()!;
    let worst = 0;
    let index = -1;
    for (let i = from + 1; i < to; i += 1) {
      const far = distanceToSegment(
        points[i * 2]!,
        points[i * 2 + 1]!,
        points[from * 2]!,
        points[from * 2 + 1]!,
        points[to * 2]!,
        points[to * 2 + 1]!,
      );
      if (far > worst) {
        worst = far;
        index = i;
      }
    }
    if (index >= 0 && worst > tolerance) {
      keep[index] = 1;
      parts.push([from, index], [index, to]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    if (keep[i]) out.push(points[i * 2]!, points[i * 2 + 1]!);
  }
  return out;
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
