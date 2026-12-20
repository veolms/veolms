import type {
  LessonNoteDoc,
  NoteBlock,
  NoteInline,
  NoteListItem,
  NoteMark,
} from "@veolms/contracts";
import {
  TIPTAP_MARK as M,
  TIPTAP_NODE as N,
  type TiptapMark,
  type TiptapNode,
} from "./types.ts";

function mark(value: NoteMark): TiptapMark {
  switch (value.type) {
    case "link":
      return { type: M.link, attrs: { href: value.href } };
    case "color":
      return {
        type: value.value.endsWith("_background")
          ? M.backgroundColor
          : M.textColor,
        attrs: { value: value.value },
      };
    case "inlineMath":
      return { type: M.inlineMath, attrs: { latex: value.latex } };
    default:
      return { type: M[value.type] };
  }
}

/** Inline text as Tiptap text nodes; ProseMirror keeps `\n` in the text. */
export function inlineNodes(content: readonly NoteInline[]): TiptapNode[] {
  return content.map((segment) =>
    segment.marks?.length
      ? { type: N.text, text: segment.text, marks: segment.marks.map(mark) }
      : { type: N.text, text: segment.text },
  );
}

function withContent(node: TiptapNode, content: TiptapNode[]): TiptapNode {
  return content.length ? { ...node, content } : node;
}

function paragraph(
  content: readonly NoteInline[],
  color: string | null = null,
): TiptapNode {
  return withContent(
    { type: N.paragraph, attrs: { color } },
    inlineNodes(content),
  );
}

const EMPTY_PARAGRAPH = (): TiptapNode => paragraph([]);

/** Blocks inside a node that must hold at least one: a blank line if none. */
function atLeastOne(blocks: readonly NoteBlock[]): TiptapNode[] {
  return blocks.length ? blockNodes(blocks) : [EMPTY_PARAGRAPH()];
}

function listItem(type: string, item: NoteListItem): TiptapNode {
  return {
    type,
    attrs: { checked: item.checked ?? null, color: item.color ?? null },
    content: [paragraph(item.content), ...blockNodes(item.children ?? [])],
  };
}

function blockNode(block: NoteBlock): TiptapNode {
  switch (block.type) {
    case "paragraph":
      return paragraph(block.content, block.color ?? null);
    case "heading": {
      const heading = withContent(
        {
          type: N.heading,
          attrs: {
            level: block.level,
            id: block.id,
            color: block.color ?? null,
          },
        },
        inlineNodes(block.content),
      );
      if (!block.toggle) return heading;
      return {
        type: N.toggle,
        attrs: { open: block.open ?? null, color: null },
        content: [heading, ...blockNodes(block.children ?? [])],
      };
    }
    case "toggle":
      return {
        type: N.toggle,
        attrs: { open: block.open, color: block.color ?? null },
        content: [
          withContent({ type: N.toggleSummary }, inlineNodes(block.summary)),
          ...blockNodes(block.children),
        ],
      };
    case "bulletList":
    case "orderedList":
      return {
        type: block.type === "bulletList" ? N.bulletList : N.orderedList,
        content: block.items.map((item) => listItem(N.listItem, item)),
      };
    case "todoList":
      return {
        type: N.taskList,
        content: block.items.map((item) => listItem(N.taskItem, item)),
      };
    case "quote":
      return {
        type: N.blockquote,
        attrs: { color: block.color ?? null },
        content: [
          paragraph(block.content),
          ...blockNodes(block.children ?? []),
        ],
      };
    case "callout": {
      const lead = block.content.length > 0;
      return {
        type: N.callout,
        attrs: { icon: block.icon, color: block.color, gap: block.gap, lead },
        content: lead
          ? [paragraph(block.content), ...blockNodes(block.children)]
          : atLeastOne(block.children),
      };
    }
    case "divider":
      return { type: N.horizontalRule };
    case "code":
      return withContent(
        {
          type: N.codeBlock,
          attrs: {
            language: block.language,
            wrap: block.wrap,
            caption: block.caption,
            fileName: block.fileName ?? null,
            lineNumbers: block.lineNumbers === true,
          },
        },
        block.code ? [{ type: N.text, text: block.code }] : [],
      );
    case "table":
      return {
        type: N.table,
        attrs: { headerRow: block.headerRow, headerColumn: block.headerColumn },
        content: block.rows.map((row) => ({
          type: N.tableRow,
          content: row.cells.map((cell) => ({
            type: N.tableCell,
            content: [paragraph(cell.content)],
          })),
        })),
      };
    case "columns":
      return {
        type: N.columns,
        attrs: {
          widths: block.widths,
          gap: block.gap,
          stackOrder: block.stackOrder,
        },
        content: block.columns.map((column) => ({
          type: N.column,
          content: atLeastOne(column.children),
        })),
      };
    case "image":
      return {
        type: N.image,
        attrs: {
          mediaId: block.mediaId ?? null,
          svg: block.svg ?? null,
          alt: block.alt,
          caption: block.caption,
          width: block.width,
          align: block.align,
        },
      };
    case "embed":
      return {
        type: N.embed,
        attrs: { provider: block.provider, url: block.url },
      };
    case "bookmark":
      return {
        type: N.bookmark,
        attrs: {
          url: block.url,
          title: block.title,
          description: block.description,
        },
      };
    case "math":
      return { type: N.math, attrs: { latex: block.latex } };
    case "toc":
      return { type: N.toc };
    case "quiz":
      return { type: N.quiz, attrs: { quizId: block.quizId } };
    case "lab":
      return { type: N.lab, attrs: { assignmentId: block.assignmentId } };
    case "idea":
      return {
        type: N.idea,
        attrs: { id: block.id },
        content: [
          withContent({ type: N.ideaQuestion }, inlineNodes(block.question)),
          ...atLeastOne(block.children),
          ...(block.deeper
            ? [{ type: N.ideaDeeper, content: atLeastOne(block.deeper) }]
            : []),
        ],
      };
    case "timeline":
      return {
        type: N.timeline,
        content: block.events.map((event) =>
          withContent(
            {
              type: N.timelineEvent,
              attrs: {
                when: event.when,
                icon: event.icon,
                picture: event.picture ?? null,
              },
            },
            inlineNodes(event.content),
          ),
        ),
      };
  }
}

function blockNodes(blocks: readonly NoteBlock[]): TiptapNode[] {
  return blocks.map(blockNode);
}

/** A lesson note as the editor's JSON. `toDoc` reads it back unchanged. */
export function fromDoc(doc: LessonNoteDoc): TiptapNode {
  return { type: N.doc, content: atLeastOne(doc.blocks) };
}
