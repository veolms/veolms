import { useCallback, useLayoutEffect, useRef } from "react";

import { withKeepScroll } from "../shell/applicationScroll";

const OVERLAY_HISTORY_STATE_KEY = "__veolmsOverlayHistoryEntry";
/** In the state of an item's entry: its list is the entry right under it. */
export const ITEM_STEP_KEY = "veolmsItemStep";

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

/**
 * A step back that closing a layer asked for and that has not arrived yet:
 * `history.back()` answers later, and an entry pushed meanwhile would be the
 * one it takes away. Layers opened then are held and get theirs afterwards.
 */
let closingStepPending = false;
let stopWatchingClosingStep = () => {};
const heldEntryIds = new Set<string>();

/**
 * The router lets a stopped Back happen and takes it back by a step forward,
 * which arrives later. An entry pushed before that cancels it, and the page
 * that stayed on the screen has lost its address.
 */
let undoingStep = false;
/** The entry that step forward leads to: the page on the screen. */
let undoneIndex = -1;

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

export const getHistoryIndex = () => {
  const { idx } = (window.history.state ?? {}) as { idx?: unknown };
  return typeof idx === "number" ? idx : -1;
};

/**
 * For a step that may never arrive: an entry pushed meanwhile cancels it. Runs
 * `goOn` then. Still on the same entry it is only late, on a busy phone by
 * seconds: asked for again, one press went back twice, past the list.
 */
const ifStepIsLost = (goOn: () => void) => {
  const place = () =>
    `${getHistoryIndex()} ${getOverlayHistoryEntryId(window.history.state)}`;
  const from = place();
  let seconds = 0;
  const timer = window.setInterval(() => {
    if (++seconds < 10 && place() === from) return;
    window.clearInterval(timer);
    goOn();
  }, 1000);
  return () => window.clearInterval(timer);
};

/** The entry is an item opened from its list, so the list is the one before. */
export const onItemStep = () =>
  getItemStep(window.history.state)?.index === getHistoryIndex();

interface ItemStep {
  /** The item's position; a mark copied to another entry does not count. */
  index: number;
  /** The names in the address that belong to the item, not to the list. */
  own: readonly string[];
}
/** The item's step the tab stands on (or a layer over it), and its search. */
let itemStep: (ItemStep & { search: string }) | null = null;
/** This very step back went from an item to its list. */
let itemLeft = false;

export const getItemStep = (state: unknown): ItemStep | undefined =>
  (state as { usr?: Record<string, ItemStep | undefined> } | null)?.usr?.[
    ITEM_STEP_KEY
  ];

const noteItemStep = () => {
  const { state } = window.history;
  const step = getItemStep(state);
  itemStep =
    step &&
    (step.index === getHistoryIndex() ||
      getOverlayHistoryEntryId(state) !== null)
      ? { ...step, search: window.location.search }
      : null;
};

/** Written over an item's entry (the next item, a filter): it stays one. */
const keepItemStep = (state: unknown, samePage: boolean) => {
  const step = getItemStep(window.history.state);
  if (!step || !samePage) return state;
  const written = state as { usr?: object } | null;
  return { ...written, usr: { ...written?.usr, [ITEM_STEP_KEY]: step } };
};

/**
 * Back on the list from its item, in whatever way: the list has the filters
 * chosen beside the item, and stays where it is scrolled to.
 */
