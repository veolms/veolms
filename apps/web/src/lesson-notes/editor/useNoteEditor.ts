import { useEditor, type Editor } from "@tiptap/react";
import type { EditorView } from "@tiptap/pm/view";
import type {
  ImportNotionImageResponse,
  LessonNoteDoc,
} from "@veolms/contracts";
import {
  fromDoc,
  TIPTAP_NODE as N,
  withFreshHeadingIds,
  type NoteHeading,
  type NotionImage,
  type NotionImportResult,
} from "@veolms/lesson-notes";
import { useEffect, useMemo, useRef, useState } from "react";
import { NOTE_ROOT_CLASS } from "../blocks";
import { noteEditorExtensions } from "./extensions";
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

const PASTE_RUNNING_MESSAGE =
  "A Notion paste is still being brought in. Paste again when it has finished.";

const PLACEHOLDER_CLASS =
  "[&_.is-editor-empty:first-child]:before:pointer-events-none [&_.is-editor-empty:first-child]:before:float-left [&_.is-editor-empty:first-child]:before:h-0 [&_.is-editor-empty:first-child]:before:text-(--muted) [&_.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]";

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

export interface UseNoteEditorOptions {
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
  /** Ctrl/Cmd + Enter in the editor. */
  onModEnter?: () => void;
}

export interface NoteEditorState {
  editor: Editor | null;
  importing: { finished: number; total: number } | null;
  message: string | null;
  setMessage: (text: string | null) => void;
  headings: NoteHeading[];
  addSvgFiles: (files: File[], at: number | null) => void;
}

/**
 * The note editor and what it does with a paste or a drop: pictures from SVG
 * files, a whole Notion page (read-only while its pictures come in), and the
 * headings a table of contents lists.
 */
export function useNoteEditor(options: UseNoteEditorOptions): NoteEditorState {
  const { placeholder, ariaLabel, initialDoc, className, linkBlocks } = options;
  const [message, setMessage] = useState<string | null>(null);
  const [importing, setImporting] = useState<{
    finished: number;
    total: number;
  } | null>(null);
  const [headings, setHeadings] = useState<NoteHeading[]>([]);
  // The running Notion paste, stopped when the editor closes.
  const pasteRun = useRef<AbortController | null>(null);

  // The editor's callbacks are made once; they reach these through refs.
  const handlers = useRef({
    notionPaste: (_result: NotionImportResult, _view: EditorView) => {},
    svgFiles: (_files: File[], _at: number | null) => {},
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

  handlers.current.say = setMessage;
  handlers.current.modEnter = options.onModEnter;
  handlers.current.svgFiles = (files, at) => {
    if (!editor) return;
    // A Notion paste being brought in may replace the whole document.
    if (pasteRunning()) {
      setMessage(PASTE_RUNNING_MESSAGE);
      return;
    }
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
      options.importImage,
      (finished, total) => setImporting({ finished, total }),
      run.signal,
    )
      .then(({ doc, report }) => {
        if (!open()) return;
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

  return {
    editor,
    importing,
    message,
    setMessage,
    headings,
    addSvgFiles: (files, at) => handlers.current.svgFiles(files, at),
  };
}
