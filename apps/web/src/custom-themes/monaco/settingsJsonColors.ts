import * as monaco from "monaco-editor/editor/editor.api";

import { CSS_NAMED_COLORS } from "@veolms/contracts/css-colors";

import { parseThemeColor } from "../themeColors";

/**
 * The settings editor writes its model under this in-memory path. The color
 * provider is registered for the `json` language (which is what gives the file
 * its syntax service), but it must not add swatches to any other JSON model,
 * so it answers only for these models.
 */
const SETTINGS_MODEL_AUTHORITY = "veolms";
const SETTINGS_MODEL_PATH_PREFIX = "/settings-document-";

function isSettingsModel(model: monaco.editor.ITextModel): boolean {
  return (
    model.uri.scheme === "inmemory" &&
    model.uri.authority === SETTINGS_MODEL_AUTHORITY &&
    model.uri.path.startsWith(SETTINGS_MODEL_PATH_PREFIX)
  );
}

interface JsonStringLiteral {
  start: number;
  raw: string;
}

/** Finds the next complete JSON string literal, honouring escapes. */
function nextStringLiteral(
  text: string,
  fromIndex: number,
): JsonStringLiteral | null {
  const start = text.indexOf('"', fromIndex);
  if (start === -1) return null;
  let cursor = start + 1;
  while (cursor < text.length) {
    const character = text[cursor]!;
    if (character === "\\") {
      cursor += 2;
      continue;
    }
    if (character === '"') {
      return { start, raw: text.slice(start, cursor + 1) };
    }
    cursor += 1;
  }
  return null;
}

function colorInfo(
  model: monaco.editor.ITextModel,
  start: number,
  length: number,
  color: { r: number; g: number; b: number; a: number },
): monaco.languages.IColorInformation {
  return {
    range: monaco.Range.fromPositions(
      model.getPositionAt(start),
      model.getPositionAt(start + length),
    ),
    color: {
      red: color.r / 255,
      green: color.g / 255,
      blue: color.b / 255,
      alpha: color.a,
    },
  };
}

/**
 * Finds every string value in the document that is a CSS color. Monaco's
 * built-in JSON provider only sees hex values, and its schema-driven variant
 * needs a `format: color` schema. Building the list from the same parser the
 * Apply button uses means hex, `rgb()`, `hsl()` and color names all get the
 * same swatch and picker.
 */
export function provideSettingsDocumentColors(
  model: monaco.editor.ITextModel,
): monaco.languages.IColorInformation[] {
  if (!isSettingsModel(model)) return [];
  const text = model.getValue();
  const colors: monaco.languages.IColorInformation[] = [];
  let searchFrom = 0;
  while (searchFrom < text.length) {
    const literal = nextStringLiteral(text, searchFrom);
    if (!literal) break;
    searchFrom = literal.start + literal.raw.length;
    let value: unknown;
    try {
      value = JSON.parse(literal.raw);
    } catch {
      continue;
    }
    if (typeof value !== "string") continue;
    const parsed = parseThemeColor(value);
    if (!parsed) continue;
    colors.push(colorInfo(model, literal.start, literal.raw.length, parsed));
  }
  return colors;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
  a: number;
}

function toRgb(color: monaco.languages.IColor): Rgb {
  return {
    r: Math.round(color.red * 255),
    g: Math.round(color.green * 255),
    b: Math.round(color.blue * 255),
    a: color.alpha,
  };
}

function channel(value: number): number {
  return Math.min(255, Math.max(0, Math.round(value)));
}

function alpha(value: number): string {
  return String(Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000);
}

function hexOf({ r, g, b }: Rgb): string {
  return [r, g, b]
    .map((part) => channel(part).toString(16).padStart(2, "0"))
    .join("");
}

function toHex({ r, g, b, a }: Rgb): string {
  const alphaHex =
    a >= 1
      ? ""
      : channel(a * 255)
          .toString(16)
          .padStart(2, "0");
  return `#${hexOf({ r, g, b, a })}${alphaHex}`;
}

function toRgbCss({ r, g, b, a }: Rgb): string {
  const red = channel(r);
  const green = channel(g);
  const blue = channel(b);
  return a >= 1
    ? `rgb(${red}, ${green}, ${blue})`
    : `rgba(${red}, ${green}, ${blue}, ${alpha(a)})`;
}

function toHslCss({ r, g, b, a }: Rgb): string {
  const red = channel(r) / 255;
  const green = channel(g) / 255;
  const blue = channel(b) / 255;
  const maximum = Math.max(red, green, blue);
  const minimum = Math.min(red, green, blue);
  const lightness = (maximum + minimum) / 2;
  const delta = maximum - minimum;
  let hue = 0;
  let saturation = 0;
  if (delta !== 0) {
    saturation =
      lightness > 0.5
        ? delta / (2 - maximum - minimum)
        : delta / (maximum + minimum);
    if (maximum === red) hue = ((green - blue) / delta) % 6;
    else if (maximum === green) hue = (blue - red) / delta + 2;
    else hue = (red - green) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  const degrees = Math.round(hue);
  const saturationPercent = Math.round(saturation * 100);
  const lightnessPercent = Math.round(lightness * 100);
  return a >= 1
    ? `hsl(${degrees}, ${saturationPercent}%, ${lightnessPercent}%)`
    : `hsla(${degrees}, ${saturationPercent}%, ${lightnessPercent}%, ${alpha(a)})`;
}

/** The standard name for an opaque color, if it has one. */
function namedColor({ r, g, b, a }: Rgb): string | null {
  if (a < 1) return null;
  const hex = `#${hexOf({ r, g, b, a })}`;
  for (const [name, value] of Object.entries(CSS_NAMED_COLORS)) {
    if (value === hex) return name;
  }
  return null;
}

function replaceWith(
  range: monaco.IRange,
  value: string,
): monaco.languages.IColorPresentation {
  return {
    label: value,
    textEdit: { range, text: JSON.stringify(value) },
  };
}

/**
 * The formats the picker offers. Every edit replaces the whole quoted string,
 * because the range covers the quotes and the file must stay valid JSON.
 */
export function provideSettingsColorPresentations(
  _model: monaco.editor.ITextModel,
  colorInfo: monaco.languages.IColorInformation,
): monaco.languages.IColorPresentation[] {
  const rgb = toRgb(colorInfo.color);
  const presentations = [
    replaceWith(colorInfo.range, toHex(rgb)),
    replaceWith(colorInfo.range, toRgbCss(rgb)),
    replaceWith(colorInfo.range, toHslCss(rgb)),
  ];
  const name = namedColor(rgb);
  if (name) presentations.push(replaceWith(colorInfo.range, name));
  return presentations;
}
