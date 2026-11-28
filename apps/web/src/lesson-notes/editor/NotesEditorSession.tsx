import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import type { EditorView } from "@tiptap/pm/view";
import type { LessonNoteDraftResponse } from "@veolms/contracts";
import {
  fromDoc,
  TIPTAP_NODE as N,
  withFreshHeadingIds,
  type NoteHeading,
  type NotionImportResult,
} from "@veolms/lesson-notes";
import { useEffect, useMemo, useRef, useState } from "react";
import { useBlocker } from "react-router";
import { Button } from "../../components/Button";
import { ConfirmDeleteModal } from "../../ConfirmDeleteModal";
import { useBeforeUnloadWarning } from "../../hooks/useBeforeUnloadWarning";
import { useImportNotionImage } from "../../services/lesson-notes";
import {
  LEAVE_UNSAVED_NOTES,
  hasUnsavedLessonNotes,
  setLessonNotesUnsaved,
} from "../../store/unsavedLessonNotes";
import {
  NOTE_ROOT_CLASS,
  NoteBlocksProvider,
  type NoteBlocksEnvironment,
} from "../blocks";
import { NoteRenderer } from "../reader/NoteRenderer";
import { noteEditorExtensions } from "./extensions";
import { NotesLayoutPanel } from "./NotesLayoutPanel";
import { NotesToolbar } from "./NotesToolbar";
import { OwnerNoteMediaImage } from "./OwnerNoteMediaImage";
import {
  finishNotionPaste,
  NOTION_TOO_LARGE_MESSAGE,
  NOTION_UNREADABLE_MESSAGE,
  readNotionPaste,
} from "./pasteFromNotion";
import {
  isSvgFile,
  RASTER_BY_HAND_MESSAGE,
  svgPictureNode,
} from "./svgPictures";
import {
  currentNote,
  NOTES_SAVE_STATE_WORDS,
  useNotesSaving,
} from "./useNotesSaving";

const PLACEHOLDER = "Write the notes here, or paste a whole Notion page.";

const PASTE_RUNNING_MESSAGE =
  "A Notion paste is still being brought in. Paste again when it has finished.";

/** The headings in the editor now, for a table-of-contents block. */
function editorHeadings(editor: Editor): NoteHeading[] {
  const headings: NoteHeading[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === N.heading) {
      headings.push({
        id: (node.attrs.id as string | null) ?? `new-${headings.length}`,
        level: node.attrs.level as 1 | 2 | 3,
        text: node.textContent,
      });
      return false;
    }
    return true;
  });
  return headings;
}

