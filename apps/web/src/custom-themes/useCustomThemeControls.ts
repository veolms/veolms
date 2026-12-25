import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";

import {
  applyWithThemeViewTransition,
  applyRootPalette,
} from "../shell/themeViewTransition";
import type { ThemePreference } from "../shell/academyShellTypes";
import type { CustomThemeSnapshot } from "./customThemeStorage";
import {
  clearActiveCustomThemeSnapshot,
  markSettingsDocumentSaved,
  readActiveCustomThemeSnapshot,
  writeActiveCustomThemeSnapshot,
} from "./customThemeStorage";
import {
  getActiveCustomThemeSnapshot,
  invalidateActiveCustomThemeSnapshot,
  setActiveCustomThemeSnapshot,
  useActiveCustomTheme,
} from "./customThemeStore";
import {
  applyCustomThemeToRoot,
  clearCustomThemeFromRoot,
  readPreferredThemeMode,
} from "./customThemeRoot";
import {
  getCustomThemeAccountGeneration,
  isCustomThemeAccountCurrent,
  isCustomThemeActionCurrent,
  registerCustomThemeActuator,
  repaintCustomTheme,
  resumeCustomTheme,
  syncCustomThemeAccount,
  type CustomThemeApplyOptions,
} from "./customThemeRuntime";
import { isThemeDocumentShaped } from "./themeSnapshot";
import type { ThemeMode } from "./themeKit";

export interface UseCustomThemeControlsArgs {
  accountId: string | null;
  storedPreferencesReady: boolean;
  themePreference: ThemePreference;
  setResolvedTheme: Dispatch<SetStateAction<"light" | "dark">>;
  displayedAcademyTheme: string;
  setAppliedAcademyTheme: Dispatch<SetStateAction<string>>;
  appliedPaletteRef: RefObject<string | null>;
}

/**
 * Owns the custom theme painted on the root: restores the account's last
 * applied theme from local storage, paints mode changes, and gives the
 * editor and palette menu one place to apply or clear it. The settings API is
 * only read when the settings.json editor opens, never on ordinary page load.
 */
