import type { SettingsDocument, SettingsRecord } from "@veolms/contracts";

import type { UserSettingsRow } from "./settings.repository.ts";

/**
 * The stored document was validated before it was written. The cast marks
 * that boundary; the response schema re-validates on the way out, so a
 * corrupted row is a 500 rather than a bad document reaching the editor.
 */
export function toSettingsRecord(row: UserSettingsRow): SettingsRecord {
  return {
    revision: row.revision,
    settings: row.settings as SettingsDocument,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}
