import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router";
import { sameValue, useEditorDrafts } from "../drafts";
import { TEXT_BURST_MS, type HistoryThing } from "./pageHistory";
import { useTabHistoryInternals } from "./TabHistoryProvider";

export interface UseHistoryValueOptions<T> {
  path: string;
  label: string;
  part: string;
  /** The thing the value belongs to, scoped by id: `quiz:<quizId>`. */
  thing?: HistoryThing;
  value: T | undefined;
  apply: (next: T) => void;
  kind: "text" | "step";
  /** True once initial server/restored values are loaded; defaults to `value !== undefined`. */
  ready?: boolean;
  /** Temporarily stops recording while true. */
  disabled?: boolean;
  /**
   * What the server has for this value now. When it changes and the box
   * follows it (a refetch, a save the server tidied, Reload), the base moves
   * with no step: only the person's own edits become steps.
   */
  server?: T;
}

export interface HistoryValue<T> {
  /**
   * Moves the base to `next` (default: what is on screen now) with no
   * step: for a change the person did not make that `server` does not
   * show. Call it before the change renders.
   */
  rebase(next?: T): void;
}

/**
 * Records a value owner's own changes into the tab history (`text` merges into
 * 1 s bursts closed on blur or path switch; `step` pushes at once) and applies
 * undo/redo updates without re-recording them. Every mounted editor of one
 * path is an owner; an edit seen by two of them is one step.
 */
export function useHistoryValue<T>({
  path,
  label,
  part,
  thing,
  value,
  apply,
  kind,
  ready,
  disabled = false,
  server,
}: UseHistoryValueOptions<T>): HistoryValue<T> {
  const internals = useTabHistoryInternals();
  const location = useLocation();
  const route = `${location.pathname}${location.search}`;
  const answer = useEditorDrafts()?.answer;

  const latest = useRef({ apply, label, part, thing, kind, route, path });
  latest.current = { apply, label, part, thing, kind, route, path };
  const valueRef = useRef(value);
  valueRef.current = value;

  const trackedPathRef = useRef<string | null>(null);
  const initializedRef = useRef(false);
  const lastSeenRef = useRef<unknown>(undefined);
  /** An undo/redo put a value: the next change is that, not the person's. */
  const expectedRef = useRef<{ has: boolean; from: unknown; until: number }>({
    has: false,
    from: undefined,
    until: 0,
  });
  const lastServerRef = useRef<{ has: boolean; value: unknown }>({
    has: false,
    value: undefined,
  });
  /** The server moved: a change landing on it is not the person's. */
  const followServerRef = useRef<{ has: boolean; value: unknown }>({
    has: false,
    value: undefined,
  });
  const lastAnswerRef = useRef(answer);
  /** Until when a change is the restore notice's (put back, or Discard). */
  const externalUntilRef = useRef(0);

  /** A new path (another question opened): nothing is known about it yet. */
  const syncPath = useCallback(() => {
    const current = latest.current.path;
    if (trackedPathRef.current === current) return;
    trackedPathRef.current = current;
    initializedRef.current = false;
    lastSeenRef.current = undefined;
    expectedRef.current = { has: false, from: undefined, until: 0 };
    lastServerRef.current = { has: false, value: undefined };
    followServerRef.current = { has: false, value: undefined };
  }, []);

  const applyFromHistory = useCallback(
    (next: unknown) => {
      syncPath();
      if (sameValue(next, valueRef.current)) return;
      // A box that refuses the value never lands it: wait a moment only.
      expectedRef.current = {
        has: true,
        from: valueRef.current,
        until: Date.now() + TEXT_BURST_MS,
      };
      latest.current.apply(next as T);
    },
    [syncPath],
  );

  // The live `apply` of this editor while mounted (one of maybe several).
  useLayoutEffect(() => {
    if (!internals) return undefined;
    return internals.registerValueOwner(path, {
      route,
      apply: applyFromHistory,
    });
  }, [applyFromHistory, internals, path, route]);

  // Focus leaving the box closes any open typing burst for this path.
  useEffect(() => {
    if (!internals || kind !== "text" || typeof document === "undefined") {
      return undefined;
    }
    const onFocusOut = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const box = target.closest("[data-edit-path]");
      if (box?.getAttribute("data-edit-path") === path) {
        internals.closeTypingBurst(path);
      }
    };
    document.addEventListener("focusout", onFocusOut, true);
    return () => document.removeEventListener("focusout", onFocusOut, true);
  }, [internals, kind, path]);

  const isReady = ready ?? value !== undefined;

  // An undo/redo made while this editor was not on screen: applied once it
  // is ready (after its kept work came back), through its own setter, so
  // the editor keeps it on this computer as any change.
  useEffect(() => {
    if (!internals || disabled || !isReady) return;
    syncPath();
    const pending = internals.consumePendingApply(path);
    if (pending.found) applyFromHistory(pending.value);
  }, [applyFromHistory, disabled, internals, isReady, path, route, syncPath]);

  useEffect(() => {
    if (!internals || disabled || !isReady || value === undefined) return;
    syncPath();

    if (server !== undefined) {
      const seen = lastServerRef.current;
      if (!seen.has || !sameValue(seen.value, server)) {
        // Only a box that showed the old server value follows the new one:
        // with the person's text waiting, a move of the server is a save.
        if (seen.has && sameValue(lastSeenRef.current, seen.value))
          followServerRef.current = { has: true, value: server };
        lastServerRef.current = { has: true, value: server };
      }
    }
    if (lastAnswerRef.current !== answer) {
      lastAnswerRef.current = answer;
      if (answer === "open" || answer === "discarded")
        externalUntilRef.current = Date.now() + TEXT_BURST_MS;
    }

    if (expectedRef.current.has && Date.now() > expectedRef.current.until) {
      // Never landed (refused by the box): this change is the person's.
      expectedRef.current = { has: false, from: undefined, until: 0 };
    }
    if (expectedRef.current.has) {
      // Still the value from before the apply: it has not landed yet.
      if (sameValue(value, expectedRef.current.from)) return;
      // Landed (maybe tidied by the box): the base, not a step.
      expectedRef.current = { has: false, from: undefined, until: 0 };
      lastSeenRef.current = value;
      initializedRef.current = true;
      return;
    }

    if (!initializedRef.current) {
      initializedRef.current = true;
      lastSeenRef.current = value;
      return;
    }

    if (sameValue(value, lastSeenRef.current)) return;

    const follow = followServerRef.current;
    const followsServer = follow.has && sameValue(value, follow.value);
    const external = followsServer || Date.now() < externalUntilRef.current;
    followServerRef.current = { has: false, value: undefined };
    externalUntilRef.current = 0;

    const before = lastSeenRef.current;
    lastSeenRef.current = value;
    if (external) {
      internals.closeTypingBurst(path);
      return;
    }
    internals.recordValueChange({
      path,
      label: latest.current.label,
      part: latest.current.part,
      thing: latest.current.thing,
      isTyping: latest.current.kind === "text",
      before,
      after: value,
    });
  }, [answer, disabled, internals, isReady, path, server, syncPath, value]);

  const rebase = useCallback(
    (next?: T) => {
      syncPath();
      lastSeenRef.current = next === undefined ? valueRef.current : next;
      initializedRef.current = true;
      expectedRef.current = { has: false, from: undefined, until: 0 };
      internals?.closeTypingBurst(latest.current.path);
    },
    [internals, syncPath],
  );

  return { rebase };
}
