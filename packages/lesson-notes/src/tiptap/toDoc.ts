import {
  isAllowedNoteLink,
  isNoteSvg,
  NOTE_COLORS,
  NOTE_EMBED_PROVIDERS,
  NOTE_GAPS,
  TIMELINE_ICONS,
  noteBlockSchema,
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
  type NoteTimelineEvent,
  type NoteTimelinePicture,
  type TimelineIcon,
} from "@veolms/contracts";
import { inlineText, newHeadingId } from "../doc.ts";
import { columnWidths } from "../notion/fromNotionBlocks.ts";
import {
  TIPTAP_MARK as M,
  TIPTAP_NODE as N,
  type TiptapMark,
  type TiptapNode,
} from "./types.ts";

/** Longest link the note keeps (the contract's limit). */
const MAX_LINK_LENGTH = 2048;
/** Longest equation the note keeps. */
const MAX_LATEX_LENGTH = 10_000;
/** Longest run of text in one piece of note text. */
const MAX_TEXT_LENGTH = 100_000;

/** What was changed so the note could be saved: one entry, in words, a change. */
type Changes = string[];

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

/** A callout icon the note holds: one emoji, an SVG, or none. */
function isCalloutIcon(value: unknown): value is NoteCalloutIcon {
  if (value === null) return true;
  if (typeof value === "string") {
    return value.length > 0 && Array.from(value).length <= 8;
  }
  return (
    typeof value === "object" &&
    Object.keys(value).length === 1 &&
    typeof (value as { svg?: unknown }).svg === "string" &&
    isNoteSvg((value as { svg: string }).svg)
  );
}

// ---------------------------------------------------------------------------
// Inline text

