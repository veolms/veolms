/**
 * Turns the block data Notion writes to the clipboard
 * (`text/_notion-blocks-v3-production`) into a lesson note document.
 *
 * The format is Notion's internal record format: undocumented, so every field
 * is read defensively. Pictures cannot be fetched here; each one becomes a
 * placeholder (`mediaId: "pending:<placeholderId>"` for images,
 * `icon: { svg: "pending:<placeholderId>" }` for callout icons) and is listed
 * in `images` for the caller to import and then pass to `resolveNoteImages`.
 */
import {
  isAllowedNoteLink,
  isNotionImageSource,
  noteEmbedProviderForUrl,
  type LessonNoteDoc,
  type NoteBlock,
  type NoteCalloutIcon,
  type NoteColor,
  type NoteImageAlign,
  type NoteInline,
  type NoteListBlock,
  type NoteListItem,
  type NoteMark,
} from "@veolms/contracts";
import { inlineText, LESSON_NOTE_MAX_DEPTH, newHeadingId } from "../doc.ts";
import { notionColor } from "./colors.ts";

export interface NotionImage {
  placeholderId: string;
  blockId: string;
  /** Left out when Notion did not say which workspace the block is in. */
  spaceId?: string;
  source: string;
  alt: string;
}

export interface NotionImportResult {
  /** Images carry mediaId "pending:<placeholderId>"; callout icons `{ svg: "pending:<placeholderId>" }`. */
  doc: LessonNoteDoc;
  images: NotionImage[];
  /** Sub-pages, databases, synced blocks, blocks Notion did not copy, unknown types. */
  lost: { kind: string; count: number }[];
  /** Notion blocks that were read into the document. */
  blockCount: number;
}

/** The payload is not the shape this importer reads. The editor falls back to its normal paste. */
export class NotionPayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotionPayloadError";
  }
}

/** The marker a placeholder picture carries until `resolveNoteImages` replaces it. */
export const PENDING_IMAGE_PREFIX = "pending:";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Notion serves icon paths such as `/icons/compass_blue.svg` from here. */
const NOTION_ORIGIN = "https://www.notion.so";

/** The default width of a Notion page's text column, in px; image widths are a share of it. */
const NOTION_PAGE_WIDTH = 708;

/**
 * How deeply Notion's records are followed at all, whatever the document's
 * nesting: a guard for the stack against a hostile clipboard.
 */
const MAX_RECORD_DEPTH = 200;

/** The note format's table limits: rows past these are dropped and counted. */
const MAX_TABLE_ROWS = 1_000;
const MAX_TABLE_COLUMNS = 50;

/** The narrowest a column may be, as a share of the row. */
export const MIN_COLUMN_WIDTH = 0.05;

/**
 * Column ratios to widths that sum to 1, each at least `MIN_COLUMN_WIDTH`,
 * rounded to 4 decimals (the last takes what rounding leaves). A column
 * Notion made very thin is widened to the minimum and the others shrink in
 * proportion. Takes 2 to 5 positive ratios.
 */
export function columnWidths(ratios: readonly number[]): number[] {
  const total = ratios.reduce((sum, ratio) => sum + ratio, 0);
  let widths = ratios.map((ratio) => ratio / total);
  const pinned = new Set<number>();
  for (;;) {
    const thin = widths.findIndex(
      (width, index) => !pinned.has(index) && width < MIN_COLUMN_WIDTH,
    );
    if (thin === -1) break;
    pinned.add(thin);
    const free = 1 - pinned.size * MIN_COLUMN_WIDTH;
    const freeTotal = widths.reduce(
      (sum, width, index) => (pinned.has(index) ? sum : sum + width),
      0,
    );
    widths = widths.map((width, index) =>
      pinned.has(index) ? MIN_COLUMN_WIDTH : (width / freeTotal) * free,
    );
  }
  const rounded = widths.map((width) => Math.round(width * 10_000) / 10_000);
  const rest = rounded.slice(0, -1).reduce((sum, width) => sum + width, 0);
  rounded[rounded.length - 1] = Math.round((1 - rest) * 10_000) / 10_000;
  return rounded;
}

