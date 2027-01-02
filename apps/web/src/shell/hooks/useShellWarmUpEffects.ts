import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { SETTINGS_ROUTE_STYLESHEETS } from "../../routes/settingsRouteStylesheets";
import {
  loginDialogBody,
  settingsPageBody,
  workspacePageBody,
} from "../../routing/prerenderedBodies";
import {
  loadCourseCatalogueModule,
  loadLogoutConfirmModal,
  loadMobileSheetModules,
  loadNotificationsDrawer,
  loadReadingModeQuickMenu,
} from "../academyLazyPages";
import { SETTINGS_ENTRY_SELECTOR } from "../academyShellConstants";
import { isOffline, onBackOnline } from "../../lib/connection";
import { scheduleWarmUp } from "../../lib/scheduleWarmUp";

export interface UseShellWarmUpEffectsArgs {
  compactNavigation: boolean;
  isAuthenticated: boolean;
  /** Known to be signed out (not while the session is still being checked). */
  isGuest: boolean;
  mobileMenuOpen: boolean;
  mobileNavigationSheetMounted: boolean;
  setMobileNavigationSheetMounted: Dispatch<SetStateAction<boolean>>;
}

export interface UseShellWarmUpEffectsResult {
  settingsWarmed: boolean;
}

export function useShellWarmUpEffects({
  compactNavigation,
  isAuthenticated,
  isGuest,
  mobileMenuOpen,
  mobileNavigationSheetMounted,
  setMobileNavigationSheetMounted,
}: UseShellWarmUpEffectsArgs): UseShellWarmUpEffectsResult {
  // Settings and Discussions are fetched once the shell is idle, or sooner
  // if the pointer or the keyboard reaches one of the ways into them. The page's own code comes
  // with the import, its route module with `PrefetchRoute` (rendered
  // below once this has run), and the stylesheets that route links are
  // fetched outright.
  const [settingsWarmed, setSettingsWarmed] = useState(false);
  useEffect(() => {
    let cancelWarmUp = () => {};
    const onIntent = (event: Event) => {
      if (
        event.target instanceof Element &&
        event.target.closest(SETTINGS_ENTRY_SELECTOR)
      ) {
        warm();
      }
    };
    const stop = () => {
      cancelWarmUp();
      document.removeEventListener("pointerover", onIntent, true);
      document.removeEventListener("focusin", onIntent, true);
      document.removeEventListener("pointerdown", onIntent, true);
    };
    function warm() {
      // Offline, the Settings route's file cannot come, and the router
      // reloads the whole page when a prefetch of it fails.
      if (navigator.onLine === false) return;
      stop();
      setSettingsWarmed(true);
      void settingsPageBody.preload().catch(() => undefined);
      // Discussions likewise: it is in two pieces, and until both are here
      // the page is placeholders from top to bottom.
      void import("../../workspace/WorkspacePages")
        .then((module) =>
          Promise.all([
            workspacePageBody.preload(),
            module.preloadDiscussionsWorkspace(),
          ]),
        )
        .catch(() => undefined);
      // The route's stylesheets are waited for before the page is shown.
      // Fetched here, they are in the browser's cache by then (a prefetch
      // hint alone is the browser's to ignore, and some do).
      for (const href of SETTINGS_ROUTE_STYLESHEETS) {
        void fetch(href).catch(() => undefined);
      }
    }
    document.addEventListener("pointerover", onIntent, {
      capture: true,
      passive: true,
    });
    document.addEventListener("focusin", onIntent, true);
    document.addEventListener("pointerdown", onIntent, {
      capture: true,
      passive: true,
    });
    // A visitor who has asked their browser to save data only pays for
    // Settings when they are about to open it.
    const saveData =
      (navigator as Navigator & { connection?: { saveData?: boolean } })
        .connection?.saveData === true;
    if (!saveData) cancelWarmUp = scheduleWarmUp(warm, 6000);
    return stop;
  }, []);

  useEffect(() => {
    if (!isGuest) return undefined;
    // Logging in is what a visitor is most likely to do next: the login
    // pop-up's code and the Google Sans its Google button uses are fetched
    // once the page is idle, so the first tap on Login opens it at once.
    // (The Login button also fetches it when shown or touched.)
    const saveData =
      (navigator as Navigator & { connection?: { saveData?: boolean } })
        .connection?.saveData === true;
    if (saveData) return undefined;
    return scheduleWarmUp(
      () => void loginDialogBody.preload().catch(() => undefined),
      2000,
    );
  }, [isGuest]);

  useEffect(() => {
    // The catalogue module is behind a route-body lazy(); warm it once the
    // shell is idle so navigating to /courses never shows its fallback.
    return scheduleWarmUp(
      () => void loadCourseCatalogueModule().catch(() => undefined),
      5000,
    );
  }, []);

  useEffect(() => {
    if (!isAuthenticated) return undefined;
    // What opens on a tap is fetched ahead, so that it also opens without
    // internet. Many browsers never ask again for a file that once failed:
    // tapped offline first, it stayed shut until a reload. For the same
    // reason it is not asked for while offline.
    const fetchAhead = () =>
      scheduleWarmUp(() => {
        if (isOffline()) return;
        void loadNotificationsDrawer().catch(() => undefined);
        void loadLogoutConfirmModal().catch(() => undefined);
        void loadReadingModeQuickMenu().catch(() => undefined);
      }, 6000);
    let cancel = fetchAhead();
    // What could not come then is asked for once back online.
    const stopListening = onBackOnline(() => {
      cancel();
      cancel = fetchAhead();
    });
    return () => {
      cancel();
      stopListening();
    };
  }, [isAuthenticated]);

  useEffect(() => {
    if (mobileNavigationSheetMounted) return undefined;
    if (mobileMenuOpen) {
      setMobileNavigationSheetMounted(true);
      return undefined;
    }
    if (!compactNavigation) return undefined;
    // Warm the sheet while the main thread is idle so the first tap on the
    // "You" button opens it without waiting for the drawer chunk. The sheet
    // body renders the profile identity/menu, so warm that module with it.
    // Mounted only once both are here: drawn without them, a release that
    // took them reloaded the page.
    const mount = () => {
      void loadMobileSheetModules().then(
        () => setMobileNavigationSheetMounted(true),
        () => undefined,
      );
    };
    return scheduleWarmUp(mount, 3000);
  }, [
    compactNavigation,
    mobileMenuOpen,
    mobileNavigationSheetMounted,
    setMobileNavigationSheetMounted,
  ]);
  return {
    settingsWarmed,
  };
}
