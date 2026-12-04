import { EditorContent } from "@tiptap/react";
import type {
  LessonNoteDraftResponse,
  NoteLabBlock,
  NoteQuizBlock,
} from "@veolms/contracts";
import { walkNoteBlocks } from "@veolms/lesson-notes";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBlocker } from "react-router";
import { Button } from "../../components/Button";
import { ConfirmDeleteModal } from "../../ConfirmDeleteModal";
import { useBeforeUnloadWarning } from "../../hooks/useBeforeUnloadWarning";
import { uploadNotePicture, PICTURE_FILE_ACCEPT } from "./notePictureUpload";
import { useImportNotionImage } from "../../services/lesson-notes";
import {
  LEAVE_UNSAVED_NOTES,
  hasUnsavedLessonNotes,
  setLessonNotesUnsaved,
} from "../../store/unsavedLessonNotes";
import { NoteBlocksProvider, type NoteBlocksEnvironment } from "../blocks";
import { NoteRenderer } from "../reader/NoteRenderer";
import { NoteLinkBlockCard } from "./NoteLinkCards";
import { NoteLinkProvider } from "./NoteLinkContext";
import { IdeaPictureProvider } from "./extensions/ideaViews";
import { NotePasteStatus } from "./NotePasteStatus";
import { NotesLayoutPanel } from "./NotesLayoutPanel";
import { NotesToolbar } from "./NotesToolbar";
import { OwnerNoteMediaImage } from "./OwnerNoteMediaImage";
import { useNoteEditor } from "./useNoteEditor";
import {
  currentNote,
  NOTES_SAVE_STATE_WORDS,
  useNotesSaving,
} from "./useNotesSaving";

/** Where a quiz or lab block sits among the same kind in the previewed note. */
function previewOrdinalOf(
  preview: ReturnType<typeof currentNote> | null,
  block: NoteQuizBlock | NoteLabBlock,
): number {
  if (!preview) return 0;
  let ordinal = 0;
  let found = -1;
  walkNoteBlocks(preview.blocks, (candidate) => {
    if (candidate.type !== block.type) return;
    if (candidate === block) found = ordinal;
    ordinal += 1;
  });
  return Math.max(found, 0);
}

const PLACEHOLDER = "Write the notes here, or paste a whole Notion page.";

const EDITOR_CLASS = "flex min-h-64 flex-col gap-1.5 outline-none";

export interface NotesEditorSessionProps {
  courseId: string;
  lessonId: string;
  initial: LessonNoteDraftResponse | null;
  /** Throws away what is here and opens the notes as saved now. */
  onReload: () => void;
}

/**
 * The query an address keeps once the studio's focus (which lesson the
 * curriculum shows open) is set aside. Moving that focus keeps this editor
 * mounted, and the studio asks itself before closing it.
 */
function searchBeyondFocus(search: string) {
  const params = new URLSearchParams(search);
  params.delete("sectionId");
  params.delete("lessonId");
  // The Edit lesson page's chosen part: switching parts keeps the notes
  // editor mounted, so nothing is left.
  params.delete("part");
  params.sort();
  return params.toString();
}

