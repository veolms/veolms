import type { Editor } from "@tiptap/react";
import type { LessonNoteDoc, LessonNoteDraftResponse } from "@veolms/contracts";
import {
  fromDoc,
  noteHeadings,
  TIPTAP_NODE as N,
  toDocWithChanges,
  type TiptapNode,
} from "@veolms/lesson-notes";
import { useCallback, useEffect, useRef, useState } from "react";
import { getApiError } from "../../lib/api-error";
import {
  useDeleteLessonNote,
  usePublishLessonNote,
  useSaveLessonNoteDraft,
} from "../../services/lesson-notes";
import {
  checkNotesBeforeSave,
  checkTimelinesBeforeSave,
  notesErrorMessage,
} from "./noteSaveErrors";

/** A change the editor makes itself (heading ids): not an edit by the owner. */
export const INTERNAL_CHANGE = "lessonNotesInternal";

export type NotesSaveState =
  "empty" | "unsaved" | "draft" | "published" | "published-with-changes";

export const NOTES_SAVE_STATE_WORDS: Record<NotesSaveState, string> = {
  empty: "No notes yet",
  unsaved: "Not saved",
  draft: "Draft saved",
  published: "Published",
  "published-with-changes": "Published, with unpublished changes",
};

/**
 * The note the editor holds now. Headings that had no id (new ones) or a
 * taken one get theirs here, and keep it in the editor from then on, so a
 * later rename never changes a heading's link.
 */
export function currentNote(editor: Editor): LessonNoteDoc {
  return currentNoteWithChanges(editor).doc;
}

/**
 * What a save changed to fit the notes, in words for the owner: each kind
 * once, with how many times.
 */
export function noteChangesMessage(changes: readonly string[]): string | null {
  if (!changes.length) return null;
  const counts = new Map<string, number>();
  for (const change of changes)
    counts.set(change, (counts.get(change) ?? 0) + 1);
  const list = [...counts]
    .map(([change, count]) => (count > 1 ? `${change} (${count})` : change))
    .join("; ");
  return `Saved, with changes the notes need: ${list}. Their words were kept as text where they had any.`;
}

/** The note the editor holds now, and what had to change to fit the notes. */
export function currentNoteWithChanges(editor: Editor): {
  doc: LessonNoteDoc;
  changes: string[];
} {
  const { doc, changes } = toDocWithChanges(editor.getJSON() as TiptapNode);
  const ids = noteHeadings(doc).map((heading) => heading.id);
  // Ideas share the headings' ids and stand among them in document order.
  const positions: { pos: number; id: string | null }[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === N.heading || node.type.name === N.idea) {
      positions.push({ pos, id: node.attrs.id as string | null });
    }
    return true;
  });
  if (positions.length === ids.length) {
    const tr = editor.state.tr;
    positions.forEach(({ pos, id }, index) => {
      if (id !== ids[index]) {
        const node = tr.doc.nodeAt(pos)!;
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, id: ids[index] });
      }
    });
    if (tr.docChanged) {
      editor.view.dispatch(
        tr.setMeta("addToHistory", false).setMeta(INTERNAL_CHANGE, true),
      );
    }
  }
  return { doc, changes };
}

/**
 * Saving, publishing and deleting the owner's notes, and where they stand
 * in words. A save sends the time of the version it started from; when
 * someone saved in between, nothing is overwritten and `conflict` is set.
 */
