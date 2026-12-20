import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  extendTrail,
  forgetKept,
  keepRecord,
  NO_LESSON,
  sameValue,
  slotOf,
  tabId,
  useEditorDrafts,
} from "../drafts";
import { earlierKey } from "../drafts/types";
import {
  createPendingValues,
  usePageSaveInternals,
  type PendingValues,
} from "./PageSaveProvider";

export interface PendingValueOptions<T> {
  /** Words for the owner: "Question 3". */
  label: string;
  /** What the server has; `undefined` while it is not loaded. */
  server: T | undefined;
  /** The lesson the value belongs to, when not the page's own. */
  lessonId?: string;
}

export interface PendingValue<T> {
  /** The unsaved value, else the server's. */
  value: T | undefined;
  /**
   * Setting the server's value again, or `undefined`, forgets the unsaved
   * one: the slot shows the server's value and its kept record goes.
   */
  set(next: T | undefined): void;
  /**
   * The unsaved value now, read from the page's store (not this render):
   * for a save running across awaits. `undefined` when nothing is unsaved.
   */
  peek(): T | undefined;
}

/**
 * Puts a value in a slot of the page and on this computer, from what the
 * slot's editors last rendered with: the same whichever of them is still
 * mounted. `typed`: the owner's own change, not one the notice put back.
 */
function writePending(
  values: PendingValues,
  slot: string,
  next: unknown,
  typed: boolean,
): void {
  const facts = values.facts(slot);
  if (next === undefined) {
    // Forgetting is not a value: no kept record of `undefined` is left to
    // come back as a restore notice or a "was deleted" line.
    values.set(slot, undefined);
    const forgetKey = facts?.drafts?.keyOf(facts.lessonId, facts.path);
    if (facts?.drafts && forgetKey) {
      forgetKept(forgetKey);
      // The copy set aside when this was typed over goes with it.
      forgetKept(
        earlierKey(
          facts.drafts.userId,
          facts.drafts.courseId,
          facts.lessonId,
          facts.path,
        ),
      );
      facts.drafts.bases.delete(slot);
    }
    return;
  }
  if (!facts) return;
  const { server, label, drafts, path, lessonId } = facts;
  const pending = values.get(slot);
  const key = drafts?.keyOf(lessonId, path);
  if (sameValue(next, server)) {
    if (!pending) return;
    values.set(slot, undefined);
    if (drafts && key) {
      forgetKept(key);
      // Saved: a copy set aside when this was typed over has had its say.
      forgetKept(earlierKey(drafts.userId, drafts.courseId, lessonId, path));
      drafts.bases.delete(slot);
    }
    return;
  }
  if (pending && sameValue(pending.value, next)) return;
  const trail = pending ? extendTrail(pending.trail, pending.value) : [];
  values.set(slot, { value: next, trail });
  if (!drafts || !key || server === undefined) return;
  // Typing in a restored box is a yes to keeping it.
  if (typed && drafts.answer === "open" && drafts.restored.has(slot))
    drafts.keep();
  if (!drafts.bases.has(slot)) drafts.bases.set(slot, server);
  keepRecord({
    key,
    userId: drafts.userId,
    courseId: drafts.courseId,
    lessonId,
    path,
    tabId,
    label,
    value: next,
    base: drafts.bases.get(slot),
    trail,
    updatedAt: Date.now(),
  });
}

/**
 * One unsaved value per path, the same for every editor of it on the page
 * (two quiz editors of one quiz), kept on this computer until it matches
 * the server's again (see `editing/drafts`). A kept one comes back when
 * the page opens again. Outside a `PageSaveProvider` the value is this
 * component's own.
 */