/** One sitting at the notes editor, from the notes as they were loaded. */
export function NotesEditorSession({
  courseId,
  lessonId,
  initial,
  onReload,
}: NotesEditorSessionProps) {
  const [preview, setPreview] = useState<ReturnType<typeof currentNote> | null>(
    null,
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const svgInputRef = useRef<HTMLInputElement | null>(null);
  const importImage = useImportNotionImage(courseId, lessonId);

  const {
    editor,
    importing,
    message,
    setMessage,
    headings,
    addPictureFiles,
    choosePicture,
  } = useNoteEditor({
    placeholder: PLACEHOLDER,
    ariaLabel: "Lesson notes",
    initialDoc: initial ? initial.doc : null,
    className: EDITOR_CLASS,
    linkBlocks: true,
    uploadPicture: uploadNotePicture,
    importImage: (image, signal) =>
      importImage.mutateAsync({
        body: {
          blockId: image.blockId,
          ...(image.spaceId ? { spaceId: image.spaceId } : {}),
          source: image.source,
        },
        signal,
      }),
  });

  const saving = useNotesSaving({
    editor,
    courseId,
    lessonId,
    initial,
    onNotice: setMessage,
  });

  // The cards the editor shows for a quiz or lab, also in Preview. In
  // Preview a card finds its place among the same kind from the preview note.
  const renderLinkBlock = useCallback<
    NonNullable<NoteBlocksEnvironment["renderLinkBlock"]>
  >(
    function renderPreviewLinkBlock(block) {
      return (
        <NoteLinkBlockCard
          block={block}
          ordinal={previewOrdinalOf(preview, block)}
        />
      );
    },
    [preview],
  );
  const environment = useMemo<NoteBlocksEnvironment>(
    () => ({
      MediaImage: OwnerNoteMediaImage,
      headings,
      renderLinkBlock,
    }),
    [headings, renderLinkBlock],
  );

  // Leaving with unsaved notes asks first: closing the tab, moving to
  // another address in the app, and (through the store) the course studio
  // closing this lesson or opening another.
  useBeforeUnloadWarning(saving.dirty);
  // Not asked twice: an owner who already chose to leave in the studio
  // (which marks these notes as given up) is let go.
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      saving.dirty &&
      hasUnsavedLessonNotes([lessonId]) &&
      (currentLocation.pathname !== nextLocation.pathname ||
        searchBeyondFocus(currentLocation.search) !==
          searchBeyondFocus(nextLocation.search)),
  );
  useEffect(() => {
    setLessonNotesUnsaved(lessonId, saving.dirty);
  }, [lessonId, saving.dirty]);
  useEffect(() => () => setLessonNotesUnsaved(lessonId, false), [lessonId]);
  // A save that finishes while the question is open answers it.
  useEffect(() => {
    if (blocker.state === "blocked" && !saving.dirty) blocker.proceed();
  }, [blocker, saving.dirty]);

  const busy =
    saving.saving || saving.publishing || saving.deleting || Boolean(importing);

  // Ctrl or Cmd + S saves when the Save button would: not while busy, and
  // not with nothing to save. The listener reads the latest through a ref.
  const shortcut = useRef({ busy, dirty: saving.dirty, save: saving.save });
  shortcut.current = { busy, dirty: saving.dirty, save: saving.save };
  useEffect(() => {
    if (!editor) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s")
        return;
      if (editor.isDestroyed || !editor.view.hasFocus()) return;
      event.preventDefault();
      const { busy: isBusy, dirty, save } = shortcut.current;
      if (!isBusy && dirty) void save();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editor]);

  if (!editor) {
    return (
      <div
        className="h-64 rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)]"
        aria-hidden="true"
      />
    );
  }

  return (
    <NoteLinkProvider editor={editor} courseId={courseId} lessonId={lessonId}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            role="status"
            className="text-sm font-semibold text-(--text-secondary)"
          >
            {NOTES_SAVE_STATE_WORDS[saving.state]}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="quiet"
              aria-pressed={preview !== null}
              onClick={() =>
                setPreview((current) => (current ? null : currentNote(editor)))
              }
            >
              {preview ? "Back to editing" : "Preview"}
            </Button>
            {saving.saved ? (
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
              >
                Delete notes
              </Button>
            ) : null}
            <Button
              variant="quiet"
              disabled={busy || !saving.dirty}
              onClick={() => void saving.save()}
            >
              {saving.saving ? "Saving…" : "Save"}
            </Button>
            <Button
              disabled={
                busy || saving.state === "published" || saving.state === "empty"
              }
              onClick={() => void saving.publish()}
            >
              {saving.publishing ? "Publishing…" : "Publish"}
            </Button>
          </div>
        </div>

        {saving.conflict ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-500/12 px-3 py-2 text-sm text-(--text)"
          >
            <span>
              These notes were changed somewhere else since you opened them, so
              your changes were not saved. Reload to see the saved notes (what
              you changed here will be lost), or copy your changes first.
            </span>
            <Button variant="quiet" onClick={onReload}>
              Reload the notes
            </Button>
          </div>
        ) : null}
        {saving.problem ? (
          <p
            role="alert"
            className="rounded-lg bg-rose-500/12 px-3 py-2 text-sm whitespace-pre-line text-(--text)"
          >
            {saving.problem}
          </p>
        ) : null}
        {blocker.state === "blocked" ? (
          <div
            role="alertdialog"
            aria-label="Leave without saving?"
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-500/12 px-3 py-2 text-sm text-(--text)"
          >
            <span>{LEAVE_UNSAVED_NOTES}</span>
            <span className="flex gap-2">
              <Button variant="quiet" onClick={() => blocker.reset()}>
                Stay
              </Button>
              <Button variant="danger" onClick={() => blocker.proceed()}>
                Leave without saving
              </Button>
            </span>
          </div>
        ) : null}
        <NotePasteStatus importing={importing} message={message} />

        <NoteBlocksProvider value={environment}>
          <div className={preview ? "hidden" : "flex flex-col gap-3"}>
            <div className="sticky top-0 z-10 rounded-lg border border-(--border) bg-(--surface) px-1.5 py-1">
              <NotesToolbar
                editor={editor}
                onChooseSvg={() => svgInputRef.current?.click()}
                lessonTools={{ courseId, lessonId, onMessage: setMessage }}
              />
            </div>
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
              <div
                className={`min-w-0 rounded-xl border border-(--border) px-5 py-4 ${importing ? "opacity-60" : ""}`}
                aria-busy={importing ? true : undefined}
              >
                <IdeaPictureProvider value={choosePicture}>
                  <EditorContent editor={editor} />
                </IdeaPictureProvider>
              </div>
              <aside
                aria-label="Layout of the selected block"
                className="h-fit rounded-xl border border-(--border) p-3 lg:sticky lg:top-14"
              >
                <h2 className="mb-3 text-sm font-bold text-(--text)">Layout</h2>
                <NotesLayoutPanel editor={editor} />
              </aside>
            </div>
          </div>
        </NoteBlocksProvider>

        {preview ? (
          <div className="rounded-xl border border-(--border) px-5 py-4">
            <NoteRenderer
              doc={preview}
              MediaImage={OwnerNoteMediaImage}
              renderLinkBlock={renderLinkBlock}
            />
          </div>
        ) : null}

        <input
          ref={svgInputRef}
          type="file"
          accept={PICTURE_FILE_ACCEPT}
          multiple
          hidden
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = "";
            addPictureFiles(files, null);
          }}
        />

        <ConfirmDeleteModal
          isOpen={confirmDelete}
          title="Delete these notes?"
          message="The draft and the published notes are both deleted. Learners will no longer see notes for this lesson. This cannot be undone."
          confirmLabel="Delete notes"
          onClose={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            void saving.remove();
          }}
        />
      </div>
    </NoteLinkProvider>
  );
}
