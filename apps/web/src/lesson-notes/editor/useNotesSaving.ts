import type { Editor } from "@tiptap/react";
import type { LessonNoteDoc, LessonNoteDraftResponse } from "@veolms/contracts";
import {
  fromDoc,
  noteHeadings,
  TIPTAP_NODE as N,
  toDocWithChanges,
  type TiptapNode,
} from "@veolms/lesson-notes";
import { useQueryClient } from "@tanstack/react-query";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { usePageHistory, useTabHistoryInternals } from "../../editing/history";
import {
  usePageSave,
  type PendingDelete,
  type SaveOutcome,
} from "../../editing/save";
import { getApiError } from "../../lib/api-error";
import {
  lessonNotesKeys,
  lessonNotesService,
  useDeleteLessonNote,
  usePublishLessonNote,
  useRestoreLessonNote,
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
  const [queuedDelete, setQueuedDelete] = useState(false);
  const [empty, setEmpty] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  // Why Publish refused (links the notes can't show): kept until the next
  // Publish, a delete or a restore; a page Save never checks them.
  const [publishProblem, setPublishProblem] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const revision = useRef(0);
  // One save at a time: a second would send the same version time and be
  // refused as "changed somewhere else". Asking again joins the running one.
  const inFlight = useRef<Promise<{
    doc: LessonNoteDraftResponse | null;
    outcome: SaveOutcome;
  }> | null>(null);
  const preDeleteDocRef = useRef<unknown>(null);
  const preDeleteDirtyRef = useRef(false);
  const deletedAtRef = useRef<string | null>(null);

  const { askDelete, queueDelete, cancelDelete } = usePageSave();
  const { pushPendingDelete, finalize } = usePageHistory();
  const historyInternals = useTabHistoryInternals();
  const queryClient = useQueryClient();
  // The words for these notes in the Save question and the history.
  const deleteLabelRef = useRef("Notes");

  const saveMutation = useSaveLessonNoteDraft(courseId, lessonId);
  const publishMutation = usePublishLessonNote(courseId, lessonId);
  const deleteMutation = useDeleteLessonNote(courseId, lessonId);
  const restoreMutation = useRestoreLessonNote(courseId, lessonId);

  const deleteKey = `notes:${lessonId}`;

  // Sync post-reload restore/delete cache updates when clean.
  useEffect(() => {
    if (dirty || queuedDelete) return;
    if ((initial === null) !== (saved === null)) {
      setSaved(initial);
      setConflict(false);
      setProblem(null);
      if (editor && !editor.isDestroyed) {
        editor
          .chain()
          .setMeta(INTERNAL_CHANGE, true)
          .setMeta("addToHistory", false)
          .setContent(initial ? fromDoc(initial.doc) : "")
          .run();
      }
    }
  }, [dirty, editor, initial, queuedDelete, saved]);

  // Notes waiting to be deleted are read-only: nothing typed there could be
  // kept, so Undo or "Bring back" is the way to write them again.
  // Before paint, so no key pressed with the confirm reaches it.
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (editor.isEditable === !queuedDelete) return;
    editor.setEditable(!queuedDelete, false);
  }, [editor, queuedDelete]);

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
      // A problem's words stay while it is being fixed: the next save or
      // Publish says them again or clears them.
    };
    editor.on("update", onUpdate);
    return () => {
      editor.off("update", onUpdate);
    };
  }, [editor]);

  const saveNowWithOutcome = useCallback(async (): Promise<{
    doc: LessonNoteDraftResponse | null;
    outcome: SaveOutcome;
  }> => {
    if (!editor || editor.isDestroyed) {
      return {
        doc: null,
        outcome: { ok: false, reason: "The notes editor is not ready." },
      };
    }
    const undated = checkTimelinesBeforeSave(editor.getJSON() as TiptapNode);
    if (undated) {
      setProblem(undated);
      return { doc: null, outcome: { ok: false, reason: undated } };
    }
    const { doc, changes } = currentNoteWithChanges(editor);
    const check = checkNotesBeforeSave(doc);
    if (check) {
      setProblem(check);
      return { doc: null, outcome: { ok: false, reason: check } };
    }
    setProblem(null);
    const startedAt = revision.current;
    try {
      const result = await saveMutation.mutateAsync({
        doc,
        // null: this tab saw no notes, so notes saved meanwhile are kept.
        expectedUpdatedAt: saved?.updatedAt ?? null,
      });
      setSaved(result);
      setConflict(false);
      const message = noteChangesMessage(changes);
      if (message && !editor.isDestroyed) {
        // The editor shows what was saved, not the blocks it could not hold.
        if (revision.current === startedAt) {
          editor
            .chain()
            .setMeta(INTERNAL_CHANGE, true)
            .setMeta("addToHistory", false)
            .setContent(fromDoc(doc))
            .run();
        }
        onNotice(message);
      }
      // Changed since the save began (typed on, or put back by Discard):
      // the editor no longer shows what was saved.
      setDirty(revision.current !== startedAt);
      return { doc: result, outcome: { ok: true } };
    } catch (error) {
      if (getApiError(error).code === "NOTES_CHANGED") {
        setConflict(true);
        return {
          doc: null,
          outcome: {
            ok: false,
            reason: "These notes were changed somewhere else.",
            changedElsewhere: true,
          },
        };
      }
      const reason = notesErrorMessage(error);
      setProblem(reason);
      return { doc: null, outcome: { ok: false, reason } };
    }
  }, [editor, onNotice, saveMutation, saved]);

  const runSaveShared = useCallback(() => {
    if (inFlight.current) return inFlight.current;
    const running = saveNowWithOutcome().finally(() => {
      if (inFlight.current === running) inFlight.current = null;
    });
    inFlight.current = running;
    return running;
  }, [saveNowWithOutcome]);

  const save = useCallback(
    (): Promise<LessonNoteDraftResponse | null> =>
      runSaveShared().then((res) => res.doc),
    [runSaveShared],
  );

  const saveForPage = useCallback(
    (): Promise<SaveOutcome> => runSaveShared().then((res) => res.outcome),
    [runSaveShared],
  );

  const publish = useCallback(async () => {
    if (queuedDelete) return;
    if (dirty || !saved) {
      const result = await save();
      if (!result) return;
    }
    setPublishProblem(null);
    try {
      setSaved(await publishMutation.mutateAsync());
      setProblem(null);
      finalize(`notes:${lessonId}`);
    } catch (error) {
      setPublishProblem(
        notesErrorMessage(
          error,
          editor && !editor.isDestroyed ? currentNote(editor) : undefined,
        ),
      );
    }
  }, [
    dirty,
    editor,
    finalize,
    lessonId,
    publishMutation,
    queuedDelete,
    save,
    saved,
  ]);

  const sendDelete = useCallback(async (): Promise<SaveOutcome> => {
    try {
      const result = await deleteMutation.mutateAsync();
      deletedAtRef.current = result.deletedAt ?? null;
      setQueuedDelete(false);
      setSaved(null);
      setProblem(null);
      setPublishProblem(null);
      setConflict(false);
      if (editor && !editor.isDestroyed) {
        editor
          .chain()
          .setMeta(INTERNAL_CHANGE, true)
          .setMeta("addToHistory", false)
          .clearContent()
          .run();
      }
      setDirty(false);
      return { ok: true };
    } catch (error) {
      const reason = notesErrorMessage(error);
      setProblem(reason);
      return { ok: false, reason };
    }
  }, [deleteMutation, editor]);

  const restoreSaved = useCallback(async (): Promise<SaveOutcome> => {
    const deletedAt = deletedAtRef.current;
    if (!deletedAt) {
      if (preDeleteDocRef.current && editor && !editor.isDestroyed) {
        editor
          .chain()
          .setMeta(INTERNAL_CHANGE, true)
          .setMeta("addToHistory", false)
          .setContent(
            preDeleteDocRef.current as Parameters<
              Editor["commands"]["setContent"]
            >[0],
          )
          .run();
        setDirty(preDeleteDirtyRef.current);
      }
      setQueuedDelete(false);
      return { ok: true };
    }
    // Typing from here on is the person's: reading the notes back must not
    // replace it, nor mark it as saved.
    const startedAt = revision.current;
    try {
      await restoreMutation.mutateAsync({ deletedAt });
    } catch (error) {
      const reason = notesErrorMessage(error);
      setProblem(reason);
      return { ok: false, reason };
    }
    // The notes are back on the server now. Reading them again may fail
    // without undoing that: the restore is done, and the page's refetch
    // (started when the restore ended) shows them as soon as it can.
    let restored: LessonNoteDraftResponse | null | undefined;
    try {
      restored = await lessonNotesService.getDraft(courseId, lessonId);
    } catch {
      restored = undefined;
    }
    setQueuedDelete(false);
    setProblem(null);
    setPublishProblem(null);
    setConflict(false);
    if (restored !== undefined) {
      // The page's copy follows at once, so the editor is not emptied while
      // the asked-again draft is on its way.
      queryClient.setQueryData(
        lessonNotesKeys.draft(courseId, lessonId),
        restored,
      );
      setSaved(restored);
      if (editor && !editor.isDestroyed && revision.current === startedAt) {
        editor
          .chain()
          .setMeta(INTERNAL_CHANGE, true)
          .setMeta("addToHistory", false)
          .setContent(restored ? fromDoc(restored.doc) : "")
          .run();
      }
    }
    if (revision.current === startedAt) setDirty(false);
    return { ok: true };
  }, [courseId, editor, lessonId, queryClient, restoreMutation]);

  const bringBackFromQueue = useCallback(() => {
    setQueuedDelete(false);
    if (editor && !editor.isDestroyed && preDeleteDocRef.current) {
      editor
        .chain()
        .setMeta(INTERNAL_CHANGE, true)
        .setMeta("addToHistory", false)
        .setContent(
          preDeleteDocRef.current as Parameters<
            Editor["commands"]["setContent"]
          >[0],
        )
        .run();
    }
    setDirty(preDeleteDirtyRef.current);
  }, [editor]);

  const stageDeleteRef = useRef<() => void>(() => {});
  const stageDelete = useCallback(() => {
    if (editor && !editor.isDestroyed) {
      editor.setEditable(false, false);
      preDeleteDocRef.current = editor.getJSON();
      preDeleteDirtyRef.current = dirty || (!saved && !empty);
      editor
        .chain()
        .setMeta(INTERNAL_CHANGE, true)
        .setMeta("addToHistory", false)
        .clearContent()
        .run();
    }
    setDirty(false);
    setQueuedDelete(true);
    setProblem(null);
    const pending: PendingDelete = {
      key: deleteKey,
      label: deleteLabelRef.current,
      detail:
        "The draft and the published notes are both deleted. Learners will no longer see notes for this lesson.",
      part: "notes",
      thing: `notes:${lessonId}`,
      send: sendDelete,
      bringBack: bringBackFromQueue,
      restoreSaved,
      serverAction: () =>
        deletedAtRef.current
          ? {
              kind: "lessonNotes.delete",
              ids: { courseId, lessonId },
              body: { deletedAt: deletedAtRef.current },
            }
          : undefined,
    };
    queueDelete(pending);
  }, [
    bringBackFromQueue,
    courseId,
    deleteKey,
    dirty,
    editor,
    empty,
    lessonId,
    queueDelete,
    restoreSaved,
    saved,
    sendDelete,
  ]);
  stageDeleteRef.current = stageDelete;

  const requestDelete = useCallback(
    async (lessonTitle?: string) => {
      const yes = await askDelete({
        kind: "notes",
        name: lessonTitle || "This lesson",
        detail:
          "The draft and the published notes are both deleted. Learners will no longer see notes for this lesson.",
      });
      if (!yes) return;
      deleteLabelRef.current = lessonTitle
        ? `Notes of '${lessonTitle}'`
        : "Notes";
      stageDelete();
      pushPendingDelete({
        deleteKey,
        label: "Notes",
        part: "notes",
        thing: `notes:${lessonId}`,
        cancel: () => cancelDelete(deleteKey),
        requeue: () => stageDeleteRef.current(),
      });
    },
    [
      askDelete,
      cancelDelete,
      deleteKey,
      lessonId,
      pushPendingDelete,
      stageDelete,
    ],
  );

  /**
   * "Bring back": the same as undoing the delete, history included. Refused
   * while Save is sending the delete: Undo restores it once it is sent.
   */
  const bringBack = useCallback(() => {
    if (cancelDelete(deleteKey))
      historyInternals?.bringBackPendingDelete(deleteKey);
  }, [cancelDelete, deleteKey, historyInternals]);

  /** Puts the saved note back in the editor, as if nothing was typed. */
  const revert = useCallback(() => {
    if (!editor || editor.isDestroyed) return;
    editor
      .chain()
      .setMeta(INTERNAL_CHANGE, true)
      .setMeta("addToHistory", false)
      .setContent(saved ? fromDoc(saved.doc) : "")
      .run();
    // A save still running began from the note just put away: its answer must
    // not mark this one clean (see saveNow).
    revision.current += 1;
    setDirty(false);
  }, [editor, saved]);

  const state: NotesSaveState = queuedDelete
    ? "unsaved"
    : dirty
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
    dirty: !queuedDelete && (dirty || (!saved && !empty)),
    // What is kept on this computer: while the notes wait to be deleted, the
    // typing from before still counts, until the delete is sent.
    keptDirty: queuedDelete
      ? preDeleteDirtyRef.current
      : dirty || (!saved && !empty),
    queuedDelete,
    state,
    problem: [problem, publishProblem].filter(Boolean).join("\n") || null,
    setProblem,
    conflict,
    save,
    saveForPage,
    publish,
    requestDelete,
    bringBack,
    revert,
    saving: saveMutation.isPending,
    publishing: publishMutation.isPending,
    deleting: deleteMutation.isPending,
  };
}
