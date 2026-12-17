import {
  THEME_TOKEN_KEYS,
  type ThemeTokenKey,
} from "@veolms/contracts/theme-tokens";
import type { ThemeTokenSet } from "@veolms/contracts/theme";

import { ensureAcademyPaletteStylesheets } from "../shell/academyPaletteStyles";
import { serializeThemeColor } from "./themeColors";
import { starterThemeTokens, type ThemeMode } from "./themeKit";

export interface ExtractedPaletteTokens {
  light: ThemeTokenSet;
  dark: ThemeTokenSet;
}

/**
 * Which token supplies a missing one. Built-in palettes are free to omit
 * tokens a custom theme must always set; the theme's own material hierarchy
 * gives the closest answer.
 */
const TOKEN_FALLBACKS: Partial<Record<ThemeTokenKey, ThemeTokenKey>> = {
  "--accent-ink": "--accent",
  "--on-accent-glyph": "--on-accent",
  "--progress-track": "--track",
  "--card-surface": "--surface",
  "--card-surface-raised": "--surface-strong",
  "--card-surface-soft": "--surface",
  "--card-surface-hover": "--hover",
  "--button-primary": "--accent",
  "--button-primary-hover": "--accent-hover",
  "--on-button-primary": "--on-accent",
  "--button-helper": "--selected",
  "--button-helper-hover": "--hover",
  "--button-helper-icon": "--accent",
  "--sidebar-tooltip-surface": "--surface-strong",
  "--sidebar-tooltip-ink": "--text",
  "--sidebar-tooltip-edge": "--border-strong",
};

interface RootSnapshot {
  palette: string | undefined;
  theme: string | undefined;
  appearance: string | undefined;
  customTheme: string | undefined;
  properties: [property: string, value: string, priority: string][];
}

function captureRoot(root: HTMLElement): RootSnapshot {
  return {
    palette: root.dataset.palette,
    theme: root.dataset.theme,
    appearance: root.dataset.appearance,
    customTheme: root.dataset.customTheme,
    properties: THEME_TOKEN_KEYS.map((key) => [
      key,
      root.style.getPropertyValue(key),
      root.style.getPropertyPriority(key),
    ]),
  };
}

function restoreRoot(root: HTMLElement, snapshot: RootSnapshot): void {
  const restoreDataset = (
    key: "palette" | "theme" | "appearance" | "customTheme",
    value: string | undefined,
  ) => {
    if (value === undefined) delete root.dataset[key];
    else root.dataset[key] = value;
  };
  restoreDataset("palette", snapshot.palette);
  restoreDataset("theme", snapshot.theme);
  restoreDataset("appearance", snapshot.appearance);
  restoreDataset("customTheme", snapshot.customTheme);
  for (const [property, value, priority] of snapshot.properties) {
    if (value === "") root.style.removeProperty(property);
    else root.style.setProperty(property, value, priority);
  }
}

function readMode(
  root: HTMLElement,
  paletteId: string,
  mode: ThemeMode,
): ThemeTokenSet {
  root.dataset.palette = paletteId;
  // Light palettes are scoped to `[data-theme="light"]`; the dark blocks are
  // the base for the palette. Set both so the read is unambiguous.
  root.dataset.theme = mode;

  const computed = getComputedStyle(root);
  // A color property resolves `color-mix()` and other computed values into
  // real rgb()/rgba() the contract accepts. A token the palette omits has an
  // empty raw value and stays missing so the fallback chain still applies.
  const probe = document.createElement("span");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText =
    "position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none;";
  (document.body ?? root).appendChild(probe);
  const read = new Map<ThemeTokenKey, string | null>();
  try {
    for (const key of THEME_TOKEN_KEYS) {
      const raw = computed.getPropertyValue(key).trim();
      if (!raw) {
        read.set(key, null);
        continue;
      }
      probe.style.color = `var(${key})`;
      read.set(key, serializeThemeColor(getComputedStyle(probe).color));
    }
  } finally {
    probe.remove();
  }

  const fallbackTokens = starterThemeTokens(mode);
  const resolve = (
    key: ThemeTokenKey,
    seen: Set<ThemeTokenKey> = new Set(),
  ): string => {
    const direct = read.get(key);
    if (direct) return direct;
    if (seen.has(key)) return fallbackTokens[key];
    seen.add(key);
    const fallbackKey = TOKEN_FALLBACKS[key];
    return fallbackKey ? resolve(fallbackKey, seen) : fallbackTokens[key];
  };

  const tokens = {} as ThemeTokenSet;
  for (const key of THEME_TOKEN_KEYS) tokens[key] = resolve(key);
  return tokens;
}

function extractFromDocument(paletteId: string): ExtractedPaletteTokens {
  const root = document.documentElement;
  const previous = captureRoot(root);
  try {
    // The read must see the built-in palette, not an inline custom theme.
    delete root.dataset.customTheme;
    for (const key of THEME_TOKEN_KEYS) root.style.removeProperty(key);
    return {
      light: readMode(root, paletteId, "light"),
      dark: readMode(root, paletteId, "dark"),
    };
  } finally {
    restoreRoot(root, previous);
  }
}

/**
 * Resolves both variants of a built-in palette into a complete, contract-
 * valid token set. The stylesheets are loaded first because their tokens only
 * exist once the file is applied; the root is restored exactly as it was.
 */
export async function extractPaletteTokens(
  paletteId: string,
): Promise<ExtractedPaletteTokens> {
  await ensureAcademyPaletteStylesheets(paletteId);
  return extractFromDocument(paletteId);
}

/**
 * The colors currently painted on the page, read through a probe so
 * `color-mix()` and other computed values become real `rgb()`/`rgba()`.
 * Used by UI that has to follow the active theme, such as the JSON editor's
 * chrome, instead of guessing from a stored document.
 */
export function readRootThemeTokens(mode: ThemeMode): ThemeTokenSet {
  const fallback = starterThemeTokens(mode);
  if (typeof document === "undefined") return fallback;

  const probe = document.createElement("span");
  probe.setAttribute("aria-hidden", "true");
  probe.style.cssText =
    "position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none;";
  document.body.appendChild(probe);

  const tokens = {} as ThemeTokenSet;
  try {
    for (const key of THEME_TOKEN_KEYS) {
      probe.style.color = `var(${key})`;
      const resolved = serializeThemeColor(getComputedStyle(probe).color);
      tokens[key] = resolved ?? fallback[key];
    }
  } finally {
    probe.remove();
  }
  return tokens;
}
