import { CaretRightIcon as CaretRight } from "@phosphor-icons/react/CaretRight";
import { ImageSquareIcon as ImageSquare } from "@phosphor-icons/react/ImageSquare";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as PmNode } from "@tiptap/pm/model";
import {
  NodeViewContent,
  NodeViewWrapper,
  useEditorState,
  type ReactNodeViewProps,
} from "@tiptap/react";
import type { NoteTimelinePicture } from "@veolms/contracts";
import {
  countWords,
  NOTE_IDEA_WORD_HINT,
  TIPTAP_NODE as N,
  type TiptapNode,
} from "@veolms/lesson-notes";
import { createContext, useContext } from "react";
import { EDITOR_BODY_CLASS } from "./editorClasses";

/*
 * What an idea and its Go deeper fold show in the editor, around the text
 * typed in them: the idea's label and word count, and the fold's line.
 */

/**
 * Opens the picture chooser for an idea's "Add a picture or diagram". Only
 * the lesson studio gives it (`useNoteEditor`'s `choosePicture`).
 */
type ChoosePicture = (
  onPicked: (picture: NoteTimelinePicture) => void,
  onSettled?: () => void,
) => void;
const IdeaPictureContext = createContext<ChoosePicture | null>(null);
export const IdeaPictureProvider = IdeaPictureContext.Provider;
/** The picture chooser, or null where pictures cannot be added by hand. */
export const useChoosePicture = () => useContext(IdeaPictureContext);

/** Blocks that already show something to look at, first in an idea. */
const VISUAL_FIRST = new Set<string>([
  N.image,
  N.codeBlock,
  N.columns,
  N.timeline,
]);

const SMALL_BUTTON_CLASS =
  "inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold text-(--text-secondary) transition-colors hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)";

/** "n of N" for the idea at `pos`, from the document's top-level ideas. */
function ideaPlace(
  doc: PmNode,
  pos: number | undefined,
): { number: number; total: number } {
  let number = 0;
  let total = 0;
  doc.forEach((child, offset) => {
    if (child.type.name !== N.idea) return;
    total += 1;
    if (offset === pos) number = total;
  });
  return { number, total };
}

/** The words a learner reads before the fold: the question and the blocks. */
function ideaWords(idea: PmNode): number {
  const parts: string[] = [];
  idea.forEach((child) => {
    if (child.type.name === N.ideaDeeper) return;
    parts.push(child.textBetween(0, child.content.size, " ", " "));
  });
  return countWords(parts.join(" "));
}

function pictureNode(picture: NoteTimelinePicture): TiptapNode {
  return {
    type: N.image,
    attrs: {
      mediaId: "mediaId" in picture ? picture.mediaId : null,
      svg: "svg" in picture ? picture.svg : null,
      alt: picture.alt,
      caption: null,
      width: 1,
      align: "center",
    },
  };
}

export function IdeaView({ node, editor, getPos }: ReactNodeViewProps) {
  const choosePicture = useContext(IdeaPictureContext);
  // Counted live: another idea added or removed changes this one's number.
  const place = useEditorState({
    editor,
    selector: ({ editor: current }) => ideaPlace(current.state.doc, getPos()),
  });
  const words = ideaWords(node);
  const first = node.childCount > 1 ? node.child(1) : null;
  const showAddPicture =
    choosePicture !== null && !(first && VISUAL_FIRST.has(first.type.name));

  // Nothing while the editor is read-only (a Notion paste is brought in):
  // a change then would move where the paste lands.
  const addPicture = () => {
    if (!editor.isEditable) return;
    choosePicture?.((picture) => {
      const pos = getPos();
      if (pos === undefined || editor.isDestroyed || !editor.isEditable) {
        return;
      }
      const idea = editor.state.doc.nodeAt(pos);
      if (idea?.type.name !== N.idea || !idea.firstChild) return;
      // First in the idea: right after the question.
      editor
        .chain()
        .insertContentAt(
          pos + 1 + idea.firstChild.nodeSize,
          pictureNode(picture),
        )
        .run();
    });
  };

  return (
    <NodeViewWrapper className="my-2 rounded-xl border border-(--border) px-4 py-3">
      <div
        contentEditable={false}
        className="mb-1.5 flex flex-wrap items-center justify-between gap-2"
      >
        <p className="text-sm font-medium text-(--muted)">
          {place.number > 0 ? `Idea ${place.number} of ${place.total} · ` : ""}
          {words === 1 ? "1 word" : `${words} words`}
          {words > NOTE_IDEA_WORD_HINT ? (
            <span className="text-amber-500">
              {` · aim for ${NOTE_IDEA_WORD_HINT} or fewer`}
            </span>
          ) : null}
        </p>
        {showAddPicture ? (
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={addPicture}
            className={SMALL_BUTTON_CLASS}
          >
            <ImageSquare size={14} aria-hidden="true" />
            Add a picture or diagram
          </button>
        ) : null}
      </div>
      <NodeViewContent className={EDITOR_BODY_CLASS} />
    </NodeViewWrapper>
  );
}

export function IdeaDeeperView({ node, editor, getPos }: ReactNodeViewProps) {
  // One step: undo brings the fold back with its blocks. Nothing while the
  // editor is read-only (a Notion paste is brought in).
  const remove = () => {
    const pos = getPos();
    if (!editor.isEditable || pos === undefined) return;
    editor
      .chain()
      .command(({ tr }) => {
        closeHistory(tr);
        tr.delete(pos, pos + node.nodeSize);
        return true;
      })
      .run();
  };
  return (
    <NodeViewWrapper className="mt-2 border-t border-(--border) pt-2">
      <div
        contentEditable={false}
        className="mb-1.5 flex flex-wrap items-center justify-between gap-2"
      >
        <span className="flex items-center gap-1.5 text-[0.95rem] font-medium text-(--muted)">
          <CaretRight size={14} weight="bold" aria-hidden="true" />
          Go deeper
        </span>
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={remove}
          className={SMALL_BUTTON_CLASS}
        >
          Remove Go deeper
        </button>
      </div>
      <NodeViewContent className={`text-[0.93rem] ${EDITOR_BODY_CLASS}`} />
    </NodeViewWrapper>
  );
}