export function useNotesSaving({
  editor,
  courseId,
  lessonId,
  initial,
  onNotice,
}: {
  editor: Editor | null;
  courseId: string;
  lessonId: string;
  initial: LessonNoteDraftResponse | null;
  /** Tells the owner, in words, what a save changed to fit the notes. */
  onNotice: (text: string) => void;
}) {
  const [saved, setSaved] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [empty, setEmpty] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const revision = useRef(0);
  // One save at a time: a second would send the same version time and be
  // refused as "changed somewhere else". Asking again joins the running one.
  const inFlight = useRef<Promise<LessonNoteDraftResponse | null> | null>(null);
  const saveMutation = useSaveLessonNoteDraft(courseId, lessonId);
  const publishMutation = usePublishLessonNote(courseId, lessonId);
  const deleteMutation = useDeleteLessonNote(courseId, lessonId);

  useEffect(() => {
    if (!editor) return undefined;
    setEmpty(editor.isEmpty);
    const onUpdate = ({
      transaction,
    }: {
      transaction: { docChanged: boolean; getMeta: (key: string) => unknown };
    }) => {
      setEmpty(editor.isEmpty);
      if (!transaction.docChanged || transaction.getMeta(INTERNAL_CHANGE)) {
        return;
      }
      revision.current += 1;
      setDirty(true);
    };
    editor.on("update", onUpdate);
    return () => {
      editor.off("update", onUpdate);
    };
  }, [editor]);

  const saveNow =
    useCallback(async (): Promise<LessonNoteDraftResponse | null> => {
      if (!editor || editor.isDestroyed) return null;
      const undated = checkTimelinesBeforeSave(editor.getJSON() as TiptapNode);
      if (undated) {
        setProblem(undated);
        return null;
      }
      const { doc, changes } = currentNoteWithChanges(editor);
      const check = checkNotesBeforeSave(doc);
      if (check) {
        setProblem(check);
        return null;
      }
      setProblem(null);
      const startedAt = revision.current;
      try {
        const result = await saveMutation.mutateAsync({
          doc,
          ...(saved ? { expectedUpdatedAt: saved.updatedAt } : {}),
        });
        setSaved(result);
        const message = noteChangesMessage(changes);
        if (message && !editor.isDestroyed) {
          // The editor shows what was saved, not the blocks it could not hold.
          if (revision.current === startedAt) {
            editor
              .chain()
              .setMeta(INTERNAL_CHANGE, true)
              .setContent(fromDoc(doc))
              .run();
          }
          onNotice(message);
        }
        // Changed since the save began (typed on, or put back by Discard):
        // the editor no longer shows what was saved.
        setDirty(revision.current !== startedAt);
        return result;
      } catch (error) {
        if (getApiError(error).code === "NOTES_CHANGED") setConflict(true);
        else setProblem(notesErrorMessage(error));
        return null;
      }
    }, [editor, onNotice, saveMutation, saved]);

  const save = useCallback((): Promise<LessonNoteDraftResponse | null> => {
    if (inFlight.current) return inFlight.current;
    const running = saveNow().finally(() => {
      if (inFlight.current === running) inFlight.current = null;
    });
    inFlight.current = running;
    return running;
  }, [saveNow]);

  const publish = useCallback(async () => {
    if (dirty || !saved) {
      const result = await save();
      if (!result) return;
    }
    try {
      setSaved(await publishMutation.mutateAsync());
      setProblem(null);
    } catch (error) {
      setProblem(
        notesErrorMessage(
          error,
          editor && !editor.isDestroyed ? currentNote(editor) : undefined,
        ),
      );
    }
  }, [dirty, editor, publishMutation, save, saved]);

  const remove = useCallback(async () => {
    try {
      await deleteMutation.mutateAsync();
      setSaved(null);
      setProblem(null);
      editor?.chain().clearContent().setMeta(INTERNAL_CHANGE, true).run();
      setDirty(false);
    } catch (error) {
      setProblem(notesErrorMessage(error));
    }
  }, [deleteMutation, editor]);

  /** Puts the saved note back in the editor, as if nothing was typed. */
  const revert = useCallback(() => {
    if (!editor || editor.isDestroyed) return;
    editor
      .chain()
      .setMeta(INTERNAL_CHANGE, true)
      .setContent(saved ? fromDoc(saved.doc) : "")
      .run();
    // A save still running began from the note just put away: its answer must
    // not mark this one clean (see saveNow).
    revision.current += 1;
    setDirty(false);
  }, [editor, saved]);

  const state: NotesSaveState = dirty
    ? "unsaved"
    : !saved
      ? empty
        ? "empty"
        : "unsaved"
      : saved.status === "published"
        ? "published"
        : saved.publishedAt
          ? "published-with-changes"
          : "draft";

  return {
    saved,
    dirty: dirty || (!saved && !empty),
    state,
    problem,
    setProblem,
    conflict,
    save,
    publish,
    remove,
    revert,
    saving: saveMutation.isPending,
    publishing: publishMutation.isPending,
    deleting: deleteMutation.isPending,
  };
}
