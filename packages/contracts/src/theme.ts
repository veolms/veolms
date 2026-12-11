import { z } from "zod";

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

export const THEME_SCHEMA_VERSION = 1;

export const THEME_SCHEMA_ID = "https://veolms.com/schemas/theme/v1.json";

export const THEME_NAME_MAX_LENGTH = 80;

export const THEME_BASED_ON_MAX_LENGTH = 64;

export const THEME_COLOR_MAX_LENGTH = 64;

/**
 * The largest theme document the API accepts: 64 KiB of UTF-8 JSON. The
 * routes allow a larger request body so an over-size document reaches the
 * service and gets the stable THEME_DOCUMENT_TOO_LARGE code.
 */
export const THEME_DOCUMENT_MAX_BYTES = 64 * 1024;

/**
 * The document's real shape is only four levels deep (document, tokens,
 * variant, value). The cap leaves room for harmless wrappers while keeping a
 * hostile body from reaching Zod's recursive parser.
 */
export const THEME_DOCUMENT_MAX_DEPTH = 8;

/**
 * Every token a custom palette must set. Kept in sync with the dark palette
 * files in `apps/web/src/styles/themes/dark/*.css`; the contract tests assert
 * the count so one can never silently disappear.
 */
export const THEME_TOKEN_KEYS = [
  "--accent",
  "--accent-border",
  "--accent-hover",
  "--accent-ink",
  "--accent-shadow",
  "--accent-soft",
  "--app-shell",
  "--border",
  "--border-strong",
  "--button-helper",
  "--button-helper-hover",
  "--button-helper-icon",
  "--button-primary",
  "--button-primary-hover",
  "--canvas",
  "--card-surface",
  "--card-surface-hover",
  "--card-surface-raised",
  "--card-surface-soft",
  "--header",
  "--hover",
  "--main-surface",
  "--muted",
  "--on-accent",
  "--on-accent-glyph",
  "--on-button-primary",
  "--progress-track",
  "--selected",
  "--sidebar-tooltip-edge",
  "--sidebar-tooltip-ink",
  "--sidebar-tooltip-surface",
  "--surface",
  "--surface-strong",
  "--text",
  "--text-secondary",
  "--track",
] as const;

export type ThemeTokenKey = (typeof THEME_TOKEN_KEYS)[number];

const HEX_COLOR_PATTERN =
  /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/iu;
const COLOR_KEYWORD_PATTERN = /^transparent$/iu;

/**
 * A deliberately broad, safe pattern for the JSON Schema emitted to the
 * editor. It allows only hex colors, `transparent`, and the four supported
 * functional forms with safe characters. The full parser below is stricter
 * (channel ranges, percentages, conflicting syntaxes), so a value that
 * matches this pattern is not automatically valid.
 */
const THEME_COLOR_PATTERN =
  /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|[tT][rR][aA][nN][sS][pP][aA][rR][eE][nN][tT]|(?:[rR][gG][bB]|[rR][gG][bB][aA]|[hH][sS][lL]|[hH][sS][lL][aA])\([0-9a-zA-Z%.,+\-\s/]+\))$/u;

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

function splitArguments(
  body: string,
): { channels: string[]; alpha: string | null } | null {
  const trimmed = body.trim();
  if (trimmed.length === 0) return null;
  if (!/^[0-9a-z%.,+\-\s/]+$/iu.test(trimmed)) return null;

  // Comma syntax: rgb(1, 2, 3) or rgba(1, 2, 3, 0.5). Mixing commas and a
  // slash is not a form browsers accept, so neither does the parser.
  if (trimmed.includes(",")) {
    if (trimmed.includes("/")) return null;
    const parts = trimmed.split(",").map((part) => part.trim());
    if (parts.some((part) => part.length === 0)) return null;
    if (parts.length === 3) return { channels: parts, alpha: null };
    if (parts.length === 4) {
      return { channels: parts.slice(0, 3), alpha: parts[3]! };
    }
    return null;
  }

  // Modern syntax: rgb(1 2 3 / 0.5).
  const slashParts = trimmed.split("/");
  if (slashParts.length > 2) return null;
  const channels = slashParts[0]!.trim().split(/\s+/u).filter(Boolean);
  if (channels.length !== 3) return null;
  if (slashParts.length === 1) return { channels, alpha: null };
  const alpha = slashParts[1]!.trim();
  if (alpha.length === 0) return null;
  return { channels, alpha };
}