export function useCustomThemeControls({
  accountId,
  storedPreferencesReady,
  themePreference,
  setResolvedTheme,
  displayedAcademyTheme,
  setAppliedAcademyTheme,
  appliedPaletteRef,
}: UseCustomThemeControlsArgs): void {
  const active = useActiveCustomTheme(accountId);

  // Latest values for the stable callbacks the editor and palette menu use.
  const accountIdRef = useRef(accountId);
  const themePreferenceRef = useRef(themePreference);
  const displayedPaletteRef = useRef(displayedAcademyTheme);
  const appliedPaletteLatestRef = appliedPaletteRef;
  useLayoutEffect(() => {
    accountIdRef.current = accountId;
    themePreferenceRef.current = themePreference;
    displayedPaletteRef.current = displayedAcademyTheme;
  }, [accountId, themePreference, displayedAcademyTheme]);

  const preferredMode = useCallback(
    (): ThemeMode => readPreferredThemeMode(themePreferenceRef.current),
    [],
  );

  const activate = useCallback(
    (
      snapshot: CustomThemeSnapshot,
      options: CustomThemeApplyOptions = {},
      generation?: number,
    ) => {
      // Bind an animated commit to the account and theme action that asked
      // for it; if either changes while the reveal runs, the newer action
      // owns the screen and this commit must not overwrite it.
      const account = accountIdRef.current;
      const accountGeneration = getCustomThemeAccountGeneration();
      if (!isCustomThemeAccountCurrent(account, accountGeneration)) return;
      const commit = () => {
        if (accountIdRef.current !== account) return;
        if (!isCustomThemeAccountCurrent(account, accountGeneration)) return;
        if (
          generation !== undefined &&
          !isCustomThemeActionCurrent(generation)
        ) {
          return;
        }
        const mode = applyCustomThemeToRoot(snapshot, preferredMode());
        setResolvedTheme(mode);
        setActiveCustomThemeSnapshot(account, snapshot);
        if (account) writeActiveCustomThemeSnapshot(account, snapshot);
      };
      if (options.animate) {
        applyWithThemeViewTransition(commit, "palette", options.origin);
      } else {
        commit();
      }
    },
    [preferredMode, setResolvedTheme],
  );

  const deactivate = useCallback(
    (options: CustomThemeApplyOptions = {}, generation?: number) => {
      const account = accountIdRef.current;
      const accountGeneration = getCustomThemeAccountGeneration();
      if (!isCustomThemeAccountCurrent(account, accountGeneration)) return;
      const commit = () => {
        if (accountIdRef.current !== account) return;
        if (!isCustomThemeAccountCurrent(account, accountGeneration)) return;
        if (
          generation !== undefined &&
          !isCustomThemeActionCurrent(generation)
        ) {
          return;
        }
        clearCustomThemeFromRoot();
        const preference = themePreferenceRef.current;
        const mode = preferredMode();
        const root = document.documentElement;
        // The theme forced a mode (or not): put the account's own appearance
        // back on screen, keeping the preference itself as it was saved.
        root.dataset.theme = mode;
        root.dataset.appearance = preference;
        setResolvedTheme(mode);
        // Let the palette effect re-apply the built-in stylesheet, then apply
        // it here so the change lands inside this commit (and its reveal).
        appliedPaletteLatestRef.current = null;
        const palette = displayedPaletteRef.current;
        applyRootPalette(palette);
        setAppliedAcademyTheme(palette);
        setActiveCustomThemeSnapshot(account, null);
        if (account) clearActiveCustomThemeSnapshot(account);
      };
      if (options.animate) {
        applyWithThemeViewTransition(commit, "palette", options.origin);
      } else {
        commit();
      }
    },
    [
      appliedPaletteLatestRef,
      preferredMode,
      setAppliedAcademyTheme,
      setResolvedTheme,
    ],
  );

  const suspend = useCallback(() => {
    const account = accountIdRef.current;
    if (
      !isCustomThemeAccountCurrent(account, getCustomThemeAccountGeneration())
    ) {
      return;
    }
    if (!getActiveCustomThemeSnapshot(account)) return;
    // Only the paint goes: the selection stays, so a cancelled palette
    // preview can put it back. A one-variant theme may have forced a mode;
    // while the built-in palette is previewed the account's own light/dark
    // answer applies, so restore it here rather than leaving the forced mode
    // on screen.
    clearCustomThemeFromRoot();
    const preference = themePreferenceRef.current;
    const mode = preferredMode();
    const root = document.documentElement;
    root.dataset.theme = mode;
    root.dataset.appearance = preference;
    setResolvedTheme(mode);
  }, [preferredMode, setResolvedTheme]);

  const resume = useCallback(() => {
    const account = accountIdRef.current;
    if (
      !isCustomThemeAccountCurrent(account, getCustomThemeAccountGeneration())
    ) {
      return;
    }
    const snapshot = getActiveCustomThemeSnapshot(account);
    if (!snapshot) return;
    const mode = applyCustomThemeToRoot(snapshot, preferredMode());
    setResolvedTheme(mode);
  }, [preferredMode, setResolvedTheme]);

  useEffect(
    () =>
      registerCustomThemeActuator({
        activate,
        deactivate,
        suspend,
        resume,
      }),
    [activate, deactivate, resume, suspend],
  );

  // Puts the account's own saved appearance back on the root after the
  // custom theme has been taken off (sign-out or a discarded snapshot).
  const restorePreferredAppearance = useCallback(() => {
    const preference = themePreferenceRef.current;
    const mode = preferredMode();
    const root = document.documentElement;
    root.dataset.theme = mode;
    root.dataset.appearance = preference;
    setResolvedTheme(mode);
  }, [preferredMode, setResolvedTheme]);

  // The active snapshot belongs to the previous account as soon as the
  // authenticated account changes; never leave it consumable by the new one.
  // Clearing the root and restoring the built-in look here happens before
  // paint, while the new account's own snapshot waits for its preferences.
  const previousAccountRef = useRef<string | null | undefined>(undefined);
  useLayoutEffect(() => {
    syncCustomThemeAccount(accountId);
    const previousAccount = previousAccountRef.current;
    previousAccountRef.current = accountId;
    const rootThemeId = document.documentElement.dataset.customTheme;
    const activeForAccount = getActiveCustomThemeSnapshot(accountId);
    const rootMatchesAccountTheme =
      Boolean(rootThemeId) && activeForAccount?.id === rootThemeId;
    if (previousAccount === undefined || previousAccount === accountId) {
      // First mount with the bootstrapped theme already owned by this
      // account: keep it as painted and let the restore effect reconcile it.
      // On a later render, only a root theme the store does not own for this
      // account is stale (for example a handoff rejected before mount).
      if (!rootThemeId || rootMatchesAccountTheme) return;
    }
    invalidateActiveCustomThemeSnapshot();
    clearCustomThemeFromRoot();
    restorePreferredAppearance();
  }, [accountId, restorePreferredAppearance]);

  // Restore the account's last applied theme before the first paint after
  // stored preferences are known. A damaged snapshot is discarded and the
  // built-in look remains.
  const restoredAccountRef = useRef<string | null | undefined>(undefined);
  useLayoutEffect(() => {
    if (!storedPreferencesReady) return;
    if (restoredAccountRef.current === accountId) return;
    restoredAccountRef.current = accountId;

    if (!accountId) {
      clearCustomThemeFromRoot();
      restorePreferredAppearance();
      invalidateActiveCustomThemeSnapshot();
      resumeCustomTheme({ invalidate: true });
      return;
    }

    const snapshot = readActiveCustomThemeSnapshot(accountId);
    if (!snapshot || !isThemeDocumentShaped(snapshot.document)) {
      clearActiveCustomThemeSnapshot(accountId);
      clearCustomThemeFromRoot();
      restorePreferredAppearance();
      setActiveCustomThemeSnapshot(accountId, null);
      resumeCustomTheme({ invalidate: true });
      return;
    }

    const normalized: CustomThemeSnapshot = {
      id: snapshot.id,
      revision: snapshot.revision,
      schemaVersion: snapshot.document.schemaVersion,
      document: snapshot.document,
    };
    const mode = applyCustomThemeToRoot(normalized, preferredMode());
    setResolvedTheme(mode);
    setActiveCustomThemeSnapshot(accountId, normalized);
    // A fresh account restore is not a palette preview suspension; clear any
    // leftover suspension so later mode changes can repaint the theme.
    resumeCustomTheme({ invalidate: true });
    // A restored snapshot proves the account has a saved settings.json, even
    // before the editor has been opened in this browser. That lets a later
    // manual palette choice keep the file in step.
    markSettingsDocumentSaved(accountId);
  }, [
    accountId,
    preferredMode,
    restorePreferredAppearance,
    setResolvedTheme,
    storedPreferencesReady,
  ]);

  // A one-mode theme paints its mode whatever the preference; a two-mode
  // theme follows the account's light/dark answer. Re-paint when either the
  // active theme or the answer changes. A built-in palette preview suspends
  // the custom theme on purpose, so the repaint must respect that and leave
  // the preview (and the account's own appearance) on screen.
  useEffect(() => {
    if (!getActiveCustomThemeSnapshot(accountIdRef.current)) return;
    repaintCustomTheme();
  }, [active, preferredMode, setResolvedTheme, themePreference]);

  // settings.json is read only when its editor opens. The shell deliberately
  // does not poll the settings API on every page load: a learner who picks a
  // built-in palette never touches their saved custom theme, and the local
  // snapshot is enough to restore the last applied one before the first paint.
}
