import { z } from "zod";

import { isCssNamedColor } from "./css-colors.ts";
import {
  THEME_BASED_ON_MAX_LENGTH,
  THEME_COLOR_MAX_LENGTH,
  THEME_DOCUMENT_MAX_BYTES,
  THEME_DOCUMENT_MAX_DEPTH,
  THEME_NAME_MAX_LENGTH,
  THEME_SCHEMA_ID,
  THEME_SCHEMA_VERSION,
  THEME_TOKEN_KEYS,
  type ThemeTokenKey,
} from "./theme-tokens.ts";

/**
 * A learner's custom theme document.
 *
 * A theme is one versioned JSON document that describes a complete palette:
 * every token is present for each mode it supplies. There are no sparse
 * overrides and nothing is inherited from another theme. `basedOn` records
 * which built-in palette inspired it, but the API never merges that palette
 * in: it is provenance for the editor, not a fallback.
 *
 * A document has at least one of `light` and `dark`. Both are kept exactly as
 * written, so a two-mode theme stays two-mode; a one-mode theme forces that
 * mode in the editor. Removing a mode removes it from the document.
 *
 * The 36 tokens are the palette-overridable CSS variables the built-in dark
 * palettes define. `--accent-ink` and `--on-accent-glyph` are editable and
 * part of the required set: a custom theme replaces the accent contract's
 * computed/default `--accent-ink` with its own value, so the author must pick
 * one that reads on the theme's surfaces. `--success` and `--danger` are not
 * palette tokens here; v1 keeps the application's defaults for them.
 *
 * Colors are limited to formats the server can parse without a CSS engine.
 * `var()`, `color-mix()`, `url()`, `expression()` and nested functions are
 * deliberately not accepted in v1.
 */

export {
  THEME_BASED_ON_MAX_LENGTH,
  THEME_COLOR_MAX_LENGTH,
  THEME_DOCUMENT_MAX_BYTES,
  THEME_DOCUMENT_MAX_DEPTH,
  THEME_NAME_MAX_LENGTH,
  THEME_SCHEMA_ID,
  THEME_SCHEMA_VERSION,
  THEME_TOKEN_KEYS,
} from "./theme-tokens.ts";

export type { ThemeTokenKey } from "./theme-tokens.ts";

const HEX_COLOR_PATTERN =
  /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/iu;
const COLOR_KEYWORD_PATTERN = /^transparent$/iu;

/**
 * A deliberately broad, safe pattern for the JSON Schema emitted to the
 * editor. It allows only hex colors, `transparent`, a CSS color name, and the
 * four supported functional forms with safe characters. The full parser below
 * is stricter (known names, channel ranges, percentages, conflicting
 * syntaxes), so a value that matches this pattern is not automatically valid.
 */
const THEME_COLOR_PATTERN =
  /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|[a-zA-Z]{3,32}|[tT][rR][aA][nN][sS][pP][aA][rR][eE][nN][tT]|(?:[rR][gG][bB]|[rR][gG][bB][aA]|[hH][sS][lL]|[hH][sS][lL][aA])\([0-9a-zA-Z%.,+\- \t\n\r\f/]+\))$/u;

const NUMBER_PATTERN = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/u;
const PERCENT_PATTERN = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))%$/u;

