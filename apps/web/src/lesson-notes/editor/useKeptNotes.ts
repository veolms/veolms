import type { Editor } from "@tiptap/react";
import type { LessonNoteDraftResponse } from "@veolms/contracts";
import { fromDoc } from "@veolms/lesson-notes";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  flushKeptWork,
  forgetKept,
  keepEarly,
  moveEarlyTrail,
  newSitting,
  sameValue,
  useEditorDrafts,
  useKeptValue,
  type EarlyTrail,
} from "../../editing/drafts";
import { INTERNAL_CHANGE } from "./useNotesSaving";

/** The note is read from the editor at most this often while typing. */
const CAPTURE_MS = 300;

const EMPTY_NOTE = { type: "doc", content: [{ type: "paragraph" }] };

const PATH = "notes.doc";
const LABEL = "Notes";

/**
 * Keeps the note being written on this computer until it is saved, and
 * puts it back when the page opens again (see `editing/drafts`). The note
 * is read from the editor at most every 300 ms, when the browser is idle,
 * and once more when the page is hidden or left.
 */
export function useKeptNotes({
  editor,
  saved,
  dirty,
  queued = false,
  revert,
}: {
  editor: Editor | null;
  saved: LessonNoteDraftResponse | null;
  dirty: boolean;
  /** The notes wait for deletion: the editor is cleared, so it is not read. */
  queued?: boolean;
  /** Puts the saved note back and marks it clean. */
  revert: () => void;
}) {
  const server = useMemo(
    () => (saved ? fromDoc(saved.doc) : EMPTY_NOTE),
    [saved],
  );
  const [captured, setCaptured] = useState<unknown>(null);
  // The note typed since its last capture is kept as the page is left: no
  // render follows an unmount, so `useKeptValue` cannot stage it then.
  const dirtyNow = useRef(dirty);
  dirtyNow.current = dirty;
  const queuedNow = useRef(queued);
  queuedNow.current = queued;
  const drafts = useEditorDrafts();
  const draftsNow = useRef(drafts);
  draftsNow.current = drafts;
  const keepFinal = useRef<(note: unknown) => void>(() => {});
  /** The key of the note kept before the drafts were read (see `keepFinal`). */
  const keptEarly = useRef<string | null>(null);
  /**
   * The notes read since the last save the server confirmed: the early note's
   * `trail`, and the usual record's when it first stages that note.
   */
  const earlier = useRef<EarlyTrail | undefined>(undefined);
  /** This editor's own, so a later one on the page never overwrites its early note. */
  const [sitting] = useState(newSitting);

  // A layout effect: its cleanup runs before the editor is destroyed.
  useLayoutEffect(() => {
    if (!editor) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let idle: number | null = null;
    const cancel = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (idle !== null) window.cancelIdleCallback?.(idle);
      idle = null;
    };
    const capture = () => {
      timer = null;
      const read = () => {
        idle = null;
        if (!editor.isDestroyed && !queuedNow.current)
          setCaptured(editor.getJSON());
      };
      if (typeof window.requestIdleCallback === "function") {
        idle = window.requestIdleCallback(read, { timeout: 700 });
      } else read();
    };
    const onUpdate = ({
      transaction,
    }: {
      transaction: { docChanged: boolean; getMeta: (key: string) => unknown };
    }) => {
      if (!transaction.docChanged || transaction.getMeta(INTERNAL_CHANGE)) {
        return;
      }
      timer ??= setTimeout(capture, CAPTURE_MS);
    };
    // The page hidden or going away (a reload) outruns the timer: read the
    // note now, render it through `useKeptValue`, and write it before the page
    // goes. (Capturing first, so this runs ahead of the writer's own flush.)
    const onHide = () => {
      const waiting = timer !== null || idle !== null;
      // Typed while what is kept is still being read: nothing stages it yet.
      const unread = draftsNow.current?.ready === false && dirtyNow.current;
      if (!waiting && !unread) return;
      cancel();
      if (editor.isDestroyed || queuedNow.current) return;
      const note = editor.getJSON();
      if (waiting) flushSync(() => setCaptured(note));
      if (unread) keepFinal.current(note);
      void flushKeptWork(true);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") onHide();
    };
    editor.on("update", onUpdate);
    window.addEventListener("pagehide", onHide, true);
    document.addEventListener("visibilitychange", onVisibility, true);
    return () => {
      editor.off("update", onUpdate);
      window.removeEventListener("pagehide", onHide, true);
      document.removeEventListener("visibilitychange", onVisibility, true);
      const waiting =
        timer !== null || idle !== null || draftsNow.current?.ready === false;
      cancel();
      if (
        waiting &&
        dirtyNow.current &&
        !editor.isDestroyed &&
        !queuedNow.current
      ) {
        keepFinal.current(editor.getJSON());
        void flushKeptWork(true);
      }
    };
  }, [editor]);

  // Saved (or put back): the next change is read afresh.
  useEffect(() => {
    if (!dirty) setCaptured(null);
  }, [dirty]);

  const kept = useKeptValue<unknown>({
    path: PATH,
    label: LABEL,
    value: dirty && captured !== null ? captured : server,
    server: editor ? server : undefined,
    stamp: saved?.updatedAt ?? null,
    dirty: dirty && captured !== null,
    // Typed in the first moments, before the editor was first read: not
    // written over by a kept note.
    edited: dirty,
    // The usual record starts with the notes read before the drafts were, so
    // a save sent from one of them is still read as this typing's own.
    earlyTrail: (note) => moveEarlyTrail(earlier.current, note).trail,
    apply: (json) => {
      if (!editor || editor.isDestroyed) return;
      if (sameValue(json, server)) {
        revert();
        setCaptured(null);
        return;
      }
      // A real edit: the note is "Not saved" until Save. Put back, not
      // typed: not an undo step.
      editor
        .chain()
        .setMeta("addToHistory", false)
        .setContent(json as Parameters<Editor["commands"]["setContent"]>[0])
        .run();
      setCaptured(json);
    },
  });

  /**
   * Keeps the note at once, as the page is left. While what is kept is still
   * being read, `keepNow` stages nothing (an older note under this tab's key
   * must be seen before it is written over), so the note goes under a key of
   * this editor's own: it overwrites no older note, not even one an earlier
   * editor in this tab kept the same way, and the next visit offers it.
   */
  keepFinal.current = (note) => {
    const now = draftsNow.current;
    if (!now) return;
    if (now.ready) {
      kept.keepNow(note);
      return;
    }
    keptEarly.current = keepEarly(now, sitting, {
      path: PATH,
      label: LABEL,
      value: note,
      base: saved?.updatedAt ?? server,
      // A save in flight sent one of the earlier notes: a reload that finds
      // it saved reads it as this typing's own, not someone else's.
      trail: moveEarlyTrail(earlier.current, note).trail,
    });
  };

  // The note kept that way is not needed once the drafts are read and the
  // usual record stands in its place (or the note was saved).
  const ready = drafts?.ready ?? false;
  useEffect(() => {
    // Kept past the drafts being read: the usual record starts from it when it
    // first stages a note (once the note is read, if that is later).
    earlier.current =
      captured !== null ? moveEarlyTrail(earlier.current, captured) : undefined;
  }, [captured]);
  useEffect(() => {
    const key = keptEarly.current;
    if (key === null || !ready || (dirty && captured === null)) return;
    keptEarly.current = null;
    void flushKeptWork(true).then(() => forgetKept(key));
  }, [captured, dirty, ready]);

  // A save that answers while more was typed: what is kept now starts from
  // the version just saved.
  const savedAt = saved?.updatedAt ?? null;
  const lastSavedAt = useRef(savedAt);
  const confirmSaved = kept.confirmSaved;
  useEffect(() => {
    if (lastSavedAt.current === savedAt) return;
    lastSavedAt.current = savedAt;
    // Only a note already read and kept starts from the version just saved;
    // one still to be read does so when it is.
    if (dirty && captured !== null) {
      confirmSaved(null, savedAt);
      // Confirmed: the notes read before it are no longer this typing's
      // earlier values (an early note's `trail` starts from the version saved).
      earlier.current = { last: captured, trail: [] };
    }
  }, [captured, confirmSaved, dirty, savedAt]);

  return kept;
}
