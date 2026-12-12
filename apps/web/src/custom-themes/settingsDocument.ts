import { z } from "zod";

import {
  SETTINGS_SCHEMA_ID,
  SETTINGS_SCHEMA_VERSION,
  type SettingsDocument,
} from "@veolms/contracts/settings";
import {
  THEME_SCHEMA_ID,
  THEME_SCHEMA_VERSION,
  themeTokenSetSchema,
  type ThemeDocument,
  type ThemeTokens,
} from "@veolms/contracts/theme";

export { SETTINGS_SCHEMA_ID, SETTINGS_SCHEMA_VERSION };
export type { SettingsDocument };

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
  theme: z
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
        error: "A theme must have a light palette, a dark palette, or both.",
      },
    )
    .meta({
      description:
        "The palettes this theme supplies. Each supplied mode is complete.",
    }),
});

export type SettingsDraft = z.infer<typeof settingsDraftSchema>;

const DEFAULT_THEME_NAME = "Custom theme";

export interface SettingsValidationIssue {
  path: string;
  message: string;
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

function themeTokens(theme: SettingsDraft["theme"]): ThemeTokens {
  if ("light" in theme && "dark" in theme) {
    return { light: theme.light, dark: theme.dark };
  }
  if ("light" in theme) return { light: theme.light };
  return { dark: theme.dark };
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
    return { theme: { light: theme.tokens.light, dark: theme.tokens.dark } };
  }
  if ("light" in theme.tokens) {
    return { theme: { light: theme.tokens.light } };
  }
  return { theme: { dark: theme.tokens.dark } };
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

/** The editor-facing JSON Schema, generated from the same schema used to parse. */
export function getSettingsEditorJsonSchema(): Record<string, unknown> {
  if (cached) return cached;
  cached = Object.freeze(
    z.toJSONSchema(settingsDraftSchema, { io: "output" }) as Record<
      string,
      unknown
    >,
  );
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