const returnToList = (left: NonNullable<typeof itemStep>) => {
  const search = new URLSearchParams(left.search);
  for (const name of left.own) search.delete(name);
  const { state } = window.history;
  window.history.replaceState(
    { ...state, usr: withKeepScroll(state?.usr) },
    "",
    `${window.location.pathname}${search.size ? `?${search}` : ""}`,
  );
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
  noteItemStep();
  // Reloaded with a layer open: its entry still has the newest address, and
  // the page's own entry, under it, the one from before.
  if (getOverlayHistoryEntryId(window.history.state) !== null) {
    const state = { ...window.history.state };
    delete state[OVERLAY_HISTORY_STATE_KEY];
    writtenAbove = {
      index: getHistoryIndex(),
      state,
      url: window.location.href,
    };
  }
  const { history, location } = window;
  // On `history` itself: the router and the pages write to it directly.
  const replaceState = history.replaceState.bind(history);
  const pushState = history.pushState.bind(history);
  const go = history.go.bind(history);
  history.go = (delta) => {
    // Called while a step arrives: the router's undoing, not a move of a page.
    if (!delta || window.event?.type !== "popstate") {
      go(delta);
      return;
    }
    if (!undoingStep) waitForUndoneStep(getHistoryIndex() + delta);
    // One more Back came before that step: the router counts from there, and
    // would step on, away from the page on the screen.
    const steps = undoneIndex - getHistoryIndex() || delta;
    // With one more Back still on its way `go` counts from where that leads,
    // and ends on this same entry. A step to the entry itself does not.
    const { navigation } = window;
    const entry =
      navigation?.entries()[(navigation.currentEntry?.index ?? -1) + steps];
    if (!entry) {
      go(steps);
      return;
    }
    const { committed, finished } = navigation.traverseTo(entry.key);
    // Cut off by the next step: nothing to do.
    committed?.catch(() => {});
    finished?.catch(() => {});
  };
  history.pushState = (...entry) => {
    pushState(...entry);
    noteItemStep();
  };
  const write: History["replaceState"] = (written: unknown, unused, url) => {
    // Some pages write `null` here (a lesson's quiz): the entry keeps its
    // position, which the steps back below are counted by.
    const idx = getHistoryIndex();
    const given = idx < 0 ? written : { idx, ...(written as object | null) };
    const entryId = getOverlayHistoryEntryId(history.state);
    const { pathname } = url == null ? location : new URL(url, location.href);
    const samePage = pathname === location.pathname;
    const state = keepItemStep(
      given,
      pathname.split("/")[1] === location.pathname.split("/")[1],
    );
    if (entryId === null || !samePage) {
      // Not for a page opened above it: Back from there still comes past.
      if (writtenAbove && getHistoryIndex() <= writtenAbove.index)
        writtenAbove = null;
      replaceState(state, unused, url);
      return;
    }
    const own = { ...(state as Record<string, unknown> | null) };
    delete own[OVERLAY_HISTORY_STATE_KEY];
    replaceState({ ...own, [OVERLAY_HISTORY_STATE_KEY]: entryId }, unused, url);
    writtenAbove = {
      index: getHistoryIndex(),
      state: own,
      url: location.href,
    };
  };
  history.replaceState = (...entry) => {
    write(...entry);
    noteItemStep();
  };

  window.addEventListener("popstate", () => {
    const index = getHistoryIndex();
    const left = itemStep;
    noteItemStep();
    itemLeft = left !== null && index === left.index - 1;
    if (left && itemLeft) {
      writtenAbove = null;
      returnToList(left);
      return;
    }
    if (!writtenAbove || index >= writtenAbove.index) return;
    const { state, url } = writtenAbove;
    writtenAbove = null;
    // On another layer's entry (a window under its menu) it is kept again,
    // for the next step. More than one step at a time comes down as well.
    if (index >= pageIndex && new URL(url).pathname === location.pathname)
      history.replaceState({ ...state, idx: index }, "", url);
  });
};

