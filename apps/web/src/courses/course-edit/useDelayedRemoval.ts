import { useCallback, useEffect, useRef, useState } from "react";

/** How long the Undo message waits before a removal is sent (spec §8.2). */
export const UNDO_WAIT_MS = 8000;

/** A removal that waits for its Undo message to end. */
export interface DelayedRemovalItem {
  /** What is removed: "banner", "trailer", "include:<id>". */
  key: string;
  /** Its name in the message: "Banner", "“Lifetime updates”". */
  label: string;
  /**
   * Sends the removal. When it fails, `restore` puts the item back; `send`
   * shows why itself.
   */
  send(): Promise<void>;
  /** Puts the item back on the page (Undo, or a failed send). */
  restore(): void;
  /**
   * After Undo only (a person's click, never a timed send): moves focus to
   * the item put back. Runs once the page has drawn it.
   */
  focusAfterUndo?(): void;
}

export interface DelayedRemoval {
  /** Hides nothing itself: the caller has already taken the item away. */
  remove(item: DelayedRemovalItem): void;
  pending: { key: string; label: string } | null;
  /** Undoes `key`'s removal; a key no longer waiting is ignored. */
  undo(key: string): void;
  /**
   * Sends the waiting removal now (part change, leaving, a new upload), and
   * waits for every removal still being sent. False when any of them failed
   * (that item is back on the page); true otherwise.
   */
  flush(): Promise<boolean>;
  /**
   * Sends the waiting removal now only if it is `key`, and waits for that
   * send alone. Another item's Undo stays. True when `key` was not waiting.
   */
  sendNow(key: string): Promise<boolean>;
  /**
   * Waits for the removals still being sent whose key starts with
   * `keyPrefix` (all of them without one), without sending the one that
   * waits in its Undo message. False when any of them failed.
   */
  settle(keyPrefix?: string): Promise<boolean>;
  /** True while `key` waits in its Undo message, not yet sent. */
  isPending(key: string): boolean;
}

/**
 * Removals on the Edit Course page wait 8 seconds behind an "Undo" message.
 * One waits at a time: a second removal sends the first. Undo sends nothing.
 * The removal is sent when the message ends, on `flush()`, and when the page
 * goes away inside the app (unmount). A reload or a closed tab sends
 * nothing, so the item is still there afterwards (spec §13, call 17).
 */
export function useDelayedRemoval(): DelayedRemoval {
  const [pending, setPending] = useState<{
    key: string;
    label: string;
  } | null>(null);
  const itemRef = useRef<DelayedRemovalItem | null>(null);
  // Every removal being sent right now, with its key: each is true once it
  // is done.
  const sendingRef = useRef<Map<Promise<boolean>, string>>(new Map());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Takes the waiting removal off the message, without sending it.
  const take = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    const item = itemRef.current;
    itemRef.current = null;
    if (item) setPending(null);
    return item;
  }, []);

  // Sends one removal and keeps it in the list of sends until it is done.
  const send = useCallback((item: DelayedRemovalItem) => {
    const sending = (async () => {
      try {
        await item.send();
        return true;
      } catch {
        item.restore();
        return false;
      }
    })();
    sendingRef.current.set(sending, item.key);
    void sending.then(() => sendingRef.current.delete(sending));
    return sending;
  }, []);

  const flush = useCallback(async (): Promise<boolean> => {
    const item = take();
    if (item) send(item);
    const results = await Promise.all([...sendingRef.current.keys()]);
    return results.every(Boolean);
  }, [take, send]);

  const sendNow = useCallback(
    async (key: string): Promise<boolean> => {
      if (itemRef.current?.key !== key) return true;
      const item = take();
      return item ? await send(item) : true;
    },
    [take, send],
  );

  const remove = useCallback(
    (item: DelayedRemovalItem) => {
      void flush();
      itemRef.current = item;
      setPending({ key: item.key, label: item.label });
      timerRef.current = setTimeout(() => void flush(), UNDO_WAIT_MS);
    },
    [flush],
  );

  const undo = useCallback(
    (key: string) => {
      // An older message, still fading out, must not undo a newer removal.
      if (itemRef.current?.key !== key) return;
      const item = take();
      if (!item) return;
      item.restore();
      const focus = item.focusAfterUndo;
      if (focus) requestAnimationFrame(() => focus());
    },
    [take],
  );

  const settle = useCallback(async (keyPrefix?: string) => {
    const results = await Promise.all(
      [...sendingRef.current]
        .filter(([, key]) => !keyPrefix || key.startsWith(keyPrefix))
        .map(([sending]) => sending),
    );
    return results.every(Boolean);
  }, []);

  const isPending = useCallback(
    (key: string) => itemRef.current?.key === key,
    [],
  );

  // Leaving the course editor inside the app sends it at once.
  useEffect(
    () => () => {
      void flush();
    },
    [flush],
  );

  return { remove, pending, undo, flush, sendNow, settle, isPending };
}