function parseNumber(value: string): number | null {
  if (!NUMBER_PATTERN.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function isPercentage(value: string): boolean {
  return PERCENT_PATTERN.test(value);
}

function isChannel(value: string, max: number): boolean {
  const percentage = PERCENT_PATTERN.exec(value);
  if (percentage) {
    const number = Number(percentage[1]);
    return number >= 0 && number <= 100;
  }
  const number = parseNumber(value);
  return number !== null && number >= 0 && number <= max;
}

function isAlpha(value: string): boolean {
  const percentage = PERCENT_PATTERN.exec(value);
  if (percentage) {
    const number = Number(percentage[1]);
    return number >= 0 && number <= 100;
  }
  const number = parseNumber(value);
  return number !== null && number >= 0 && number <= 1;
}

function isHue(value: string): boolean {
  const withoutUnit = value.toLowerCase().endsWith("deg")
    ? value.slice(0, -3)
    : value;
  return parseNumber(withoutUnit) !== null;
}

function isCssWhitespace(character: string | undefined): boolean {
  return (
    character === " " ||
    character === "\t" ||
    character === "\n" ||
    character === "\r" ||
    character === "\f"
  );
}

function trimCssWhitespace(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && isCssWhitespace(value[start])) start += 1;
  while (end > start && isCssWhitespace(value[end - 1])) end -= 1;
  return value.slice(start, end);
}

function splitCssWhitespace(value: string): string[] {
  return value.split(/[ \t\n\r\f]+/u).filter(Boolean);
}

function splitArguments(
  body: string,
): { channels: string[]; alpha: string | null; legacy: boolean } | null {
  const trimmed = trimCssWhitespace(body);
  if (trimmed.length === 0) return null;
  if (!/^[0-9a-z%.,+\- \t\n\r\f/]+$/iu.test(trimmed)) return null;

  // Comma syntax: rgb(1, 2, 3) or rgba(1, 2, 3, 0.5). Mixing commas and a
  // slash is not a form browsers accept, so neither does the parser.
  if (trimmed.includes(",")) {
    if (trimmed.includes("/")) return null;
    const parts = trimmed.split(",").map(trimCssWhitespace);
    if (parts.some((part) => part.length === 0)) return null;
    if (parts.length === 3) {
      return { channels: parts, alpha: null, legacy: true };
    }
    if (parts.length === 4) {
      return { channels: parts.slice(0, 3), alpha: parts[3]!, legacy: true };
    }
    return null;
  }

  // Modern syntax: rgb(1 2 3 / 0.5).
  const slashParts = trimmed.split("/");
  if (slashParts.length > 2) return null;
  const channels = splitCssWhitespace(slashParts[0]!);
  if (channels.length !== 3) return null;
  if (slashParts.length === 1) {
    return { channels, alpha: null, legacy: false };
  }
  const alpha = trimCssWhitespace(slashParts[1]!);
  if (alpha.length === 0) return null;
  return { channels, alpha, legacy: false };
}

/**
 * Whether a token value is one color the server can read without guessing:
 * `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()`/`rgba()`, `hsl()`/`hsla()`
 * in comma or modern syntax, a CSS named color such as `red`, or
 * `transparent`. No surrounding whitespace, no CSS-wide keywords, no nested
 * functions.
 */
export function isParseableThemeColor(value: string): boolean {
  if (value.length === 0 || value.length > THEME_COLOR_MAX_LENGTH) return false;
  if (value !== trimCssWhitespace(value)) return false;
  if (COLOR_KEYWORD_PATTERN.test(value)) return true;
  if (HEX_COLOR_PATTERN.test(value)) return true;
  if (isCssNamedColor(value)) return true;

  const functional = /^([a-z]+)\(([\s\S]*)\)$/iu.exec(value);
  if (!functional) return false;
  const name = functional[1]!.toLowerCase();
  if (name !== "rgb" && name !== "rgba" && name !== "hsl" && name !== "hsla") {
    return false;
  }

  const args = splitArguments(functional[2]!);
  if (!args) return false;
  if (args.alpha !== null && !isAlpha(args.alpha)) return false;

  if (name === "rgb" || name === "rgba") {
    // Legacy comma rgb() requires all channels in one unit; modern
    // space-separated syntax lets numbers and percentages mix.
    if (args.legacy) {
      const percentages = args.channels.map(isPercentage);
      if (percentages.some(Boolean) && !percentages.every(Boolean)) {
        return false;
      }
    }
    return args.channels.every((channel) => isChannel(channel, 255));
  }

  const [hue, saturation, lightness] = args.channels;
  if (args.legacy) {
    // Legacy comma hsl()/hsla() requires percentage saturation and
    // lightness; hsl(0, 100, 50) is not valid CSS. Modern space-separated
    // syntax allows plain numbers for both channels.
    return (
      isHue(hue!) &&
      isPercentage(saturation!) &&
      isChannel(saturation!, 100) &&
      isPercentage(lightness!) &&
      isChannel(lightness!, 100)
    );
  }
  return (
    isHue(hue!) && isChannel(saturation!, 100) && isChannel(lightness!, 100)
  );
}

export const themeColorSchema = z
  .string()
  .max(THEME_COLOR_MAX_LENGTH)
  .regex(THEME_COLOR_PATTERN, {
    message:
      "Use a readable CSS color: #rgb, #rgba, #rrggbb, #rrggbbaa, rgb()/rgba(), hsl()/hsla(), a name like red, or transparent.",
  })
  .refine(isParseableThemeColor, {
    message:
      "Use a readable CSS color: #rgb, #rgba, #rrggbb, #rrggbbaa, rgb()/rgba(), hsl()/hsla(), a name like red, or transparent.",
  })
  .meta({
    description:
      "A literal CSS color: hex, rgb()/rgba(), hsl()/hsla(), a CSS color name, or transparent. No var(), color-mix(), url(), nested functions or other declarations.",
  });

const themeTokenShape = Object.fromEntries(
  THEME_TOKEN_KEYS.map((key) => [key, themeColorSchema]),
) as Record<ThemeTokenKey, typeof themeColorSchema>;

/** One complete mode: all 36 tokens, nothing missing and nothing extra. */
export const themeTokenSetSchema = z.strictObject(themeTokenShape).meta({
  description:
    "The complete palette for one mode. All 36 tokens are required. `--accent-ink` and `--on-accent-glyph` override the accent contract's computed values, so pick values that read on this theme's surfaces.",
});

export type ThemeTokenSet = z.infer<typeof themeTokenSetSchema>;

/**
 * The union is intentional: the JSON Schema then says exactly what the
 * parser enforces (light, dark, or both; never neither), instead of relying
 * on an unrepresentable refinement.
 */
export const themeTokensSchema = z
  .union(
    [
      z.strictObject({
        light: themeTokenSetSchema,
        dark: themeTokenSetSchema,
      }),
      z.strictObject({ light: themeTokenSetSchema }),
      z.strictObject({ dark: themeTokenSetSchema }),
    ],
    {
      error: "A theme must have a light variant, a dark variant, or both.",
    },
  )
  .meta({
    description:
      "The modes this theme supplies. Each supplied mode is complete; no mode is generated or inherited.",
  });

export type ThemeTokens = z.infer<typeof themeTokensSchema>;

/** A palette slug that inspired the theme. Provenance only: never merged. */
export const themeBasedOnSchema = z
  .string()
  .trim()
  .max(THEME_BASED_ON_MAX_LENGTH)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u, {
    message: "Use lowercase letters, digits and single hyphens.",
  })
  .optional()
  .meta({
    description:
      "The built-in palette this theme started from. For provenance only; the API never inherits tokens from it.",
  });