const pushLayerEntry = (entryId: string) => {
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

const addHeldEntries = () => {
  // An old entry still to be skipped means one more step back: wait for it.
  if (closingStepPending || undoingStep || staleEntryCleanupFrame !== null)
    return;
  for (const entryId of heldEntryIds)
    if (activeLayers.has(entryId)) pushLayerEntry(entryId);
  heldEntryIds.clear();
};

const endClosingStep = () => {
  closingStepPending = false;
  stopWatchingClosingStep();
  addHeldEntries();
};

const waitForUndoneStep = (index: number) => {
  undoingStep = true;
  undoneIndex = index;
  const onPopState = () => {
    if (getHistoryIndex() === index) finish();
  };
  const finish = () => {
    window.removeEventListener("popstate", onPopState);
    stopWatching();
    undoingStep = false;
    addHeldEntries();
    scheduleActiveLayerRestoration();
  };
  window.addEventListener("popstate", onPopState);
  const stopWatching = ifStepIsLost(finish);
};

const stepBackOverEntry = () => {
  // Asked for already, and only late: a second one would leave the page below.
  if (closingStepPending || steppingBeneath) return;
  closingStepPending = true;
  // Should no `popstate` come, the held layers still get their entries.
  stopWatchingClosingStep = ifStepIsLost(endClosingStep);
  window.history.back();
};

const scheduleStaleEntryCleanup = () => {
  if (staleEntryCleanupFrame !== null) return;

  staleEntryCleanupFrame = window.requestAnimationFrame(() => {
    staleEntryCleanupFrame = null;
    // The entry is only passed by: the step forward leaves it again.
    if (undoingStep) return;
    const entryId = getOverlayHistoryEntryId(window.history.state);
    currentHistoryEntryId = entryId;
    if (entryId !== null && !activeLayers.has(entryId)) stepBackOverEntry();
    else addHeldEntries();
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

const restoreActiveLayer = () => {
  if (undoingStep) return;
  const topmostLayer = getTopmostActiveLayer();
  if (!topmostLayer) return;

  const [entryId] = topmostLayer;
  const browserEntryId = getOverlayHistoryEntryId(window.history.state);
  currentHistoryEntryId = browserEntryId;
  if (browserEntryId === entryId || heldEntryIds.has(entryId)) return;

  pushLayerEntry(entryId);
};

/** Gives the topmost open layer its Back entry again, if it lost it. */
export const scheduleActiveLayerRestoration = () => {
  if (activeLayerRestorationFrame !== null) return;

  activeLayerRestorationFrame = window.requestAnimationFrame(() => {
    activeLayerRestorationFrame = null;
    restoreActiveLayer();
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
      if (topmostLayer.dismiss() === false) {
        // Back may have landed on a lower layer's entry, or on a closed
        // one's: the layer that stays takes its own again either way. At once:
        // a second quick Back would take the entry under it, the page's own.
        if (!itemLeft) restoreActiveLayer();
        return;
      }
      activeLayers.delete(topmostEntryId);
    }
  }

  // A lower layer may have closed while another popup was above it. Skip that
  // now-stale same-URL history entry so one Back press still dismisses exactly
  // one visible layer and never leaves an invisible stop in the history stack.
  if (nextEntryId !== null && !activeLayers.has(nextEntryId))
    scheduleStaleEntryCleanup();
  // Not for the sheet of an item just left: it is about to go, and its new
  // entry was one more stop, where a quick Back seemed to do nothing.
  else if (nextEntryId === null && activeLayers.size > 0 && !itemLeft)
    scheduleActiveLayerRestoration();
  // Last: a stale entry found above is one more step still to be taken.
  endClosingStep();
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

  if (closingStepPending || undoingStep) heldEntryIds.add(entryId);
  else pushLayerEntry(entryId);
};

const unregisterBackDismissLayer = (entryId: string) => {
  if (!activeLayers.delete(entryId)) return;
  heldEntryIds.delete(entryId);

  const browserEntryId = getOverlayHistoryEntryId(window.history.state);
  currentHistoryEntryId = browserEntryId;
  if (browserEntryId !== entryId) return;

  window.requestAnimationFrame(() => {
    if (
      getOverlayHistoryEntryId(window.history.state) === entryId &&
      !activeLayers.has(entryId)
    )
      stepBackOverEntry();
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
    stopWatching();
    window.setTimeout(navigate, 0);
  };
  const onPopState = () => finish();
  // After the module's own listener, which reads `steppingBeneath`.
  ensureHistoryListener();
  window.addEventListener("popstate", onPopState);
  const stopWatching = ifStepIsLost(finish);
  window.history.back();
}

/** The mark for the entry an item opened from its list is about to get. */
export const itemStepState = (own: readonly string[]) => ({
  [ITEM_STEP_KEY]: { index: getHistoryIndex() + 1, own } satisfies ItemStep,
});

/** What waits for the step back of a closing item; none under way: `null`. */
let afterClosing: ((waited: boolean) => void)[] | null = null;

/** The same list, while the item's sheet still slides away over its entry. */
let slidingAway: ((waited: boolean) => void)[] | null = null;

/**
 * The item's sheet starts to slide away; its step back comes after that. What
 * is pressed meanwhile waits for it, or the closing would take that as well.
 */
export function itemSlidesAway(): void {
  if (afterClosing) return;
  const waiting: ((waited: boolean) => void)[] = [];
  afterClosing = slidingAway = waiting;
  // A closing that never comes must not hold back the next press for good.
  window.setTimeout(() => {
    if (slidingAway === waiting) itemSlidAway();
  }, 2000);
}

/** It has slid away, and the page has closed the item in its own way. */
export function itemSlidAway(): void {
  const waiting = slidingAway;
  if (!waiting) return;
  afterClosing = slidingAway = null;
  for (const then of waiting) then(true);
}

/** Closing: whatever the page still shows, the item is as good as gone. */
export const isItemClosing = () => afterClosing !== null;

/** Runs at once, or when the item that is closing has gone. */
export function afterItemClosed(then: (waited: boolean) => void): void {
  if (afterClosing) afterClosing.push(then);
  else then(false);
}

const stepBack = (then: () => void) => {
  const finish = () => {
    window.removeEventListener("popstate", finish);
    stopWatching();
    // The router starts its own move inside this event.
    window.setTimeout(then, 0);
  };
  window.addEventListener("popstate", finish);
  const stopWatching = ifStepIsLost(finish);
  window.history.back();
};

/**
 * Closes an item. One opened from its list goes back to the list's own
 * entry; replaced instead, the list stood in the history twice, and Back
 * from it seemed to do nothing. An item opened by a link has no list under
 * it: `showList` puts the list in its place.
 */
export function closeItemStep(showList: () => void): void {
  // Asked about already: the question comes when the item has its entry again.
  if (undoingStep || (afterClosing && !slidingAway)) return;
  const waiting = slidingAway ?? [];
  slidingAway = null;
  afterClosing = waiting;
  const finish = () => {
    afterClosing = null;
    for (const then of waiting) then(true);
  };
  // A layer over the item (its own frame, a question) goes first. One that
  // is closing takes its entry away itself: one step between the two of them.
  const close = (tries: number) => {
    const { state } = window.history;
    const entryId = getOverlayHistoryEntryId(state);
    if (entryId !== null) {
      if (tries === 0) finish();
      else if (activeLayers.has(entryId) && !steppingBeneath)
        beneathBackEntry(() => close(tries - 1));
      else {
        stepBackOverEntry();
        window.setTimeout(
          () => close(closingStepPending ? tries : tries - 1),
          50,
        );
      }
      return;
    }
    if (getItemStep(state)?.index === getHistoryIndex()) {
      stepBack(finish);
      return;
    }
    showList();
    finish();
  };
  close(5);
}

export type BackLayer = ReturnType<typeof createBackLayer>;

// Differs from one load of the page to the next: an entry left in the history
// by an earlier load must never pass for a layer of this one.
const loadId = Math.random().toString(36).slice(2, 8);
let layerCount = 0;

/**
 * One transient surface's place on the Back stack, without React: `open` adds
 * a same-URL history entry, and Browser or Android Back then calls `onDismiss`
 * for the topmost one before normal route history is allowed to continue.
 */
export function createBackLayer(onDismiss: () => unknown) {
  let entryId: string | null = null;
  return {
    open() {
      if (entryId !== null || typeof window === "undefined") return;
      entryId = `${loadId}-${++layerCount}`;
      registerBackDismissLayer(entryId, { dismiss: () => onDismiss() });
    },
    close() {
      const id = entryId;
      entryId = null;
      if (id !== null) unregisterBackDismissLayer(id);
    },
    /** Open, and no other layer over it. */
    isTop() {
      return entryId !== null && getTopmostActiveLayer()?.[0] === entryId;
    },
    /** Dismisses, and runs `afterDismiss` once the step back has ended. */
    dismissThen(afterDismiss: () => void) {
      const leaving = entryId;
      if (typeof window === "undefined" || leaving === null) {
        onDismiss();
        afterDismiss();
        return;
      }

      entryId = null;
      activeLayers.delete(leaving);
      // Held, it has no entry to step over: only the step under way has to
      // end before `afterDismiss` may navigate.
      const held =
        heldEntryIds.delete(leaving) && (closingStepPending || undoingStep);
      onDismiss();

      if (!held && getOverlayHistoryEntryId(window.history.state) !== leaving) {
        afterDismiss();
        return;
      }

      let completed = false;
      let stopWatching = () => {};
      const finish = () => {
        if (completed) return;
        completed = true;
        window.removeEventListener("popstate", onPopState);
        stopWatching();
        window.setTimeout(afterDismiss, 0);
      };
      // Back can land on another layer's entry that is no longer open (a layer
      // that closed while this one was above it). The history listener steps
      // over that entry with one more Back, and that Back would cancel a route
      // change `afterDismiss` had started meanwhile (seen in Firefox: the
      // drawer closed and Settings never opened). So wait for that step too.
      const onPopState = (event: PopStateEvent) => {
        const landed = getOverlayHistoryEntryId(event.state);
        if (landed !== null && !activeLayers.has(landed)) return;
        finish();
      };

      window.addEventListener("popstate", onPopState);
      if (!held) window.history.back();
      stopWatching = ifStepIsLost(finish);
    },
  };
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
  const layerRef = useRef<BackLayer | null>(null);
  const deferredUnmountFrameRef = useRef<number | null>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const layer = useCallback(
    () => (layerRef.current ??= createBackLayer(() => onDismissRef.current())),
    [],
  );

  useLayoutEffect(() => {
    if (typeof window === "undefined") return undefined;

    if (deferredUnmountFrameRef.current !== null) {
      window.cancelAnimationFrame(deferredUnmountFrameRef.current);
      deferredUnmountFrameRef.current = null;
    }

    if (!enabled || !open) {
      layer().close();
      return undefined;
    }

    layer().open();

    return () => {
      // Deferring unmount cleanup lets React Strict Mode immediately remount
      // the same open layer without adding a duplicate history entry.
      deferredUnmountFrameRef.current = window.requestAnimationFrame(() => {
        deferredUnmountFrameRef.current = null;
        layer().close();
      });
    };
  }, [enabled, open, layer]);

  return useCallback(
    (afterDismiss: () => void) => {
      if (deferredUnmountFrameRef.current !== null) {
        window.cancelAnimationFrame(deferredUnmountFrameRef.current);
        deferredUnmountFrameRef.current = null;
      }
      layer().dismissThen(afterDismiss);
    },
    [layer],
  );
}
