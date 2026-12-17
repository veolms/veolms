/**
 * The theme format's constants, kept apart from the Zod schemas so a consumer
 * that only needs the token list (the shell's theme runtime) does not pull
 * the schema and `zod` into its startup chunk. `theme.ts` re-exports every
 * one of these, so the public API is unchanged.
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
