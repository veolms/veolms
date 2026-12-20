import {
  THEME_SCHEMA_VERSION,
  THEME_TOKEN_KEYS,
} from "@veolms/contracts/theme-tokens";
import type { ThemeDocument, ThemeTokenSet } from "@veolms/contracts/theme";

import { parseThemeColor } from "./themeColors";

function isTokenSet(value: unknown): value is ThemeTokenSet {
  if (typeof value !== "object" || value === null) return false;
  const tokens = value as Record<string, unknown>;
  return THEME_TOKEN_KEYS.every((key) => {
    const token = tokens[key];
    return typeof token === "string" && parseThemeColor(token) !== null;
  });
}

/**
 * A cheap structural check for a document read from storage or the network.
 * The API validates with the full Zod schema; this only keeps a damaged
 * snapshot or an unexpected response from painting the root or crashing the
 * shell, without pulling the schema into the startup chunk.
 */
export function isThemeDocumentShaped(value: unknown): value is ThemeDocument {
  if (typeof value !== "object" || value === null) return false;
  const document = value as Record<string, unknown>;
  if (document.schemaVersion !== THEME_SCHEMA_VERSION) return false;
  if (typeof document.name !== "string" || document.name.trim().length === 0) {
    return false;
  }
  if (document.basedOn !== undefined && typeof document.basedOn !== "string") {
    return false;
  }
  if (document.$schema !== undefined && typeof document.$schema !== "string") {
    return false;
  }
  const tokens = document.tokens;
  if (typeof tokens !== "object" || tokens === null) return false;
  const variants = tokens as Record<string, unknown>;
  const hasLight = "light" in variants;
  const hasDark = "dark" in variants;
  if (!hasLight && !hasDark) return false;
  if (hasLight && !isTokenSet(variants.light)) return false;
  if (hasDark && !isTokenSet(variants.dark)) return false;
  return true;
}
