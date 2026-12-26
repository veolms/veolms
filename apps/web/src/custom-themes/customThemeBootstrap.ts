import { CSS_NAMED_COLORS } from "@veolms/contracts/css-colors";
import {
  THEME_SCHEMA_VERSION,
  THEME_TOKEN_KEYS,
} from "@veolms/contracts/theme-tokens";

import { serializeForInlineJson } from "../lib/serializeForInlineJson";
import { ACCOUNT_STORAGE_PREFIX } from "../store/accountScopedStorage";
import { AUTH_IDENTITY_HINT_KEY } from "../store/sessionPresence";
import {
  ACTIVE_CUSTOM_THEME_SNAPSHOT_KEY,
  normalizeCustomThemeSnapshotCore,
  type CustomThemeSnapshot,
} from "./customThemeStorage";
import { clearCustomThemeFromRoot } from "./customThemeRoot";
import {
  invalidateActiveCustomThemeSnapshot,
  setActiveCustomThemeSnapshot,
} from "./customThemeStore";
import { parseThemeColor, parseThemeColorCore } from "./themeColors";
import { isThemeDocumentShapedCore } from "./themeSnapshot";

/**
 * What the document head found for this tab's remembered account and painted
 * before React started. The session-storage identity hint is provisional;
 * once `/auth/me` answers, the confirmed account becomes the owner and the
 * shell reconciles this handoff (see `useCustomThemeControls`).
 */
export interface CustomThemeBootstrapState {
  accountId: string | null;
  snapshot: CustomThemeSnapshot | null;
}

interface CustomThemeBootstrapScriptConfig {
  identityHintKey: string;
  accountStoragePrefix: string;
  snapshotKey: string;
  tokenKeys: readonly string[];
  schemaVersion: number;
}

/**
 * Runs in the document head, after the appearance bootstrap has chosen the
 * built-in light/dark mode and before React hydrates. It is embedded as text
 * by `getCustomThemeBootstrapScript`, so everything it uses comes from its
 * arguments or browser globals.
 *
 * It reads only the same-tab identity hint's account snapshot, validates the
 * whole document (every required token in each supplied mode) before painting
 * the tokens and resolved mode. A missing or damaged snapshot leaves the
 * built-in look alone, removes any stale custom-theme marker and token
 * properties, and is handed to the shell for cleanup after hydration.
 */
function applyCustomThemeBootstrap(
  config: CustomThemeBootstrapScriptConfig,
  normalizeSnapshot: (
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
  ) => CustomThemeSnapshot | null,
  parseColor: (value: string) => unknown,
  isDocumentShaped: (
    value: unknown,
    tokenKeys: readonly string[],
    schemaVersion: number,
    parseColor: (value: string) => unknown,
  ) => boolean,
): void {
  const state: CustomThemeBootstrapState = { accountId: null, snapshot: null };
  let applied = false;
  try {
    let userId: string | null = null;
    try {
      const rawHint = sessionStorage.getItem(config.identityHintKey);
      if (rawHint) {
        const hint = JSON.parse(rawHint) as { userId?: unknown } | null;
        if (
          hint &&
          typeof hint === "object" &&
          typeof hint.userId === "string" &&
          hint.userId
        ) {
          userId = hint.userId;
        }
      }
    } catch {
      // No identity hint: the session check will restore the account later.
    }
    if (!userId) return;
    state.accountId = userId;

    let rawSnapshot: string | null = null;
    try {
      rawSnapshot = localStorage.getItem(
        config.accountStoragePrefix +
          ":" +
          encodeURIComponent(userId) +
          ":" +
          config.snapshotKey,
      );
    } catch {
      return;
    }
    if (!rawSnapshot) return;

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawSnapshot);
    } catch {
      return;
    }
    const snapshot = normalizeSnapshot(
      parsed,
      config.tokenKeys,
      config.schemaVersion,
      parseColor,
      isDocumentShaped,
    );
    if (!snapshot) return;

    const tokens = snapshot.document.tokens as unknown as Record<
      string,
      Record<string, string> | undefined
    >;
    const hasLight = tokens.light !== undefined;
    const hasDark = tokens.dark !== undefined;
    const root = document.documentElement;
    const preferred = root.dataset.theme === "light" ? "light" : "dark";
    const mode =
      hasLight && !hasDark
        ? "light"
        : hasDark && !hasLight
          ? "dark"
          : preferred;
    const themeTokens = tokens[mode];
    if (!themeTokens) return;

    // Everything is validated: apply the complete palette together so an
    // invalid snapshot can never leave half the CSS variables on the root.
    root.dataset.customTheme = snapshot.id;
    for (const key of config.tokenKeys) {
      root.style.setProperty(key, themeTokens[key]!);
    }
    root.dataset.theme = mode;
    state.snapshot = snapshot;
    applied = true;
  } catch {
    // Storage or the DOM is unavailable: leave the built-in appearance.
  } finally {
    if (!applied) {
      try {
        const root = document.documentElement;
        delete root.dataset.customTheme;
        for (const key of config.tokenKeys) root.style.removeProperty(key);
      } catch {
        // A missing root means there is nothing stale to clear.
      }
    }
    try {
      window.__VEO_BOOTSTRAP__ = {
        ...window.__VEO_BOOTSTRAP__,
        customTheme: state,
      };
    } catch {
      // The handoff is optional: the app validates storage again itself.
    }
  }
}

