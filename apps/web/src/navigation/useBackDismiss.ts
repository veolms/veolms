import { useCallback, useId, useLayoutEffect, useRef } from "react";

const OVERLAY_HISTORY_STATE_KEY = "__veolmsOverlayHistoryEntry";

interface BackDismissLayer {
  /** `false`: it stays open (it asks first), and keeps its Back entry. */
  dismiss: () => unknown;
}

interface UseBackDismissOptions {
  enabled?: boolean;
  open: boolean;
  /** `false`: it stays open (it asks first), and keeps its Back entry. */
  onDismiss: () => unknown;
}

const activeLayers = new Map<string, BackDismissLayer>();
let currentHistoryEntryId: string | null = null;
let historyListenerAttached = false;
let staleEntryCleanupFrame: number | null = null;
let activeLayerRestorationFrame: number | null = null;
/** `beneathBackEntry` is stepping off the top entry; nothing closes. */
let steppingBeneath = false;

const getOverlayHistoryEntryId = (state: unknown) => {
  if (typeof state !== "object" || state === null) return null;

  const entryId = (state as Record<string, unknown>)[OVERLAY_HISTORY_STATE_KEY];
  return typeof entryId === "string" ? entryId : null;
};

/** The position of the page's own entry, under the layers' entries. */
let pageIndex = 0;
/** What was written to a layer's entry and has not reached the page's yet. */
let writtenAbove: {
  index: number;
  state: Record<string, unknown>;
  url: string;
} | null = null;

const getHistoryIndex = () => {
  const { idx } = (window.history.state ?? {}) as { idx?: unknown };
  return typeof idx === "number" ? idx : -1;
};

/**
 * A filter chosen in an open menu replaces the address while the menu's own
 * entry is on top. The entry stays the menu's, and the new address goes down
 * to the page with the next step back; without this the old address stayed
 * under it, as one more stop for Back per choice.
 *
 * Called before the router starts: the browser calls the listeners on
 * `window` in the order they were added, and the router must read the new
 * address, not the old one.
 */
export const handAddressDownFromLayers = () => {
  const { history, location } = window;
  // On `history` itself: the router and the pages write to it directly.
  const replaceState = history.replaceState.bind(history);
  history.replaceState = (state: unknown, unused, url) => {
    const entryId = getOverlayHistoryEntryId(history.state);
    const samePage =
      url == null || new URL(url, location.href).pathname === location.pathname;
    if (entryId === null || !samePage) {
      // Not for a page opened above it: Back from there still comes past.
      if (writtenAbove && getHistoryIndex() <= writtenAbove.index)
        writtenAbove = null;
      replaceState(state, unused, url);
      return;
    }
    const written = { ...(state as Record<string, unknown> | null) };
    delete written[OVERLAY_HISTORY_STATE_KEY];
    replaceState(
      { ...written, [OVERLAY_HISTORY_STATE_KEY]: entryId },
      unused,
      url,
    );
    writtenAbove = {
      index: getHistoryIndex(),
      state: written,
      url: location.href,
    };
  };

  window.addEventListener("popstate", () => {
    const index = getHistoryIndex();
    if (!writtenAbove || index >= writtenAbove.index) return;
    const { state, url } = writtenAbove;
    writtenAbove = null;
    // On another layer's entry (a window under its menu) it is kept again,
    // for the next step. More than one step at a time comes down as well.
    if (index >= pageIndex && new URL(url).pathname === location.pathname)
      history.replaceState({ ...state, idx: index }, "", url);
  });
};

const scheduleStaleEntryCleanup = () => {
  if (staleEntryCleanupFrame !== null) return;

  staleEntryCleanupFrame = window.requestAnimationFrame(() => {
    staleEntryCleanupFrame = null;
    const entryId = getOverlayHistoryEntryId(window.history.state);
    currentHistoryEntryId = entryId;
    if (entryId !== null && !activeLayers.has(entryId)) window.history.back();
  });
};

const getTopmostActiveLayer = () => {
  let topmostLayer: [string, BackDismissLayer] | null = null;
  for (const layer of activeLayers) topmostLayer = layer;
  return topmostLayer;
};