interface RawBlock {
  id: string;
  type: string;
  properties: Record<string, unknown>;
  format: Record<string, unknown>;
  content: string[];
  alive: boolean;
  spaceId: string;
}

type Record_ = Record<string, unknown>;

function isListBlock(block: NoteBlock): block is NoteListBlock {
  return (
    block.type === "bulletList" ||
    block.type === "orderedList" ||
    block.type === "todoList"
  );
}

function isObject(value: unknown): value is Record_ {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readRawBlock(id: string, record: unknown): RawBlock | null {
  if (!isObject(record) || !isObject(record.value)) return null;
  const value = record.value;
  if (typeof value.type !== "string") return null;
  return {
    id: typeof value.id === "string" ? value.id : id,
    type: value.type,
    properties: isObject(value.properties) ? value.properties : {},
    format: isObject(value.format) ? value.format : {},
    content: Array.isArray(value.content)
      ? value.content.filter(
          (child): child is string => typeof child === "string",
        )
      : [],
    alive: value.alive !== false,
    spaceId: typeof value.space_id === "string" ? value.space_id : "",
  };
}

interface ReadPayload {
  roots: string[];
  records: Map<string, RawBlock>;
}

function readPayload(payload: unknown): ReadPayload {
  if (!isObject(payload) || !Array.isArray(payload.blocks)) {
    throw new NotionPayloadError("Expected an object with a blocks list");
  }
  const roots: string[] = [];
  const records = new Map<string, RawBlock>();
  for (const entry of payload.blocks) {
    if (!isObject(entry) || typeof entry.blockId !== "string") {
      throw new NotionPayloadError("Every entry needs a blockId");
    }
    roots.push(entry.blockId);
    if (entry.blockSubtree === undefined) continue;
    if (!isObject(entry.blockSubtree) || !isObject(entry.blockSubtree.block)) {
      throw new NotionPayloadError("A blockSubtree needs a block map");
    }
    for (const [id, record] of Object.entries(entry.blockSubtree.block)) {
      const block = readRawBlock(id, record);
      if (block && !records.has(id)) records.set(id, block);
    }
  }
  return { roots, records };
}

/** True when the text is Notion's clipboard block data that `fromNotionBlocks` can read. */
export function isNotionBlocksPayload(text: string): boolean {
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    return false;
  }
  return (
    isObject(payload) &&
    Array.isArray(payload.blocks) &&
    payload.blocks.every(
      (entry) => isObject(entry) && typeof entry.blockId === "string",
    )
  );
}

/** Addresses of Notion's own files and pages, which a saved note never keeps. */
function isNotionAddress(value: string): boolean {
  let host: string;
  try {
    host = new URL(value).hostname.toLowerCase();
  } catch {
    return false;
  }
  return ["notion.so", "amazonaws.com", "notionusercontent.com"].some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
}

function isKeepableLink(value: string): boolean {
  return isAllowedNoteLink(value) && !isNotionAddress(value);
}

/** The first plain string of a Notion property (`[["text"]]`). */
function firstString(value: unknown): string {
  if (!Array.isArray(value)) return "";
  const segment: unknown = value[0];
  if (!Array.isArray(segment)) return "";
  return typeof segment[0] === "string" ? segment[0] : "";
}

/** All the text of a Notion property, without marks. */
function plainOf(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value
    .map((segment: unknown) =>
      Array.isArray(segment) && typeof segment[0] === "string"
        ? segment[0]
        : "",
    )
    .join("");
}

