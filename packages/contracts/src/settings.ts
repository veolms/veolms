import { z } from "zod";

import { themeDocumentSchema } from "./theme.ts";

/**
 * The settings.json document. Only the theme method is implemented today;
 * the envelope lets later settings methods join the same file without
 * changing its shape or the editor around it.
 */
export const SETTINGS_SCHEMA_ID = "https://veolms.com/schemas/settings/v1.json";
export const SETTINGS_SCHEMA_VERSION = 1;

/**
 * The largest settings document the API accepts. It leaves room for the
 * envelope around a full-size theme document, and for methods added later.
 */
export const SETTINGS_DOCUMENT_MAX_BYTES = 96 * 1024;

/** The envelope, methods, theme, tokens and variant add depth to a theme. */
export const SETTINGS_DOCUMENT_MAX_DEPTH = 12;

/** History lists this many revisions, the newest ones. */
export const SETTINGS_REVISION_LIST_MAX = 100;

export const SETTINGS_REVISION_NAME_MAX = 80;

/**
 * The account id the client started a settings request for. The API only uses
 * this as a precondition against the authenticated session's account; it never
 * grants access to that account.
 */
export const SETTINGS_ACCOUNT_HEADER = "x-veolms-account-id";

export const settingsDocumentSchema = z.strictObject({
  $schema: z.literal(SETTINGS_SCHEMA_ID).optional(),
  settingsVersion: z.literal(SETTINGS_SCHEMA_VERSION),
  methods: z.strictObject({
    theme: themeDocumentSchema,
  }),
});

export type SettingsDocument = z.infer<typeof settingsDocumentSchema>;

/** One account's saved settings.json, guarded by a revision on save. */
export const settingsRecordSchema = z.strictObject({
  revision: z.number().int().positive(),
  settings: settingsDocumentSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export type SettingsRecord = z.infer<typeof settingsRecordSchema>;

/** `settings` is null until the account saves its file for the first time. */
export const settingsResponseSchema = z.strictObject({
  settings: settingsRecordSchema.nullable(),
});

export type SettingsResponse = z.infer<typeof settingsResponseSchema>;

/**
 * The document is carried as an opaque object at the transport boundary so
 * the service can answer invalid documents with one stable code and the
 * exact issues, rather than the generic request-validation error.
 */
export const createSettingsRequestSchema = z.strictObject({
  settings: z.record(z.string(), z.unknown()).meta({
    description:
      "A settings.json document. Validated strictly by the API; see GET /v1/settings-schema/v1.",
  }),
});

export type CreateSettingsRequest = z.infer<typeof createSettingsRequestSchema>;

export const updateSettingsRequestSchema = z.strictObject({
  revision: z.number().int().positive().meta({
    description:
      "The revision the client loaded. The save is refused with 409 if it moved.",
  }),
  settings: z.record(z.string(), z.unknown()).meta({
    description: "A complete replacement settings.json document.",
  }),
});

export type UpdateSettingsRequest = z.infer<typeof updateSettingsRequestSchema>;

/** The JSON Schema is served as-is inside the usual success envelope. */
export const settingsJsonSchemaResponseSchema = z.looseObject({}).meta({
  description: "The JSON Schema for settings.json at this version.",
});
export type SettingsJsonSchemaResponse = z.infer<
  typeof settingsJsonSchemaResponseSchema
>;

let cached: Record<string, unknown> | undefined;

export const settingsRevisionSummarySchema = z.strictObject({
  id: z.string().uuid(),
  sequence: z.number().int().positive(),
  displayName: z.string().nullable(),
  createdAt: z.iso.datetime(),
  themeName: z.string(),
  availableModes: z.array(z.enum(["light", "dark"])).min(1),
});

export const settingsRevisionParamsSchema = z.strictObject({
  id: z.string().uuid(),
});

export type SettingsRevisionParams = z.infer<
  typeof settingsRevisionParamsSchema
>;

export const renameSettingsRevisionRequestSchema = z.strictObject({
  name: z.string().max(SETTINGS_REVISION_NAME_MAX),
});

export type RenameSettingsRevisionRequest = z.infer<
  typeof renameSettingsRevisionRequestSchema
>;

export type SettingsRevisionSummary = z.infer<
  typeof settingsRevisionSummarySchema
>;

export const settingsRevisionRecordSchema = z.strictObject({
  id: z.string().uuid(),
  sequence: z.number().int().positive(),
  settings: settingsDocumentSchema,
  settingsVersion: z.number().int().positive(),
  createdAt: z.iso.datetime(),
});

export type SettingsRevisionRecord = z.infer<
  typeof settingsRevisionRecordSchema
>;

export const settingsRevisionListResponseSchema = z.strictObject({
  revisions: z
    .array(settingsRevisionSummarySchema)
    .max(SETTINGS_REVISION_LIST_MAX),
});

export type SettingsRevisionListResponse = z.infer<
  typeof settingsRevisionListResponseSchema
>;

export const settingsRevisionDetailResponseSchema = z.strictObject({
  revision: settingsRevisionRecordSchema,
});

export type SettingsRevisionDetailResponse = z.infer<
  typeof settingsRevisionDetailResponseSchema
>;

/** The settings.json schema, generated from the schema used to parse it. */
export function getSettingsJsonSchema(): Record<string, unknown> {
  if (cached) return cached;
  const generated = z.toJSONSchema(settingsDocumentSchema, {
    io: "output",
  }) as Record<string, unknown>;
  cached = Object.freeze({
    $id: SETTINGS_SCHEMA_ID,
    ...generated,
  });
  return cached;
}
