import {
  THEME_SCHEMA_ID,
  THEME_SCHEMA_VERSION,
  THEME_TOKEN_KEYS,
  type ThemeTokenKey,
} from "@veolms/contracts/theme-tokens";
import type { ThemeDocument, ThemeTokenSet } from "@veolms/contracts/theme";

import { contrastRatio } from "./themeColors";
export {
  contrastRatio,
  parseThemeColor,
  serializeThemeColor,
} from "./themeColors";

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
