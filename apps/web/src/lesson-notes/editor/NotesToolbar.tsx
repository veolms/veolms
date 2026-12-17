import { ArrowClockwiseIcon as ArrowClockwise } from "@phosphor-icons/react/ArrowClockwise";
import { ArrowCounterClockwiseIcon as ArrowCounterClockwise } from "@phosphor-icons/react/ArrowCounterClockwise";
import { BookmarkSimpleIcon as BookmarkSimple } from "@phosphor-icons/react/BookmarkSimple";
import { CaretCircleDoubleDownIcon as CaretCircleDoubleDown } from "@phosphor-icons/react/CaretCircleDoubleDown";
import { CaretCircleRightIcon as CaretCircleRight } from "@phosphor-icons/react/CaretCircleRight";
import { ClockCounterClockwiseIcon as ClockCounterClockwise } from "@phosphor-icons/react/ClockCounterClockwise";
import { CodeIcon as Code } from "@phosphor-icons/react/Code";
import { CodeBlockIcon as CodeBlock } from "@phosphor-icons/react/CodeBlock";
import { ColumnsIcon as Columns } from "@phosphor-icons/react/Columns";
import { FrameCornersIcon as FrameCorners } from "@phosphor-icons/react/FrameCorners";
import { ImageSquareIcon as ImageSquare } from "@phosphor-icons/react/ImageSquare";
import { LightbulbIcon as Lightbulb } from "@phosphor-icons/react/Lightbulb";
import { LinkSimpleIcon as LinkSimple } from "@phosphor-icons/react/LinkSimple";
import { ListBulletsIcon as ListBullets } from "@phosphor-icons/react/ListBullets";
import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import { ListDashesIcon as ListDashes } from "@phosphor-icons/react/ListDashes";
import { ListNumbersIcon as ListNumbers } from "@phosphor-icons/react/ListNumbers";
import { MathOperationsIcon as MathOperations } from "@phosphor-icons/react/MathOperations";
import { MinusIcon as Minus } from "@phosphor-icons/react/Minus";
import { NumberCircleOneIcon as NumberCircleOne } from "@phosphor-icons/react/NumberCircleOne";
import { QuotesIcon as Quotes } from "@phosphor-icons/react/Quotes";
import { TableIcon as Table } from "@phosphor-icons/react/Table";
import { TextBIcon as TextB } from "@phosphor-icons/react/TextB";
import { TextHOneIcon as TextHOne } from "@phosphor-icons/react/TextHOne";
import { TextHThreeIcon as TextHThree } from "@phosphor-icons/react/TextHThree";
import { TextHTwoIcon as TextHTwo } from "@phosphor-icons/react/TextHTwo";
import { TextItalicIcon as TextItalic } from "@phosphor-icons/react/TextItalic";
import { TextStrikethroughIcon as TextStrikethrough } from "@phosphor-icons/react/TextStrikethrough";
import { TextUnderlineIcon as TextUnderline } from "@phosphor-icons/react/TextUnderline";
import {
  useEditorState,
  type ChainedCommands,
  type Editor,
  type JSONContent,
} from "@tiptap/react";
import { isAllowedNoteLink, noteEmbedProviderForUrl } from "@veolms/contracts";
import { TIPTAP_MARK as M, TIPTAP_NODE as N } from "@veolms/lesson-notes";
import { useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../../components/ui/popover";
import { blockSpot } from "./extensions/blockSpot";
import { equalWidths } from "./extensions/columns";
import {
  canAddIdeaDeeper,
  IDEAS_AT_TOP_MESSAGE,
  ideaToolSpot,
} from "./extensions/idea";
import { planTurnIntoIdea } from "./extensions/turnIntoIdea";
import {
  EMBED_ADDRESS_PROBLEM,
  LINK_ADDRESS_PROBLEM,
  withScheme,
} from "./noteAddresses";
import { NotesAddressTool } from "./NotesAddressTool";
import { NoteLinkTools } from "./NoteLinkPicker";
import { NotesColorPicker } from "./NotesColorPicker";
import { MAX_COLUMNS, MIN_COLUMNS } from "./settings/commands";
import {
  notesToolClass,
  NotesToolButton,
  NotesToolDivider,
  NotesToolsOrientationProvider,
  useNotesToolPopoverSide,
  type NotesToolsOrientation,
} from "./NotesToolButton";

/** The column counts a new columns block can start with. */
const COLUMN_COUNTS = Array.from(
  { length: MAX_COLUMNS - MIN_COLUMNS + 1 },
  (_, index) => MIN_COLUMNS + index,
);

/**
 * Puts a block in at the cursor (`atCursor`, or `content` as it is). When
 * the cursor's line cannot hold a block (a timeline event's line, an idea's
 * question), `content` goes where it can instead: after the timeline, or
 * first in the idea's body.
 */
function insertBlock(
  editor: Editor,
  content: JSONContent,
  atCursor?: (chain: ChainedCommands) => ChainedCommands,
): boolean {
  const spot = blockSpot(editor.state.selection.$from);
  const chain = editor.chain().focus();
  if (spot !== null) return chain.insertContentAt(spot, content).run();
  return (atCursor ? atCursor(chain) : chain.insertContent(content)).run();
}

/** An empty 3 by 3 table without a header row, as the Table tool makes it. */
const EMPTY_TABLE: JSONContent = {
  type: N.table,
  content: Array.from({ length: 3 }, () => ({
    type: N.tableRow,
    content: Array.from({ length: 3 }, () => ({
      type: N.tableCell,
      content: [{ type: N.paragraph }],
    })),
  })),
};

function ColumnsTool({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const side = useNotesToolPopoverSide();
  const insert = (count: number) => {
    insertBlock(editor, {
      type: N.columns,
      attrs: { widths: equalWidths(count), gap: 16, stackOrder: "normal" },
      content: Array.from({ length: count }, () => ({
        type: N.column,
        content: [{ type: N.paragraph }],
      })),
    });
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        type="button"
        title="Columns"
        aria-label="Columns"
        onMouseDown={(event) => event.preventDefault()}
        className={notesToolClass(open)}
      >
        <Columns size={17} aria-hidden="true" />
      </PopoverTrigger>
      {open ? (
        <PopoverContent
          align="start"
          side={side}
          className="flex w-auto max-w-[calc(100vw-1rem)] flex-wrap gap-1 p-2"
        >
          {COLUMN_COUNTS.map((count) => (
            <button
              key={count}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => insert(count)}
              className="h-8 shrink-0 rounded-md px-3 text-sm font-semibold whitespace-nowrap text-(--text-secondary) hover:bg-(--hover) hover:text-(--text)"
            >
              {count} columns
            </button>
          ))}
        </PopoverContent>
      ) : null}
    </Popover>
  );
}

/**
 * The "One idea" group, for a lesson's own notes: an idea (or turn the
 * heading at the cursor into one), its Go deeper fold, a timeline, a picture, and the
 * quiz and lab blocks.
 */
function OneIdeaTools({
  editor,
  onChoosePicture,
  onMessage,
  courseId,
  lessonId,
  vertical,
}: {
  editor: Editor;
  onChoosePicture: () => void;
  onMessage?: (text: string) => void;
  courseId: string;
  lessonId: string;
  vertical: boolean;
}) {
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      spot: ideaToolSpot(current.state),
      canDeeper: canAddIdeaDeeper(current.state),
      canTimeline: current.can().insertTimeline(),
    }),
  });
  const chain = () => editor.chain().focus();
  return (
    <div
      role="group"
      aria-label="One idea"
      className={`flex items-center gap-0.5 ${vertical ? "flex-col" : ""}`}
    >
      <NotesToolButton
        label={state.spot === "turn" ? "Turn into idea" : "Idea"}
        tooltip={state.spot === "blocked" ? IDEAS_AT_TOP_MESSAGE : undefined}
        disabled={state.spot === "blocked"}
        onClick={() => {
          if (state.spot !== "turn") {
            chain().insertIdea().run();
            return;
          }
          // A section that saving would change is left alone, with words why.
          const plan = planTurnIntoIdea(editor.state);
          if (plan && "problem" in plan) {
            onMessage?.(plan.problem);
            return;
          }
          chain().turnIntoIdea().run();
        }}
      >
        <NumberCircleOne size={17} />
      </NotesToolButton>
      <NotesToolButton
        label="Go deeper"
        disabled={!state.canDeeper}
        onClick={() => chain().addIdeaDeeper().run()}
      >
        <CaretCircleDoubleDown size={17} />
      </NotesToolButton>
      <NotesToolButton
        label="Timeline"
        disabled={!state.canTimeline}
        onClick={() => chain().insertTimeline().run()}
      >
        <ClockCounterClockwise size={17} />
      </NotesToolButton>
      <NotesToolButton label="Picture" onClick={onChoosePicture}>
        <ImageSquare size={17} />
      </NotesToolButton>
      <NoteLinkTools editor={editor} courseId={courseId} lessonId={lessonId} />
    </div>
  );
}

