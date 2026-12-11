import type {
  ThemeRecord,
  ThemeSummary,
  ThemeDocument,
} from "@veolms/contracts";

import type { ThemeSummaryRow, UserThemeRow } from "./themes.repository.ts";

/**
 * The stored document was validated before it was written. The cast marks
 * that boundary; the response schema re-validates on the way out, so a
 * corrupted row is a 500 rather than a bad document reaching the editor.
 */
export function toThemeRecord(row: UserThemeRow): ThemeRecord {
  return {
    id: row.id,
    name: row.name,
    schemaVersion: row.schema_version,
    visibility: row.visibility,
    revision: row.revision,
    document: row.document as ThemeDocument,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

export function toThemeSummary(row: ThemeSummaryRow): ThemeSummary {
  return {
    id: row.id,
    name: row.name,
    schemaVersion: row.schema_version,
    visibility: row.visibility,
    revision: row.revision,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}
