import { clamp, type SheetAxis } from "./sheetMotion";

/*
 * Where a sheet can be. Its box is read while nothing has been written (by a
 * ResizeObserver, mostly while the sheet is closed); the stops are then plain
 * arithmetic, so a tap reads no layout.
 */

/** The sheet's sizes on screen. */
export type SheetBox = {
  /** Its height (a bottom sheet) or width (a side drawer). */
  length: number;
  /** From the sheet to the edge it leaves over (a floating sheet). */
  gap: number;
  /** The height of the screen. */
  screen: number;
};

export type SheetGeometry = {
  /** The position at which the sheet is off the screen. */
  size: number;
  /** Offsets from fully open at which it rests, the most open first. */
  stops: number[];
  /** The snap point of each stop. */
  values: number[];
};

const heightOf = (snapPoint: number, screen: number) =>
  snapPoint <= 1 ? clamp(snapPoint, 0, 1) * screen : snapPoint;

export function readSheetBox(
  sheet: HTMLElement,
  viewport: HTMLElement,
  axis: SheetAxis,
): SheetBox {
  const style = getComputedStyle(sheet);
  const gap = Number.parseFloat(axis === "y" ? style.bottom : style.right);
  return {
    length: axis === "y" ? sheet.offsetHeight : sheet.offsetWidth,
    gap: Math.max(0, gap || 0),
    screen: viewport.offsetHeight,
  };
}

export function sheetGeometry(
  { length, gap, screen }: SheetBox,
  snapPoints?: readonly number[],
): SheetGeometry {
  // 2px more hides the border of a floating sheet.
  const size = length + gap + 2;
  if (!snapPoints?.length) return { size, stops: [0], values: [1] };

  const points: { offset: number; value: number }[] = [];
  // The last of two that come to the same place wins.
  for (const value of [...snapPoints].reverse()) {
    const offset = Math.round(
      length - clamp(heightOf(value, screen), 0, Math.min(length, screen)),
    );
    if (points.every((point) => Math.abs(point.offset - offset) > 1))
      points.push({ offset, value });
  }
  points.sort((a, b) => a.offset - b.offset);
  return {
    size,
    stops: points.map((point) => point.offset),
    values: points.map((point) => point.value),
  };
}

/** The offset of the stop for `snapPoint`, or the nearest there is. */
export function restOffset(
  { stops, values }: SheetGeometry,
  snapPoint: number | undefined,
  screen: number,
) {
  if (snapPoint === undefined) return stops[0]!;
  const index = values.indexOf(snapPoint);
  if (index >= 0) return stops[index]!;
  const wanted = heightOf(snapPoint, screen);
  const distance = (at: number) =>
    Math.abs(heightOf(values[at]!, screen) - wanted);
  let best = 0;
  for (let at = 1; at < values.length; at += 1)
    if (distance(at) < distance(best)) best = at;
  return stops[best]!;
}
