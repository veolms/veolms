import { useSyncExternalStore } from "react";

import type { CustomThemeSnapshot } from "./customThemeStorage";

/**
 * The custom theme currently painted on the root, if any. It lives outside
 * React because the shell's theme effects (mode, palette) and the editor all
 * need the same answer without prop-drilling it through every page.
 */
let activeSnapshot: CustomThemeSnapshot | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

export function getActiveCustomThemeSnapshot(): CustomThemeSnapshot | null {
  return activeSnapshot;
}

export function setActiveCustomThemeSnapshot(
  snapshot: CustomThemeSnapshot | null,
): void {
  if (activeSnapshot === snapshot) return;
  activeSnapshot = snapshot;
  emit();
}

export function subscribeActiveCustomTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getServerSnapshot = (): CustomThemeSnapshot | null => null;

export function useActiveCustomTheme(): CustomThemeSnapshot | null {
  return useSyncExternalStore(
    subscribeActiveCustomTheme,
    getActiveCustomThemeSnapshot,
    getServerSnapshot,
  );
}
