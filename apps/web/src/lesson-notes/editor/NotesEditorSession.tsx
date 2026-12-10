import type {
  LessonNoteDraftResponse,
  NoteLabBlock,
  NoteQuizBlock,
} from "@veolms/contracts";
import { TIPTAP_NODE as N, walkNoteBlocks } from "@veolms/lesson-notes";
import { NodeSelection } from "@tiptap/pm/state";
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
import { NoteLinkChangePicker } from "./NoteLinkPicker";
import {
  NoteBuilderProvider,
  type NoteBuilderContextValue,
  type NoteBuilderTarget,
} from "./NoteBuilderContext";
import {
  NoteBuilderPanel,
  type NoteBuilderPanelProps,
} from "./NoteBuilderPanel";
import { NoteLinkProvider, useNoteLinkContext } from "./NoteLinkContext";
import { IdeaPictureProvider } from "./extensions/ideaViews";
import { NotePasteStatus } from "./NotePasteStatus";
import type { NoteActionsModel } from "./NotePanel";
import { NotesPageFrame, type NotesPageChrome } from "./NotesPageFrame";
import { NotesPageLayout } from "./NotesPageLayout";
import { SettingsNoticeProvider } from "./settings/SettingsGroup";
import { NotesToolbar } from "./NotesToolbar";
import { OwnerNoteMediaImage } from "./OwnerNoteMediaImage";
import { useKeptNotes } from "./useKeptNotes";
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

/**
 * The note is drawn in the ideas look learners read it in: 18 px type, and
 * about 40 px above each idea and the block after it (the idea's own 8 px
 * margin is part of it).
 */
const EDITOR_CLASS =
  "flex min-h-64 flex-col gap-1.5 outline-none text-[18px]! leading-[1.8]! [&>.node-noteIdea]:mt-[calc(32px-0.375rem)] [&>.node-noteIdea+*]:mt-[calc(32px-0.375rem)]";

export interface NotesEditorSessionProps {
  courseId: string;
  lessonId: string;
  initial: LessonNoteDraftResponse | null;
  /** Throws away what is here and opens the notes as saved now. */
  onReload: () => void;
  /** "Edit quiz here" on a quiz block's settings. */
  onEditQuiz?: (quizId: string) => void;
  /** "Edit lab here" on a lab block's settings. */
  onEditLab?: (assignmentId: string) => void;
  /** The lesson's title: a new quiz is named after it. */
  lessonTitle?: string;
  /** May make and edit this lesson's labs (the Practice part's coding.manage). */
  canManagePractice?: boolean;
  /** The Edit lesson page's Notes header and "This note" panel state. */
  pageChrome: NotesPageChrome;
  /** Puts the cursor at the start of the note once the editor is ready. */
  autoFocus?: boolean;
  /** Called once `autoFocus` has put the cursor in the note. */
  onAutoFocused?: () => void;
  /**
   * False while the Edit lesson page shows another part (this editor stays
   * mounted): the "Edit quiz" or "Edit lab" panel then ends as Done ends
   * it. Default true.
   */
  shown?: boolean;
}

/**
 * The builder panel inside the link provider: Done asks the server again
 * about the note's quizzes and labs, so a card's warning ("it is not
 * published") follows what was just done in the panel.
 */
function NoteBuilderSlot({ onDone, ...panel }: NoteBuilderPanelProps) {
  const refresh = useNoteLinkContext()?.refresh;
  return (
    <NoteBuilderPanel
      {...panel}
      onDone={() => {
        onDone();
        refresh?.();
      }}
    />
  );
}

