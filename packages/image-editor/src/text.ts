/** Text on a picture: its fonts, its lines and the box they take. */
import type { Size, TextBackground, TextFont, TextLayer } from "./types.ts";

/**
 * Fonts every phone and computer has one of: nothing is downloaded, and the
 * text is drawn by the page itself, so it is sent as it looked.
 */
export const FONT_FAMILIES: Record<TextFont, string> = {
  sans: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  serif: 'Georgia, "Times New Roman", "Noto Serif", serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, "Roboto Mono", monospace',
  hand: '"Segoe Print", "Bradley Hand", "Marker Felt", "Comic Neue", "Dancing Script", cursive',
  poster: 'Impact, "Arial Black", "Roboto Condensed", system-ui, sans-serif',
};

export const FONT_WEIGHTS: Record<TextFont, number> = {
  sans: 600,
  serif: 500,
  mono: 500,
  hand: 500,
  poster: 800,
};

export const LINE_HEIGHT = 1.24;

export function fontOf(font: TextFont, size: number): string {
  return `${FONT_WEIGHTS[font]} ${size}px ${FONT_FAMILIES[font]}`;
}

/** Space round the letters, as shares of their size. */
export function textPadding(background: TextBackground, size: number) {
  return background === "none"
    ? { x: size * 0.08, y: size * 0.04 }
    : { x: size * 0.38, y: size * 0.18 };
}

/**
 * The text's lines: its own, broken at spaces when wider than `wrap`, and
 * inside a word only when the word alone is too wide.
 */
export function breakLines(
  text: string,
  wrap: number,
  measure: (line: string) => number,
): string[] {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r/g, "").split("\n")) {
    let line = "";
    for (const word of paragraph.split(/( +)/)) {
      if (measure(line + word) <= wrap || (line === "" && word.trim() === "")) {
        line += word;
        continue;
      }
      if (word.trim() === "") continue;
      if (line.trim() !== "") lines.push(line.trimEnd());
      line = "";
      if (measure(word) <= wrap) {
        line = word;
        continue;
      }
      // By what a reader sees as one letter (an emoji stays whole).
      for (const letter of letters(word)) {
        if (line !== "" && measure(line + letter) > wrap) {
          lines.push(line);
          line = "";
        }
        line += letter;
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

function letters(word: string): string[] {
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    return [...new Intl.Segmenter().segment(word)].map((s) => s.segment);
  }
  return [...word];
}

/** The box of a text layer, from its lines. */
export function textBox(
  layer: Pick<TextLayer, "text" | "wrap" | "size" | "background">,
  measure: (line: string) => number,
): Size & { lines: string[] } {
  const lines = breakLines(layer.text, layer.wrap, measure);
  const padding = textPadding(layer.background, layer.size);
  const widest = Math.max(layer.size * 0.3, ...lines.map(measure));
  return {
    lines,
    width: widest + padding.x * 2,
    height: lines.length * layer.size * LINE_HEIGHT + padding.y * 2,
  };
}

/** Black or white, whichever is read more easily on `color` (#rrggbb). */
export function readableOn(color: string): "#000000" | "#ffffff" {
  const value = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (!value) return "#ffffff";
  const channel = (from: number) => {
    const c = Number.parseInt(value.slice(from, from + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const light = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return light > 0.36 ? "#000000" : "#ffffff";
}