/** A bookmark's first title: the address's site, until one is written. */
function bookmarkTitle(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || url;
  } catch {
    return url;
  }
}

/** Chooses the last `type` block before the cursor (one just put in). */
function chooseBlockBeforeCursor(editor: Editor, type: string) {
  const { from } = editor.state.selection;
  let found: number | null = null;
  editor.state.doc.nodesBetween(0, from, (node, pos) => {
    if (node.type.name === type && pos + node.nodeSize <= from) found = pos;
    return true;
  });
  if (found !== null) editor.chain().setNodeSelection(found).run();
}

/** Undo and redo, as tools: in the bar, or above the note on the page. */
export function NotesUndoRedo({ editor }: { editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      canUndo: current.can().undo(),
      canRedo: current.can().redo(),
    }),
  });
  const chain = () => editor.chain().focus();
  return (
    <>
      <NotesToolButton
        label="Undo"
        disabled={!state.canUndo}
        onClick={() => chain().undo().run()}
      >
        <ArrowCounterClockwise size={17} />
      </NotesToolButton>
      <NotesToolButton
        label="Redo"
        disabled={!state.canRedo}
        onClick={() => chain().redo().run()}
      >
        <ArrowClockwise size={17} />
      </NotesToolButton>
    </>
  );
}

