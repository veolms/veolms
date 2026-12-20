import { useEditor, type Editor } from "@tiptap/react";
import type { Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type {
  ImportNotionImageResponse,
  LessonNoteDoc,
  NoteTimelinePicture,
} from "@veolms/contracts";
import {
  fromDoc,
  TIPTAP_NODE as N,
  withFreshHeadingIds,
  type NoteHeading,
  type NotionImage,
  type TiptapNode,
  type NotionImportResult,
} from "@veolms/lesson-notes";
import { useEffect, useMemo, useRef, useState } from "react";
import { NOTE_ROOT_CLASS } from "../blocks";
import { noteEditorExtensions } from "./extensions";
import { blockSpot } from "./extensions/blockSpot";
import {
  finishNotionPaste,
  NOTION_TOO_LARGE_MESSAGE,
  NOTION_UNREADABLE_MESSAGE,
  readNotionPaste,
} from "./pasteFromNotion";
import {
  isRasterPicture,
  notePictureFromFile,
  PICTURE_FILE_ACCEPT,
  pictureAltOf,
  UPLOADING_PICTURE_MESSAGE,
  type uploadNotePicture,
} from "./notePictureUpload";
import {
  isSvgFile,
  RASTER_BY_HAND_MESSAGE,
  svgPictureNode,
} from "./svgPictures";

const PASTE_RUNNING_MESSAGE =
  "A Notion paste is still being brought in. Paste again when it has finished.";

const PLACEHOLDER_CLASS =
  "[&_.is-editor-empty:first-child]:before:pointer-events-none [&_.is-editor-empty:first-child]:before:float-left [&_.is-editor-empty:first-child]:before:h-0 [&_.is-editor-empty:first-child]:before:text-(--muted) [&_.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]";

/**
 * The headings in the editor now, for a table-of-contents block. An idea
 * counts as a heading 1 named by its question, as the reader lists it.
 */
function editorHeadings(editor: Editor): NoteHeading[] {
  const headings: NoteHeading[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === N.idea) {
      headings.push({
        id: (node.attrs.id as string | null) ?? `new-${headings.length}`,
        level: 1,
        text: node.firstChild?.textContent ?? "",
      });
      return true;
    }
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

/**
 * Puts blocks in at `at`, or at the cursor when `at` is null. A spot in a
 * timeline event's line or an idea's question cannot hold a block, so they
 * go after the timeline, or first in the idea's body, instead.
 */
function insertBlocks(editor: Editor, nodes: TiptapNode[], at: number | null) {
  const { doc, selection } = editor.state;
  const pos = at === null ? null : Math.min(at, doc.content.size);
  const spot = blockSpot(pos === null ? selection.$from : doc.resolve(pos));
  const target = spot ?? pos;
  const chain = editor.chain().focus();
  (target === null
    ? chain.insertContent(nodes)
    : chain.insertContentAt(target, nodes)
  ).run();
}

/**
 * Follows a position through every change made from now on, so what is put
 * there after a wait (an upload) lands where it was meant to. Null stays
 * null: the cursor at the time of inserting is used then.
 */
function followPosition(editor: Editor, at: number | null) {
  let pos = at;
  if (pos === null) return { now: () => null, stop: () => {} };
  const onTransaction = ({ transaction }: { transaction: Transaction }) => {
    if (pos !== null) pos = transaction.mapping.map(pos);
  };
  editor.on("transaction", onTransaction);
  return {
    now: () => pos,
    stop: () => editor.off("transaction", onTransaction),
  };
}

const LOCKED_MESSAGE =
  "These notes wait to be deleted, so it was not added. Bring them back first.";

export interface UseNoteEditorOptions {
  /**
   * True while the note may not change (notes waiting to be deleted): a
   * picture or a paste that finishes then is not put in, and a paste does
   * not make the editor editable again.
   */
  isLocked?: () => boolean;
  placeholder: string;
  ariaLabel: string;
  initialDoc: LessonNoteDoc | null;
  importImage: (
    image: NotionImage,
    signal: AbortSignal,
  ) => Promise<ImportNotionImageResponse>;
  /** Classes added to the editable root after NOTE_ROOT_CLASS and the placeholder classes. */
  className?: string;
  /** Quiz and lab blocks: a lesson's own notes only, never personal notes. */
  linkBlocks?: boolean;
  /**
   * Given only for a lesson's own notes: PNG, JPEG, GIF and WebP pictures
   * are uploaded. Without it only SVG pictures are added by hand.
   */
  uploadPicture?: typeof uploadNotePicture;
  /** Ctrl/Cmd + Enter in the editor. */
  onModEnter?: () => void;
  /**
   * Room kept above the cursor when the editor scrolls to it, in px: for a
   * bar that stays on top of the note while it scrolls.
   */
  scrollMarginTop?: number;
}

export interface NoteEditorState {
  editor: Editor | null;
  importing: { finished: number; total: number } | null;
  message: string | null;
  setMessage: (text: string | null) => void;
  headings: NoteHeading[];
  addSvgFiles: (files: File[], at: number | null) => void;
  /** Adds SVG and, with `uploadPicture`, raster pictures. */
  addPictureFiles: (files: File[], at: number | null) => void;
  /**
   * Opens the file picker for one picture and hands it over once it is
   * read or uploaded. Does nothing without `uploadPicture`. `onSettled`
   * runs once at the end whatever happened: picked, cancelled, failed or
   * held back by a running paste.
   */
  choosePicture: (
    onPicked: (picture: NoteTimelinePicture) => void,
    onSettled?: () => void,
  ) => void;
}

/**
 * The note editor and what it does with a paste or a drop: pictures from SVG
 * files, a whole Notion page (read-only while its pictures come in), and the
 * headings a table of contents lists.
 */
export function useNoteEditor(options: UseNoteEditorOptions): NoteEditorState {
  const {
    placeholder,
    ariaLabel,
    initialDoc,
    className,
    linkBlocks,
    scrollMarginTop,
  } = options;
  const [message, setMessage] = useState<string | null>(null);
  const [importing, setImporting] = useState<{
    finished: number;
    total: number;
  } | null>(null);
  const [headings, setHeadings] = useState<NoteHeading[]>([]);
  // The running Notion paste, stopped when the editor closes.
  const pasteRun = useRef<AbortController | null>(null);
  // The picture uploads running, stopped when the editor closes.
  const uploads = useRef(new Set<AbortController>());

  // The editor's callbacks are made once; they reach these through refs.
  const handlers = useRef({
    notionPaste: (_result: NotionImportResult, _view: EditorView) => {},
    svgFiles: (_files: File[], _at: number | null) => {},
    pictureFiles: (_files: File[], _at: number | null) => {},
    say: (_text: string) => {},
    modEnter: undefined as (() => void) | undefined,
  });
  const pasteRunning = () => pasteRun.current !== null;
  const refuseWhilePasting = (event: Event) => {
    if (!pasteRunning()) return false;
    event.preventDefault();
    handlers.current.say(PASTE_RUNNING_MESSAGE);
    return true;
  };

  const extensions = useMemo(
    () => noteEditorExtensions(placeholder, { linkBlocks }),
    [placeholder, linkBlocks],
  );
  const editor = useEditor({
    extensions,
    content: initialDoc ? fromDoc(initialDoc) : undefined,
    immediatelyRender: false,
    editorProps: {
      ...(scrollMarginTop
        ? {
            scrollMargin: {
              top: scrollMarginTop,
              bottom: 5,
              left: 5,
              right: 5,
            },
            scrollThreshold: {
              top: scrollMarginTop,
              bottom: 0,
              left: 0,
              right: 0,
            },
          }
        : {}),
      attributes: {
        class: [NOTE_ROOT_CLASS, PLACEHOLDER_CLASS, className]
          .filter(Boolean)
          .join(" "),
        "aria-label": ariaLabel,
      },
      // While a Notion paste is brought in the editor is read-only, and
      // ProseMirror then skips its paste and drop handlers: these run first.
      handleDOMEvents: {
        paste: (_view, event) => refuseWhilePasting(event),
        drop: (_view, event) => refuseWhilePasting(event),
      },
      handleKeyDown: (_view, event) => {
        const modEnter = handlers.current.modEnter;
        if (
          !modEnter ||
          event.key !== "Enter" ||
          !(event.ctrlKey || event.metaKey)
        )
          return false;
        event.preventDefault();
        modEnter();
        return true;
      },
      handlePaste: (view, event) => {
        const files = Array.from(event.clipboardData?.files ?? []);
        if (options.uploadPicture && files.length) {
          if (files.every((file) => isSvgFile(file) || isRasterPicture(file))) {
            event.preventDefault();
            handlers.current.pictureFiles(files, null);
            return true;
          }
        } else if (files.length && files.every(isSvgFile)) {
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
        const at =
          view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ??
          null;
        if (options.uploadPicture) {
          handlers.current.pictureFiles(files, at);
          return true;
        }
        const svgs = files.filter(isSvgFile);
        if (svgs.length < files.length)
          handlers.current.say(RASTER_BY_HAND_MESSAGE);
        if (svgs.length) handlers.current.svgFiles(svgs, at);
        return true;
      },
    },
  });

  handlers.current.say = setMessage;
  handlers.current.modEnter = options.onModEnter;
  handlers.current.svgFiles = (files, at) => {
    if (!editor) return;
    // A Notion paste being brought in may replace the whole document.
    if (pasteRunning()) {
      setMessage(PASTE_RUNNING_MESSAGE);
      return;
    }
    const place = followPosition(editor, at);
    void (async () => {
      // Read them all first, then put them in at once, in the order given.
      const pictures = await Promise.all(files.map(svgPictureNode));
      if (editor.isDestroyed) return;
      if (pasteRunning()) {
        setMessage(PASTE_RUNNING_MESSAGE);
        return;
      }
      const problems = pictures.flatMap((picture) =>
        "problem" in picture ? [picture.problem] : [],
      );
      if (problems.length) setMessage(problems.join(" "));
      const nodes = pictures.flatMap((picture) =>
        "node" in picture ? [picture.node] : [],
      );
      if (!nodes.length) return;
      if (options.isLocked?.()) {
        setMessage(LOCKED_MESSAGE);
        return;
      }
      insertBlocks(editor, nodes, place.now());
    })().finally(place.stop);
  };
  handlers.current.pictureFiles = (files, at) => {
    const upload = options.uploadPicture;
    if (!editor || !upload) return;
    if (pasteRunning()) {
      setMessage(PASTE_RUNNING_MESSAGE);
      return;
    }
    const run = new AbortController();
    uploads.current.add(run);
    setMessage(UPLOADING_PICTURE_MESSAGE);
    // A drop's spot moves with what is typed while the pictures upload.
    const place = followPosition(editor, at);
    void (async () => {
      try {
        // Read or upload them all first, then put them in at once, in order.
        const pictures = await Promise.all(
          files.map(async (file) => {
            const picture = await notePictureFromFile(file, upload, run.signal);
            return { file, picture };
          }),
        );
        if (run.signal.aborted || editor.isDestroyed) return;
        const problems: string[] = [];
        const nodes: TiptapNode[] = [];
        for (const { file, picture } of pictures) {
          if ("problem" in picture) {
            problems.push(picture.problem);
            continue;
          }
          nodes.push({
            type: N.image,
            attrs: {
              mediaId: "mediaId" in picture ? picture.mediaId : null,
              svg: "svg" in picture ? picture.svg : null,
              alt: pictureAltOf(file),
              caption: null,
              width: 1,
              align: "center",
            },
          });
        }
        // Say what went wrong, or clear the uploading line.
        setMessage(problems.length ? problems.join(" ") : null);
        if (!nodes.length) return;
        if (pasteRunning()) {
          setMessage(PASTE_RUNNING_MESSAGE);
          return;
        }
        if (options.isLocked?.()) {
          setMessage(LOCKED_MESSAGE);
          return;
        }
        insertBlocks(editor, nodes, place.now());
      } finally {
        place.stop();
        uploads.current.delete(run);
      }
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
      options.importImage,
      (finished, total) => setImporting({ finished, total }),
      run.signal,
    )
      .then(({ doc, report }) => {
        if (!open()) return;
        if (options.isLocked?.()) {
          setMessage(LOCKED_MESSAGE);
          return;
        }
        editor.setEditable(true);
        const fresh = withFreshHeadingIds(doc, headingIdsOf(editor));
        const json = fromDoc(fresh);
        // Replace only a document still empty now: anything put in while
        // the paste was brought in stays.
        if (wasEmpty && editor.isEmpty) {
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
        if (!options.isLocked?.()) editor.setEditable(true);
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
      for (const run of uploads.current) run.abort();
      uploads.current.clear();
    },
    [],
  );

  const choosePicture = (
    onPicked: (picture: NoteTimelinePicture) => void,
    onSettled?: () => void,
  ) => {
    let settled = false;
    const settle = () => {
      if (settled) return;
      settled = true;
      onSettled?.();
    };
    const upload = options.uploadPicture;
    if (!upload) {
      settle();
      return;
    }
    const input = document.createElement("input");
    input.type = "file";
    input.accept = PICTURE_FILE_ACCEPT;
    // Closing the file picker without a file.
    input.addEventListener("cancel", settle);
    input.addEventListener("change", () => {
      const file = input.files?.[0];
      if (!file) {
        settle();
        return;
      }
      // A Notion paste being brought in may move what the picture is for.
      if (pasteRunning()) {
        setMessage(PASTE_RUNNING_MESSAGE);
        settle();
        return;
      }
      const run = new AbortController();
      uploads.current.add(run);
      setMessage(UPLOADING_PICTURE_MESSAGE);
      void notePictureFromFile(file, upload, run.signal)
        .then((picture) => {
          if (run.signal.aborted) return;
          if ("problem" in picture) {
            setMessage(picture.problem);
            return;
          }
          if (pasteRunning()) {
            setMessage(PASTE_RUNNING_MESSAGE);
            return;
          }
          setMessage(null);
          onPicked(picture);
        })
        .finally(() => {
          uploads.current.delete(run);
          settle();
        });
    });
    input.click();
  };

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

  return {
    editor,
    importing,
    message,
    setMessage,
    headings,
    addSvgFiles: (files, at) => handlers.current.svgFiles(files, at),
    addPictureFiles: (files, at) => handlers.current.pictureFiles(files, at),
    choosePicture,
  };
}
