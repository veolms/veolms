import type { SettingsDocument, SettingsRecord } from "@veolms/contracts";

import { getApiError } from "../lib/api-error";
import { settingsService } from "../services/settings";
import { authStore } from "../store/auth.store";
import {
  forgetSavedSettingsDocument,
  hasSavedSettingsDocument,
} from "./customThemeStorage";
import { extractPaletteTokens } from "./paletteTokens";

export type SettingsPaletteSyncResult =
  | { status: "skipped" }
  | { status: "missing" }
  | { status: "saved"; record: SettingsRecord }
  | { status: "failed"; message: string };

/**
 * Rewrites the one settings.json so its theme is the built-in palette the
 * learner just chose. Choosing a built-in theme is a real theme change, so
 * the file must not keep describing the previous custom palette.
 *
 * Only accounts that have a settings.json are touched. The read also proves
 * the file still exists, in case another device deleted it. The document
 * keeps its version, name and any methods added later; only `theme` changes.
 */
function isCurrentAccount(accountId: string): boolean {
  return (authStore.getState().user?.id ?? null) === accountId;
}

/** Returns null when the account changed while the palette was being read. */
async function writePalette(
  record: SettingsRecord,
  paletteId: string,
  accountId: string,
): Promise<SettingsRecord | null> {
  const tokens = await extractPaletteTokens(paletteId);
  if (!isCurrentAccount(accountId)) return null;
  const settings: SettingsDocument = {
    ...record.settings,
    methods: {
      ...record.settings.methods,
      theme: {
        ...record.settings.methods.theme,
        basedOn: paletteId,
        tokens: {
          light: { ...tokens.light },
          dark: { ...tokens.dark },
        },
      },
    },
  };
  return settingsService.update(record.revision, settings);
}

export async function syncSettingsToPalette(
  accountId: string | null,
  paletteId: string,
): Promise<SettingsPaletteSyncResult> {
  if (!hasSavedSettingsDocument(accountId) || !accountId) {
    return { status: "skipped" };
  }
  if (!isCurrentAccount(accountId)) return { status: "skipped" };

  try {
    const current = (await settingsService.get()).settings;
    if (!isCurrentAccount(accountId)) return { status: "skipped" };
    if (!current) {
      forgetSavedSettingsDocument(accountId);
      return { status: "missing" };
    }
    const record = await writePalette(current, paletteId, accountId);
    if (!record) return { status: "skipped" };
    if (!isCurrentAccount(accountId)) return { status: "skipped" };
    return { status: "saved", record };
  } catch (error) {
    const apiError = getApiError(error);
    if (apiError.code !== "SETTINGS_REVISION_CONFLICT") {
      return { status: "failed", message: apiError.message };
    }
    // Another device saved after our read. Read once more and write against
    // that revision; a second conflict is reported instead of retried.
    if (!isCurrentAccount(accountId)) return { status: "skipped" };
    try {
      const latest = (await settingsService.get()).settings;
      if (!isCurrentAccount(accountId)) return { status: "skipped" };
      if (!latest) {
        forgetSavedSettingsDocument(accountId);
        return { status: "missing" };
      }
      const record = await writePalette(latest, paletteId, accountId);
      if (!record) return { status: "skipped" };
      if (!isCurrentAccount(accountId)) return { status: "skipped" };
      return { status: "saved", record };
    } catch (retryError) {
      return { status: "failed", message: getApiError(retryError).message };
    }
  }
}

let syncQueue: Promise<unknown> = Promise.resolve();

/**
 * Runs syncs one at a time. Rapid palette clicks then write in the order the
 * learner made them, and the last choice is the one left in the file.
 */
export function queueSettingsPaletteSync(
  accountId: string,
  paletteId: string,
): Promise<SettingsPaletteSyncResult> {
  const run = syncQueue
    .catch(() => undefined)
    .then(() => syncSettingsToPalette(accountId, paletteId));
  syncQueue = run;
  return run;
}
