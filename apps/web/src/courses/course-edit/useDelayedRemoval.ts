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
   * Sends the waiting removal now (part change, leaving, a new upload), or
   * waits for one already being sent. False when that removal failed (the
   * item is back on the page); true otherwise.
   */
  flush(): Promise<boolean>;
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
  // The removal being sent right now, if any: true once it is done.
  const sendingRef = useRef<Promise<boolean> | null>(null);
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

  const flush = useCallback(async (): Promise<boolean> => {
    const item = take();
    if (!item) return (await sendingRef.current) ?? true;
    const sending = (async () => {
      try {
        await item.send();
        return true;
      } catch {
        item.restore();
        return false;
      }
    })();
    sendingRef.current = sending;
    try {
      return await sending;
    } finally {
      if (sendingRef.current === sending) sendingRef.current = null;
    }
  }, [take]);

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

  return { remove, pending, undo, flush, isPending };
}
