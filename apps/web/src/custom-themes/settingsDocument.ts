import { z } from "zod";

import {
  SETTINGS_SCHEMA_ID,
  SETTINGS_SCHEMA_VERSION,
  type SettingsDocument,
} from "@veolms/contracts/settings";
import {
  THEME_SCHEMA_ID,
  THEME_SCHEMA_VERSION,
  themeColorSchema,
  type ThemeDocument,
  type ThemeTokenSet,
  type ThemeTokens,
} from "@veolms/contracts/theme";
import {
  THEME_TOKEN_KEYS,
  type ThemeTokenKey,
} from "@veolms/contracts/theme-tokens";

export { SETTINGS_SCHEMA_ID, SETTINGS_SCHEMA_VERSION };
export type { SettingsDocument };

/**
 * The token names a learner sees. The CSS variables keep their `--` prefix in
 * the stored document and on the page; the file drops it so keys read like
 * ordinary JSON properties (`accent`, `surface`, …) and the editor's
 * completion offers them by name instead of treating them as CSS.
 */
type DraftThemeTokenKey = ThemeTokenKey extends `--${infer Name}`
  ? Name
  : never;

type DraftThemeTokenSet = Record<DraftThemeTokenKey, string>;

const draftTokenShape = Object.fromEntries(
  THEME_TOKEN_KEYS.map((key) => [key.slice(2), themeColorSchema]),
) as Record<DraftThemeTokenKey, typeof themeColorSchema>;

const draftTokenSetSchema = z.strictObject(draftTokenShape).meta({
  description:
    "The complete palette for one mode. All tokens are required; names are the CSS variable names without the leading `--`.",
});

const draftThemeSchema = z
  .strictObject({
    light: draftTokenSetSchema.optional(),
    dark: draftTokenSetSchema.optional(),
  })
  .refine((theme) => theme.light !== undefined || theme.dark !== undefined, {
    message: "A theme must have a light palette, a dark palette, or both.",
  })
  .meta({
    description:
      "The palettes this theme supplies. Each supplied mode is complete; a light-only theme forces light mode and a dark-only theme forces dark mode.",
  });

/**
 * The file the learner edits. It deliberately carries only what they can
 * change: the palette for each mode. Version markers, `$schema` URLs and the
 * theme's display name are API bookkeeping, so the editor hides them and
 * regenerates them when the file is saved.
 *
 * `theme` stays a method name rather than a list, so other settings can join
 * this file later without changing the theme's shape.
 */
export const settingsDraftSchema = z.strictObject({
  theme: draftThemeSchema,
});

export type SettingsDraft = z.infer<typeof settingsDraftSchema>;

const DEFAULT_THEME_NAME = "Custom theme";

export interface SettingsValidationIssue {
  path: string;
  message: string;
  kind: "syntax" | "semantic";
}

export type SettingsDraftParse =
  | {
      status: "valid";
      draft: SettingsDraft;
      document: SettingsDocument;
      theme: ThemeDocument;
      issues: [];
    }
  | {
      status: "invalid";
      draft: null;
      document: null;
      theme: null;
      issues: SettingsValidationIssue[];
    };

function pointer(parts: readonly PropertyKey[]): string {
  if (parts.length === 0) return "/";
  return `/${parts
    .map((part) => String(part).replaceAll("~", "~0").replaceAll("/", "~1"))
    .join("/")}`;
}

function draftTokensToTheme(tokens: DraftThemeTokenSet): ThemeTokenSet {
  const themeTokens = {} as ThemeTokenSet;
  for (const key of THEME_TOKEN_KEYS) {
    themeTokens[key] = tokens[key.slice(2) as DraftThemeTokenKey];
  }
  return themeTokens;
}

function themeTokensToDraft(tokens: ThemeTokenSet): DraftThemeTokenSet {
  const draftTokens = {} as DraftThemeTokenSet;
  for (const key of THEME_TOKEN_KEYS) {
    draftTokens[key.slice(2) as DraftThemeTokenKey] = tokens[key];
  }
  return draftTokens;
}

function themeTokens(theme: SettingsDraft["theme"]): ThemeTokens {
  if (theme.light && theme.dark) {
    return {
      light: draftTokensToTheme(theme.light),
      dark: draftTokensToTheme(theme.dark),
    };
  }
  if (theme.light) return { light: draftTokensToTheme(theme.light) };
  // The schema requires at least one mode, so reaching here with neither is
  // a programming error rather than input the editor can produce.
  return { dark: draftTokensToTheme(theme.dark!) };
}

export function createSettingsDocument(theme: ThemeDocument): SettingsDocument {
  return {
    $schema: SETTINGS_SCHEMA_ID,
    settingsVersion: SETTINGS_SCHEMA_VERSION,
    methods: { theme },
  };
}

/** The editable view of an API theme document. */
export function themeToDraft(theme: ThemeDocument): SettingsDraft {
  if ("light" in theme.tokens && "dark" in theme.tokens) {
    return {
      theme: {
        light: themeTokensToDraft(theme.tokens.light),
        dark: themeTokensToDraft(theme.tokens.dark),
      },
    };
  }
  if ("light" in theme.tokens) {
    return { theme: { light: themeTokensToDraft(theme.tokens.light) } };
  }
  return { theme: { dark: themeTokensToDraft(theme.tokens.dark) } };
}

/** Adds the fields the API stores but the editor does not show. */
export function draftToSettingsDocument(
  draft: SettingsDraft,
): SettingsDocument {
  return createSettingsDocument({
    $schema: THEME_SCHEMA_ID,
    schemaVersion: THEME_SCHEMA_VERSION,
    name: DEFAULT_THEME_NAME,
    tokens: themeTokens(draft.theme),
  });
}

export function serializeSettingsDraft(draft: SettingsDraft): string {
  return `${JSON.stringify(draft, null, 2)}\n`;
}

let cached: Record<string, unknown> | undefined;

/**
 * The editor-facing JSON Schema, generated from the same schema used to parse.
 *
 * Zod's JSON Schema conversion drops `.refine`, so the at-least-one-mode rule
 * would disappear from the schema the editor uses for diagnostics. Encode it
 * again as `anyOf` so the worker can place the same error the parser reports.
 */
export function getSettingsEditorJsonSchema(): Record<string, unknown> {
  if (cached) return cached;
  const schema = z.toJSONSchema(settingsDraftSchema, {
    io: "output",
  }) as {
    properties?: Record<string, unknown>;
  };
  const theme = schema.properties?.theme;
  if (theme && typeof theme === "object") {
    (theme as Record<string, unknown>).anyOf = [
      { required: ["light"] },
      { required: ["dark"] },
    ];
  }
  cached = Object.freeze(schema as Record<string, unknown>);
  return cached;
}

/** Parses the editor's text into the API document it stands for. */
export function parseSettingsDraft(text: string): SettingsDraftParse {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return {
      status: "invalid",
      draft: null,
      document: null,
      theme: null,
      issues: [
        {
          path: "/",
          kind: "syntax",
          message:
            error instanceof Error
              ? error.message
              : "The document is not valid JSON.",
        },
      ],
    };
  }

  const parsed = settingsDraftSchema.safeParse(value);
  if (!parsed.success) {
    return {
      status: "invalid",
      draft: null,
      document: null,
      theme: null,
      issues: parsed.error.issues.map((issue) => ({
        path: pointer(issue.path),
        kind: "semantic",
        message: issue.message,
      })),
    };
  }

  const document = draftToSettingsDocument(parsed.data);
  return {
    status: "valid",
    draft: parsed.data,
    document,
    theme: document.methods.theme,
    issues: [],
  };
}