export function usePendingValue<T>(
  path: string,
  { label, server, lessonId }: PendingValueOptions<T>,
): PendingValue<T> {
  const internals = usePageSaveInternals();
  const [ownValues] = useState(createPendingValues);
  const values = internals?.pendingValues ?? ownValues;
  const drafts = useEditorDrafts();
  const slotLesson = lessonId ?? drafts?.lessonId ?? NO_LESSON;
  const slot = slotOf(slotLesson, path);

  const subscribe = useCallback(
    (listener: () => void) => values.subscribe(slot, listener),
    [slot, values],
  );
  const read = () => values.get(slot);
  const entry = useSyncExternalStore(subscribe, read, read);
  const value = entry ? (entry.value as T | undefined) : server;

  // Every render: what the slot's writes read (the latest editor's).
  useLayoutEffect(() => {
    values.setFacts(slot, {
      path,
      lessonId: slotLesson,
      label,
      server,
      drafts,
    });
  });

  // The server caught up (a save, a reload): nothing is unsaved here now.
  useEffect(() => {
    if (server === undefined) return;
    const pending = values.get(slot);
    if (pending && sameValue(pending.value, server))
      writePending(values, slot, server, false);
  }, [server, slot, values]);

  // Once the server's value is known: what was kept for this path.
  const ready = drafts?.ready ?? false;
  const resolve = drafts?.resolve;
  const placed = `${drafts?.courseId ?? ""}|${slot}`;
  const resolvedFor = useRef<string | null>(null);
  const loaded = server !== undefined;
  useEffect(() => {
    if (!ready || !resolve || !loaded) return;
    if (resolvedFor.current === placed) return;
    resolvedFor.current = placed;
    // Typed in before the kept work was read: it is not put over the typing
    // (it stays kept, for the next time). Another editor of this path that
    // took it already finds nothing left.
    const typedOver = Boolean(values.get(slot));
    const current = values.facts(slot)?.server;
    const record = resolve(slot, current, current, typedOver);
    if (record && !typedOver)
      values.set(slot, { value: record.value, trail: record.trail ?? [] });
  }, [loaded, placed, ready, resolve, slot, values]);

  // Known to the restore notice once per slot, while any editor of it is
  // mounted, so Discard and "Use mine" reach the slot itself.
  const register = drafts?.register;
  useEffect(() => {
    if (!register) return undefined;
    return values.hold(slot, () =>
      register(slot, {
        label: values.facts(slot)?.label ?? "",
        server: () => values.facts(slot)?.server,
        stamp: () => values.facts(slot)?.server,
        apply: (next) => writePending(values, slot, next, false),
      }),
    );
  }, [register, slot, values]);

  const set = useCallback(
    (next: T | undefined) => writePending(values, slot, next, true),
    [slot, values],
  );
  const peek = useCallback(
    () => values.get(slot)?.value as T | undefined,
    [slot, values],
  );
  return { value, set, peek };
}

export interface PendingValueMapItem<T> {
  id: string;
  path: string;
  label: string;
  server: T;
}

export interface PendingValueMap<T> {
  /** Pending value when modified, otherwise the item's server value. */
  get(id: string): T | undefined;
  /** Ids whose current pending value differs from `server`. */
  dirtyIds: readonly string[];
  dirtyPaths: readonly string[];
  set(path: string, next: T | undefined): void;
  clear(path: string): void;
  move(fromPath: string, toPath: string, toLabel: string, toServer: T): void;
  /**
   * The value at `path` now, from the page's store: the unsaved one, else
   * the server's. Unlike `get`, it sees ids moved since this render.
   */
  read(path: string): T | undefined;
  /** Whether `path` holds an unsaved value now. */
  isUnsaved(path: string): boolean;
  /**
   * Forgets the unsaved value at `path` and its kept record, even while
   * the map is switched off (a quiz waiting to be deleted).
   */
  forget(path: string): void;
  /**
   * Matches `path`'s kept record to the server's value again, for a record
   * moved to it after the map first looked (a question copied under a new id).
   */
  resolveAgain(path: string): void;
}

/**
 * Shares a keyed set of items (e.g. a quiz's questions) through `pendingValues`
 * so multiple views of the same quiz stay in sync without opening each item.
 */
