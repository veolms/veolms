import type { Editor } from "@tiptap/react";
import type { LessonNoteDraftResponse } from "@veolms/contracts";
import { fromDoc } from "@veolms/lesson-notes";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  flushKeptWork,
  forgetKept,
  keepRecord,
  NO_LESSON,
  sameValue,
  tabId,
  useEditorDrafts,
  useKeptValue,
} from "../../editing/drafts";
import { slotOf } from "../../editing/drafts/EditorDraftsProvider";
import { INTERNAL_CHANGE } from "./useNotesSaving";

/** The note is read from the editor at most this often while typing. */
const CAPTURE_MS = 300;

const EMPTY_NOTE = { type: "doc", content: [{ type: "paragraph" }] };

const PATH = "notes.doc";
const LABEL = "Notes";

interface Latest {
  drafts: ReturnType<typeof useEditorDrafts>;
  server: unknown;
  dirty: boolean;
  stamp: unknown;
}

/**
 * The note typed since its last capture, kept as the page is left: no render
 * follows an unmount, so `useKeptValue` cannot stage it then.
 * shortcut: staged beside `useKeptValue`, so the record's trail restarts
 * empty; upgrade when `useKeptValue` can stage a value on demand.
 */
function keepNow(
  editor: Editor,
  { drafts, server, dirty, stamp }: Latest,
): void {
  if (!drafts?.ready || !dirty || editor.isDestroyed) return;
  const lessonId = drafts.lessonId ?? NO_LESSON;
  const slot = slotOf(lessonId, PATH);
  // A kept note not yet put back must not be written over.
  if (drafts.pending.has(slot)) return;
  const key = drafts.keyOf(lessonId, PATH);
  const note = editor.getJSON();
  if (sameValue(note, server)) {
    forgetKept(key);
    return;
  }
  const base = drafts.bases.get(slot) ?? stamp ?? server;
  drafts.bases.set(slot, base);
  keepRecord({
    key,
    userId: drafts.userId,
    courseId: drafts.courseId,
    lessonId,
    path: PATH,
    tabId,
    label: LABEL,
    value: note,
    base,
    trail: [],
    updatedAt: Date.now(),
  });
  void flushKeptWork(true);
}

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
  const drafts = useEditorDrafts();
  const latest = useRef<Latest>({ drafts, server, dirty, stamp: null });
  latest.current = { drafts, server, dirty, stamp: saved?.updatedAt ?? null };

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
      if (waiting) keepNow(editor, latest.current);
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
