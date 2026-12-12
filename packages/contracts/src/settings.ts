import { z } from "zod";

import { themeDocumentSchema } from "./theme.ts";

/**
 * The settings.json document. Only the theme method is implemented today;
 * the envelope lets later settings methods join the same file without
 * changing its shape or the editor around it.
 */
export const SETTINGS_SCHEMA_ID = "https://veolms.com/schemas/settings/v1.json";
export const SETTINGS_SCHEMA_VERSION = 1;

export const settingsDocumentSchema = z.strictObject({
  $schema: z.literal(SETTINGS_SCHEMA_ID).optional(),
  settingsVersion: z.literal(SETTINGS_SCHEMA_VERSION),
  methods: z.strictObject({
    theme: themeDocumentSchema,
  }),
});

export type SettingsDocument = z.infer<typeof settingsDocumentSchema>;

let cached: Record<string, unknown> | undefined;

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
