import type { Palette } from "./palette";

/*
 * The one canvas an effect is drawn on. It lies exactly over the page area
 * (never the sidebar), keeps to that area's rounded corners, and leaves the
 * offer card out, so the pieces come from behind it.
 */

/** A box measured from the canvas's own top left corner. */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
}

export interface SceneSetup {
  width: number;
  height: number;
  /** Where the card is now; kept up to date on every frame. */
  card: Box;
  ratio: number;
  palette: Palette;
  /** Half the pieces on a weak device. */
  share: number;
  phone: boolean;
  /** The card is a bar across the page: nothing can come from its ends. */
  fromSides: boolean;
}

export interface Scene {
  /** Seconds. */
  duration: number;
  draw: (context: CanvasRenderingContext2D, time: number, step: number) => void;
}

/** Under dialogs, unless it is played from inside one (the staff preview). */
const layerFor = (origin: HTMLElement | null) =>
  origin?.closest("dialog, [role='dialog']") ? "1300" : "49";

/**
 * The page beside the sidebar. The frame has no box of its own on a phone and
 * in the edge-to-edge layout (`display: contents`); the page in it has one.
 */
function pageArea(): HTMLElement | undefined {
  const frame = document.querySelector<HTMLElement>(".courses-main-frame");
  const page = document.querySelector<HTMLElement>(".courses-main");
  return [frame, page].find((element) => element?.offsetWidth) ?? undefined;
}

const radiusOf = (value: string) => Number.parseFloat(value) || 0;

/** A rounded rectangle, also for browsers without `roundRect`. */
export function traceBox(
  context: CanvasRenderingContext2D,
  { x, y, width, height }: Box,
  topLeft: number,
  topRight = topLeft,
  bottomRight = topLeft,
  bottomLeft = topLeft,
) {
  context.moveTo(x + topLeft, y);
  context.arcTo(x + width, y, x + width, y + height, topRight);
  context.arcTo(x + width, y + height, x, y + height, bottomRight);
  context.arcTo(x, y + height, x, y, bottomLeft);
  context.arcTo(x, y, x + width, y, topLeft);
  context.closePath();
}

export function createStage(origin: HTMLElement | null) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const area = pageArea();
  const areaStyle = area ? getComputedStyle(area) : undefined;
  const corners = [
    radiusOf(areaStyle?.borderTopLeftRadius ?? ""),
    radiusOf(areaStyle?.borderTopRightRadius ?? ""),
    radiusOf(areaStyle?.borderBottomRightRadius ?? ""),
    radiusOf(areaStyle?.borderBottomLeftRadius ?? ""),
  ] as const;
  const cardElement = origin?.firstElementChild ?? origin;
  const cardRadius = cardElement
    ? radiusOf(getComputedStyle(cardElement).borderTopLeftRadius)
    : 0;
  const bounds: Box = { x: 0, y: 0, width: 0, height: 0, radius: 0 };
  const card: Box = { x: 0, y: 0, width: 0, height: 0, radius: cardRadius };
  const radii = [0, 0, 0, 0] as [number, number, number, number];
  let left = Number.NaN;
  let top = Number.NaN;

  /** The page scrolls and resizes under a fixed canvas, so measure again. */
  const measure = () => {
    const viewWidth = document.documentElement.clientWidth;
    const viewHeight = window.innerHeight;
    const rect = area?.getBoundingClientRect();
    let x = Math.max(0, rect?.left ?? 0);
    let y = Math.max(0, rect?.top ?? 0);
    let width = Math.min(viewWidth, rect?.right ?? viewWidth) - x;
    let height = Math.min(viewHeight, rect?.bottom ?? viewHeight) - y;
    const whole = !rect || width <= 0 || height <= 0;
    if (whole) {
      x = 0;
      y = 0;
      width = viewWidth;
      height = viewHeight;
    }
    // A side cut off by the screen has no rounded corner there.
    const cutLeft = whole || rect.left < 0;
    const cutTop = whole || rect.top < 0;
    const cutRight = whole || rect.right > viewWidth;
    const cutBottom = whole || rect.bottom > viewHeight;
    radii[0] = cutLeft || cutTop ? 0 : corners[0];
    radii[1] = cutRight || cutTop ? 0 : corners[1];
    radii[2] = cutRight || cutBottom ? 0 : corners[2];
    radii[3] = cutLeft || cutBottom ? 0 : corners[3];
    if (x !== left || y !== top) {
      left = x;
      top = y;
      canvas.style.left = `${x}px`;
      canvas.style.top = `${y}px`;
    }
    if (width !== bounds.width || height !== bounds.height) {
      bounds.width = width;
      bounds.height = height;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
    }
    const box = origin?.getBoundingClientRect();
    card.x = box ? box.left - x : width / 2 - 100;
    card.y = box ? box.top - y : 80;
    card.width = box?.width ?? 200;
    card.height = box?.height ?? 80;
  };

  canvas.setAttribute("aria-hidden", "true");
  canvas.className = "pointer-events-none fixed";
  canvas.style.zIndex = layerFor(origin);
  measure();
  document.body.append(canvas);

  return {
    width: bounds.width,
    height: bounds.height,
    card,
    ratio,
    frame(draw: (context: CanvasRenderingContext2D) => void) {
      measure();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.save();
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.beginPath();
      traceBox(context, bounds, ...radii);
      context.clip();
      if (origin) {
        context.beginPath();
        context.rect(0, 0, bounds.width, bounds.height);
        traceBox(context, card, card.radius);
        context.clip("evenodd");
      }
      draw(context);
      context.restore();
    },
    remove: () => canvas.remove(),
  };
}