/**
 * The state for a layer's own history entry: the page's state, one position
 * further. React Router's `idx` is the entry's position in the session;
 * keeping it true means a Back that counts entries (the editors' Back)
 * is not one short when a layer's entry is left behind.
 */
const layerHistoryState = (historyState: object, entryId: string) => {
  const idx = (historyState as { idx?: unknown }).idx;
  if (
    typeof idx === "number" &&
    getOverlayHistoryEntryId(historyState) === null
  )
    pageIndex = idx;
  return {
    ...historyState,
    ...(typeof idx === "number" ? { idx: idx + 1 } : {}),
    [OVERLAY_HISTORY_STATE_KEY]: entryId,
  };
};

/** Gives the topmost open layer its Back entry again, if it lost it. */
export const scheduleActiveLayerRestoration = () => {
  if (activeLayerRestorationFrame !== null) return;

  activeLayerRestorationFrame = window.requestAnimationFrame(() => {
    activeLayerRestorationFrame = null;
    const topmostLayer = getTopmostActiveLayer();
    if (!topmostLayer) return;

    const [entryId] = topmostLayer;
    const browserEntryId = getOverlayHistoryEntryId(window.history.state);
    currentHistoryEntryId = browserEntryId;
    if (browserEntryId === entryId) return;

    const currentState = window.history.state;
    const historyState =
      typeof currentState === "object" && currentState !== null
        ? currentState
        : {};
    window.history.pushState(
      layerHistoryState(historyState, entryId),
      "",
      window.location.href,
    );
    currentHistoryEntryId = entryId;
  });
};

const handlePopState = (event: PopStateEvent) => {
  const leavingEntryId = currentHistoryEntryId;
  const nextEntryId = getOverlayHistoryEntryId(event.state);
  currentHistoryEntryId = nextEntryId;
  if (steppingBeneath) return;

  if (leavingEntryId !== null) {
    const leavingLayer = activeLayers.get(leavingEntryId);
    if (leavingLayer) {
      // The visible stack is authoritative. Some Android WebViews can report
      // the parent history entry while a nested popup is visibly above it.
      // In that case dismiss the newest active layer, never the drawer below.
      const [topmostEntryId, topmostLayer] = getTopmostActiveLayer() ?? [
        leavingEntryId,
        leavingLayer,
      ];
      if (topmostLayer.dismiss() !== false) activeLayers.delete(topmostEntryId);
    }
  }

  // A lower layer may have closed while another popup was above it. Skip that
  // now-stale same-URL history entry so one Back press still dismisses exactly
  // one visible layer and never leaves an invisible stop in the history stack.
  if (nextEntryId !== null && !activeLayers.has(nextEntryId))
    scheduleStaleEntryCleanup();
  else if (nextEntryId === null && activeLayers.size > 0)
    scheduleActiveLayerRestoration();
};

const ensureHistoryListener = () => {
  if (historyListenerAttached) return;
  currentHistoryEntryId = getOverlayHistoryEntryId(window.history.state);
  window.addEventListener("popstate", handlePopState);
  historyListenerAttached = true;
};

const registerBackDismissLayer = (entryId: string, layer: BackDismissLayer) => {
  ensureHistoryListener();
  activeLayers.set(entryId, layer);

  const currentState = window.history.state;
  const historyState =
    typeof currentState === "object" && currentState !== null
      ? currentState
      : {};
  window.history.pushState(
    layerHistoryState(historyState, entryId),
    "",
    window.location.href,
  );
  currentHistoryEntryId = entryId;
};

const unregisterBackDismissLayer = (entryId: string) => {
  if (!activeLayers.delete(entryId)) return;

  const browserEntryId = getOverlayHistoryEntryId(window.history.state);
  currentHistoryEntryId = browserEntryId;
  if (browserEntryId !== entryId) return;

  window.requestAnimationFrame(() => {
    if (
      getOverlayHistoryEntryId(window.history.state) === entryId &&
      !activeLayers.has(entryId)
    )
      window.history.back();
  });
};

/**
 * Changes the address under an open panel (the next item, the list without
 * it). Made on top of the panel's own Back entry, the change would overwrite
 * that entry and leave the old address under it as one more stop for Back.
 * So the entry goes first; the panel, if still open, asks for it again with
 * `scheduleActiveLayerRestoration` once the address has changed.
 */
