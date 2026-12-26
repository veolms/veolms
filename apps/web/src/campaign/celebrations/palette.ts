/** The colours every effect shares, beside the academy's accent. */

type Rgb = [number, number, number];

/** One colour as it catches the light. */
export interface Tone {
  front: string;
  /** The darker back of a tumbling piece. */
  back: string;
  glint: string;
  /** From the deep back to the lit front, for satin. */
  ramp: string[];
}

export interface Palette {
  accent: Tone;
  tint: Tone;
  gold: Tone;
  pink: Tone;
  violet: Tone;
  aqua: Tone;
  all: Tone[];
}

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

const mix = (from: Rgb, to: Rgb, amount: number): Rgb => [
  Math.round(from[0] + (to[0] - from[0]) * amount),
  Math.round(from[1] + (to[1] - from[1]) * amount),
  Math.round(from[2] + (to[2] - from[2]) * amount),
];
const css = (colour: Rgb) => `rgb(${colour.join(",")})`;

/** `turned` is the back: the same hue, a little darker and no greyer. */
function tone(base: Rgb, turned: Rgb = mix(base, BLACK, 0.15)): Tone {
  return {
    front: css(base),
    back: css(turned),
    glint: css(mix(base, WHITE, 0.42)),
    ramp: [
      css(mix(turned, BLACK, 0.06)),
      css(turned),
      css(mix(base, turned, 0.5)),
      css(base),
      css(mix(base, WHITE, 0.18)),
      css(mix(base, WHITE, 0.4)),
    ],
  };
}

/** Any CSS colour the theme may use, read back as red, green and blue. */
function readAccent(): Rgb {
  const value = getComputedStyle(document.body)
    .getPropertyValue("--accent")
    .trim();
  const context = document.createElement("canvas").getContext("2d");
  if (!context || !value) return [113, 72, 255];
  context.fillStyle = "#7148ff";
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  const [red = 0, green = 0, blue = 0] = context.getImageData(0, 0, 1, 1).data;
  return [red, green, blue];
}

export function readPalette(): Palette {
  const base = readAccent();
  const accent = tone(base);
  const tint = tone(mix(base, WHITE, 0.38));
  const gold = tone([255, 197, 61], [245, 158, 24]);
  const pink = tone([255, 92, 158]);
  const violet = tone([139, 92, 246]);
  const aqua = tone([34, 207, 224]);
  return {
    accent,
    tint,
    gold,
    pink,
    violet,
    aqua,
    all: [accent, gold, pink, aqua, violet, tint],
  };
}

export function isWeakDevice(): boolean {
  const { hardwareConcurrency, deviceMemory } = navigator as Navigator & {
    deviceMemory?: number;
  };
  return hardwareConcurrency <= 4 || (deviceMemory ?? 8) <= 2;
}

export const between = (min: number, max: number) =>
  min + Math.random() * (max - min);

export const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