function readMarks(
  raw: unknown[],
  segmentText: string,
): { marks: NoteMark[]; text?: string; lostMention?: boolean } {
  let lostMention = false;
  const marks: NoteMark[] = [];
  let text: string | undefined;
  const add = (mark: NoteMark) => {
    if (!marks.some((existing) => existing.type === mark.type))
      marks.push(mark);
  };
  for (const entry of raw) {
    if (!Array.isArray(entry)) continue;
    const [code, value] = entry as [unknown, unknown];
    switch (code) {
      case "b":
        add({ type: "bold" });
        break;
      case "i":
        add({ type: "italic" });
        break;
      case "_":
        add({ type: "underline" });
        break;
      case "s":
        add({ type: "strike" });
        break;
      case "c":
        add({ type: "code" });
        break;
      case "a":
        if (typeof value === "string" && isKeepableLink(value)) {
          add({ type: "link", href: value });
        }
        break;
      case "h": {
        const color = notionColor(value);
        if (color && color !== "default") add({ type: "color", value: color });
        break;
      }
      case "e":
        if (typeof value === "string" && value) {
          add({ type: "inlineMath", latex: value });
          text = value;
        }
        break;
      case "d":
        // A date mention: keep the date as text.
        if (isObject(value) && typeof value.start_date === "string") {
          text = value.start_date;
        }
        break;
      case "p":
      case "u":
        // Mentions of pages and people. Notion's "‣" stands in for a name
        // the clipboard does not carry: nothing to show, so it is counted
        // as lost. Any other text is what the reader saw, and is kept.
        if (!segmentText.trim() || segmentText === "‣") {
          text = "";
          lostMention = true;
        }
        break;
      default:
        break;
    }
  }
  const read: { marks: NoteMark[]; text?: string; lostMention?: boolean } = {
    marks,
  };
  if (text !== undefined) read.text = text;
  if (lostMention) read.lostMention = true;
  return read;
}

/** Notion rich text (`[[text], [text, [[mark, value]]]]`) to our inline content. */
function richText(value: unknown, onLostMention?: () => void): NoteInline[] {
  if (!Array.isArray(value)) return [];
  const out: NoteInline[] = [];
  for (const segment of value) {
    if (!Array.isArray(segment)) continue;
    const raw = typeof segment[0] === "string" ? segment[0] : "";
    const read = Array.isArray(segment[1])
      ? readMarks(segment[1] as unknown[], raw)
      : { marks: [] };
    if ("lostMention" in read && read.lostMention) onLostMention?.();
    const text = read.text ?? raw;
    if (!text) continue;
    out.push(
      read.marks.length > 0
        ? { type: "text", text, marks: read.marks }
        : { type: "text", text },
    );
  }
  return out;
}

function trimEnd(content: NoteInline[]): NoteInline[] {
  const out = [...content];
  while (out.length > 0) {
    const last = out[out.length - 1]!;
    const text = last.text.replace(/\s+$/, "");
    if (text) {
      out[out.length - 1] = { ...last, text };
      break;
    }
    out.pop();
  }
  return out;
}

const LIST_TYPES = {
  bulleted_list: "bulletList",
  numbered_list: "orderedList",
  to_do: "todoList",
} as const;

const LOST_KINDS: Record<string, string> = {
  page: "sub-page",
  alias: "sub-page",
  collection_view: "database",
  collection_view_page: "database",
  transclusion_container: "synced block",
  transclusion_reference: "synced block",
};

class Importer {
  readonly images: NotionImage[] = [];
  readonly lost = new Map<string, number>();
  readonly headingIds = new Set<string>();
  blockCount = 0;
  private readonly seen = new Set<string>();
  private readonly records: Map<string, RawBlock>;

  constructor(records: Map<string, RawBlock>) {
    this.records = records;
  }

  lose(kind: string): void {
    this.lost.set(kind, (this.lost.get(kind) ?? 0) + 1);
  }

  /** Rich text; a mention with no text to show is counted as lost. */
  private rich(value: unknown): NoteInline[] {
    return richText(value, () => this.lose("mention"));
  }

  /** Reads child ids into live records, counting ids Notion did not send. */
  private take(ids: string[]): RawBlock[] {
    const out: RawBlock[] = [];
    for (const id of ids) {
      const record = this.records.get(id);
      if (!record) {
        this.lose("missing block");
        continue;
      }
      if (!record.alive || this.seen.has(id)) continue;
      this.seen.add(id);
      out.push(record);
    }
    return out;
  }

  /**
   * Blocks that are moved out of a block nested as deeply as a note allows
   * (`LESSON_NOTE_MAX_DEPTH`): they follow it at its own level instead.
   */
  private spill: NoteBlock[] = [];
  private recordDepth = 0;