/** One sitting at the notes editor, from the notes as they were loaded. */
export function NotesEditorSession({
  courseId,
  lessonId,
  initial,
  onReload,
  onEditQuiz,
  onEditLab,
  lessonTitle,
  canManagePractice = false,
  pageChrome,
  autoFocus = false,
  onAutoFocused,
  shown = true,
}: NotesEditorSessionProps) {
  const [preview, setPreview] = useState<ReturnType<typeof currentNote> | null>(
    null,
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const svgInputRef = useRef<HTMLInputElement | null>(null);
  // The quiz or lab open in the builder panel, and the control that opened
  // it (focus goes back there when the panel closes).
  const [building, setBuilding] = useState<NoteBuilderTarget | null>(null);
  const builderOpener = useRef<HTMLElement | null>(null);
  const openBuilder = useCallback((target: NoteBuilderTarget) => {
    // Not a control of the picker (it closes as the panel opens), nor the
    // page itself: focus then goes back to the note.
    const active = document.activeElement;
    builderOpener.current =
      active instanceof HTMLElement &&
      active !== document.body &&
      !active.closest('[role="dialog"]')
        ? active
        : null;
    setBuilding(target);
  }, []);
  const builder = useMemo<NoteBuilderContextValue>(
    () => ({
      open: openBuilder,
      canMakeLabs: canManagePractice,
      lessonTitle: lessonTitle ?? null,
    }),
    [openBuilder, canManagePractice, lessonTitle],
  );
  // The quiz or lab block whose quiz or lab is being changed in the picker.
  const [changing, setChanging] = useState<{
    kind: "quiz" | "lab";
    pos: number;
  } | null>(null);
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
    // The page keeps undo and redo above the note.
    scrollMarginTop: 72,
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
  // What is typed is kept on this computer until it is saved.
  useKeptNotes({
    editor,
    saved: saving.saved,
    dirty: saving.dirty,
    revert: saving.revert,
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
  // another page in the app, and (through the store) the Edit lesson page
  // or the course studio letting the lesson go.
  useBeforeUnloadWarning(saving.dirty);
  // Not asked twice: an owner who already chose to leave in the studio
  // (which marks these notes as given up) is let go.
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      saving.dirty &&
      hasUnsavedLessonNotes([lessonId]) &&
      // Another part of the Edit lesson page (?part=) keeps the notes
      // editor mounted: only another page is leaving.
      currentLocation.pathname !== nextLocation.pathname,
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

  // Opened straight on the notes (?part=notes): ready to type. The page
  // turns `autoFocus` off once it is done, so a reload does not repeat it.
  const focusedOnOpen = useRef(false);
  const autoFocusDone = useRef(onAutoFocused);
  autoFocusDone.current = onAutoFocused;
  useEffect(() => {
    if (!autoFocus || !editor || focusedOnOpen.current) return;
    focusedOnOpen.current = true;
    editor.commands.focus("start");
    autoFocusDone.current?.();
  }, [autoFocus, editor]);

  if (!editor) {
    return (
      <NotesPageFrame chrome={pageChrome}>
        <div
          className="h-64 rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)]"
          aria-hidden="true"
        />
      </NotesPageFrame>
    );
  }

  const togglePreview = () =>
    setPreview((current) => (current ? null : currentNote(editor)));
  // One set of the note's actions, for the page's panel and its part header.
  const noteActions: NoteActionsModel = {
    stateWords: NOTES_SAVE_STATE_WORDS[saving.state],
    state: saving.state,
    busy,
    dirty: saving.dirty,
    saving: saving.saving,
    onSave: () => void saving.save(),
    canPublish:
      !busy && saving.state !== "published" && saving.state !== "empty",
    publishing: saving.publishing,
    onPublish: () => void saving.publish(),
    previewing: preview !== null,
    onTogglePreview: togglePreview,
    canDelete: Boolean(saving.saved),
    onDelete: () => setConfirmDelete(true),
  };

  const notices = (
    <>
      {saving.conflict ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-500/12 px-3 py-2 text-sm text-(--text)"
        >
          <span>
            These notes were changed somewhere else since you opened them, so
            your changes were not saved. Reload to see the saved notes (what you
            changed here will be lost), or copy your changes first.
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
    </>
  );
  const previewNote = preview ? (
    <NoteRenderer
      doc={preview}
      MediaImage={OwnerNoteMediaImage}
      renderLinkBlock={renderLinkBlock}
    />
  ) : null;

  const changeLink = (kind: "quiz" | "lab") => {
    const { selection } = editor.state;
    if (
      selection instanceof NodeSelection &&
      selection.node.type.name === (kind === "quiz" ? N.quiz : N.lab)
    ) {
      setChanging({ kind, pos: selection.from });
    }
  };

  return (
    <NoteLinkProvider editor={editor} courseId={courseId} lessonId={lessonId}>
      <NoteBuilderProvider value={builder}>
        <IdeaPictureProvider value={choosePicture}>
          <NoteBlocksProvider value={environment}>
            <SettingsNoticeProvider value={setMessage}>
              <NotesPageLayout
                chrome={pageChrome}
                editor={editor}
                previewing={preview !== null}
                importing={Boolean(importing)}
                actions={noteActions}
                notices={notices}
                preview={previewNote}
                tools={
                  <NotesToolbar
                    editor={editor}
                    orientation="vertical"
                    onChooseSvg={() => svgInputRef.current?.click()}
                    lessonTools={{
                      courseId,
                      lessonId,
                      onMessage: setMessage,
                    }}
                  />
                }
                onEditQuiz={
                  onEditQuiz ??
                  ((quizId) => openBuilder({ kind: "quiz", quizId }))
                }
                onEditLab={
                  onEditLab ??
                  ((assignmentId) => openBuilder({ kind: "lab", assignmentId }))
                }
                onChangeLink={changeLink}
              />
            </SettingsNoticeProvider>
          </NoteBlocksProvider>
        </IdeaPictureProvider>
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
        {changing ? (
          <NoteLinkChangePicker
            editor={editor}
            kind={changing.kind}
            courseId={courseId}
            lessonId={lessonId}
            replaceAt={changing.pos}
            onClose={() => setChanging(null)}
          />
        ) : null}
        <NoteBuilderSlot
          target={building}
          onDone={() => setBuilding(null)}
          shown={shown}
          courseId={courseId}
          canManageLabs={canManagePractice}
          // The control that opened it, or the note when that control has
          // gone (New quiz and New lab open it from the picker, which closes).
          returnFocus={() =>
            builderOpener.current?.isConnected
              ? builderOpener.current
              : editor.view.dom
          }
        />
      </NoteBuilderProvider>
    </NoteLinkProvider>
  );
}
