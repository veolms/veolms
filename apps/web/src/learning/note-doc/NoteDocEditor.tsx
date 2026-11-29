import { EditorContent } from "@tiptap/react";
import {
  LEARNING_NOTE_MAX_ATTACHMENTS,
  type LearningThreadAttachmentSummary,
  type LessonNoteDoc,
} from "@veolms/contracts";
import {
  noteMediaIds,
  toDoc,
  type NotionImage,
  type TiptapNode,
} from "@veolms/lesson-notes";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  NoteBlocksProvider,
  type NoteBlocksEnvironment,
} from "../../lesson-notes/blocks";
import { NotePasteStatus } from "../../lesson-notes/editor/NotePasteStatus";
import { NotesToolbar } from "../../lesson-notes/editor/NotesToolbar";
import { useNoteEditor } from "../../lesson-notes/editor/useNoteEditor";
import { useImportNoteImage } from "../../services/learning-interactions";
import type { DiscussionDraft } from "../discussion-editor/types";
import {
  NoteAttachmentImage,
  NoteAttachmentsProvider,
} from "./NoteAttachmentImage";
import { createNoteDocDraft } from "./noteDocDraft";
import { NoteDocEditorPlaceholder } from "./NoteDocEditorLazy";

const PLACEHOLDER = "Write a note, or paste a page from Notion.";

const EDITOR_CLASS = "flex min-h-34 flex-col gap-1.5 px-4 py-3 outline-none";

/** Added to a paste's report when some of its pictures did not fit. */
const PICTURE_LIMIT_REPORT = ` A note holds ${LEARNING_NOTE_MAX_ATTACHMENTS} pictures other than SVG; the rest are marked “Re-add this image”.`;

