import { Suspense, lazy } from "react";

import type { NavigateTo } from "../routing/navigation";
import type { ThemeMode } from "./themeKit";

const SettingsJsonEditor = lazy(() => import("./SettingsJsonEditor"));

export interface SettingsJsonRouteProps {
  academyTheme: string;
  currentMode: ThemeMode;
  onNavigatePage: NavigateTo;
  canEdit: boolean;
}

function Fallback() {
  return (
    <div className="settings-content">
      <p className="text-(--muted) text-[0.84rem]">Loading settings.json…</p>
    </div>
  );
}

/**
 * The Settings page's JSON file. It is mounted only for its own address, so
 * its editor code (and Monaco) never loads for another settings tab.
 */
export function SettingsJsonRoute({
  academyTheme,
  currentMode,
  onNavigatePage,
  canEdit,
}: SettingsJsonRouteProps) {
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
    <Suspense fallback={<Fallback />}>
      <SettingsJsonEditor
        academyTheme={academyTheme}
        currentMode={currentMode}
        onNavigatePage={onNavigatePage}
      />
    </Suspense>
  );
}
