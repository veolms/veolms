import type { Point } from "./types.ts";

/** A canvas transform: [a, b, c, d, e, f], as setTransform takes it. */
export type Matrix = readonly [number, number, number, number, number, number];

export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** `first` applied, then `next`. */
export function compose(first: Matrix, next: Matrix): Matrix {
  const [a1, b1, c1, d1, e1, f1] = first;
  const [a2, b2, c2, d2, e2, f2] = next;
  return [
    a2 * a1 + c2 * b1,
    b2 * a1 + d2 * b1,
    a2 * c1 + c2 * d1,
    b2 * c1 + d2 * d1,
    a2 * e1 + c2 * f1 + e2,
    b2 * e1 + d2 * f1 + f2,
  ];
}

export function composeAll(...steps: Matrix[]): Matrix {
  return steps.reduce(compose, IDENTITY);
}

export function translation(x: number, y: number): Matrix {
  return [1, 0, 0, 1, x, y];
}

export function scaling(x: number, y = x): Matrix {
  return [x, 0, 0, y, 0, 0];
}

export function rotation(radians: number): Matrix {
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return [cos, sin, -sin, cos, 0, 0];
}

export function determinant(m: Matrix): number {
  return m[0] * m[3] - m[1] * m[2];
}

export function invert(m: Matrix): Matrix {
  const det = determinant(m);
  const [a, b, c, d, e, f] = m;
  return [
    d / det,
    -b / det,
    -c / det,
    a / det,
    (c * f - d * e) / det,
    (b * e - a * f) / det,
  ];
}

export function apply(m: Matrix, p: Point): Point {
  return {
    x: m[0] * p.x + m[2] * p.y + m[4],
    y: m[1] * p.x + m[3] * p.y + m[5],
  };
}

/** A direction or distance: the move is left out. */
export function applyVector(m: Matrix, p: Point): Point {
  return { x: m[0] * p.x + m[2] * p.y, y: m[1] * p.x + m[3] * p.y };
}

/** How much the transform enlarges (it enlarges both ways alike). */
export function scaleOf(m: Matrix): number {
  return Math.sqrt(Math.abs(determinant(m)));
}

/**
 * The turn on screen of a layer turned by `radians` in the picture. Read
 * from its "down", so a mirrored picture doesn't put it upside down.
 */
export function viewAngle(m: Matrix, radians: number): number {
  const down = applyVector(m, {
    x: -Math.sin(radians),
    y: Math.cos(radians),
  });
  return Math.atan2(down.y, down.x) - Math.PI / 2;
}

/** The turn in the picture that looks turned by `angle` on screen. */
export function pictureAngle(m: Matrix, angle: number): number {
  const down = applyVector(invert(m), {
    x: -Math.sin(angle),
    y: Math.cos(angle),
  });
  return Math.atan2(down.y, down.x) - Math.PI / 2;
}
