import type { ThemeDocument } from "@veolms/contracts/theme";
import {
  THEME_SCHEMA_VERSION,
  THEME_TOKEN_KEYS,
} from "@veolms/contracts/theme-tokens";

import {
  accountScopedStorageKey,
  readAccountScopedItem,
} from "../store/accountScopedStorage";
import { parseThemeColor } from "./themeColors";
import { isThemeDocumentShapedCore } from "./themeSnapshot";

const ACTIVE_ID_KEY = "custom-theme-active-id";
export const ACTIVE_CUSTOM_THEME_SNAPSHOT_KEY = "custom-theme-active-snapshot";
const SAVED_SETTINGS_KEY = "settings-document-saved";

/**
 * Each account has exactly one settings.json, so its applied snapshot uses a
 * stable id rather than the id of one theme in a list.
 */
export const ACTIVE_SETTINGS_SNAPSHOT_ID = "settings.json";

/**
 * The last document applied on this account, kept so the shell can restore
 * the look immediately on the next visit, before the API answers. The server
 * stays the source of truth: a newer revision replaces it, and a missing
 * theme clears it. This is an account-scoped first-paint snapshot of the
 * applied theme, not an offline copy of settings.json or its other methods.
 */
export interface CustomThemeSnapshot {
  id: string;
  revision: number;
  schemaVersion: number;
  document: ThemeDocument;
}

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readActiveCustomThemeId(accountId: string): string | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const value = readAccountScopedItem(storage, accountId, ACTIVE_ID_KEY);
    return value && value.length > 0 ? value : null;
  } catch {
    return null;
  }
}

/**
 * Validates a parsed snapshot with the same rules the head bootstrap uses
 * (`customThemeBootstrap.ts`). It is embedded as text in the head script, so
 * it reads nothing from outside its arguments.
 */
export function normalizeCustomThemeSnapshotCore(
  value: unknown,
  tokenKeys: readonly string[],
  schemaVersion: number,
  parseColor: (value: string) => unknown,
  isDocumentShaped: (
    value: unknown,
    tokenKeys: readonly string[],
    schemaVersion: number,
    parseColor: (value: string) => unknown,
  ) => boolean,
): CustomThemeSnapshot | null {
  if (!value || typeof value !== "object") return null;
  const parsed = value as Record<string, unknown>;
  if (typeof parsed.id !== "string" || parsed.id.length === 0) return null;
  if (typeof parsed.revision !== "number") return null;
  if (typeof parsed.schemaVersion !== "number") return null;
  if (
    !isDocumentShaped(parsed.document, tokenKeys, schemaVersion, parseColor)
  ) {
    return null;
  }
  const document = parsed.document as ThemeDocument;
  return {
    id: parsed.id,
    revision: parsed.revision,
    schemaVersion: document.schemaVersion,
    document,
  };
}

export function readActiveCustomThemeSnapshot(
  accountId: string,
): CustomThemeSnapshot | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = readAccountScopedItem(
      storage,
      accountId,
      ACTIVE_CUSTOM_THEME_SNAPSHOT_KEY,
    );
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return normalizeCustomThemeSnapshotCore(
      parsed,
      THEME_TOKEN_KEYS,
      THEME_SCHEMA_VERSION,
      parseThemeColor,
      isThemeDocumentShapedCore,
    );
  } catch {
    return null;
  }
}

export function writeActiveCustomThemeSnapshot(
  accountId: string,
  snapshot: CustomThemeSnapshot,
): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(
      accountScopedStorageKey(accountId, ACTIVE_ID_KEY),
      snapshot.id,
    );
    storage.setItem(
      accountScopedStorageKey(accountId, ACTIVE_CUSTOM_THEME_SNAPSHOT_KEY),
      JSON.stringify(snapshot),
    );
  } catch {
    // A full or unavailable storage must not stop the theme from applying.
  }
}

export function clearActiveCustomThemeSnapshot(accountId: string): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(accountScopedStorageKey(accountId, ACTIVE_ID_KEY));
    storage.removeItem(
      accountScopedStorageKey(accountId, ACTIVE_CUSTOM_THEME_SNAPSHOT_KEY),
    );
  } catch {
    // Nothing to do: no storage, nothing stored.
  }
}

/**
 * Whether this account has a settings.json in the database. Kept separately
 * from the applied snapshot: choosing a built-in palette clears the snapshot
 * but the file still exists, and a later manual palette choice must update
 * it. It is a hint only; the sync reads the server before writing.
 */
export function hasSavedSettingsDocument(accountId: string | null): boolean {
  if (!accountId) return false;
  const storage = getStorage();
  if (!storage) return false;
  try {
    return (
      readAccountScopedItem(storage, accountId, SAVED_SETTINGS_KEY) === "1"
    );
  } catch {
    return false;
  }
}

export function markSettingsDocumentSaved(accountId: string | null): void {
  if (!accountId) return;
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(
      accountScopedStorageKey(accountId, SAVED_SETTINGS_KEY),
      "1",
    );
  } catch {
    // A full or unavailable storage must not stop the file from saving.
  }
}

export function forgetSavedSettingsDocument(accountId: string | null): void {
  if (!accountId) return;
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(accountScopedStorageKey(accountId, SAVED_SETTINGS_KEY));
  } catch {
    // Nothing to do: no storage, nothing stored.
  }
}
