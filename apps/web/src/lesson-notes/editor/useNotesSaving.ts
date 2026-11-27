import type { Editor } from "@tiptap/react";
import type { LessonNoteDoc, LessonNoteDraftResponse } from "@veolms/contracts";
import {
  noteHeadings,
  TIPTAP_NODE as N,
  toDoc,
  type TiptapNode,
} from "@veolms/lesson-notes";
import { useCallback, useEffect, useRef, useState } from "react";
import { getApiError } from "../../lib/api-error";
import {
  useDeleteLessonNote,
  usePublishLessonNote,
  useSaveLessonNoteDraft,
} from "../../services/lesson-notes";
import { checkNotesBeforeSave, notesErrorMessage } from "./noteSaveErrors";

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
  const doc = toDoc(editor.getJSON() as TiptapNode);
  const ids = noteHeadings(doc).map((heading) => heading.id);
  const positions: { pos: number; id: string | null }[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === N.heading) {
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
  return doc;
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
}: {
  editor: Editor | null;
  courseId: string;
  lessonId: string;
  initial: LessonNoteDraftResponse | null;
}) {
  const [saved, setSaved] = useState(initial);
  const [dirty, setDirty] = useState(false);
  const [empty, setEmpty] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const revision = useRef(0);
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

  const save =
    useCallback(async (): Promise<LessonNoteDraftResponse | null> => {
      if (!editor) return null;
      const doc = currentNote(editor);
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
        if (revision.current === startedAt) setDirty(false);
        return result;
      } catch (error) {
        if (getApiError(error).code === "NOTES_CHANGED") setConflict(true);
        else setProblem(notesErrorMessage(error));
        return null;
      }
    }, [editor, saveMutation, saved]);

  const publish = useCallback(async () => {
    if (dirty || !saved) {
      const result = await save();
      if (!result) return;
    }
    try {
      setSaved(await publishMutation.mutateAsync());
      setProblem(null);
    } catch (error) {
      setProblem(notesErrorMessage(error));
    }
  }, [dirty, publishMutation, save, saved]);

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
    saving: saveMutation.isPending,
    publishing: publishMutation.isPending,
    deleting: deleteMutation.isPending,
  };
}
