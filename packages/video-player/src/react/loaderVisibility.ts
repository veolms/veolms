import { useSyncExternalStore } from "react";
import type { PlayerController } from "./PlayerController";

/**
 * Whether the loader (BufferingIndicator) is on screen, per player. The
 * play button in the middle reads it so the two are never up together: the
 * loader stays a moment after the media is ready (it waits for the first
 * picture of a newly opened lesson), and a rule worked out from the media
 * state alone brought the button back under it.
 */
interface LoaderStore {
  listeners: Set<() => void>;
  visible: boolean;
  /** When it came up, and how long it was up before that. */
  since: number;
  shownMs: number;
}

const stores = new WeakMap<PlayerController, LoaderStore>();

function storeOf(controller: PlayerController): LoaderStore {
  let store = stores.get(controller);
  if (!store) {
    store = { listeners: new Set(), visible: false, since: 0, shownMs: 0 };
    stores.set(controller, store);
  }
  return store;
}

export function setLoaderVisible(
  controller: PlayerController,
  visible: boolean,
): void {
  const store = storeOf(controller);
  if (store.visible === visible) return;
  store.visible = visible;
  if (visible) store.since = performance.now();
  else store.shownMs += performance.now() - store.since;
  for (const listener of [...store.listeners]) listener();
}

/** How long the loader has been on screen in this player, all added up. */
export function loaderShownMs(controller: PlayerController): number {
  const store = storeOf(controller);
  return store.shownMs + (store.visible ? performance.now() - store.since : 0);
}

export function useLoaderVisible(controller: PlayerController): boolean {
  const store = storeOf(controller);
  return useSyncExternalStore(
    (listener) => {
      store.listeners.add(listener);
      return () => store.listeners.delete(listener);
    },
    () => store.visible,
    () => false,
  );
}
