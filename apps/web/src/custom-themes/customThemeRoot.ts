import { THEME_TOKEN_KEYS } from "@veolms/contracts/theme-tokens";
import type { ThemeDocument } from "@veolms/contracts/theme";

import { forcedThemeMode, tokensForMode, type ThemeMode } from "./themeKit";
import type { CustomThemeSnapshot } from "./customThemeStorage";

/** The root attribute that marks a custom theme as the active one. */
export const CUSTOM_THEME_ATTRIBUTE = "data-custom-theme";

export type ThemePreferenceMode = "light" | "dark" | "device";

/** The mode a custom theme paints, honouring a one-mode theme's force. */
export function resolveCustomThemeMode(
  document: ThemeDocument,
  preferredMode: ThemeMode,
): ThemeMode {
  return forcedThemeMode(document) ?? preferredMode;
}

/** The user's own light/dark answer, ignoring any theme forcing a mode. */
export function readPreferredThemeMode(
  preference: ThemePreferenceMode,
): ThemeMode {
  if (preference === "light" || preference === "dark") return preference;
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

/**
 * Paints a custom theme on the document root. The tokens are inline custom
 * properties, so they win over every built-in palette stylesheet without
 * removing or replacing it; clearing them restores the built-in look.
 */
export function applyCustomThemeToRoot(
  snapshot: CustomThemeSnapshot,
  preferredMode: ThemeMode,
): ThemeMode {
  const root = document.documentElement;
  const mode = resolveCustomThemeMode(snapshot.document, preferredMode);
  const tokens = tokensForMode(snapshot.document, mode);
  root.dataset.customTheme = snapshot.id;
  for (const key of THEME_TOKEN_KEYS) {
    root.style.setProperty(key, tokens[key]);
  }
  // Paint the resolved mode. A one-mode theme supplies one variant and wins
  // over the account's preference; a two-mode theme follows it. The saved
  // preference stays in `data-appearance`, so clearing the theme restores it.
  root.dataset.theme = mode;
  return mode;
}

/** Removes every inline token and the custom-theme marker. */
export function clearCustomThemeFromRoot(): void {
  const root = document.documentElement;
  delete root.dataset.customTheme;
  for (const key of THEME_TOKEN_KEYS) {
    root.style.removeProperty(key);
  }
}