function noteMark(value: TiptapMark, changes?: Changes): NoteMark | null {
  switch (value.type) {
    case M.bold:
    case M.italic:
    case M.underline:
    case M.strike:
    case M.code:
      return { type: value.type };
    case M.link: {
      const href = stringAttr(value, "href");
      if (href.length > MAX_LINK_LENGTH) {
        changes?.push("a link that is too long (its words are kept)");
        return null;
      }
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
      if (latex.length > MAX_LATEX_LENGTH) {
        changes?.push("an equation that is too long (kept as text)");
        return null;
      }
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
function inline(
  nodes: readonly TiptapNode[] | undefined,
  changes?: Changes,
): NoteInline[] {
  const result: NoteInline[] = [];
  for (const node of nodes ?? []) {
    let segment: NoteInline;
    if (node.type === N.hardBreak) {
      segment = { type: "text", text: "\n" };
    } else if (node.type === N.text && node.text) {
      const marks = (node.marks ?? [])
        .map((mark) => noteMark(mark, changes))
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
  // One piece of note text holds at most 100,000 characters.
  return result.flatMap((segment) => splitText(segment.text, segment.marks));
}

function splitText(text: string, marks?: NoteMark[]): NoteInline[] {
  const pieces: NoteInline[] = [];
  for (let start = 0; start < text.length; start += MAX_TEXT_LENGTH) {
    const piece = text.slice(start, start + MAX_TEXT_LENGTH);
    pieces.push(
      marks
        ? { type: "text", text: piece, marks }
        : { type: "text", text: piece },
    );
  }
  return pieces;
}

/** Plain words as a paragraph (or nothing, when there are none). */
function textParagraph(text: string): NoteBlock[] {
  return text ? [{ type: "paragraph", content: splitText(text) }] : [];
}

/** The words of an editor node and everything in it, a block a line. */
function nodeLines(node: TiptapNode): string[] {
  if (node.type === N.text) return [node.text ?? ""];
  if (node.type === N.hardBreak) return ["\n"];
  const children = node.content ?? [];
  if (
    children.every(
      (child) => child.type === N.text || child.type === N.hardBreak,
    )
  ) {
    const line = children.flatMap(nodeLines).join("");
    return line ? [line] : [];
  }
  return children.flatMap(nodeLines);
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

/** A block without what is nested in it, to check the block's own fields. */
function shallow(block: NoteBlock): NoteBlock {
  switch (block.type) {
    case "heading":
    case "quote":
      return block.children ? { ...block, children: [] } : block;
    case "toggle":
    case "callout":
      return { ...block, children: [] };
    case "bulletList":
    case "orderedList":
    case "todoList":
      return {
        ...block,
        items: block.items.map(({ children: _children, ...item }) => item),
      };
    case "columns":
      return {
        ...block,
        columns: block.columns.map((column) => ({ ...column, children: [] })),
      };
    case "idea": {
      // An idea must hold a block; stand one in for the real children.
      const stand: NoteBlock[] = [{ type: "paragraph", content: [] }];
      return {
        ...block,
        children: stand,
        ...(block.deeper ? { deeper: stand } : {}),
      };
    }
    default:
      return block;
  }
}

const plain = (content: readonly NoteInline[]) =>
  content.map((segment) => segment.text).join("");

/**
 * A block the note refuses, as plain paragraphs: its words, then the
 * blocks that were inside it (already checked on their own).
 */
function fallback(block: NoteBlock): NoteBlock[] {
  switch (block.type) {
    case "paragraph":
      return textParagraph(plain(block.content));
    case "heading":
    case "quote":
      return [
        ...textParagraph(plain(block.content)),
        ...(block.children ?? []),
      ];
    case "toggle":
      return [...textParagraph(plain(block.summary)), ...block.children];
    case "callout":
      return [...textParagraph(plain(block.content)), ...block.children];
    case "bulletList":
    case "orderedList":
    case "todoList":
      return block.items.flatMap((item) => [
        ...textParagraph(plain(item.content)),
        ...(item.children ?? []),
      ]);
    case "code":
      return textParagraph(block.code);
    case "table":
      return block.rows.flatMap((row) =>
        textParagraph(row.cells.map((cell) => plain(cell.content)).join("\t")),
      );
    case "columns":
      return block.columns.flatMap((column) => column.children);
    case "idea":
      return [
        ...textParagraph(plain(block.question)),
        ...block.children,
        ...(block.deeper ?? []),
      ];
    case "timeline":
      return block.events.flatMap((event) =>
        textParagraph(`${event.when}: ${plain(event.content)}`),
      );
    case "image":
      return textParagraph(block.alt);
    case "embed":
      return textParagraph(block.url);
    case "bookmark":
      return textParagraph(block.title || block.url);
    case "math":
      return textParagraph(block.latex);
    default:
      return [];
  }
}

const CHANGE_WORDS: Partial<Record<NoteBlock["type"], string>> = {
  image: "a picture with no usable file",
  embed: "an embed from an address notes cannot show",
  bookmark: "a bookmark without a usable address",
  math: "an empty equation",
  code: "a code block longer than 200,000 characters",
  table: "a table too large for notes",
  columns: "more than 5 columns",
  idea: "an idea notes cannot hold",
  timeline: "a timeline that is not 2 to 12 events with a date or label",
};

/** A heading, list or other block's own text and the blocks after it. */
function leadAndRest(
  nodes: readonly TiptapNode[] | undefined,
  changes?: Changes,
): {
  content: NoteInline[];
  rest: TiptapNode[];
} {
  const [first, ...rest] = nodes ?? [];
  if (first?.type === N.paragraph)
    return { content: inline(first.content, changes), rest };
  return { content: [], rest: first ? [first, ...rest] : [] };
}

/** A timeline picture the note keeps: one source and an alt text, or none. */
function timelinePicture(value: unknown): NoteTimelinePicture | null {
  if (typeof value !== "object" || value === null) return null;
  const { mediaId, svg, alt } = value as Record<string, unknown>;
  const text = typeof alt === "string" ? alt.slice(0, 500) : "";
  if (typeof mediaId === "string" && mediaId && !svg) {
    return { mediaId, alt: text };
  }
  if (typeof svg === "string" && svg && !mediaId) return { svg, alt: text };
  return null;
}

class Converter {
  /** Heading ids already in the document; their first heading keeps them. */
  private readonly taken = new Set<string>();
  private readonly used = new Set<string>();
  /** What had to change for the note to be saved. */
  readonly changes: Changes = [];

  constructor(root: TiptapNode) {
    const visit = (node: TiptapNode) => {
      if (node.type === N.heading || node.type === N.idea) {
        const id = attr(node, "id");
        if (typeof id === "string" && noteHeadingIdSchema.safeParse(id).success)
          this.taken.add(id);
      }
      node.content?.forEach(visit);
    };
    visit(root);
  }

  private inline(nodes: readonly TiptapNode[] | undefined): NoteInline[] {
    return inline(nodes, this.changes);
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
    const content = this.inline(node.content);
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

  private idea(node: TiptapNode): NoteBlock {
    const parts = [...(node.content ?? [])];
    const question =
      parts[0]?.type === N.ideaQuestion ? parts.shift()! : undefined;
    const fold = parts.at(-1)?.type === N.ideaDeeper ? parts.pop() : undefined;
    const content = this.inline(question?.content);
    const id = this.headingId(node, content);
    // A fold left as one blank line is no fold: learners would open it to
    // find nothing.
    const deeper = fold ? this.blocks(bodyBlocks(fold.content ?? [])) : [];
    return {
      type: "idea",
      id,
      question: content,
      children: this.blocks(parts),
      ...(deeper.length ? { deeper } : {}),
    };
  }

  private timeline(node: TiptapNode): NoteBlock {
    return {
      type: "timeline",
      events: (node.content ?? [])
        .filter((event) => event.type === N.timelineEvent)
        .map((event) => this.timelineEvent(event)),
    };
  }

  private timelineEvent(node: TiptapNode): NoteTimelineEvent {
    const icon = attr(node, "icon");
    const picture = timelinePicture(attr(node, "picture"));
    return {
      when: stringAttr(node, "when").trim(),
      icon: (TIMELINE_ICONS as readonly unknown[]).includes(icon)
        ? (icon as TimelineIcon)
        : "milestone",
      ...(picture ? { picture } : {}),
      content: this.inline(node.content),
    };
  }

  private optionalChildren(nodes: readonly TiptapNode[]) {
    const children = this.blocks(nodes);
    return children.length ? { children } : {};
  }

  private listItem(node: TiptapNode): NoteListItem {
    const { content, rest } = leadAndRest(node.content, this.changes);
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
      summary: summaryIsBlock ? [] : this.inline(first?.content),
      open: open === true,
      children: this.blocks(summaryIsBlock ? [first, ...rest] : rest),
      ...(color ? { color } : {}),
    };
  }

  /**
   * A cell's text. A cell holds lines of text in the note; a list or other
   * block pasted into one keeps its words, a block a line, and is reported.
   */
  private cellContent(cell: TiptapNode): NoteInline[] {
    const content: NoteInline[] = [];
    let reported = false;
    (cell.content ?? []).forEach((child, index) => {
      if (index > 0) content.push({ type: "text", text: "\n" });
      if (child.type === N.paragraph) {
        content.push(...this.inline(child.content));
        return;
      }
      if (!reported) {
        this.changes.push(
          "a list or block inside a table cell (kept as lines of text)",
        );
        reported = true;
      }
      const lines = nodeLines(child).join("\n");
      if (lines) content.push({ type: "text", text: lines });
    });
    return inline(content.map(toTextNode));
  }

  private table(node: TiptapNode): NoteBlock | null {
    const rows: NoteTableRow[] = (node.content ?? [])
      .filter((row) => row.type === N.tableRow)
      .map((row) => ({
        cells: (row.content ?? []).map((cell) => ({
          content: this.cellContent(cell),
        })),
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
      stored.every(
        (width) => typeof width === "number" && width > 0 && width < 1,
      ) &&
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
      alt: stringAttr(node, "alt").slice(0, 500),
      caption: inlineAttr(node, "caption"),
      width:
        Number.isFinite(width) && width > 0
          ? Math.min(1, Math.max(0.1, width))
          : 1,
      align: align === "left" || align === "right" ? align : "center",
    };
  }

  private callout(node: TiptapNode): NoteBlock {
    const lead = attr(node, "lead") === true;
    const { content, rest } = lead
      ? leadAndRest(node.content, this.changes)
      : { content: [], rest: bodyBlocks(node.content ?? []) };
    let icon = attr(node, "icon");
    if (!isCalloutIcon(icon)) {
      // The callout stays; only the icon it cannot show goes.
      this.changes.push("a callout icon that is not one emoji or an SVG");
      icon = null;
    }
    return {
      type: "callout",
      icon: icon as NoteCalloutIcon,
      color: colorAttr(node) ?? "gray_background",
      gap: gapAttr(node, 8),
      content,
      children: this.blocks(rest),
    };
  }

  private block(node: TiptapNode): NoteBlock[] {
    switch (node.type) {
      case N.paragraph: {
        const color = colorAttr(node);
        return [
          {
            type: "paragraph",
            content: this.inline(node.content),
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
        const { content, rest } = leadAndRest(node.content, this.changes);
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
      case N.callout:
        return [this.callout(node)];
      case N.horizontalRule:
        return [{ type: "divider" }];
      case N.codeBlock: {
        const fileName = stringAttr(node, "fileName").trim().slice(0, 80);
        return [
          {
            type: "code",
            language: stringAttr(node, "language").slice(0, 40) || "plain text",
            caption: inlineAttr(node, "caption"),
            wrap: attr(node, "wrap") === true,
            code: (node.content ?? [])
              .map((child) => child.text ?? "")
              .join(""),
            ...(fileName ? { fileName } : {}),
            ...(attr(node, "lineNumbers") === true
              ? { lineNumbers: true }
              : {}),
          },
        ];
      }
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
        const url = stringAttr(node, "url");
        return [
          {
            type: "embed",
            provider: (NOTE_EMBED_PROVIDERS as readonly unknown[]).includes(
              provider,
            )
              ? (provider as NoteEmbedProvider)
              : NOTE_EMBED_PROVIDERS[0],
            url,
          },
        ];
      }
      case N.bookmark:
        return [
          {
            type: "bookmark",
            url: stringAttr(node, "url"),
            title: stringAttr(node, "title").slice(0, 500),
            description: stringAttr(node, "description").slice(0, 2_000),
          },
        ];
      case N.math:
        return [{ type: "math", latex: stringAttr(node, "latex") }];
      case N.toc:
        return [{ type: "toc" }];
      case N.quiz:
        return [{ type: "quiz", quizId: stringAttr(node, "quizId") }];
      case N.lab:
        return [
          { type: "lab", assignmentId: stringAttr(node, "assignmentId") },
        ];
      case N.idea:
        return [this.idea(node)];
      case N.timeline:
        return [this.timeline(node)];
      default: {
        // Something the note has no block for (from a paste the editor let
        // through): its own line of text becomes a paragraph; blocks nested
        // in it are not read.
        const content = this.inline(node.content);
        return content.length ? [{ type: "paragraph", content }] : [];
      }
    }
  }

  /**
   * The last check on each block: one the note would refuse becomes plain
   * paragraphs of its words (the blocks inside it kept), and the change is
   * written down for the owner.
   */
  private guard(block: NoteBlock): NoteBlock[] {
    if (noteBlockSchema.safeParse(shallow(block)).success) return [block];
    this.changes.push(
      CHANGE_WORDS[block.type] ?? `a ${block.type} block notes cannot hold`,
    );
    return fallback(block);
  }

  blocks(nodes: readonly TiptapNode[]): NoteBlock[] {
    return nodes.flatMap((node) =>
      this.block(node).flatMap((block) => this.guard(block)),
    );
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
 * The editor's JSON as a lesson note, and what had to change for it to be
 * one. Pure and forgiving: every block is checked with the contract's own
 * rules, and one the note would refuse (a picture with no file, an embed
 * from another site, code that is too long) becomes plain paragraphs of its
 * words. Headings without a usable id get one, and the blank line the
 * editor keeps at the end is left out.
 */
export function toDocWithChanges(json: TiptapNode): {
  doc: LessonNoteDoc;
  changes: string[];
} {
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
  return { doc: { schemaVersion: 1, blocks }, changes: converter.changes };
}

/** The editor's JSON as a lesson note (see `toDocWithChanges`). */
export function toDoc(json: TiptapNode): LessonNoteDoc {
  return toDocWithChanges(json).doc;
}