export function beneathBackEntry(navigate: () => void): void {
  if (steppingBeneath) return;
  const entryId = getOverlayHistoryEntryId(window.history.state);
  if (entryId === null || !activeLayers.has(entryId)) {
    // Not inside a Back that is just arriving: the router would drop this.
    window.setTimeout(navigate, 0);
    return;
  }
  steppingBeneath = true;
  const finish = () => {
    if (!steppingBeneath) return;
    steppingBeneath = false;
    window.removeEventListener("popstate", onPopState);
    window.clearTimeout(fallbackTimer);
    window.setTimeout(navigate, 0);
  };
  const onPopState = () => finish();
  // After the module's own listener, which reads `steppingBeneath`.
  ensureHistoryListener();
  window.addEventListener("popstate", onPopState);
  const fallbackTimer = window.setTimeout(finish, 1000);
  window.history.back();
}

/**
 * Adds a same-URL history layer while a transient surface is open. Browser or
 * Android Back therefore dismisses the topmost drawer, dialog, menu, listbox,
 * or popover before normal route history is allowed to continue.
 */
export function useBackDismiss({
  enabled = true,
  open,
  onDismiss,
}: UseBackDismissOptions) {
  const reactId = useId();
  const sequenceRef = useRef(0);
  const entryIdRef = useRef<string | null>(null);
  const deferredUnmountFrameRef = useRef<number | null>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useLayoutEffect(() => {
    if (typeof window === "undefined") return undefined;

    if (deferredUnmountFrameRef.current !== null) {
      window.cancelAnimationFrame(deferredUnmountFrameRef.current);
      deferredUnmountFrameRef.current = null;
    }

    if (!enabled || !open) {
      const entryId = entryIdRef.current;
      entryIdRef.current = null;
      if (entryId !== null) unregisterBackDismissLayer(entryId);
      return undefined;
    }

    if (entryIdRef.current === null) {
      const entryId = `${reactId}-${++sequenceRef.current}`;
      entryIdRef.current = entryId;
      registerBackDismissLayer(entryId, {
        dismiss: () => onDismissRef.current(),
      });
    }

    return () => {
      const entryId = entryIdRef.current;
      if (entryId === null) return;

      // Deferring unmount cleanup lets React Strict Mode immediately remount
      // the same open layer without adding a duplicate history entry.
      deferredUnmountFrameRef.current = window.requestAnimationFrame(() => {
        deferredUnmountFrameRef.current = null;
        if (entryIdRef.current !== entryId) return;
        entryIdRef.current = null;
        unregisterBackDismissLayer(entryId);
      });
    };
  }, [enabled, open, reactId]);

  return useCallback((afterDismiss: () => void) => {
    if (typeof window === "undefined") {
      onDismissRef.current();
      afterDismiss();
      return;
    }

    const entryId = entryIdRef.current;
    if (entryId === null) {
      onDismissRef.current();
      afterDismiss();
      return;
    }

    if (deferredUnmountFrameRef.current !== null) {
      window.cancelAnimationFrame(deferredUnmountFrameRef.current);
      deferredUnmountFrameRef.current = null;
    }

    entryIdRef.current = null;
    activeLayers.delete(entryId);
    onDismissRef.current();

    if (getOverlayHistoryEntryId(window.history.state) !== entryId) {
      afterDismiss();
      return;
    }

    let completed = false;
    let fallbackTimer = 0;
    const finish = () => {
      if (completed) return;
      completed = true;
      window.removeEventListener("popstate", onPopState);
      window.clearTimeout(fallbackTimer);
      window.setTimeout(afterDismiss, 0);
    };
    // Back can land on another layer's entry that is no longer open (a layer
    // that closed while this one was above it). The history listener steps
    // over that entry with one more Back, and that Back would cancel a route
    // change `afterDismiss` had started meanwhile (seen in Firefox: the
    // drawer closed and Settings never opened). So wait for that step too.
    const onPopState = (event: PopStateEvent) => {
      const entryId = getOverlayHistoryEntryId(event.state);
      if (entryId !== null && !activeLayers.has(entryId)) return;
      finish();
    };

    window.addEventListener("popstate", onPopState);
    window.history.back();
    fallbackTimer = window.setTimeout(finish, 1000);
  }, []);
}