  /**
   * The blocks for these records, placed at `level` in the document
   * (top-level blocks are level 1, as `noteDocDepth` counts).
   */
  blocks(ids: string[], level: number): NoteBlock[] {
    const out: NoteBlock[] = [];
    if (this.recordDepth >= MAX_RECORD_DEPTH) {
      const dropped = this.take(ids).length;
      for (let i = 0; i < dropped; i += 1) this.lose("too deeply nested block");
      return out;
    }
    this.recordDepth += 1;
    for (const record of this.take(ids)) {
      const outer = this.spill;
      this.spill = [];
      const listType = LIST_TYPES[record.type as keyof typeof LIST_TYPES];
      if (listType) {
        const item = this.listItem(record, level);
        const last = out[out.length - 1];
        if (last && isListBlock(last) && last.type === listType) {
          last.items.push(item);
        } else {
          out.push({ type: listType, items: [item] });
        }
      } else {
        out.push(...this.block(record, level));
      }
      out.push(...this.spill);
      this.spill = outer;
    }
    this.recordDepth -= 1;
    return out;
  }

  /**
   * The children of a block at `level` that holds them inside itself. At
   * the deepest level a note allows, they cannot go inside: they follow the
   * block at its level, and each is counted as lost `"too deep"`.
   */
  private children(record: RawBlock, level: number): NoteBlock[] {
    if (level < LESSON_NOTE_MAX_DEPTH) {
      return this.blocks(record.content, level + 1);
    }
    const moved = this.blocks(record.content, level);
    for (let i = 0; i < moved.length; i += 1) this.lose("too deep");
    this.spill.push(...moved);
    return [];
  }

  /** Children Notion indents under a block that holds none: they follow it. */
  private following(record: RawBlock, level: number): NoteBlock[] {
    return this.blocks(record.content, level);
  }

  private color(record: RawBlock): NoteColor | undefined {
    const color = notionColor(record.format.block_color);
    return color && color !== "default" ? color : undefined;
  }

  /**
   * A placeholder for a picture the import-image route will fetch, or null
   * when the route would refuse its source (a picture on another site).
   */
  private placeholder(
    record: RawBlock,
    source: string,
    alt: string,
  ): string | null {
    if (!isNotionImageSource(source)) return null;
    const placeholderId = `img-${this.images.length + 1}`;
    this.images.push({
      placeholderId,
      blockId: record.id,
      ...(UUID.test(record.spaceId) ? { spaceId: record.spaceId } : {}),
      source,
      alt,
    });
    return `${PENDING_IMAGE_PREFIX}${placeholderId}`;
  }

  private listItem(record: RawBlock, level: number): NoteListItem {
    this.blockCount += 1;
    const item: NoteListItem = {
      type: "listItem",
      content: this.rich(record.properties.title),
    };
    if (record.type === "to_do") {
      item.checked = firstString(record.properties.checked) === "Yes";
    }
    const color = this.color(record);
    if (color) item.color = color;
    const children = this.children(record, level);
    if (children.length > 0) item.children = children;
    return item;
  }

  private calloutIcon(record: RawBlock): NoteCalloutIcon {
    const icon = record.format.page_icon;
    if (typeof icon !== "string" || !icon) return null;
    if (icon.startsWith("/") || icon.startsWith("https://")) {
      const source = icon.startsWith("/") ? `${NOTION_ORIGIN}${icon}` : icon;
      const svg = this.placeholder(record, source, "");
      if (svg) return { svg };
      this.lose("callout icon from another site");
      return null;
    }
    if (/^[a-z]+:/i.test(icon)) return null;
    return Array.from(icon).length <= 8 ? icon : null;
  }