/**
 * Whether a token value is one color the server can read without guessing:
 * `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()`/`rgba()`, `hsl()`/`hsla()`
 * in comma or modern syntax, or `transparent`. No surrounding whitespace, no
 * named colors, no CSS-wide keywords, no nested functions.
 */
export function isParseableThemeColor(value: string): boolean {
  if (value.length === 0 || value.length > THEME_COLOR_MAX_LENGTH) return false;
  if (value !== value.trim()) return false;
  if (COLOR_KEYWORD_PATTERN.test(value)) return true;
  if (HEX_COLOR_PATTERN.test(value)) return true;

  const functional = /^([a-z]+)\((.*)\)$/iu.exec(value);
  if (!functional) return false;
  const name = functional[1]!.toLowerCase();
  if (name !== "rgb" && name !== "rgba" && name !== "hsl" && name !== "hsla") {
    return false;
  }

  const args = splitArguments(functional[2]!);
  if (!args) return false;
  if (args.alpha !== null && !isAlpha(args.alpha)) return false;

  if (name === "rgb" || name === "rgba") {
    return args.channels.every((channel) => isChannel(channel, 255));
  }

  const [hue, saturation, lightness] = args.channels;
  return (
    isHue(hue!) &&
    isPercentage(saturation!) &&
    isChannel(saturation!, 100) &&
    isPercentage(lightness!) &&
    isChannel(lightness!, 100)
  );
}

export const themeColorSchema = z
  .string()
  .max(THEME_COLOR_MAX_LENGTH)
  .regex(THEME_COLOR_PATTERN, {
    message:
      "Use a readable CSS color: #rgb, #rgba, #rrggbb, #rrggbbaa, rgb()/rgba(), hsl()/hsla(), or transparent.",
  })
  .refine(isParseableThemeColor, {
    message:
      "Use a readable CSS color: #rgb, #rgba, #rrggbb, #rrggbbaa, rgb()/rgba(), hsl()/hsla(), or transparent.",
  })
  .meta({
    description:
      "A literal CSS color. No var(), color-mix(), url(), nested functions or other declarations.",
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

export const themeVisibilitySchema = z.enum(["private", "public"]);
export type ThemeVisibility = z.infer<typeof themeVisibilitySchema>;

/** What the owner's list shows; the full document comes from GET /:id. */
export const themeSummarySchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  schemaVersion: z.number().int().positive(),
  visibility: themeVisibilitySchema,
  revision: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type ThemeSummary = z.infer<typeof themeSummarySchema>;

export const themeRecordSchema = themeSummarySchema.extend({
  document: themeDocumentSchema,
});
export type ThemeRecord = z.infer<typeof themeRecordSchema>;

export const themeListResponseSchema = z.strictObject({
  themes: z.array(themeSummarySchema),
});
export type ThemeListResponse = z.infer<typeof themeListResponseSchema>;

export const themeIdParamsSchema = z.strictObject({
  themeId: z.uuid(),
});
export type ThemeIdParams = z.infer<typeof themeIdParamsSchema>;

/**
 * The document is carried as an opaque object at the transport boundary so
 * the service can answer invalid documents with one stable code
 * (`THEME_DOCUMENT_INVALID`) and the exact issues, rather than the generic
 * request-validation error the route schema would produce.
 */
export const createThemeRequestSchema = z.strictObject({
  document: z.record(z.string(), z.unknown()).meta({
    description:
      "A theme document. Validated strictly by the API; see GET /v1/theme-schema/v1.",
  }),
});
export type CreateThemeRequest = z.infer<typeof createThemeRequestSchema>;

export const updateThemeRequestSchema = z.strictObject({
  revision: z.number().int().positive().meta({
    description:
      "The revision the client loaded. The save is refused with 409 if it moved.",
  }),
  document: z.record(z.string(), z.unknown()).meta({
    description:
      "A complete replacement theme document. Visibility is not part of this request.",
  }),
});
export type UpdateThemeRequest = z.infer<typeof updateThemeRequestSchema>;

export const deleteThemeResponseSchema = z.strictObject({
  deleted: z.literal(true),
});
export type DeleteThemeResponse = z.infer<typeof deleteThemeResponseSchema>;

/** The JSON Schema is served as-is inside the usual success envelope. */
export const themeJsonSchemaResponseSchema = z.looseObject({}).meta({
  description: "The JSON Schema for theme documents at this version.",
});
export type ThemeJsonSchemaResponse = z.infer<
  typeof themeJsonSchemaResponseSchema
>;
