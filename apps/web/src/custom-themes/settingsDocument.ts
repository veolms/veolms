import {
  getSettingsJsonSchema,
  settingsDocumentSchema,
  SETTINGS_SCHEMA_ID,
  SETTINGS_SCHEMA_VERSION,
  type SettingsDocument,
} from "@veolms/contracts/settings";
import type { ThemeDocument } from "@veolms/contracts/theme";

export { getSettingsJsonSchema, SETTINGS_SCHEMA_ID, SETTINGS_SCHEMA_VERSION };
export type { SettingsDocument };

export interface SettingsValidationIssue {
  path: string;
  message: string;
}

export type SettingsDraftParse =
  | {
      status: "valid";
      document: SettingsDocument;
      issues: [];
    }
  | {
      status: "invalid";
      document: null;
      issues: SettingsValidationIssue[];
    };

function pointer(parts: readonly PropertyKey[]): string {
  if (parts.length === 0) return "/";
  return `/${parts
    .map((part) => String(part).replaceAll("~", "~0").replaceAll("/", "~1"))
    .join("/")}`;
}

export function createSettingsDocument(theme: ThemeDocument): SettingsDocument {
  return {
    $schema: SETTINGS_SCHEMA_ID,
    settingsVersion: SETTINGS_SCHEMA_VERSION,
    methods: { theme },
  };
}

export function serializeSettingsDocument(document: SettingsDocument): string {
  return `${JSON.stringify(document, null, 2)}\n`;
}

/** Parses the editor's text with the same theme schema the API validates. */
export function parseSettingsDraft(text: string): SettingsDraftParse {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return {
      status: "invalid",
      document: null,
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

  const parsed = settingsDocumentSchema.safeParse(value);
  if (!parsed.success) {
    return {
      status: "invalid",
      document: null,
      issues: parsed.error.issues.map((issue) => ({
        path: pointer(issue.path),
        message: issue.message,
      })),
    };
  }
  return { status: "valid", document: parsed.data, issues: [] };
}
