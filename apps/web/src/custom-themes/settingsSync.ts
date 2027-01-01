import type { SettingsDocument, SettingsRecord } from "@veolms/contracts";

import { getApiError } from "../lib/api-error";
import {
  claimSettingsWriteIntent,
  isSettingsWriteIntentCurrent,
  settingsService,
} from "../services/settings";
import { authStore } from "../store/auth.store";
import {
  getCustomThemeAccountGeneration,
  isCustomThemeAccountCurrent,
} from "./customThemeRuntime";
import { forgetSavedSettingsDocument } from "./customThemeStorage";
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

function isCurrentOperation(
  accountId: string,
  intent: number | undefined,
  accountGeneration: number,
): boolean {
  return (
    isCurrentAccount(accountId) &&
    isCustomThemeAccountCurrent(accountId, accountGeneration) &&
    (intent === undefined || isSettingsWriteIntentCurrent(intent))
  );
}

/** Returns null when the account or palette intent changed while reading. */
async function writePalette(
  record: SettingsRecord,
  paletteId: string,
  accountId: string,
  intent: number | undefined,
  accountGeneration: number,
): Promise<SettingsRecord | null> {
  const tokens = await extractPaletteTokens(paletteId);
  if (!isCurrentOperation(accountId, intent, accountGeneration)) return null;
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
  return settingsService.update(accountId, record.revision, settings);
}

export async function syncSettingsToPalette(
  accountId: string | null,
  paletteId: string,
  intent?: number,
  accountGeneration: number = getCustomThemeAccountGeneration(),
): Promise<SettingsPaletteSyncResult> {
  if (!accountId) return { status: "skipped" };
  if (!isCurrentOperation(accountId, intent, accountGeneration)) {
    return { status: "skipped" };
  }

  try {
    const current = (await settingsService.get(accountId)).settings;
    if (!isCurrentOperation(accountId, intent, accountGeneration)) {
      return { status: "skipped" };
    }
    if (!current) {
      forgetSavedSettingsDocument(accountId);
      return { status: "missing" };
    }
    const record = await writePalette(
      current,
      paletteId,
      accountId,
      intent,
      accountGeneration,
    );
    if (!record || !isCurrentOperation(accountId, intent, accountGeneration)) {
      return { status: "skipped" };
    }
    return { status: "saved", record };
  } catch (error) {
    if (!isCurrentOperation(accountId, intent, accountGeneration)) {
      return { status: "skipped" };
    }
    const apiError = getApiError(error);
    // A revision conflict means another save (for example an editor Apply)
    // happened after our read. The palette action is old intent now, so it is
    // reported, never retried against the newer revision.
    return { status: "failed", message: apiError.message };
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
  intent: number = claimSettingsWriteIntent(),
  accountGeneration: number = getCustomThemeAccountGeneration(),
): Promise<SettingsPaletteSyncResult> {
  const run = syncQueue
    .catch(() => undefined)
    .then(() =>
      syncSettingsToPalette(accountId, paletteId, intent, accountGeneration),
    );
  syncQueue = run;
  return run;
}
