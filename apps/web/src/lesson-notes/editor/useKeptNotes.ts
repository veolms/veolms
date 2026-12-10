import type { Editor } from "@tiptap/react";
import type { LessonNoteDraftResponse } from "@veolms/contracts";
import { fromDoc } from "@veolms/lesson-notes";
import { useEffect, useMemo, useRef, useState } from "react";
import { sameValue, useKeptValue } from "../../editing/drafts";
import { INTERNAL_CHANGE } from "./useNotesSaving";

/** The note is read from the editor at most this often while typing. */
const CAPTURE_MS = 300;

const EMPTY_NOTE = { type: "doc", content: [{ type: "paragraph" }] };

/**
 * Keeps the note being written on this computer until it is saved, and
 * puts it back when the page opens again (see `editing/drafts`). The note
 * is read from the editor at most every 300 ms, when the browser is idle.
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

  useEffect(() => {
    if (!editor) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let idle: number | null = null;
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
    editor.on("update", onUpdate);
    return () => {
      editor.off("update", onUpdate);
      if (timer) clearTimeout(timer);
      if (idle !== null) window.cancelIdleCallback?.(idle);
    };
  }, [editor]);

  // Saved (or put back): the next change is read afresh.
  useEffect(() => {
    if (!dirty) setCaptured(null);
  }, [dirty]);

  const kept = useKeptValue<unknown>({
    path: "notes.doc",
    label: "Notes",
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
    if (dirty) confirmSaved(null, savedAt);
  }, [confirmSaved, dirty, savedAt]);

  return kept;
}
