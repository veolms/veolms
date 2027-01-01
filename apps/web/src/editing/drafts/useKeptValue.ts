import { useCallback, useEffect, useRef } from "react";
import { remove, stage } from "./draftWriter";
import { slotOf, useEditorDrafts } from "./EditorDraftsProvider";
import { extendTrail, sameTrimmed, sameValue } from "./restoreDecision";
import { tabId } from "./tabLock";
import { earlierKey, NO_LESSON } from "./types";

export interface KeptValueOptions<T> {
  /** Which value on the page: `lesson.description`, `quiz:<id>.rules`... */
  path: string;
  /** Words for the owner: "Description", "Question 3". */
  label: string;
  /** What is on screen now. */
  value: T;
  /** What the server has; `undefined` while it is not loaded. */
  server: T | undefined;
  /**
   * What tells the server's copy apart when someone saves it (a version
   * time). Defaults to the server's value itself.
   */
  stamp?: unknown;
  /** Puts a value on screen (a kept one, or the server's on Discard). */
  apply: (value: T) => void;
  /**
   * Whether the value differs from the server's, when the owner knows
   * better or more cheaply than comparing (the notes document).
   */
  dirty?: boolean;
  /**
   * The editor holds typing that `value` does not show yet (the notes read
   * the editor a moment after it changes): a kept value is not put over it.
   */
  edited?: boolean;
  /**
   * The value's outer blanks are its own (code: an added indent is typing):
   * compared exactly when the kept text arrives. Without it, an editor that
   * words its text in its own way is told from typing with outer blanks
   * ignored.
   */
  exact?: boolean;
  /**
   * The earlier values `next` went through before the kept work was read (an
   * early record's `trail`): a record first staged for it starts with them,
   * so a save sent from one of them is still read as this typing's own.
   */
  earlyTrail?: (next: T) => readonly unknown[] | undefined;
  /** The lesson the value belongs to, when not the page's own. */
  lessonId?: string | null;
  enabled?: boolean;
}

export interface KeptValue<T> {
  /**
   * Put back from a kept record while the restore notice is still open:
   * an editor that saves by itself waits until Keep (or more typing).
   */
  held: boolean;
  /**
   * After a save the server confirmed: forgets the kept value if it is
   * still what was sent; otherwise keeps it, starting from what was sent.
   * Does nothing once the editor has gone or moved to another value: what
   * is kept under that key then belongs to a newer editor.
   */
  confirmSaved: (sent: T, newStamp?: unknown) => void;
  /**
   * Keeps this value at once (or forgets the record when it is the
   * server's), without waiting for a render: for an editor that is going
   * away. Its trail of earlier values carries on.
   */
  keepNow: (value: T) => void;
}

/**
 * Keeps one editor value on this computer from the first change until the
 * server confirms its save, and puts a kept one back when the page opens
 * again (see `EditorDraftsProvider`). Does nothing outside a provider.
 */