  private block(record: RawBlock, level: number): NoteBlock[] {
    const lostKind = LOST_KINDS[record.type];
    if (lostKind) {
      this.lose(lostKind);
      return [];
    }
    const { properties: props, format } = record;
    const color = this.color(record);
    const withColor = <T extends object>(block: T): T =>
      color ? { ...block, color } : block;
    this.blockCount += 1;

    switch (record.type) {
      case "text": {
        const paragraph = withColor({
          type: "paragraph" as const,
          content: this.rich(props.title),
        });
        // Indented children have no place inside a paragraph; they follow it.
        return [paragraph, ...this.following(record, level)];
      }
      case "header":
      case "sub_header":
      case "sub_sub_header": {
        const level =
          record.type === "header" ? 1 : record.type === "sub_header" ? 2 : 3;
        const content = trimEnd(this.rich(props.title));
        const id = newHeadingId(inlineText(content), this.headingIds);
        this.headingIds.add(id);
        if (format.toggleable === true) {
          const children = this.children(record, level);
          return [
            withColor({
              type: "heading" as const,
              level,
              id,
              toggle: true,
              open: false,
              content,
              children,
            }),
          ];
        }
        return [
          withColor({
            type: "heading" as const,
            level,
            id,
            toggle: false,
            content,
          }),
          ...this.following(record, level),
        ];
      }
      case "toggle":
        return [
          withColor({
            type: "toggle" as const,
            summary: this.rich(props.title),
            open: false,
            children: this.children(record, level),
          }),
        ];
      case "quote": {
        const children = this.children(record, level);
        const quote = withColor({
          type: "quote" as const,
          content: this.rich(props.title),
        });
        return [children.length > 0 ? { ...quote, children } : quote];
      }
      case "callout":
        return [
          {
            type: "callout",
            icon: this.calloutIcon(record),
            color: notionColor(format.block_color) ?? "gray_background",
            gap: 8,
            content: this.rich(props.title),
            children: this.children(record, level),
          },
        ];
      case "divider":
        return [{ type: "divider" }];
      case "code":
        return [
          {
            type: "code",
            language: (plainOf(props.language) || "plain text")
              .toLowerCase()
              .slice(0, 40),
            caption: this.rich(props.caption),
            wrap: format.code_wrap === true,
            code: plainOf(props.title),
          },
        ];
      case "table":
        return this.table(record);
      case "column_list":
        return this.columns(record, level);
      case "image":
        return this.image(record);
      case "equation": {
        const latex = plainOf(props.title);
        return latex ? [{ type: "math", latex }] : [];
      }
      case "bookmark": {
        const url = firstString(props.link);
        if (!isKeepableLink(url)) {
          this.blockCount -= 1;
          this.lose(
            isNotionAddress(url) ? "link to a Notion page" : "bookmark",
          );
          return [];
        }
        return [
          {
            type: "bookmark",
            url,
            title: plainOf(props.title),
            description: plainOf(props.description),
          },
        ];
      }
      case "video":
      case "embed": {
        const source = firstString(props.source);
        const display =
          typeof format.display_source === "string"
            ? format.display_source
            : "";
        if (noteEmbedProviderForUrl(source)) {
          return [
            {
              type: "embed",
              provider: noteEmbedProviderForUrl(source)!,
              url: source,
            },
          ];
        }
        if (noteEmbedProviderForUrl(display)) {
          return [
            {
              type: "embed",
              provider: noteEmbedProviderForUrl(display)!,
              url: display,
            },
          ];
        }
        if (isKeepableLink(source)) {
          return [
            {
              type: "bookmark",
              url: source,
              title: plainOf(props.caption),
              description: "",
            },
          ];
        }
        this.blockCount -= 1;
        this.lose(record.type === "video" ? "video file" : "embed");
        return [];
      }
      case "table_of_contents":
        return [{ type: "toc" }];
      default:
        this.blockCount -= 1;
        this.lose(`unknown block (${record.type})`);
        return [];
    }
  }

