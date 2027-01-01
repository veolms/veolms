import type { Extensions } from "@tiptap/core";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import {
  Table,
  TableCell,
  TableHeader,
  TableRow,
} from "@tiptap/extension-table";
import { Placeholder } from "@tiptap/extensions";
import StarterKit from "@tiptap/starter-kit";
import { isAllowedNoteLink } from "@veolms/contracts";
import { MAX_HISTORY_STEPS } from "../../../editing/history/pageHistory";
import {
  NOTE_DIVIDER_CLASS,
  NOTE_LINK_CLASS,
  NOTE_LIST_CLASS,
  NOTE_PARAGRAPH_CLASS,
  NOTE_QUOTE_CLASS,
  NOTE_TABLE_CELL_CLASS,
  NOTE_TABLE_HEADER_CELL_CLASS,
} from "../../blocks";
import {
  NoteBookmark,
  NoteEmbed,
  NoteImage,
  NoteLabAtom,
  NoteMath,
  NoteQuizAtom,
  NoteToc,
} from "./atoms";
import { NoteBlockAttributes } from "./blockAttributes";
import { Callout } from "./callout";
import { NoteCodeBlock } from "./codeBlock";
import { NoteCodeColours } from "./codeColours";
import { Column, Columns } from "./columns";
import {
  IdeaDocument,
  NoteIdea,
  NoteIdeaDeeper,
  NoteIdeaQuestion,
} from "./idea";
import {
  InlineMath,
  NoteBackgroundColor,
  NoteCode,
  NoteTextColor,
} from "./marks";
import { NoteTimeline, NoteTimelineEvent } from "./timeline";
import { Toggle, ToggleSummary } from "./toggle";

const LIST_SPACING = "flex flex-col gap-1";
// A list item's text and what is nested under it, as the reader spaces them.
const LIST_ITEM_CLASS = "pl-1 [&>*+*]:mt-1";

/**
 * Everything the notes editor can hold: one extension per block and mark
 * of the note format, drawn with the reader's classes. Quiz and lab blocks,
 * ideas and timelines (`linkBlocks`) are for a lesson's own notes only:
 * personal notes refuse them. Ideas sit only at the top, so there the
 * document itself holds `(block | noteIdea)+`.
 */
export function noteEditorExtensions(
  placeholder: string,
  { linkBlocks = false }: { linkBlocks?: boolean } = {},
): Extensions {
  return [
    StarterKit.configure({
      // A lesson's own notes undo through the page history, one page step
      // per ProseMirror event (`useNotesHistoryBridge`): the editor keeps as
      // many events as the page keeps steps, or older steps lose theirs.
      ...(linkBlocks
        ? {
            document: false as const,
            undoRedo: { depth: MAX_HISTORY_STEPS },
          }
        : {}),
      code: false,
      codeBlock: false,
      heading: { levels: [1, 2, 3] },
      paragraph: { HTMLAttributes: { class: NOTE_PARAGRAPH_CLASS } },
      bulletList: {
        HTMLAttributes: {
          class: `${LIST_SPACING} ${NOTE_LIST_CLASS.bulletList}`,
        },
      },
      orderedList: {
        HTMLAttributes: {
          class: `${LIST_SPACING} ${NOTE_LIST_CLASS.orderedList}`,
        },
      },
      listItem: { HTMLAttributes: { class: LIST_ITEM_CLASS } },
      blockquote: { HTMLAttributes: { class: NOTE_QUOTE_CLASS } },
      horizontalRule: { HTMLAttributes: { class: NOTE_DIVIDER_CLASS } },
      link: {
        openOnClick: false,
        autolink: true,
        defaultProtocol: "https",
        isAllowedUri: (url) => isAllowedNoteLink(url),
        HTMLAttributes: { class: NOTE_LINK_CLASS, rel: "noopener noreferrer" },
      },
    }),
    TaskList.configure({
      HTMLAttributes: { class: `${LIST_SPACING} ${NOTE_LIST_CLASS.todoList}` },
    }),
    TaskItem.configure({
      nested: true,
      HTMLAttributes: {
        class:
          "flex items-start gap-2.5 [&>label]:mt-1.5 [&>label>input]:size-4 [&>label>input]:accent-(--accent) [&>div]:min-w-0 [&>div]:flex-1 [&[data-checked=true]>div>p]:text-(--muted) [&[data-checked=true]>div>p]:line-through",
      },
    }),
    Table.configure({
      resizable: false,
      HTMLAttributes: {
        class:
          "my-1 w-full border-collapse text-[0.9375rem] leading-6 [&[data-header-row]_tr:first-child>*]:bg-(--note-default-bg) [&[data-header-row]_tr:first-child>*]:font-semibold [&[data-header-column]_tr>*:first-child]:bg-(--note-default-bg) [&[data-header-column]_tr>*:first-child]:font-semibold",
      },
    }),
    TableRow,
    TableCell.configure({ HTMLAttributes: { class: NOTE_TABLE_CELL_CLASS } }),
    TableHeader.configure({
      HTMLAttributes: { class: NOTE_TABLE_HEADER_CELL_CLASS },
    }),
    Placeholder.configure({ placeholder }),
    NoteCode,
    NoteTextColor,
    NoteBackgroundColor,
    InlineMath,
    NoteCodeBlock,
    NoteCodeColours,
    NoteBlockAttributes,
    Toggle,
    ToggleSummary,
    Callout,
    Columns,
    Column,
    NoteImage,
    NoteEmbed,
    NoteBookmark,
    NoteMath,
    NoteToc,
    ...(linkBlocks
      ? [
          NoteQuizAtom,
          NoteLabAtom,
          IdeaDocument,
          NoteIdea,
          NoteIdeaQuestion,
          NoteIdeaDeeper,
          NoteTimeline,
          NoteTimelineEvent,
        ]
      : []),
  ];
}