/** SVG by its file name (an address's query left out): kept in the note itself. */
function isSvgSource(source: string): boolean {
  return /\.svg$/iu.test(source.split(/[?#]/u)[0] ?? "");
}

/** A picture of the paste with no place left in the note: it is not asked for. */
class NoPictureSlotError extends Error {
  constructor() {
    super("The note holds no more pictures.");
    this.name = "NoPictureSlotError";
  }
}

export interface NoteDocEditorProps {
  courseId: string;
  lessonId: string;
  /** Read when the editor opens; later changes come from the editor. */
  initialDraft: DiscussionDraft;
  label: string;
  autoFocus?: boolean;
  onChange: (draft: DiscussionDraft) => void;
  /**
   * Once, when the editor has opened the draft: the note as the editor
   * holds it, which may be written a little differently from the stored
   * one. A later draft that equals it is unchanged.
   */
  onOpen?: (draft: DiscussionDraft) => void;
  /** True while a Notion paste brings its pictures in. */
  onBusyChange: (busy: boolean) => void;
  /** Ctrl or Cmd + Enter. */
  onSubmitShortcut: () => void;
}

/**
 * The composer's box for a note, the lesson notes' own editor: a learner
 * writes there, or pastes a whole Notion page, pictures and all. Raster
 * pictures become the learner's uploads, as many as a note holds; SVG
 * stays in the note. Loaded on its own (`NoteDocEditorLazy`).
 */
export default function NoteDocEditor({
  courseId,
  lessonId,
  initialDraft,
  label,
  autoFocus = false,
  onChange,
  onOpen,
  onBusyChange,
  onSubmitShortcut,
}: NoteDocEditorProps) {
  const importNoteImage = useImportNoteImage();
  const svgInputRef = useRef<HTMLInputElement | null>(null);
  // The pictures the note may draw: those it had, and each one a paste
  // brought in since. The editor's own callbacks read the ref.
  const [pictures, setPictures] = useState(
    () =>
      new Map(
        (initialDraft.noteAttachments ?? []).map((attachment) => [
          attachment.id,
          attachment,
        ]),
      ),
  );
  const picturesRef = useRef(pictures);
  const latestDoc = useRef<LessonNoteDoc>(
    initialDraft.noteDoc ?? { schemaVersion: 1, blocks: [] },
  );
  // How many more raster pictures the running paste may bring in.
  const pictureBudget = useRef<{ left: number; ranOut: boolean } | null>(null);
  const callbacks = useRef({ onChange, onOpen, onBusyChange });
  callbacks.current = { onChange, onOpen, onBusyChange };

  const addPicture = (attachment: LearningThreadAttachmentSummary) => {
    const next = new Map(picturesRef.current).set(attachment.id, attachment);
    picturesRef.current = next;
    setPictures(next);
  };

  const importImage = async (image: NotionImage, signal: AbortSignal) => {
    // The budget is set when the paste asks for its first picture, before
    // anything of it is in the note.
    const budget = (pictureBudget.current ??= {
      left:
        LEARNING_NOTE_MAX_ATTACHMENTS - noteMediaIds(latestDoc.current).length,
      ranOut: false,
    });
    let holdsSlot = false;
    const takeSlot = () => {
      if (budget.left <= 0) {
        budget.ranOut = true;
        throw new NoPictureSlotError();
      }
      budget.left -= 1;
      holdsSlot = true;
    };
    if (!isSvgSource(image.source)) takeSlot();
    try {
      const answer = await importNoteImage.mutateAsync({
        body: {
          courseId,
          lessonId,
          blockId: image.blockId,
          ...(image.spaceId ? { spaceId: image.spaceId } : {}),
          source: image.source,
        },
        signal,
      });
      if (answer.kind === "svg") {
        if (holdsSlot) budget.left += 1;
        holdsSlot = false;
        return answer;
      }
      // A picture named .svg that turned out to be another kind.
      if (!holdsSlot) takeSlot();
      holdsSlot = false;
      addPicture(answer.attachment);
      return answer;
    } catch (error) {
      // A picture that did not come in leaves its place to another.
      if (holdsSlot) budget.left += 1;
      throw error;
    }
  };

  const { editor, importing, message, setMessage, headings, addSvgFiles } =
    useNoteEditor({
      placeholder: PLACEHOLDER,
      ariaLabel: label,
      initialDoc: initialDraft.noteDoc ?? null,
      className: EDITOR_CLASS,
      importImage,
      onModEnter: onSubmitShortcut,
    });

  // Every change is the composer's draft at once.
  useEffect(() => {
    if (!editor) return undefined;
    const draftNow = () => {
      const doc = toDoc(editor.getJSON() as TiptapNode);
      latestDoc.current = doc;
      return createNoteDocDraft(doc, [...picturesRef.current.values()]);
    };
    callbacks.current.onOpen?.(draftNow());
    const report = () => callbacks.current.onChange(draftNow());
    editor.on("update", report);
    return () => {
      editor.off("update", report);
    };
  }, [editor]);

  useEffect(() => {
    if (autoFocus && editor) editor.commands.focus("end");
  }, [autoFocus, editor]);

  useEffect(() => {
    callbacks.current.onBusyChange(importing !== null);
  }, [importing]);
  useEffect(() => () => callbacks.current.onBusyChange(false), []);

  // A paste that ran out of places says so after its report.
  useEffect(() => {
    if (importing !== null || !pictureBudget.current) return;
    const { ranOut } = pictureBudget.current;
    pictureBudget.current = null;
    if (ranOut && message) setMessage(`${message}${PICTURE_LIMIT_REPORT}`);
  }, [importing, message, setMessage]);

  const environment = useMemo<NoteBlocksEnvironment>(
    () => ({ MediaImage: NoteAttachmentImage, headings }),
    [headings],
  );
  const attachments = useMemo(() => [...pictures.values()], [pictures]);

  if (!editor) return <NoteDocEditorPlaceholder />;

  return (
    <NoteAttachmentsProvider attachments={attachments}>
      <NoteBlocksProvider value={environment}>
        <div className="max-h-[50vh] overflow-y-auto overscroll-contain">
          <div className="sticky top-0 z-10 border-b border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--surface)_94%,var(--canvas))] px-1.5 py-1">
            <NotesToolbar
              editor={editor}
              onChooseSvg={() => svgInputRef.current?.click()}
            />
          </div>
          <div
            className={importing ? "opacity-60" : undefined}
            aria-busy={importing ? true : undefined}
          >
            <EditorContent editor={editor} />
          </div>
        </div>
        <div className="px-4 pb-2 empty:hidden">
          <NotePasteStatus importing={importing} message={message} />
        </div>
      </NoteBlocksProvider>
      <input
        ref={svgInputRef}
        type="file"
        accept=".svg,image/svg+xml"
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          addSvgFiles(files, null);
        }}
      />
    </NoteAttachmentsProvider>
  );
}