/**
 * The tools for writing notes: text styles, blocks, and what can be put
 * in. What the selected block looks like is set in the layout panel.
 */
export function NotesToolbar({
  editor,
  onChooseSvg,
  lessonTools,
  orientation = "horizontal",
  nowrap = false,
}: {
  editor: Editor;
  onChooseSvg: () => void;
  /**
   * A bar along the top (the default), or a rail down the side as on the
   * Edit lesson page. The rail leaves out undo and redo (the page shows
   * them above the note) and adds an equation and a bookmark.
   */
  orientation?: NotesToolsOrientation;
  /** One row that scrolls sideways instead of wrapping (a phone). */
  nowrap?: boolean;
  /**
   * Given only for a lesson's own notes: adds the "One idea" group (ideas,
   * pictures, quizzes and labs). A learner's personal note has none of it.
   * `onMessage` puts a line in the editor's status (why a tool did nothing).
   */
  lessonTools?: {
    courseId: string;
    lessonId: string;
    onMessage?: (text: string) => void;
  };
}) {
  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      h1: current.isActive(N.heading, { level: 1 }),
      h2: current.isActive(N.heading, { level: 2 }),
      h3: current.isActive(N.heading, { level: 3 }),
      bold: current.isActive(M.bold),
      italic: current.isActive(M.italic),
      underline: current.isActive(M.underline),
      strike: current.isActive(M.strike),
      code: current.isActive(M.code),
      link: current.isActive(M.link),
      href: (current.getAttributes(M.link).href as string | undefined) ?? "",
      bulletList: current.isActive(N.bulletList),
      orderedList: current.isActive(N.orderedList),
      taskList: current.isActive(N.taskList),
      quote: current.isActive(N.blockquote),
      codeBlock: current.isActive(N.codeBlock),
    }),
  });

  const chain = () => editor.chain().focus();
  const vertical = orientation === "vertical";

  return (
    <NotesToolsOrientationProvider value={orientation}>
      <div
        role="toolbar"
        aria-label="Notes formatting"
        aria-orientation={orientation}
        className={
          vertical
            ? "flex flex-col items-center gap-0.5"
            : `flex items-center gap-0.5 ${nowrap ? "w-max" : "flex-wrap"}`
        }
      >
        {vertical ? null : (
          <>
            <NotesUndoRedo editor={editor} />
            <NotesToolDivider />
          </>
        )}
        <NotesToolButton
          label="Heading 1"
          active={state.h1}
          onClick={() => chain().toggleHeading({ level: 1 }).run()}
        >
          <TextHOne size={17} />
        </NotesToolButton>
        <NotesToolButton
          label="Heading 2"
          active={state.h2}
          onClick={() => chain().toggleHeading({ level: 2 }).run()}
        >
          <TextHTwo size={17} />
        </NotesToolButton>
        <NotesToolButton
          label="Heading 3"
          active={state.h3}
          onClick={() => chain().toggleHeading({ level: 3 }).run()}
        >
          <TextHThree size={17} />
        </NotesToolButton>
        <NotesToolDivider />
        <NotesToolButton
          label="Bold"
          active={state.bold}
          onClick={() => chain().toggleBold().run()}
        >
          <TextB size={17} weight="bold" />
        </NotesToolButton>
        <NotesToolButton
          label="Italic"
          active={state.italic}
          onClick={() => chain().toggleItalic().run()}
        >
          <TextItalic size={17} />
        </NotesToolButton>
        <NotesToolButton
          label="Underline"
          active={state.underline}
          onClick={() => chain().toggleUnderline().run()}
        >
          <TextUnderline size={17} />
        </NotesToolButton>
        <NotesToolButton
          label="Strikethrough"
          active={state.strike}
          onClick={() => chain().toggleStrike().run()}
        >
          <TextStrikethrough size={17} />
        </NotesToolButton>
        <NotesToolButton
          label="Inline code"
          active={state.code}
          onClick={() => chain().toggleMark(M.code).run()}
        >
          <Code size={17} />
        </NotesToolButton>
        <NotesAddressTool
          label="Link"
          icon={<LinkSimple size={17} aria-hidden="true" />}
          active={state.link}
          initialValue={state.href}
          placeholder="https://"
          applyLabel="Apply"
          onApply={(address) => {
            const href = withScheme(address);
            if (!isAllowedNoteLink(href)) {
              return LINK_ADDRESS_PROBLEM;
            }
            // A link needs words: with nothing selected, outside a link,
            // there is nothing to put it on.
            if (editor.state.selection.empty && !editor.isActive(M.link)) {
              return "Select the text first, then add the link.";
            }
            chain().extendMarkRange(M.link).setLink({ href }).run();
            return null;
          }}
          onRemove={() => chain().extendMarkRange(M.link).unsetLink().run()}
        />
        <NotesColorPicker editor={editor} />
        <NotesToolDivider />
        <NotesToolButton
          label="Bulleted list"
          active={state.bulletList}
          onClick={() => chain().toggleBulletList().run()}
        >
          <ListBullets size={17} />
        </NotesToolButton>
        <NotesToolButton
          label="Numbered list"
          active={state.orderedList}
          onClick={() => chain().toggleOrderedList().run()}
        >
          <ListNumbers size={17} />
        </NotesToolButton>
        <NotesToolButton
          label="To-do list"
          active={state.taskList}
          onClick={() => chain().toggleTaskList().run()}
        >
          <ListChecks size={17} />
        </NotesToolButton>
        <NotesToolButton
          label="Quote"
          active={state.quote}
          onClick={() => chain().toggleBlockquote().run()}
        >
          <Quotes size={17} />
        </NotesToolButton>
        <NotesToolButton
          label="Callout"
          onClick={() => {
            if (!chain().wrapIn(N.callout).run()) {
              insertBlock(editor, {
                type: N.callout,
                content: [{ type: N.paragraph }],
              });
            }
          }}
        >
          <Lightbulb size={17} />
        </NotesToolButton>
        <NotesToolButton
          label="Toggle"
          onClick={() =>
            insertBlock(editor, {
              type: N.toggle,
              attrs: { open: false },
              content: [{ type: N.toggleSummary }, { type: N.paragraph }],
            })
          }
        >
          <CaretCircleRight size={17} />
        </NotesToolButton>
        <NotesToolButton
          label="Code block"
          active={state.codeBlock}
          onClick={() => chain().toggleCodeBlock().run()}
        >
          <CodeBlock size={17} />
        </NotesToolButton>
        <NotesToolButton
          label="Table"
          onClick={() =>
            insertBlock(editor, EMPTY_TABLE, (at) =>
              at.insertTable({ rows: 3, cols: 3, withHeaderRow: false }),
            )
          }
        >
          <Table size={17} />
        </NotesToolButton>
        <ColumnsTool editor={editor} />
        <NotesToolButton
          label="Divider"
          onClick={() =>
            insertBlock(editor, { type: N.horizontalRule }, (at) =>
              at.setHorizontalRule(),
            )
          }
        >
          <Minus size={17} />
        </NotesToolButton>
        <NotesToolDivider />
        {lessonTools ? null : (
          <NotesToolButton label="SVG picture" onClick={onChooseSvg}>
            <ImageSquare size={17} />
          </NotesToolButton>
        )}
        <NotesAddressTool
          label="Embed"
          icon={<FrameCorners size={17} aria-hidden="true" />}
          placeholder="https://www.youtube.com/watch?v=…"
          applyLabel="Embed"
          onApply={(address) => {
            const provider = noteEmbedProviderForUrl(address);
            if (!provider) {
              return EMBED_ADDRESS_PROBLEM;
            }
            insertBlock(editor, {
              type: N.embed,
              attrs: { provider, url: address },
            });
            return null;
          }}
        />
        <NotesToolButton
          label="Table of contents"
          onClick={() => insertBlock(editor, { type: N.toc })}
        >
          <ListDashes size={17} />
        </NotesToolButton>
        {/* The Edit lesson page's tools (the rail, and the phone's row) add an
            equation and a bookmark. */}
        {vertical || nowrap ? (
          <>
            <NotesToolButton
              label="Equation"
              onClick={() => {
                if (
                  insertBlock(editor, { type: N.math, attrs: { latex: "x^2" } })
                ) {
                  chooseBlockBeforeCursor(editor, N.math);
                }
              }}
            >
              <MathOperations size={17} />
            </NotesToolButton>
            <NotesAddressTool
              label="Bookmark"
              icon={<BookmarkSimple size={17} aria-hidden="true" />}
              placeholder="https://"
              applyLabel="Add bookmark"
              onApply={(address) => {
                const url = withScheme(address);
                if (!isAllowedNoteLink(url)) {
                  return LINK_ADDRESS_PROBLEM;
                }
                insertBlock(editor, {
                  type: N.bookmark,
                  attrs: { url, title: bookmarkTitle(url), description: "" },
                });
                return null;
              }}
            />
          </>
        ) : null}
        {lessonTools ? (
          <>
            <NotesToolDivider />
            <OneIdeaTools
              editor={editor}
              onChoosePicture={onChooseSvg}
              onMessage={lessonTools.onMessage}
              courseId={lessonTools.courseId}
              lessonId={lessonTools.lessonId}
              vertical={vertical}
            />
          </>
        ) : null}
      </div>
    </NotesToolsOrientationProvider>
  );
}
