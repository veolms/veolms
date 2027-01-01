/** A four point star with hollow sides, one unit from centre to tip. */
export function starPath(): Path2D {
  const path = new Path2D();
  path.moveTo(0, -1);
  path.quadraticCurveTo(0.14, -0.14, 1, 0);
  path.quadraticCurveTo(0.14, 0.14, 0, 1);
  path.quadraticCurveTo(-0.14, 0.14, -1, 0);
  path.quadraticCurveTo(-0.14, -0.14, 0, -1);
  path.closePath();
  return path;
}