/**
 * The inline head script that restores the active custom theme before first
 * paint. Follows the existing head-script convention in `root.tsx` (inline
 * script source via `dangerouslySetInnerHTML`; the site's CSP allows inline
 * scripts) and embeds the exact validation functions the runtime uses.
 */
export function getCustomThemeBootstrapScript(): string {
  const config: CustomThemeBootstrapScriptConfig = {
    identityHintKey: AUTH_IDENTITY_HINT_KEY,
    accountStoragePrefix: ACCOUNT_STORAGE_PREFIX,
    snapshotKey: ACTIVE_CUSTOM_THEME_SNAPSHOT_KEY,
    tokenKeys: THEME_TOKEN_KEYS,
    schemaVersion: THEME_SCHEMA_VERSION,
  };
  const serializedConfig = serializeForInlineJson(config);
  const serializedNamedColors = serializeForInlineJson(CSS_NAMED_COLORS);
  const parseColor = `v=>(${parseThemeColorCore.toString()})(v,!1,n)`;
  const normalizeSnapshot = `(${normalizeCustomThemeSnapshotCore.toString()})`;
  const isDocumentShaped = `(${isThemeDocumentShapedCore.toString()})`;
  return `(()=>{const c=${serializedConfig},n=${serializedNamedColors},p=${parseColor},d=${isDocumentShaped},m=${normalizeSnapshot};(${applyCustomThemeBootstrap.toString()})(c,m,p,d)})();`;
}

/**
 * Seeds the client store from the validated head handoff before hydration,
 * so the shell's mode and palette effects see the theme already on the root.
 * The handoff is validated again here just like storage is.
 */
export function seedCustomThemeFromBootstrap(): void {
  if (typeof window === "undefined") return;
  const rejectHandoff = () => {
    invalidateActiveCustomThemeSnapshot();
    clearCustomThemeFromRoot();
  };
  const handoff = window.__VEO_BOOTSTRAP__?.customTheme;
  if (
    !handoff ||
    typeof handoff.accountId !== "string" ||
    handoff.accountId.length === 0 ||
    !handoff.snapshot
  ) {
    rejectHandoff();
    return;
  }
  const snapshot = normalizeCustomThemeSnapshotCore(
    handoff.snapshot,
    THEME_TOKEN_KEYS,
    THEME_SCHEMA_VERSION,
    parseThemeColor,
    isThemeDocumentShapedCore,
  );
  if (
    !snapshot ||
    document.documentElement.dataset.customTheme !== snapshot.id
  ) {
    rejectHandoff();
    return;
  }
  setActiveCustomThemeSnapshot(handoff.accountId, snapshot);
}
