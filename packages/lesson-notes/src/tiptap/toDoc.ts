import {
  isAllowedNoteLink,
  NOTE_COLORS,
  NOTE_EMBED_PROVIDERS,
  NOTE_GAPS,
  noteHeadingIdSchema,
  type LessonNoteDoc,
  type NoteBlock,
  type NoteCalloutIcon,
  type NoteColor,
  type NoteColumn,
  type NoteEmbedProvider,
  type NoteGap,
  type NoteHeadingBlock,
  type NoteImageBlock,
  type NoteInline,
  type NoteListItem,
  type NoteMark,
  type NoteTableRow,
} from "@veolms/contracts";
import { inlineText, newHeadingId } from "../doc.ts";
import { columnWidths } from "../notion/fromNotionBlocks.ts";
import {
  TIPTAP_MARK as M,
  TIPTAP_NODE as N,
  type TiptapMark,
  type TiptapNode,
} from "./types.ts";

// ---------------------------------------------------------------------------
// Attributes, read defensively: the editor writes defaults as null.

function attr(node: TiptapNode | TiptapMark, key: string): unknown {
  return node.attrs?.[key] ?? null;
}

function stringAttr(node: TiptapNode | TiptapMark, key: string): string {
  const value = attr(node, key);
  return typeof value === "string" ? value : "";
}

function colorAttr(node: TiptapNode | TiptapMark, key = "color") {
  const value = attr(node, key);
  return (NOTE_COLORS as readonly unknown[]).includes(value)
    ? (value as NoteColor)
    : undefined;
}

function gapAttr(node: TiptapNode, fallback: NoteGap): NoteGap {
  const value = attr(node, "gap");
  return (NOTE_GAPS as readonly unknown[]).includes(value)
    ? (value as NoteGap)
    : fallback;
}

function inlineAttr(node: TiptapNode, key: string): NoteInline[] {
  const value = attr(node, key);
  return Array.isArray(value) ? (value as NoteInline[]) : [];
}

// ---------------------------------------------------------------------------
// Inline text

function noteMark(value: TiptapMark): NoteMark | null {
  switch (value.type) {
    case M.bold:
    case M.italic:
    case M.underline:
    case M.strike:
    case M.code:
      return { type: value.type };
    case M.link: {
      const href = stringAttr(value, "href");
      return isAllowedNoteLink(href) ? { type: "link", href } : null;
    }
    case M.textColor:
    case M.backgroundColor: {
      const color = colorAttr(value, "value");
      return color && color !== "default"
        ? { type: "color", value: color }
        : null;
    }
    case M.inlineMath: {
      const latex = stringAttr(value, "latex");
      return latex ? { type: "inlineMath", latex } : null;
    }
    default:
      return null;
  }
}

function sameMarks(a: NoteInline, b: NoteInline): boolean {
  return JSON.stringify(a.marks ?? []) === JSON.stringify(b.marks ?? []);
}

