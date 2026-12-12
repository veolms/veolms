import type { ThemeRecord } from "@veolms/contracts/theme";

import type { CustomThemeSnapshot } from "./customThemeStorage";

/** The Settings page's `settings.json` file. */
export const SETTINGS_JSON_PATH = "/settings/settings.json";

/** Whether the address opens the `settings.json` editor. */
export function isSettingsJsonPath(pathname: string): boolean {
  return pathname.replace(/\/+$/u, "") === SETTINGS_JSON_PATH;
}

/** The local snapshot shape the shell restores from storage. */
export function snapshotFromRecord(record: ThemeRecord): CustomThemeSnapshot {
  return {
    id: record.id,
    revision: record.revision,
    schemaVersion: record.document.schemaVersion,
    document: record.document,
  };
}