function headingIdsOf(editor: Editor): Set<string> {
  return new Set(
    editorHeadings(editor)
      .map((heading) => heading.id)
      .filter((id) => !id.startsWith("new-")),
  );
}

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
  const [message, setMessage] = useState<string | null>(null);
  const [importing, setImporting] = useState<{
    finished: number;
    total: number;
  } | null>(null);
  // The running Notion paste, stopped when the editor closes.
  const pasteRun = useRef<AbortController | null>(null);
  const [preview, setPreview] = useState<ReturnType<typeof currentNote> | null>(
    null,
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [headings, setHeadings] = useState<NoteHeading[]>([]);
  const svgInputRef = useRef<HTMLInputElement | null>(null);
  const importImage = useImportNotionImage(courseId, lessonId);

  // The editor's callbacks are made once; they reach these through refs.
  const handlers = useRef({
    notionPaste: (_result: NotionImportResult, _view: EditorView) => {},
    svgFiles: (_files: File[], _at: number | null) => {},
    say: (_text: string) => {},
  });
  const pasteRunning = () => pasteRun.current !== null;
  const refuseWhilePasting = (event: Event) => {
    if (!pasteRunning()) return false;
    event.preventDefault();
    handlers.current.say(PASTE_RUNNING_MESSAGE);
    return true;
  };

  const extensions = useMemo(() => noteEditorExtensions(PLACEHOLDER), []);
  const editor = useEditor({
    extensions,
    content: initial ? fromDoc(initial.doc) : undefined,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: `${NOTE_ROOT_CLASS} flex min-h-64 flex-col gap-1.5 outline-none [&_.is-editor-empty:first-child]:before:pointer-events-none [&_.is-editor-empty:first-child]:before:float-left [&_.is-editor-empty:first-child]:before:h-0 [&_.is-editor-empty:first-child]:before:text-(--muted) [&_.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]`,
        "aria-label": "Lesson notes",
      },
      // While a Notion paste is brought in the editor is read-only, and
      // ProseMirror then skips its paste and drop handlers: these run first.
      handleDOMEvents: {
        paste: (_view, event) => refuseWhilePasting(event),
        drop: (_view, event) => refuseWhilePasting(event),
      },
      handlePaste: (view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []);
        if (files.length && files.every(isSvgFile)) {
          handlers.current.svgFiles(files, null);
          return true;
        }
        const paste = readNotionPaste(event.clipboardData);
        if (paste.kind === "none") return false;
        if (paste.kind === "unreadable") {
          handlers.current.say(NOTION_UNREADABLE_MESSAGE);
          return false;
        }
        if (paste.kind === "too-large") {
          event.preventDefault();
          handlers.current.say(NOTION_TOO_LARGE_MESSAGE);
          return true;
        }
        event.preventDefault();
        handlers.current.notionPaste(paste.result, view);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        const files = Array.from(event.dataTransfer?.files ?? []);
        if (moved || !files.length) return false;
        event.preventDefault();
        const svgs = files.filter(isSvgFile);
        if (svgs.length < files.length)
          handlers.current.say(RASTER_BY_HAND_MESSAGE);
        const at =
          view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ??
          null;
        if (svgs.length) handlers.current.svgFiles(svgs, at);
        return true;
      },
    },
  });

  const saving = useNotesSaving({
    editor,
    courseId,
    lessonId,
    initial,
    onNotice: setMessage,
  });

  handlers.current.say = setMessage;
  handlers.current.svgFiles = (files, at) => {
    if (!editor) return;
    void (async () => {
      // Read them all first, then put them in at once, in the order given.
      const pictures = await Promise.all(files.map(svgPictureNode));
      if (editor.isDestroyed) return;
      const problems = pictures.flatMap((picture) =>
        "problem" in picture ? [picture.problem] : [],
      );
      if (problems.length) setMessage(problems.join(" "));
      const nodes = pictures.flatMap((picture) =>
        "node" in picture ? [picture.node] : [],
      );
      if (!nodes.length) return;
      const chain = editor.chain().focus();
      (at === null
        ? chain.insertContent(nodes)
        : chain.insertContentAt(
            Math.min(at, editor.state.doc.content.size),
            nodes,
          )
      ).run();
    })();
  };
  handlers.current.notionPaste = (result) => {
    if (!editor || pasteRunning()) return;
    const run = new AbortController();
    pasteRun.current = run;
    const { from, to } = editor.state.selection;
    const wasEmpty = editor.isEmpty;
    editor.setEditable(false);
    setMessage(null);
    setImporting({ finished: 0, total: result.images.length });
    // Once the editor is closed (the run is aborted), nothing is touched.
    const open = () => !run.signal.aborted && !editor.isDestroyed;
    void finishNotionPaste(
      result,
      (image, signal) =>
        importImage.mutateAsync({
          body: {
            blockId: image.blockId,
            ...(image.spaceId ? { spaceId: image.spaceId } : {}),
            source: image.source,
          },
          signal,
        }),
      (finished, total) => setImporting({ finished, total }),
      run.signal,
    )
      .then(({ doc, report }) => {
        if (!open()) return;
        editor.setEditable(true);
        const fresh = withFreshHeadingIds(doc, headingIdsOf(editor));
        const json = fromDoc(fresh);
        if (wasEmpty) {
          editor.chain().setContent(json).focus("start").run();
        } else {
          editor
            .chain()
            .focus()
            .insertContentAt({ from, to }, json.content ?? [])
            .run();
        }
        setMessage(report);
      })
      .catch(() => {
        if (!open()) return;
        editor.setEditable(true);
        setMessage("The paste could not be finished. Try pasting again.");
      })
      .finally(() => {
        if (pasteRun.current !== run) return;
        pasteRun.current = null;
        if (!run.signal.aborted) setImporting(null);
      });
  };
  useEffect(
    () => () => {
      pasteRun.current?.abort();
      pasteRun.current = null;
    },
    [],
  );

  // A table of contents lists the headings as they are now.
  useEffect(() => {
    if (!editor) return undefined;
    let timer = 0;
    const refresh = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setHeadings(editorHeadings(editor)), 250);
    };
    setHeadings(editorHeadings(editor));
    editor.on("update", refresh);
    return () => {
      window.clearTimeout(timer);
      editor.off("update", refresh);
    };
  }, [editor]);

  const environment = useMemo<NoteBlocksEnvironment>(
    () => ({ MediaImage: OwnerNoteMediaImage, headings }),
    [headings],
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
          className="rounded-lg bg-rose-500/12 px-3 py-2 text-sm text-(--text)"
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
      {importing || message ? (
        <p role="status" className="text-sm text-(--text-secondary)">
          {importing
            ? importing.total
              ? `Fetching pictures: ${importing.finished} of ${importing.total} done.`
              : "Pasting from Notion…"
            : null}
          {importing && message ? " " : null}
          {message}
        </p>
      ) : null}

      <NoteBlocksProvider value={environment}>
        <div className={preview ? "hidden" : "flex flex-col gap-3"}>
          <div className="sticky top-0 z-10 rounded-lg border border-(--border) bg-(--surface) px-1.5 py-1">
            <NotesToolbar
              editor={editor}
              onChooseSvg={() => svgInputRef.current?.click()}
            />
          </div>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
            <div
              className={`min-w-0 rounded-xl border border-(--border) px-5 py-4 ${importing ? "opacity-60" : ""}`}
              aria-busy={importing ? true : undefined}
            >
              <EditorContent editor={editor} />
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
          <NoteRenderer doc={preview} MediaImage={OwnerNoteMediaImage} />
        </div>
      ) : null}

      <input
        ref={svgInputRef}
        type="file"
        accept=".svg,image/svg+xml"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          handlers.current.svgFiles(files, null);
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
  );
}
