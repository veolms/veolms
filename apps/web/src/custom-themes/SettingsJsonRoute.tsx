import { Suspense, lazy, useEffect } from "react";

import { useSettingsAccountId } from "../services/settings";
import type { ThemeMode } from "./themeKit";
import { preloadSettingsJsonEditor } from "./settingsJsonRouting";
import { SettingsJsonEditorSkeleton } from "./SettingsJsonEditorSkeleton";

const SettingsJsonEditor = lazy(() => import("./SettingsJsonEditor"));

export interface SettingsJsonRouteProps {
  academyTheme: string;
  currentMode: ThemeMode;
  canEdit: boolean;
}

/**
 * The Settings page's JSON file. It is mounted only for its own address, so
 * its editor code (and Monaco) never loads for another settings tab.
 */
export function SettingsJsonRoute({
  academyTheme,
  currentMode,
  canEdit,
}: SettingsJsonRouteProps) {
  const accountId = useSettingsAccountId();
  // Start the Monaco download as soon as the address opens; the settings read
  // runs alongside it instead of before it.
  useEffect(() => {
    if (!canEdit) return;
    void preloadSettingsJsonEditor().catch(() => undefined);
  }, [canEdit]);

  if (!canEdit) {
    return (
      <div className="settings-content">
        <header className="settings-detail__header">
          <div>
            <h2>settings.json</h2>
            <p>Sign in to edit your settings.</p>
          </div>
        </header>
      </div>
    );
  }

  return (
    <Suspense fallback={<SettingsJsonEditorSkeleton />}>
      <SettingsJsonEditor
        key={accountId ?? "anonymous"}
        academyTheme={academyTheme}
        currentMode={currentMode}
      />
    </Suspense>
  );
}
