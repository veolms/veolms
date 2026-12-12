import type { SettingsRecord, ThemeDocument } from "@veolms/contracts";

import {
  ACTIVE_SETTINGS_SNAPSHOT_ID,
  type CustomThemeSnapshot,
} from "./customThemeStorage";

/** The Settings page's `settings.json` file. */
export const SETTINGS_JSON_PATH = "/settings/settings.json";

/** Whether the address opens the `settings.json` editor. */
export function isSettingsJsonPath(pathname: string): boolean {
  return pathname.replace(/\/+$/u, "") === SETTINGS_JSON_PATH;
}

/** The local snapshot shape the shell restores from storage. */
export function snapshotFromRecord(
  record: SettingsRecord,
  document: ThemeDocument,
): CustomThemeSnapshot {
  return {
    id: ACTIVE_SETTINGS_SNAPSHOT_ID,
    revision: record.revision,
    schemaVersion: document.schemaVersion,
    document,
  };
}