  private table(record: RawBlock): NoteBlock[] {
    const rows = this.take(record.content).filter(
      (row) => row.type === "table_row",
    );
    const order = Array.isArray(record.format.table_block_column_order)
      ? record.format.table_block_column_order.filter(
          (column): column is string => typeof column === "string",
        )
      : Object.keys(rows[0]?.properties ?? {});
    if (rows.length === 0 || order.length === 0) {
      this.blockCount -= 1;
      this.lose("empty table");
      return [];
    }
    this.blockCount += rows.length;
    if (rows.length > MAX_TABLE_ROWS) this.lose("table rows past 1,000");
    if (order.length > MAX_TABLE_COLUMNS) {
      this.lose("table columns past 50");
    }
    return [
      {
        type: "table",
        headerRow: record.format.table_block_column_header === true,
        headerColumn: record.format.table_block_row_header === true,
        rows: rows.slice(0, MAX_TABLE_ROWS).map((row) => ({
          cells: order
            .slice(0, MAX_TABLE_COLUMNS)
            .map((column) => ({ content: this.rich(row.properties[column]) })),
        })),
      },
    ];
  }

  private columns(record: RawBlock, level: number): NoteBlock[] {
    const columns = this.take(record.content).filter(
      (column) => column.type === "column",
    );
    this.blockCount += columns.length;
    const laidOut = columns.length >= 2 && columns.length <= 5;
    const tooDeep = laidOut && level >= LESSON_NOTE_MAX_DEPTH;
    const contents = columns.map((column) =>
      this.blocks(column.content, laidOut && !tooDeep ? level + 1 : level),
    );
    if (tooDeep) {
      // No room for another level: the columns' blocks follow in order.
      for (const children of contents) {
        for (let i = 0; i < children.length; i += 1) this.lose("too deep");
      }
      return contents.flat();
    }
    if (!laidOut) {
      // One column, or more than we lay out side by side: keep the blocks
      // in order. Six or more columns lose their layout, which is said.
      if (columns.length > 5) this.lose("columns past 5 (laid out in order)");
      return contents.flat();
    }
    const ratios = columns.map((column) => column.format.column_ratio);
    const given = ratios.every(
      (ratio): ratio is number =>
        typeof ratio === "number" && Number.isFinite(ratio) && ratio > 0,
    );
    const raw = given ? (ratios as number[]) : columns.map(() => 1);
    const widths = columnWidths(raw);
    return [
      {
        type: "columns",
        widths,
        gap: 16,
        stackOrder: "normal",
        columns: contents.map((children) => ({ type: "column", children })),
      },
    ];
  }

  private image(record: RawBlock): NoteBlock[] {
    const { properties: props, format } = record;
    const source =
      firstString(props.source) ||
      (typeof format.display_source === "string" ? format.display_source : "");
    if (!source) {
      this.blockCount -= 1;
      this.lose("image without a source");
      return [];
    }
    const caption = this.rich(props.caption);
    const alt = (
      inlineText(caption) || plainOf(props.title).replace(/\.[a-z0-9]+$/i, "")
    ).slice(0, 500);
    const blockWidth = format.block_width;
    const width =
      typeof blockWidth === "number" &&
      blockWidth > 0 &&
      format.block_full_width !== true
        ? Math.min(
            1,
            Math.max(
              0.1,
              Math.round((blockWidth / NOTION_PAGE_WIDTH) * 100) / 100,
            ),
          )
        : 1;
    const alignment = format.block_alignment;
    const align: NoteImageAlign =
      alignment === "left" || alignment === "right" || alignment === "center"
        ? alignment
        : "center";
    const mediaId = this.placeholder(record, source, alt);
    if (!mediaId) {
      // Only Notion's own files are fetched; a picture linked from another
      // site is left for the owner to add again.
      this.lose("image from another site");
      return [
        {
          type: "paragraph",
          content: [
            {
              type: "text",
              text: alt ? `Re-add this image: ${alt}` : "Re-add this image",
            },
          ],
        },
      ];
    }
    return [
      {
        type: "image",
        mediaId,
        alt,
        caption,
        width,
        align,
      },
    ];
  }
}

/** Reads Notion's clipboard block data. Throws NotionPayloadError on a shape it cannot read. */
export function fromNotionBlocks(payload: unknown): NotionImportResult {
  const { roots, records } = readPayload(payload);
  const importer = new Importer(records);
  const blocks = importer.blocks(roots, 1);
  return {
    doc: { schemaVersion: 1, blocks },
    images: importer.images,
    lost: [...importer.lost].map(([kind, count]) => ({ kind, count })),
    blockCount: importer.blockCount,
  };
}
