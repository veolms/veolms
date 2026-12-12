import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";

import type { ToastMessage } from "../ToastNotification";
import {
  applyWithThemeViewTransition,
  applyRootPalette,
} from "../shell/themeViewTransition";
import type { ThemePreference } from "../shell/academyShellTypes";
import { useSettings } from "../services/settings";
import type { CustomThemeSnapshot } from "./customThemeStorage";
import {
  ACTIVE_SETTINGS_SNAPSHOT_ID,
  clearActiveCustomThemeSnapshot,
  readActiveCustomThemeSnapshot,
  writeActiveCustomThemeSnapshot,
} from "./customThemeStorage";
import {
  getActiveCustomThemeSnapshot,
  setActiveCustomThemeSnapshot,
  useActiveCustomTheme,
} from "./customThemeStore";
import {
  applyCustomThemeToRoot,
  clearCustomThemeFromRoot,
  readPreferredThemeMode,
} from "./customThemeRoot";
import {
  registerCustomThemeActuator,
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
  setNotice: Dispatch<SetStateAction<ToastMessage | null>>;
}

/**
 * Owns the custom theme painted on the root: restores the account's last
 * applied theme, verifies it against the API, paints mode changes, and gives
 * the editor and palette menu one place to apply or clear it.
 */
export function useCustomThemeControls({
  accountId,
  storedPreferencesReady,
  themePreference,
  setResolvedTheme,
  displayedAcademyTheme,
  setAppliedAcademyTheme,
  appliedPaletteRef,
  setNotice,
}: UseCustomThemeControlsArgs): void {
  const active = useActiveCustomTheme();
  const settingsQuery = useSettings();

  // Latest values for the stable callbacks the editor and palette menu use.
  const accountIdRef = useRef(accountId);
  const themePreferenceRef = useRef(themePreference);
  const displayedPaletteRef = useRef(displayedAcademyTheme);
  const appliedPaletteLatestRef = appliedPaletteRef;
  const setNoticeRef = useRef(setNotice);
  useLayoutEffect(() => {
    accountIdRef.current = accountId;
    themePreferenceRef.current = themePreference;
    displayedPaletteRef.current = displayedAcademyTheme;
    setNoticeRef.current = setNotice;
  }, [accountId, themePreference, displayedAcademyTheme, setNotice]);

  const preferredMode = useCallback(
    (): ThemeMode => readPreferredThemeMode(themePreferenceRef.current),
    [],
  );

  const activate = useCallback(
    (snapshot: CustomThemeSnapshot, options: CustomThemeApplyOptions = {}) => {
      const commit = () => {
        const mode = applyCustomThemeToRoot(snapshot, preferredMode());
        setResolvedTheme(mode);
        setActiveCustomThemeSnapshot(snapshot);
        const account = accountIdRef.current;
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
    (options: CustomThemeApplyOptions = {}) => {
      const commit = () => {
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
        setActiveCustomThemeSnapshot(null);
        const account = accountIdRef.current;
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
    if (!getActiveCustomThemeSnapshot()) return;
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
    const snapshot = getActiveCustomThemeSnapshot();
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
      setActiveCustomThemeSnapshot(null);
      return;
    }

    const snapshot = readActiveCustomThemeSnapshot(accountId);
    if (!snapshot || !isThemeDocumentShaped(snapshot.document)) {
      clearActiveCustomThemeSnapshot(accountId);
      clearCustomThemeFromRoot();
      setActiveCustomThemeSnapshot(null);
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
    setActiveCustomThemeSnapshot(normalized);
  }, [accountId, preferredMode, setResolvedTheme, storedPreferencesReady]);

  // A one-mode theme paints its mode whatever the preference; a two-mode
  // theme follows the account's light/dark answer. Re-paint when either the
  // active theme or the answer changes.
  useEffect(() => {
    const snapshot = getActiveCustomThemeSnapshot();
    if (!snapshot) return;
    const mode = applyCustomThemeToRoot(snapshot, preferredMode());
    setResolvedTheme(mode);
  }, [active, preferredMode, setResolvedTheme, themePreference]);

  // The server is the source of truth. A newer revision replaces the
  // snapshot; a document that no longer parses sends the account back to its
  // built-in look.
  const handledRevisionRef = useRef<number | null>(null);
  useEffect(() => {
    const record = settingsQuery.data?.settings;
    if (!record) return;
    const current = getActiveCustomThemeSnapshot();
    if (!current) return;
    const document = record.settings.methods.theme;
    if (!isThemeDocumentShaped(document)) {
      deactivate();
      setNoticeRef.current(
        "Your custom theme could not be read. Switched back to your built-in theme.",
      );
      return;
    }
    if (handledRevisionRef.current === record.revision) return;
    handledRevisionRef.current = record.revision;
    if (record.revision < current.revision) return;

    const next: CustomThemeSnapshot = {
      id: ACTIVE_SETTINGS_SNAPSHOT_ID,
      revision: record.revision,
      schemaVersion: document.schemaVersion,
      document,
    };
    const mode = applyCustomThemeToRoot(next, preferredMode());
    setResolvedTheme(mode);
    setActiveCustomThemeSnapshot(next);
    const account = accountIdRef.current;
    if (account) writeActiveCustomThemeSnapshot(account, next);
  }, [deactivate, preferredMode, setResolvedTheme, settingsQuery.data]);

  // No saved settings means the local snapshot is stale, so the built-in
  // look returns just as it does when a theme was deleted in the past.
  useEffect(() => {
    if (!settingsQuery.isSuccess) return;
    if (settingsQuery.data.settings) return;
    if (!getActiveCustomThemeSnapshot()) return;
    deactivate();
    setNoticeRef.current(
      "Your saved settings were not found. Switched back to your built-in theme.",
    );
  }, [deactivate, settingsQuery.data, settingsQuery.isSuccess]);
}
