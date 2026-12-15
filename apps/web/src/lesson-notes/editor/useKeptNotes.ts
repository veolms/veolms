import type { Editor } from "@tiptap/react";
import type { LessonNoteDraftResponse } from "@veolms/contracts";
import { fromDoc } from "@veolms/lesson-notes";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { flushKeptWork, sameValue, useKeptValue } from "../../editing/drafts";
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
  revert,
}: {
  editor: Editor | null;
  saved: LessonNoteDraftResponse | null;
  dirty: boolean;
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
  const keepNow = useRef<(note: unknown) => void>(() => {});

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
        if (!editor.isDestroyed) setCaptured(editor.getJSON());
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
      if (timer === null && idle === null) return;
      cancel();
      if (editor.isDestroyed) return;
      flushSync(() => setCaptured(editor.getJSON()));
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
      const waiting = timer !== null || idle !== null;
      cancel();
      if (waiting && dirtyNow.current && !editor.isDestroyed) {
        keepNow.current(editor.getJSON());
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
    apply: (json) => {
      if (!editor || editor.isDestroyed) return;
      if (sameValue(json, server)) {
        revert();
        setCaptured(null);
        return;
      }
      // A real edit: the note is "Not saved" until Save.
      editor.commands.setContent(
        json as Parameters<Editor["commands"]["setContent"]>[0],
      );
      setCaptured(json);
    },
  });

  keepNow.current = kept.keepNow;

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
    if (dirty && captured !== null) confirmSaved(null, savedAt);
  }, [captured, confirmSaved, dirty, savedAt]);

  return kept;
}