export function useKeptValue<T>({
  path,
  label,
  value,
  server,
  stamp,
  apply,
  dirty,
  edited,
  exact,
  lessonId,
  earlyTrail,
  enabled = true,
}: KeptValueOptions<T>): KeptValue<T> {
  const drafts = useEditorDrafts();
  const slotLesson = lessonId ?? drafts?.lessonId ?? NO_LESSON;
  const slot = slotOf(slotLesson, path);
  // The Edit course page stays mounted when its course changes (a new
  // course gets its id): the slot is then a new one.
  const placed = `${drafts?.courseId ?? ""}|${slot}`;
  const active = Boolean(drafts) && enabled;

  const loaded = server !== undefined;
  const keyOf = drafts?.keyOf;
  const bases = drafts?.bases;
  const userId = drafts?.userId;
  const courseId = drafts?.courseId;
  const now = {
    value,
    server,
    stamp,
    apply,
    label,
    dirty,
    edited,
    exact,
    earlyTrail,
    active,
    loaded,
    placed,
    path,
    slot,
    slotLesson,
    keyOf,
    bases,
    userId,
    courseId,
    keep: drafts?.keep,
    answer: drafts?.answer,
  };
  /** The newest render's values, for what runs outside a render. */
  const latest = useRef(now);
  latest.current = now;
  /** What the editor showed when this slot first rendered: typing is a change from it. */
  const firstShown = useRef<{ placed: string; value: unknown } | null>(null);
  if (active && firstShown.current?.placed !== placed) {
    firstShown.current = { placed, value };
  }
  /** The value last written (as JSON), so an unchanged render writes nothing. */
  const written = useRef<unknown>(undefined);
  const hasRecord = useRef(false);
  /** Earlier values of the kept record since its base (see `KeptRecord.trail`). */
  const trail = useRef<unknown[]>([]);
  /** The value a restore put on screen; typing past it answers Keep. */
  const restoredValue = useRef<unknown>(undefined);
  const resolvedSlot = useRef<string | null>(null);
  /**
   * What the editor showed when a restore put the kept value over it: until
   * it shows something else, that render is from before the restore, and
   * staging from it would forget the restored record (see the effect below).
   */
  const beforeRestore = useRef<{ value: unknown } | null>(null);
  /**
   * The slot this editor is on, or null once it is gone: a save that
   * finishes later must not touch what a newer editor keeps under the same
   * key (see `confirmSaved`).
   */
  const placedNow = useRef<string | null>(placed);
  useEffect(() => {
    placedNow.current = placed;
    return () => {
      placedNow.current = null;
    };
  }, [placed]);

  // Known to the page, so Discard and "Use mine" can reach this editor.
  const register = drafts?.register;
  useEffect(() => {
    if (!active || !register) return undefined;
    return register(slot, {
      label,
      server: () => latest.current.server,
      stamp: () => latest.current.stamp ?? latest.current.server,
      apply: (next) => latest.current.apply(next as T),
    });
  }, [active, label, register, slot]);

  // Once the server's value is known: what was kept for this slot.
  const ready = drafts?.ready ?? false;
  const resolveSlot = drafts?.resolve;
  const slotBases = drafts?.bases;
  useEffect(() => {
    if (!active || !ready || !loaded || !resolveSlot) return;
    if (resolvedSlot.current === placed) return;
    // A new slot (another question opened, an id the server replaced):
    // nothing is known about it yet.
    resolvedSlot.current = placed;
    hasRecord.current = false;
    written.current = undefined;
    restoredValue.current = undefined;
    beforeRestore.current = null;
    trail.current = [];
    slotBases?.delete(slot);
    const {
      server: current,
      stamp: currentStamp,
      value: onScreen,
      dirty: isDirty,
      edited: isEdited,
      exact: isExact,
    } = latest.current;
    // Typing made before the kept text arrived is not written over by it.
    // Typing is what the editor shows beyond the server's value and beyond
    // what it showed when it opened: one that opens late, or words its value
    // in its own way, has not been typed in. (Compared with outer blanks
    // ignored unless `exact`; an editor that can tell says so with `dirty`.)
    const first = firstShown.current?.value;
    const same = isExact ? sameValue : sameTrimmed;
    const typedOver =
      isEdited === true ||
      (isDirty ?? (!same(onScreen, current) && !same(onScreen, first)));
    const record = resolveSlot(
      slot,
      current,
      currentStamp ?? current,
      typedOver,
    );
    if (!record) return;
    hasRecord.current = true;
    written.current = record.value;
    trail.current = record.trail ?? [];
    restoredValue.current = record.value;
    beforeRestore.current = { value: onScreen };
    latest.current.apply(record.value as T);
  }, [active, loaded, placed, ready, resolveSlot, slot, slotBases]);

  /**
   * Keeps `next` while `differs`, forgets the record when not. Reads the
   * newest render's values, so an editor going away can call it too.
   */
  const keepValue = useCallback((next: T, differs: boolean) => {
    const current = latest.current;
    const { keyOf: keyFor, bases: baseOf } = current;
    const { userId: owner, courseId: course } = current;
    if (!current.active || !keyFor || !baseOf || !owner || !course) return;
    if (!current.loaded || resolvedSlot.current !== current.placed) return;
    const { slot: at, path: where } = current;
    const key = keyFor(current.slotLesson, where);
    if (!differs) {
      if (hasRecord.current) {
        remove(key);
        // Saved: a copy set aside when this was typed over has had its say.
        remove(earlierKey(owner, course, current.slotLesson, where));
      }
      hasRecord.current = false;
      written.current = undefined;
      trail.current = [];
      baseOf.delete(at);
      return;
    }
    if (hasRecord.current && sameValue(written.current, next)) return;
    if (
      current.answer === "open" &&
      restoredValue.current !== undefined &&
      !sameValue(restoredValue.current, next)
    ) {
      // Typing in a restored box is a yes to keeping it.
      restoredValue.current = undefined;
      current.keep?.();
    }
    if (!baseOf.has(at)) baseOf.set(at, current.stamp ?? current.server);
    trail.current = hasRecord.current
      ? extendTrail(trail.current, written.current)
      : [...(current.earlyTrail?.(next) ?? [])];
    stage({
      key,
      userId: owner,
      courseId: course,
      lessonId: current.slotLesson,
      path: where,
      tabId,
      label: current.label,
      value: next,
      base: baseOf.get(at),
      trail: trail.current,
      updatedAt: Date.now(),
    });
    hasRecord.current = true;
    written.current = next;
  }, []);
  // Every change: kept while it differs from the server's, forgotten after.
  useEffect(() => {
    const before = beforeRestore.current;
    // The render that was on screen when a restore began shows the old value,
    // not a save or a Discard: it must not clear the record just put back.
    if (before && Object.is(before.value, value)) return;
    beforeRestore.current = null;
    keepValue(value, dirty ?? !sameValue(value, server));
  });
  const keepNow = useCallback(
    (next: T) => keepValue(next, !sameValue(next, latest.current.server)),
    [keepValue],
  );

  const confirmSaved = useCallback(
    (sent: T, newStamp?: unknown) => {
      if (!active || !keyOf || !bases || placedNow.current !== placed) return;
      const key = keyOf(slotLesson, path);
      if (sameValue(latest.current.value, sent)) {
        remove(key);
        if (userId && courseId)
          remove(earlierKey(userId, courseId, slotLesson, path));
        hasRecord.current = false;
        written.current = undefined;
        trail.current = [];
        bases.delete(slot);
        return;
      }
      // Typed on during the save: kept, now starting from what was sent.
      const base = newStamp ?? sent;
      bases.set(slot, base);
      trail.current = [];
      if (userId && courseId) {
        stage({
          key,
          userId,
          courseId,
          lessonId: slotLesson,
          path,
          tabId,
          label: latest.current.label,
          value: latest.current.value,
          base,
          trail: [],
          updatedAt: Date.now(),
        });
        hasRecord.current = true;
        written.current = latest.current.value;
      }
    },
    [active, bases, courseId, keyOf, path, placed, slot, slotLesson, userId],
  );

  const held =
    active && drafts?.answer === "open" && (drafts.restored.has(slot) ?? false);

  return { held, confirmSaved, keepNow };
}
