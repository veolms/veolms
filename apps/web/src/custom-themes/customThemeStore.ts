import { useCallback, useSyncExternalStore } from "react";

import type { CustomThemeSnapshot } from "./customThemeStorage";

/**
 * The custom theme currently painted on the root and the account that owns
 * it, if any. It lives outside React because the shell's theme effects (mode,
 * palette) and the editor all need the same answer without prop-drilling it
 * through every page.
 */
interface ActiveCustomTheme {
  accountId: string;
  snapshot: CustomThemeSnapshot;
}

let activeTheme: ActiveCustomTheme | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

export function getActiveCustomThemeSnapshot(
  accountId: string | null,
): CustomThemeSnapshot | null {
  if (!accountId || activeTheme?.accountId !== accountId) return null;
  return activeTheme.snapshot;
}

export function setActiveCustomThemeSnapshot(
  accountId: string | null,
  snapshot: CustomThemeSnapshot | null,
): void {
  if (!accountId) return;
  if (snapshot === null) {
    // Clearing belongs to the account that owns the snapshot; a clear for
    // another account must never take theirs off the root.
    if (activeTheme?.accountId !== accountId) return;
    activeTheme = null;
    emit();
    return;
  }
  if (
    activeTheme?.accountId === accountId &&
    activeTheme.snapshot === snapshot
  ) {
    return;
  }
  activeTheme = { accountId, snapshot };
  emit();
}

export function invalidateActiveCustomThemeSnapshot(): void {
  if (activeTheme === null) return;
  activeTheme = null;
  emit();
}

export function subscribeActiveCustomTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Must stay null and stable during SSR and hydration so the first client
// render matches the prerendered markup; after hydration React reads the
// seeded client snapshot instead.
const getServerSnapshot = (): CustomThemeSnapshot | null => null;

export function useActiveCustomTheme(
  accountId: string | null,
): CustomThemeSnapshot | null {
  const getSnapshot = useCallback(
    () => getActiveCustomThemeSnapshot(accountId),
    [accountId],
  );
  return useSyncExternalStore(
    subscribeActiveCustomTheme,
    getSnapshot,
    getServerSnapshot,
  );
}