/** Text nodes and line breaks as note text; neighbours alike are joined. */
function inline(nodes: readonly TiptapNode[] | undefined): NoteInline[] {
  const result: NoteInline[] = [];
  for (const node of nodes ?? []) {
    let segment: NoteInline;
    if (node.type === N.hardBreak) {
      segment = { type: "text", text: "\n" };
    } else if (node.type === N.text && node.text) {
      const marks = (node.marks ?? [])
        .map(noteMark)
        .filter((value): value is NoteMark => value !== null)
        .slice(0, 8);
      segment = marks.length
        ? { type: "text", text: node.text, marks }
        : { type: "text", text: node.text };
    } else {
      continue;
    }
    const last = result.at(-1);
    if (last && sameMarks(last, segment)) last.text += segment.text;
    else result.push(segment);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Blocks

function isBlankParagraph(node: TiptapNode | undefined): boolean {
  return (
    node?.type === N.paragraph &&
    !colorAttr(node) &&
    inline(node.content).length === 0
  );
}

/** A body the editor had to give one blank line: empty in the note. */
function bodyBlocks(nodes: readonly TiptapNode[]): TiptapNode[] {
  return nodes.length === 1 && isBlankParagraph(nodes[0]) ? [] : [...nodes];
}

/** A node's own text (its first paragraph) and the blocks after it. */
function leadAndRest(nodes: readonly TiptapNode[] | undefined): {
  content: NoteInline[];
  rest: TiptapNode[];
} {
  const [first, ...rest] = nodes ?? [];
  if (first?.type === N.paragraph)
    return { content: inline(first.content), rest };
  return { content: [], rest: first ? [first, ...rest] : [] };
}

class Converter {
  /** Heading ids already in the document; their first heading keeps them. */
  private readonly taken = new Set<string>();
  private readonly used = new Set<string>();

  constructor(root: TiptapNode) {
    const visit = (node: TiptapNode) => {
      if (node.type === N.heading) {
        const id = attr(node, "id");
        if (typeof id === "string" && noteHeadingIdSchema.safeParse(id).success)
          this.taken.add(id);
      }
      node.content?.forEach(visit);
    };
    visit(root);
  }

  private headingId(node: TiptapNode, content: NoteInline[]): string {
    const id = attr(node, "id");
    if (typeof id === "string" && this.taken.has(id) && !this.used.has(id)) {
      this.used.add(id);
      return id;
    }
    const fresh = newHeadingId(
      inlineText(content),
      new Set([...this.taken, ...this.used]),
    );
    this.used.add(fresh);
    return fresh;
  }

  private heading(node: TiptapNode): NoteHeadingBlock {
    const content = inline(node.content);
    const level = attr(node, "level");
    const color = colorAttr(node);
    return {
      type: "heading",
      level: level === 1 || level === 3 ? level : 2,
      id: this.headingId(node, content),
      toggle: false,
      content,
      ...(color ? { color } : {}),
    };
  }

  private optionalChildren(nodes: readonly TiptapNode[]) {
    const children = this.blocks(nodes);
    return children.length ? { children } : {};
  }

  private listItem(node: TiptapNode): NoteListItem {
    const { content, rest } = leadAndRest(node.content);
    const checked = attr(node, "checked");
    const color = colorAttr(node);
    return {
      type: "listItem",
      content,
      ...(typeof checked === "boolean" ? { checked } : {}),
      ...(color ? { color } : {}),
      ...this.optionalChildren(rest),
    };
  }

  private toggle(node: TiptapNode): NoteBlock {
    const [first, ...rest] = node.content ?? [];
    const open = attr(node, "open");
    if (first?.type === N.heading) {
      return {
        ...this.heading(first),
        toggle: true,
        ...(typeof open === "boolean" ? { open } : {}),
        ...this.optionalChildren(rest),
      };
    }
    const color = colorAttr(node);
    const summaryIsBlock = first && first.type !== N.toggleSummary;
    return {
      type: "toggle",
      summary: summaryIsBlock ? [] : inline(first?.content),
      open: open === true,
      children: this.blocks(summaryIsBlock ? [first, ...rest] : rest),
      ...(color ? { color } : {}),
    };
  }

  private table(node: TiptapNode): NoteBlock | null {
    const rows: NoteTableRow[] = (node.content ?? [])
      .filter((row) => row.type === N.tableRow)
      .map((row) => ({
        cells: (row.content ?? []).map((cell) => {
          const content: NoteInline[] = [];
          (cell.content ?? []).forEach((child, index) => {
            if (index > 0) content.push({ type: "text", text: "\n" });
            content.push(...inline(child.content));
          });
          return { content: inline(content.map(toTextNode)) };
        }),
      }))
      .filter((row) => row.cells.length > 0);
    if (!rows.length) return null;
    // Every row has as many cells as the widest (a merged cell leaves gaps).
    const width = Math.max(...rows.map((row) => row.cells.length));
    for (const row of rows) {
      while (row.cells.length < width) row.cells.push({ content: [] });
    }
    return {
      type: "table",
      headerRow: attr(node, "headerRow") === true,
      headerColumn: attr(node, "headerColumn") === true,
      rows,
    };
  }

  private columns(node: TiptapNode): NoteBlock[] {
    const columns: NoteColumn[] = (node.content ?? [])
      .filter((column) => column.type === N.column)
      .map((column) => ({
        type: "column",
        children: this.blocks(bodyBlocks(column.content ?? [])),
      }));
    if (columns.length < 2) return columns.flatMap((column) => column.children);
    const stored = attr(node, "widths");
    const valid =
      Array.isArray(stored) &&
      stored.length === columns.length &&
      stored.every((width) => typeof width === "number" && width > 0) &&
      Math.abs(
        stored.reduce((sum: number, width: number) => sum + width, 0) - 1,
      ) <= 0.001;
    return [
      {
        type: "columns",
        widths: valid
          ? (stored as number[])
          : columnWidths(columns.map(() => 1)),
        gap: gapAttr(node, 16),
        stackOrder:
          attr(node, "stackOrder") === "reverse" ? "reverse" : "normal",
        columns,
      },
    ];
  }

  private image(node: TiptapNode): NoteImageBlock {
    const mediaId = attr(node, "mediaId");
    const svg = attr(node, "svg");
    const width = Number(attr(node, "width"));
    const align = attr(node, "align");
    return {
      type: "image",
      ...(typeof mediaId === "string" && mediaId ? { mediaId } : {}),
      ...(typeof svg === "string" && svg ? { svg } : {}),
      alt: stringAttr(node, "alt"),
      caption: inlineAttr(node, "caption"),
      width:
        Number.isFinite(width) && width > 0
          ? Math.min(1, Math.max(0.1, width))
          : 1,
      align: align === "left" || align === "right" ? align : "center",
    };
  }

  private block(node: TiptapNode): NoteBlock[] {
    switch (node.type) {
      case N.paragraph: {
        const color = colorAttr(node);
        return [
          {
            type: "paragraph",
            content: inline(node.content),
            ...(color ? { color } : {}),
          },
        ];
      }
      case N.heading:
        return [this.heading(node)];
      case N.toggle:
        return [this.toggle(node)];
      case N.bulletList:
      case N.orderedList:
      case N.taskList: {
        const items = (node.content ?? []).map((item) => this.listItem(item));
        if (!items.length) return [];
        const type =
          node.type === N.bulletList
            ? "bulletList"
            : node.type === N.orderedList
              ? "orderedList"
              : "todoList";
        return [{ type, items }];
      }
      case N.blockquote: {
        const { content, rest } = leadAndRest(node.content);
        const color = colorAttr(node);
        return [
          {
            type: "quote",
            content,
            ...(color ? { color } : {}),
            ...this.optionalChildren(rest),
          },
        ];
      }
      case N.callout: {
        const lead = attr(node, "lead") === true;
        const { content, rest } = lead
          ? leadAndRest(node.content)
          : { content: [], rest: bodyBlocks(node.content ?? []) };
        const icon = attr(node, "icon");
        return [
          {
            type: "callout",
            icon:
              typeof icon === "string" ||
              (icon !== null && typeof icon === "object")
                ? (icon as NoteCalloutIcon)
                : null,
            color: colorAttr(node) ?? "gray_background",
            gap: gapAttr(node, 8),
            content,
            children: this.blocks(rest),
          },
        ];
      }
      case N.horizontalRule:
        return [{ type: "divider" }];
      case N.codeBlock:
        return [
          {
            type: "code",
            language: stringAttr(node, "language").slice(0, 40) || "plain text",
            caption: inlineAttr(node, "caption"),
            wrap: attr(node, "wrap") === true,
            code: (node.content ?? [])
              .map((child) => child.text ?? "")
              .join(""),
          },
        ];
      case N.table: {
        const table = this.table(node);
        return table ? [table] : [];
      }
      case N.columns:
        return this.columns(node);
      case N.column:
        return this.blocks(node.content ?? []);
      case N.image:
        return [this.image(node)];
      case N.embed: {
        const provider = attr(node, "provider");
        return (NOTE_EMBED_PROVIDERS as readonly unknown[]).includes(provider)
          ? [
              {
                type: "embed",
                provider: provider as NoteEmbedProvider,
                url: stringAttr(node, "url"),
              },
            ]
          : [];
      }
      case N.bookmark:
        return [
          {
            type: "bookmark",
            url: stringAttr(node, "url"),
            title: stringAttr(node, "title"),
            description: stringAttr(node, "description"),
          },
        ];
      case N.math:
        return [{ type: "math", latex: stringAttr(node, "latex") }];
      case N.toc:
        return [{ type: "toc" }];
      default: {
        // Something the note has no block for (from a paste the editor let
        // through): keep its words as a paragraph, or nothing.
        const content = inline(node.content);
        return content.length ? [{ type: "paragraph", content }] : [];
      }
    }
  }

  blocks(nodes: readonly TiptapNode[]): NoteBlock[] {
    return nodes.flatMap((node) => this.block(node));
  }
}

function toTextNode(segment: NoteInline): TiptapNode {
  return {
    type: N.text,
    text: segment.text,
    marks: segment.marks?.map(markOf),
  };
}

/** The editor mark a note mark came from, for re-reading built text. */
function markOf(value: NoteMark): TiptapMark {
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
      return { type: value.type };
  }
}

/**
 * The editor's JSON as a lesson note. Pure and forgiving: what the note
 * cannot hold is dropped or turned into text, headings without a usable id
 * get one, and the blank line the editor keeps at the end is left out. The
 * result is checked with `lessonNoteDocSchema` before it is saved.
 */
export function toDoc(json: TiptapNode): LessonNoteDoc {
  const converter = new Converter(json);
  const blocks = converter.blocks(json.content ?? []);
  while (
    blocks.length &&
    blocks.at(-1)!.type === "paragraph" &&
    (blocks.at(-1) as { content: NoteInline[]; color?: NoteColor }).content
      .length === 0 &&
    !(blocks.at(-1) as { color?: NoteColor }).color
  ) {
    blocks.pop();
  }
  return { schemaVersion: 1, blocks };
}
