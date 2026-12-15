import {
  THEME_SCHEMA_ID,
  THEME_SCHEMA_VERSION,
  THEME_TOKEN_KEYS,
  type ThemeTokenKey,
} from "@veolms/contracts/theme-tokens";
import { cssNamedColorToHex } from "@veolms/contracts/css-colors";
import type { ThemeDocument, ThemeTokenSet } from "@veolms/contracts/theme";

export type ThemeMode = "light" | "dark";

export function serializeThemeDocument(document: ThemeDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

export function formatThemeDraft(text: string): string {
  try {
    return `${JSON.stringify(JSON.parse(text), null, 2)}\n`;
  } catch {
    return text;
  }
}

export function themeModes(document: ThemeDocument): ThemeMode[] {
  const modes: ThemeMode[] = [];
  if ("light" in document.tokens) modes.push("light");
  if ("dark" in document.tokens) modes.push("dark");
  return modes;
}

/** The mode a one-mode theme forces; null for a theme that supplies both. */
export function forcedThemeMode(document: ThemeDocument): ThemeMode | null {
  const modes = themeModes(document);
  return modes.length === 1 ? modes[0]! : null;
}

export function tokensForMode(
  document: ThemeDocument,
  mode: ThemeMode,
): ThemeTokenSet {
  const tokens = document.tokens;
  if ("light" in tokens && "dark" in tokens) {
    return mode === "light" ? tokens.light : tokens.dark;
  }
  if ("light" in tokens) return tokens.light;
  return tokens.dark;
}

/** A deliberate, readable starting palette for "start from scratch". */
const STARTER_LIGHT: ThemeTokenSet = {
  "--canvas": "#e9eef4",
  "--header": "#e4eaf0",
  "--surface": "#fbfdff",
  "--hover": "#e1e8f1",
  "--selected": "#dbe5f7",
  "--track": "#d9e1eb",
  "--border": "#cfd9ef",
  "--border-strong": "#aabbdc",
  "--text": "#111827",
  "--text-secondary": "#334155",
  "--muted": "#5f6f87",
  "--accent": "#3154c8",
  "--accent-hover": "#2945a6",
  "--accent-soft": "rgba(49, 84, 200, 0.12)",
  "--accent-border": "rgba(49, 84, 200, 0.3)",
  "--accent-shadow": "rgba(49, 84, 200, 0.16)",
  "--accent-ink": "#3154c8",
  "--on-accent": "#ffffff",
  "--on-accent-glyph": "#ffffff",
  "--app-shell": "#dfe5ed",
  "--main-surface": "#f2f6fa",
  "--surface-strong": "#e9eff6",
  "--card-surface": "#fbfdff",
  "--card-surface-raised": "#e9eff6",
  "--card-surface-soft": "#f4f8fc",
  "--card-surface-hover": "#e8eff7",
  "--button-primary": "#3154c8",
  "--button-primary-hover": "#2d4db8",
  "--on-button-primary": "#ffffff",
  "--button-helper": "#dbe5f7",
  "--button-helper-hover": "#cbdaf5",
  "--button-helper-icon": "#4a6cc4",
  "--progress-track": "#d9e1eb",
  "--sidebar-tooltip-surface": "#e9eff6",
  "--sidebar-tooltip-ink": "#111827",
  "--sidebar-tooltip-edge": "#aabbdc",
};

const STARTER_DARK: ThemeTokenSet = {
  "--canvas": "#171b22",
  "--header": "#161a20",
  "--surface": "#282f39",
  "--hover": "#333d49",
  "--selected": "#293b58",
  "--track": "#1d232c",
  "--border": "transparent",
  "--border-strong": "transparent",
  "--text": "#f4f8ff",
  "--text-secondary": "#dce6f6",
  "--muted": "#a6b9d4",
  "--accent": "#7193ff",
  "--accent-hover": "#5f82ee",
  "--accent-soft": "rgba(113, 147, 255, 0.16)",
  "--accent-border": "rgba(113, 147, 255, 0.42)",
  "--accent-shadow": "rgba(113, 147, 255, 0.22)",
  "--accent-ink": "#7193ff",
  "--on-accent": "#07102a",
  "--on-accent-glyph": "#07102a",
  "--app-shell": "#12151a",
  "--main-surface": "#1e242d",
  "--surface-strong": "#303843",
  "--card-surface": "#282f39",
  "--card-surface-raised": "#303843",
  "--card-surface-soft": "#1e242d",
  "--card-surface-hover": "#333d49",
  "--button-primary": "#4a6be0",
  "--button-primary-hover": "#5577ea",
  "--on-button-primary": "#ffffff",
  "--button-helper": "#2c3a52",
  "--button-helper-hover": "#35476a",
  "--button-helper-icon": "#b4c6ff",
  "--progress-track": "#1d232c",
  "--sidebar-tooltip-surface": "#303843",
  "--sidebar-tooltip-ink": "#f4f8ff",
  "--sidebar-tooltip-edge": "transparent",
};

/** Safe, contract-valid tokens for a mode, used when a built-in palette
 * omits a token a custom theme must still supply. */
export function starterThemeTokens(mode: ThemeMode): ThemeTokenSet {
  return mode === "light" ? { ...STARTER_LIGHT } : { ...STARTER_DARK };
}

export function createBlankThemeDocument(name: string): ThemeDocument {
  return {
    $schema: THEME_SCHEMA_ID,
    schemaVersion: THEME_SCHEMA_VERSION,
    name,
    tokens: {
      light: { ...STARTER_LIGHT },
      dark: { ...STARTER_DARK },
    },
  };
}

/** Copies the resolved built-in variants into an independent document. */
export function createThemeFromPalette(
  name: string,
  basedOn: string,
  tokens: { light: ThemeTokenSet; dark: ThemeTokenSet },
): ThemeDocument {
  return {
    $schema: THEME_SCHEMA_ID,
    schemaVersion: THEME_SCHEMA_VERSION,
    name,
    basedOn,
    tokens: {
      light: { ...tokens.light },
      dark: { ...tokens.dark },
    },
  };
}

/** Removes one mode, leaving the other exactly as written. */
export function removeThemeMode(
  document: ThemeDocument,
  mode: ThemeMode,
): ThemeDocument {
  const modes = themeModes(document);
  if (modes.length <= 1 || !modes.includes(mode)) return document;
  if (mode === "light" && "dark" in document.tokens) {
    return { ...document, tokens: { dark: document.tokens.dark } };
  }
  if ("light" in document.tokens) {
    return { ...document, tokens: { light: document.tokens.light } };
  }
  return document;
}

export type ThemeVariableRecord = Record<string, string>;

/** The CSS custom properties a mode supplies, in contract order. */
export function compileThemeVariables(
  document: ThemeDocument,
  mode: ThemeMode,
): ThemeVariableRecord {
  const tokens = tokensForMode(document, mode);
  const variables: ThemeVariableRecord = {};
  for (const key of THEME_TOKEN_KEYS) {
    variables[key] = tokens[key];
  }
  return variables;
}

/** Writes the tokens with style.setProperty; no stylesheet is injected. */
export function applyThemeVariables(
  element: HTMLElement,
  document: ThemeDocument,
  mode: ThemeMode,
): void {
  const tokens = tokensForMode(document, mode);
  for (const key of THEME_TOKEN_KEYS) {
    element.style.setProperty(key, tokens[key]);
  }
}

export function clearThemeVariables(element: HTMLElement): void {
  for (const key of THEME_TOKEN_KEYS) {
    element.style.removeProperty(key);
  }
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function parseNumber(value: string): number | null {
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/u.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parseAlpha(value: string | undefined): number | null {
  if (value === undefined) return 1;
  if (value.endsWith("%")) {
    const percentage = parseNumber(value.slice(0, -1));
    return percentage === null ? null : clamp(percentage / 100, 0, 1);
  }
  const number = parseNumber(value);
  return number === null ? null : clamp(number, 0, 1);
}

function parseHexColor(value: string): Rgba | null {
  const hex = value.slice(1);
  if (!/^[0-9a-f]+$/iu.test(hex)) return null;
  const expand = (part: string) =>
    part.length === 1 ? `${part}${part}` : part;
  if (hex.length === 3 || hex.length === 4) {
    return {
      r: parseInt(expand(hex[0]!), 16),
      g: parseInt(expand(hex[1]!), 16),
      b: parseInt(expand(hex[2]!), 16),
      a: hex.length === 4 ? parseInt(expand(hex[3]!), 16) / 255 : 1,
    };
  }
  if (hex.length === 6 || hex.length === 8) {
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
      a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
    };
  }
  return null;
}

function channelValue(value: string, max: number): number | null {
  if (value.endsWith("%")) {
    const percentage = parseNumber(value.slice(0, -1));
    return percentage === null ? null : clamp((percentage / 100) * max, 0, max);
  }
  const number = parseNumber(value);
  return number === null ? null : clamp(number, 0, max);
}

function parseFunctionalColor(name: string, body: string): Rgba | null {
  const trimmed = body.trim();
  if (!trimmed) return null;
  let channels: string[];
  let alpha: string | undefined;
  const legacy = trimmed.includes(",");

  if (legacy) {
    if (trimmed.includes("/")) return null;
    const parts = trimmed.split(",").map((part) => part.trim());
    if (parts.length !== 3 && parts.length !== 4) return null;
    channels = parts.slice(0, 3);
    alpha = parts[3];
  } else {
    const slashParts = trimmed.split("/");
    if (slashParts.length > 2) return null;
    channels = slashParts[0]!.trim().split(/\s+/u).filter(Boolean);
    if (channels.length !== 3) {
      const srgb = name === "color" && channels[0]?.toLowerCase() === "srgb";
      if (!srgb || channels.length !== 4) return null;
    }
    alpha = slashParts[1]?.trim();
  }

  if (name === "rgb" || name === "rgba") {
    if (legacy) {
      const percentages = channels.map((channel) => channel.endsWith("%"));
      if (percentages.some(Boolean) && !percentages.every(Boolean)) return null;
    }
    const [r, g, b] = channels.map((channel) => channelValue(channel, 255));
    const opacity = parseAlpha(alpha);
    if (r == null || g == null || b == null || opacity === null) return null;
    return { r, g, b, a: opacity };
  }

  if (name === "hsl" || name === "hsla") {
    const hue = parseNumber(
      channels[0]!.toLowerCase().endsWith("deg")
        ? channels[0]!.slice(0, -3)
        : channels[0]!,
    );
    const saturation = channelValue(channels[1]!, 100);
    const lightness = channelValue(channels[2]!, 100);
    const opacity = parseAlpha(alpha);
    if (
      hue === null ||
      saturation === null ||
      lightness === null ||
      opacity === null
    ) {
      return null;
    }
    return {
      ...hslToRgb(hue, saturation / 100, lightness / 100),
      a: opacity,
    };
  }

  if (name === "color") {
    // Computed color-mix() values serialize as `color(srgb r g b / a)`.
    const [space, ...values] = channels;
    if (space?.toLowerCase() !== "srgb" || values.length !== 3) return null;
    const [r, g, b] = values.map((value) => parseNumber(value));
    const opacity = parseAlpha(alpha);
    if (r == null || g == null || b == null || opacity === null) return null;
    return {
      r: clamp(r, 0, 1) * 255,
      g: clamp(g, 0, 1) * 255,
      b: clamp(b, 0, 1) * 255,
      a: opacity,
    };
  }

  return null;
}

function hslToRgb(
  hue: number,
  saturation: number,
  lightness: number,
): { r: number; g: number; b: number } {
  const h = ((hue % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = lightness - c / 2;
  const [r, g, b] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];
  return {
    r: Math.round((r + m) * 255),
    g: Math.round((g + m) * 255),
    b: Math.round((b + m) * 255),
  };
}

export function parseThemeColor(value: string): Rgba | null {
  const trimmed = value.trim();
  if (trimmed.toLowerCase() === "transparent")
    return { r: 0, g: 0, b: 0, a: 0 };
  if (trimmed.startsWith("#")) return parseHexColor(trimmed);
  const functional = /^([a-z]+)\((.*)\)$/iu.exec(trimmed);
  if (!functional) {
    const named = cssNamedColorToHex(trimmed);
    return named ? parseHexColor(named) : null;
  }
  return parseFunctionalColor(functional[1]!.toLowerCase(), functional[2]!);
}

/**
 * Reads any color a browser computed (including `color(srgb …)` from a
 * `color-mix()`) and writes it in a form the theme contract accepts:
 * `rgb()`/`rgba()`/`transparent`. Returns null for a value that cannot be
 * read.
 */
export function serializeThemeColor(value: string): string | null {
  const parsed = parseThemeColor(value);
  if (!parsed) return null;
  if (parsed.a <= 0) return "transparent";
  const r = Math.round(clamp(parsed.r, 0, 255));
  const g = Math.round(clamp(parsed.g, 0, 255));
  const b = Math.round(clamp(parsed.b, 0, 255));
  if (parsed.a >= 1) return `rgb(${r}, ${g}, ${b})`;
  const alpha = Math.round(clamp(parsed.a, 0, 1) * 1000) / 1000;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** The color a translucent foreground shows over an opaque background. */
function composite(foreground: Rgba, background: Rgba): Rgba {
  const alpha = foreground.a + background.a * (1 - foreground.a);
  if (alpha === 0) return { r: 0, g: 0, b: 0, a: 1 };
  return {
    r:
      (foreground.r * foreground.a +
        background.r * background.a * (1 - foreground.a)) /
      alpha,
    g:
      (foreground.g * foreground.a +
        background.g * background.a * (1 - foreground.a)) /
      alpha,
    b:
      (foreground.b * foreground.a +
        background.b * background.a * (1 - foreground.a)) /
      alpha,
    a: alpha,
  };
}

function relativeLuminance(color: Rgba): number {
  const channel = (value: number) => {
    const normalized = clamp(value, 0, 255) / 255;
    return normalized <= 0.04045
      ? normalized / 12.92
      : ((normalized + 0.055) / 1.055) ** 2.4;
  };
  return (
    0.2126 * channel(color.r) +
    0.7152 * channel(color.g) +
    0.0722 * channel(color.b)
  );
}

export function contrastRatio(
  foreground: string,
  background: string,
): number | null {
  const front = parseThemeColor(foreground);
  const back = parseThemeColor(background);
  if (!front || !back) return null;
  const backgroundOpaque =
    back.a < 1 ? composite(back, { r: 255, g: 255, b: 255, a: 1 }) : back;
  const frontOpaque = front.a < 1 ? composite(front, backgroundOpaque) : front;
  const lighter = Math.max(
    relativeLuminance(frontOpaque),
    relativeLuminance(backgroundOpaque),
  );
  const darker = Math.min(
    relativeLuminance(frontOpaque),
    relativeLuminance(backgroundOpaque),
  );
  return (lighter + 0.05) / (darker + 0.05);
}

export interface ContrastPair {
  foreground: ThemeTokenKey;
  background: ThemeTokenKey;
  label: string;
  /** WCAG AA for normal text is 4.5; large text and UI edges accept 3. */
  minimum: number;
}

export const THEME_CONTRAST_PAIRS: readonly ContrastPair[] = [
  {
    foreground: "--text",
    background: "--canvas",
    label: "Main text on the canvas",
    minimum: 4.5,
  },
  {
    foreground: "--text",
    background: "--surface",
    label: "Main text on cards",
    minimum: 4.5,
  },
  {
    foreground: "--text-secondary",
    background: "--surface",
    label: "Secondary text on cards",
    minimum: 4.5,
  },
  {
    foreground: "--muted",
    background: "--surface",
    label: "Muted text on cards",
    minimum: 4.5,
  },
  {
    foreground: "--accent-ink",
    background: "--surface",
    label: "Accent text on cards",
    minimum: 4.5,
  },
  {
    foreground: "--on-accent",
    background: "--accent",
    label: "Text on accent fills",
    minimum: 4.5,
  },
  {
    foreground: "--on-accent-glyph",
    background: "--accent",
    label: "Glyphs on accent fills",
    minimum: 3,
  },
  {
    foreground: "--on-button-primary",
    background: "--button-primary",
    label: "Text on main buttons",
    minimum: 4.5,
  },
  {
    foreground: "--sidebar-tooltip-ink",
    background: "--sidebar-tooltip-surface",
    label: "Tooltip text on its surface",
    minimum: 4.5,
  },
] as const;

export interface ThemeContrastWarning {
  mode: ThemeMode;
  label: string;
  foreground: ThemeTokenKey;
  background: ThemeTokenKey;
  ratio: number;
  minimum: number;
}

/** Non-blocking, alpha-aware contrast notes. It never changes a color. */
export function themeContrastWarnings(
  document: ThemeDocument,
): ThemeContrastWarning[] {
  const warnings: ThemeContrastWarning[] = [];
  for (const mode of themeModes(document)) {
    const tokens = tokensForMode(document, mode);
    for (const pair of THEME_CONTRAST_PAIRS) {
      const ratio = contrastRatio(
        tokens[pair.foreground],
        tokens[pair.background],
      );
      if (ratio === null || ratio + 0.005 >= pair.minimum) continue;
      warnings.push({
        mode,
        label: pair.label,
        foreground: pair.foreground,
        background: pair.background,
        ratio: Math.round(ratio * 100) / 100,
        minimum: pair.minimum,
      });
    }
  }
  return warnings;
}
