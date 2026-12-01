/**
 * Filters and adjustments as one "look": a colour matrix, two tone curves
 * and sharpening. The same maths runs on the graphics card (gl.ts) and,
 * where there is none, here.
 */
import { coloursChanged, type Adjustments, type FilterId } from "./types.ts";

/** Three rows of red, green, blue and a constant; colours are 0 to 1. */
export type ColourMatrix = readonly number[];

export interface Look {
  matrix: ColourMatrix;
  /** -1 to 1. */
  shadows: number;
  /** -1 to 1. */
  highlights: number;
  /** 0 to 1. */
  sharpness: number;
}

const LUMA_R = 0.2126;
const LUMA_G = 0.7152;
const LUMA_B = 0.0722;

export const PLAIN: ColourMatrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

/** `first` applied, then `next`. */
export function chain(first: ColourMatrix, next: ColourMatrix): ColourMatrix {
  const out: number[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 4; col += 1) {
      let sum = col === 3 ? next[row * 4 + 3]! : 0;
      for (let k = 0; k < 3; k += 1) {
        sum += next[row * 4 + k]! * first[k * 4 + col]!;
      }
      out.push(sum);
    }
  }
  return out;
}

export function saturate(amount: number): ColourMatrix {
  const keep = (weight: number, own: boolean) =>
    weight * (1 - amount) + (own ? amount : 0);
  return [
    keep(LUMA_R, true),
    keep(LUMA_G, false),
    keep(LUMA_B, false),
    0,
    keep(LUMA_R, false),
    keep(LUMA_G, true),
    keep(LUMA_B, false),
    0,
    keep(LUMA_R, false),
    keep(LUMA_G, false),
    keep(LUMA_B, true),
    0,
  ];
}

/** Contrast about middle grey. */
export function contrast(amount: number): ColourMatrix {
  return gains(amount, amount, amount, (1 - amount) / 2);
}

function gains(r: number, g: number, b: number, lift = 0): ColourMatrix {
  return [r, 0, 0, lift, 0, g, 0, lift, 0, 0, b, lift];
}

const SEPIA: ColourMatrix = [
  0.393, 0.769, 0.189, 0, 0.349, 0.686, 0.168, 0, 0.272, 0.534, 0.131, 0,
];

const FILTERS: Record<FilterId, ColourMatrix> = {
  none: PLAIN,
  vivid: chain(saturate(1.38), contrast(1.1)),
  bright: chain(gains(1.08, 1.08, 1.08, 0.03), saturate(1.12)),
  warm: chain(gains(1.09, 1.02, 0.9, 0.008), saturate(1.08)),
  cool: chain(gains(0.92, 1.0, 1.1, 0.004), saturate(1.02)),
  film: chain(
    chain(saturate(0.86), contrast(0.94)),
    gains(1.04, 1, 0.94, 0.02),
  ),
  fade: chain(chain(saturate(0.72), contrast(0.78)), gains(1, 1, 1, 0.05)),
  sepia: SEPIA,
  mono: saturate(0),
  noir: chain(saturate(0), contrast(1.42)),
};

function blend(matrix: ColourMatrix, strength: number): ColourMatrix {
  return matrix.map((value, i) => PLAIN[i]! + (value - PLAIN[i]!) * strength);
}

/** What the sliders come to; null when they change no colour. */
export function lookOf(adjust: Adjustments): Look | null {
  if (!coloursChanged(adjust)) return null;
  let matrix = blend(FILTERS[adjust.filter], adjust.filterStrength / 100);
  if (adjust.saturation !== 0) {
    const s = adjust.saturation / 100;
    // Up to 2.2 times the colour, down to none.
    matrix = chain(matrix, saturate(s > 0 ? 1 + s * 1.2 : 1 + s));
  }
  if (adjust.warmth !== 0) {
    const w = (adjust.warmth / 100) * 0.16;
    matrix = chain(matrix, gains(1 + w, 1, 1 - w));
  }
  if (adjust.tint !== 0) {
    const t = (adjust.tint / 100) * 0.12;
    matrix = chain(matrix, gains(1 + t / 2, 1 - t, 1 + t / 2));
  }
  if (adjust.contrast !== 0) {
    const c = adjust.contrast / 100;
    matrix = chain(matrix, contrast(c > 0 ? 1 + c * 0.9 : 1 + c * 0.7));
  }
  if (adjust.brightness !== 0) {
    const b = adjust.brightness / 100;
    // Mostly a gain, so black stays near black.
    matrix = chain(
      matrix,
      gains(1 + b * 0.5, 1 + b * 0.5, 1 + b * 0.5, b * 0.1),
    );
  }
  return {
    matrix,
    shadows: adjust.shadows / 100,
    highlights: adjust.highlights / 100,
    sharpness: adjust.sharpness / 100,
  };
}