const themeNameSchema = z
  .string()
  .trim()
  .min(1, { message: "A theme needs a name." })
  .max(THEME_NAME_MAX_LENGTH, {
    message: `A theme name is at most ${THEME_NAME_MAX_LENGTH} characters.`,
  })
  .regex(/\S/u, { message: "A theme name cannot be blank." })
  .meta({ description: "The name shown in the learner's theme list." });

export const themeDocumentSchema = z
  .strictObject({
    $schema: z.literal(THEME_SCHEMA_ID).optional().meta({
      description:
        "The schema this document follows. Optional; `schemaVersion` is what the API validates.",
    }),
    schemaVersion: z.literal(THEME_SCHEMA_VERSION).meta({
      description: "The document format version.",
    }),
    name: themeNameSchema,
    basedOn: themeBasedOnSchema,
    tokens: themeTokensSchema,
  })
  .meta({
    title: "VeoLMS theme document",
    description:
      "A complete custom palette: a version, a name, optional provenance, and one or both complete modes.",
  });

export type ThemeDocument = z.infer<typeof themeDocumentSchema>;

/** The JSON Schema is served as-is inside the usual success envelope. */
export const themeJsonSchemaResponseSchema = z.looseObject({}).meta({
  description: "The JSON Schema for theme documents at this version.",
});
export type ThemeJsonSchemaResponse = z.infer<
  typeof themeJsonSchemaResponseSchema
>;
