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

let editorPreload: Promise<unknown> | null = null;

/**
 * Fetches the editor code before its address opens. The Settings page calls
 * this on pointer/focus over the settings.json button, and the route calls it
 * on mount, so the Monaco download overlaps the settings read instead of
 * starting after it.
 */
export function preloadSettingsJsonEditor(): Promise<unknown> {
  editorPreload ??= Promise.all([
    import("./SettingsJsonRoute"),
    import("./monaco/SettingsJsonMonacoEditor"),
  ]).catch((error: unknown) => {
    editorPreload = null;
    throw error;
  });
  return editorPreload;
}
