import { z } from "zod";

import {
  THEME_SCHEMA_ID,
  themeDocumentSchema,
  type ThemeJsonSchemaResponse,
} from "./theme.ts";

let cached: ThemeJsonSchemaResponse | undefined;

/**
 * The theme-document JSON Schema, generated once from the same Zod schema the
 * API validates with. Nothing here is hand-authored: the generator adds only
 * the stable `$id` the document's `$schema` points at.
 *
 * The result is cached and frozen, so every request — and every process —
 * serves the same document, key order included.
 */
export function getThemeJsonSchema(): ThemeJsonSchemaResponse {
  if (cached) return cached;

  const generated = z.toJSONSchema(themeDocumentSchema, {
    io: "output",
  }) as Record<string, unknown>;

  const schema: ThemeJsonSchemaResponse = {
    $id: THEME_SCHEMA_ID,
    ...generated,
  };
  Object.freeze(schema);
  cached = schema;
  return cached;
}