export function usePendingValueMap<T>(
  items: readonly PendingValueMapItem<T>[],
  { lessonId, enabled = true }: { lessonId?: string; enabled?: boolean } = {},
): PendingValueMap<T> {
  const internals = usePageSaveInternals();
  const [ownValues] = useState(createPendingValues);
  const values = internals?.pendingValues ?? ownValues;
  const drafts = useEditorDrafts();
  const slotLesson = lessonId ?? drafts?.lessonId ?? NO_LESSON;
  const [version, bump] = useState(0);

  const itemsRef = useRef(items);
  itemsRef.current = items;

  useLayoutEffect(() => {
    if (!enabled) return;
    for (const item of items) {
      const slot = slotOf(slotLesson, item.path);
      values.setFacts(slot, {
        path: item.path,
        lessonId: slotLesson,
        label: item.label,
        server: item.server,
        drafts,
      });
    }
  });

  const slotKeyList = enabled
    ? items.map((item) => `${item.path}|${item.label}`).join("\n")
    : "";

  useLayoutEffect(() => {
    if (!enabled || itemsRef.current.length === 0) return undefined;
    const unsubs = itemsRef.current.map((item) =>
      values.subscribe(slotOf(slotLesson, item.path), () =>
        bump((current) => current + 1),
      ),
    );
    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [enabled, slotKeyList, slotLesson, values]);

  useEffect(() => {
    if (!enabled) return;
    for (const item of items) {
      const slot = slotOf(slotLesson, item.path);
      const pending = values.get(slot);
      if (pending && sameValue(pending.value, item.server)) {
        writePending(values, slot, item.server, false);
      }
    }
  }, [enabled, items, slotLesson, values]);

  const ready = drafts?.ready ?? false;
  const resolve = drafts?.resolve;
  const resolvedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!enabled || !ready || !resolve) return;
    for (const item of itemsRef.current) {
      const slot = slotOf(slotLesson, item.path);
      const placed = `${drafts?.courseId ?? ""}|${slot}`;
      if (resolvedRef.current.has(placed)) continue;
      resolvedRef.current.add(placed);
      // Typed in before the kept work was read: not put over (see
      // `usePendingValue`).
      const typedOver = Boolean(values.get(slot));
      const record = resolve(slot, item.server, item.server, typedOver);
      if (record && !typedOver) {
        values.set(slot, { value: record.value, trail: record.trail ?? [] });
      }
    }
  }, [
    drafts?.courseId,
    enabled,
    ready,
    resolve,
    slotKeyList,
    slotLesson,
    values,
  ]);

  const register = drafts?.register;
  useEffect(() => {
    if (!enabled || !register || itemsRef.current.length === 0)
      return undefined;
    const releases = itemsRef.current.map((item) => {
      const slot = slotOf(slotLesson, item.path);
      return values.hold(slot, () =>
        register(slot, {
          label: values.facts(slot)?.label ?? item.label,
          server: () => values.facts(slot)?.server,
          stamp: () => values.facts(slot)?.server,
          apply: (next) => writePending(values, slot, next, false),
        }),
      );
    });
    return () => {
      for (const release of releases) release();
    };
  }, [enabled, register, slotKeyList, slotLesson, values]);

  const dirtyIds: string[] = [];
  const dirtyPaths: string[] = [];
  const byId = new Map<string, T>();
  if (enabled) {
    for (const item of items) {
      const slot = slotOf(slotLesson, item.path);
      const entry = values.get(slot);
      const val = entry ? (entry.value as T) : item.server;
      byId.set(item.id, val);
      if (entry && !sameValue(entry.value, item.server)) {
        dirtyIds.push(item.id);
        dirtyPaths.push(item.path);
      }
    }
  }

  const set = useCallback(
    (path: string, next: T | undefined) => {
      if (!enabled) return;
      const slot = slotOf(slotLesson, path);
      writePending(values, slot, next, true);
    },
    [enabled, slotLesson, values],
  );

  const clear = useCallback(
    (path: string) => {
      const slot = slotOf(slotLesson, path);
      const facts = values.facts(slot);
      if (facts) {
        writePending(values, slot, facts.server, false);
        return;
      }
      values.set(slot, undefined);
    },
    [slotLesson, values],
  );

  const move = useCallback(
    (fromPath: string, toPath: string, toLabel: string, toServer: T) => {
      const fromSlot = slotOf(slotLesson, fromPath);
      const toSlot = slotOf(slotLesson, toPath);
      const entry = values.get(fromSlot);
      if (!entry) return;
      const fromFacts = values.facts(fromSlot);
      if (fromFacts) {
        writePending(values, fromSlot, fromFacts.server, false);
      } else {
        values.set(fromSlot, undefined);
      }
      values.setFacts(toSlot, {
        path: toPath,
        lessonId: slotLesson,
        label: toLabel,
        server: toServer,
        drafts,
      });
      writePending(values, toSlot, entry.value, false);
    },
    [drafts, slotLesson, values],
  );

  const read = useCallback(
    (path: string) => {
      const slot = slotOf(slotLesson, path);
      const entry = values.get(slot);
      return entry
        ? (entry.value as T)
        : (values.facts(slot)?.server as T | undefined);
    },
    [slotLesson, values],
  );

  const isUnsaved = useCallback(
    (path: string) => {
      const slot = slotOf(slotLesson, path);
      const entry = values.get(slot);
      return Boolean(
        entry && !sameValue(entry.value, values.facts(slot)?.server),
      );
    },
    [slotLesson, values],
  );

  const forget = useCallback(
    (path: string) => {
      const slot = slotOf(slotLesson, path);
      values.set(slot, undefined);
      const key = drafts?.keyOf(slotLesson, path);
      if (drafts && key) {
        forgetKept(key);
        forgetKept(
          earlierKey(drafts.userId, drafts.courseId, slotLesson, path),
        );
        drafts.bases.delete(slot);
      }
    },
    [drafts, slotLesson, values],
  );

  const resolveAgain = useCallback(
    (path: string) => {
      const item = itemsRef.current.find((entry) => entry.path === path);
      if (!enabled || !item || !drafts?.resolve) return;
      const slot = slotOf(slotLesson, path);
      const typedOver = Boolean(values.get(slot));
      const record = drafts.resolve(slot, item.server, item.server, typedOver);
      if (record && !typedOver)
        values.set(slot, { value: record.value, trail: record.trail ?? [] });
    },
    [drafts, enabled, slotLesson, values],
  );

  const get = useCallback(
    (id: string) => byId.get(id),
    // Rebuilt on every store change via `version` so subsequent edits to an
    // already-dirty item never read a stale `byId` map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enabled, items, slotKeyList, values, version],
  );

  return {
    get,
    dirtyIds,
    dirtyPaths,
    set,
    clear,
    move,
    read,
    isUnsaved,
    forget,
    resolveAgain,
  };
}