/** How strongly the tone curves move at their strongest. */
export const TONE_REACH = 0.42;
/** How much of the difference from the neighbours sharpening adds. */
export const SHARPEN_REACH = 1.6;

/** How far apart sharpening looks, so it looks alike at every size. */
export function sharpenRadius(width: number, height: number): number {
  return Math.max(1, Math.round(Math.max(width, height) / 1800));
}

/**
 * The look applied to `data` (RGBA, rows of `width`) in place: rows
 * `fromRow` up to `toRow`. Other rows are only read, as neighbours.
 */
export function applyLook(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  look: Look,
  radius: number,
  fromRow = 0,
  toRow = height,
): void {
  const m = look.matrix;
  const sharpen = look.sharpness * SHARPEN_REACH;
  // Sharpening reads neighbours as they were.
  const read = sharpen > 0 ? data.slice() : data;
  const stride = width * 4;
  for (let y = fromRow; y < toRow; y += 1) {
    const up = Math.max(0, y - radius) * stride;
    const down = Math.min(height - 1, y + radius) * stride;
    for (let x = 0; x < width; x += 1) {
      const i = y * stride + x * 4;
      let r = read[i]!;
      let g = read[i + 1]!;
      let b = read[i + 2]!;
      if (sharpen > 0) {
        const left = y * stride + Math.max(0, x - radius) * 4;
        const right = y * stride + Math.min(width - 1, x + radius) * 4;
        const above = up + x * 4;
        const below = down + x * 4;
        r +=
          sharpen *
          (r - (read[left]! + read[right]! + read[above]! + read[below]!) / 4);
        g +=
          sharpen *
          (g -
            (read[left + 1]! +
              read[right + 1]! +
              read[above + 1]! +
              read[below + 1]!) /
              4);
        b +=
          sharpen *
          (b -
            (read[left + 2]! +
              read[right + 2]! +
              read[above + 2]! +
              read[below + 2]!) /
              4);
      }
      r /= 255;
      g /= 255;
      b /= 255;
      let nr = m[0]! * r + m[1]! * g + m[2]! * b + m[3]!;
      let ng = m[4]! * r + m[5]! * g + m[6]! * b + m[7]!;
      let nb = m[8]! * r + m[9]! * g + m[10]! * b + m[11]!;
      if (look.shadows !== 0 || look.highlights !== 0) {
        const l = Math.min(
          1,
          Math.max(0, LUMA_R * nr + LUMA_G * ng + LUMA_B * nb),
        );
        const tone =
          TONE_REACH *
          (look.shadows * 4 * l * (1 - l) * (1 - l) +
            look.highlights * 4 * l * l * (1 - l));
        nr += tone;
        ng += tone;
        nb += tone;
      }
      data[i] = nr * 255;
      data[i + 1] = ng * 255;
      data[i + 2] = nb * 255;
    }
  }
}

/**
 * "Auto": the brightness, contrast and colour that use the picture's whole
 * range, read from a small copy of it (RGBA). A picture that already does
 * is left alone.
 */
export function autoAdjust(
  data: Uint8ClampedArray,
): Pick<Adjustments, "brightness" | "contrast" | "saturation"> {
  const histogram = new Array<number>(256).fill(0);
  let count = 0;
  let colour = 0;
  for (let i = 0; i + 3 < data.length; i += 4) {
    if (data[i + 3]! < 128) continue;
    const r = data[i]!;
    const g = data[i + 1]!;
    const b = data[i + 2]!;
    histogram[Math.round(LUMA_R * r + LUMA_G * g + LUMA_B * b)]! += 1;
    colour += Math.max(r, g, b) - Math.min(r, g, b);
    count += 1;
  }
  if (count === 0) return { brightness: 0, contrast: 0, saturation: 0 };
  const at = (share: number) => {
    let left = count * share;
    for (let v = 0; v < 256; v += 1) {
      left -= histogram[v]!;
      if (left <= 0) return v / 255;
    }
    return 1;
  };
  const low = at(0.02);
  const high = at(0.98);
  const middle = at(0.5);
  const range = Math.max(0.05, high - low);
  const limit = (value: number, from: number, to: number) =>
    Math.round(Math.max(from, Math.min(to, value)));
  const meanColour = colour / count / 255;
  return {
    contrast: limit((0.88 / range - 1) * 70, 0, 40),
    brightness: limit((0.47 - middle) * 90, -25, 35),
    // A grey picture has no colour to bring out.
    saturation: meanColour < 0.02 ? 0 : limit((0.28 - meanColour) * 110, 0, 25),
  };
}
