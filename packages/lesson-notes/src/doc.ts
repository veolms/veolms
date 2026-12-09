import type { LessonNoteDoc, NoteBlock, NoteInline } from "@veolms/contracts";

/** Every block list directly inside a block: children, columns, list items, an idea and its fold. */
export function childBlockLists(block: NoteBlock): NoteBlock[][] {
  switch (block.type) {
    case "heading":
    case "quote":
      return block.children ? [block.children] : [];
    case "toggle":
    case "callout":
      return [block.children];
    case "idea":
      return block.deeper ? [block.children, block.deeper] : [block.children];
    case "columns":
      return block.columns.map((column) => column.children);
    case "bulletList":
    case "orderedList":
    case "todoList":
      return block.items.flatMap((item) =>
        item.children ? [item.children] : [],
      );
    default:
      return [];
  }
}

/** Visits every block in document order, parents before their children. */
export function walkNoteBlocks(
  blocks: readonly NoteBlock[],
  visit: (block: NoteBlock) => void,
): void {
  for (const block of blocks) {
    visit(block);
    for (const list of childBlockLists(block)) walkNoteBlocks(list, visit);
  }
}

/** The words of inline text, without marks. */
export function inlineText(content: readonly NoteInline[]): string {
  return content.map((inline) => inline.text).join("");
}

function blockLines(block: NoteBlock, lines: string[]): void {
  const push = (text: string) => {
    if (text.trim()) lines.push(text);
  };
  switch (block.type) {
    case "paragraph":
    case "heading":
    case "quote":
    case "callout":
      push(inlineText(block.content));
      break;
    case "bulletList":
    case "orderedList":
    case "todoList":
      // Items are not blocks; their text is read here, their children by the walk.
      for (const item of block.items) {
        push(inlineText(item.content));
        for (const child of item.children ?? []) blockLines(child, lines);
      }
      return;
    case "toggle":
      push(inlineText(block.summary));
      break;
    case "idea":
      push(inlineText(block.question));
      break;
    case "timeline":
      for (const event of block.events) {
        push(`${event.when}: ${inlineText(event.content)}`);
      }
      break;
    case "code":
      push(block.code);
      push(inlineText(block.caption));
      break;
    case "table":
      for (const row of block.rows) {
        push(row.cells.map((cell) => inlineText(cell.content)).join("\t"));
      }
      break;
    case "image":
      push(inlineText(block.caption) || block.alt);
      break;
    case "bookmark":
      push([block.title, block.description].filter(Boolean).join(" "));
      break;
    case "math":
      push(block.latex);
      break;
    default:
      break;
  }
  for (const list of childBlockLists(block)) {
    for (const child of list) blockLines(child, lines);
  }
}

/** The note as plain text, one line per block, for search and previews. */
export function notePlainText(doc: LessonNoteDoc): string {
  const lines: string[] = [];
  for (const block of doc.blocks) blockLines(block, lines);
  return lines.join("\n");
}

/** Media ids of raster images, in document order, each once. SVG images have none. */
export function noteMediaIds(doc: LessonNoteDoc): string[] {
  const ids = new Set<string>();
  walkNoteBlocks(doc.blocks, (block) => {
    if (block.type === "image" && block.mediaId !== undefined) {
      ids.add(block.mediaId);
    }
    if (block.type === "timeline") {
      for (const event of block.events) {
        if (event.picture && "mediaId" in event.picture) {
          ids.add(event.picture.mediaId);
        }
      }
    }
  });
  return [...ids];
}

export interface NoteLinkRef {
  kind: "quiz" | "lab";
  id: string;
  /** Where the block sits, like "/blocks/4/children/1". */
  path: string;
}

function collectLinkRefs(
  blocks: readonly NoteBlock[],
  path: string,
  into: NoteLinkRef[],
): void {
  blocks.forEach((block, index) => {
    const here = `${path}/${index}`;
    if (block.type === "quiz") {
      into.push({ kind: "quiz", id: block.quizId, path: here });
    } else if (block.type === "lab") {
      into.push({ kind: "lab", id: block.assignmentId, path: here });
    }
    switch (block.type) {
      case "heading":
      case "quote":
        if (block.children)
          collectLinkRefs(block.children, `${here}/children`, into);
        break;
      case "toggle":
      case "callout":
        collectLinkRefs(block.children, `${here}/children`, into);
        break;
      case "idea":
        collectLinkRefs(block.children, `${here}/children`, into);
        if (block.deeper) {
          collectLinkRefs(block.deeper, `${here}/deeper`, into);
        }
        break;
      case "columns":
        block.columns.forEach((column, i) =>
          collectLinkRefs(
            column.children,
            `${here}/columns/${i}/children`,
            into,
          ),
        );
        break;
      case "bulletList":
      case "orderedList":
      case "todoList":
        block.items.forEach((item, i) =>
          collectLinkRefs(
            item.children ?? [],
            `${here}/items/${i}/children`,
            into,
          ),
        );
        break;
      default:
        break;
    }
  });
}

/** The quiz and lab blocks, in document order, each with its place in the note. */
export function noteLinkRefs(doc: LessonNoteDoc): NoteLinkRef[] {
  const refs: NoteLinkRef[] = [];
  collectLinkRefs(doc.blocks, "/blocks", refs);
  return refs;
}

export function noteHasLinkBlocks(doc: LessonNoteDoc): boolean {
  let found = false;
  walkNoteBlocks(doc.blocks, (block) => {
    if (block.type === "quiz" || block.type === "lab") found = true;
  });
  return found;
}

export interface NoteHeading {
  id: string;
  level: 1 | 2 | 3;
  text: string;
}

/** The headings, in document order, for the table of contents and links. */
export function noteHeadings(doc: LessonNoteDoc): NoteHeading[] {
  const headings: NoteHeading[] = [];
  walkNoteBlocks(doc.blocks, (block) => {
    if (block.type === "heading") {
      headings.push({
        id: block.id,
        level: block.level,
        text: inlineText(block.content).trim(),
      });
    } else if (block.type === "idea") {
      headings.push({
        id: block.id,
        level: 1,
        text: inlineText(block.question).trim(),
      });
    }
  });
  return headings;
}

const HEADING_ID_MAX = 80;

/**
 * A heading anchor made from its text: lower case, ASCII letters and digits
 * joined by hyphens, unique among `taken` (`event-loop`, then `event-loop-2`).
 * Made once when the heading is created; renaming the heading keeps it.
 */
export function newHeadingId(text: string, taken: Set<string>): string {
  const base =
    text
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/['’]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, HEADING_ID_MAX - 4)
      .replace(/-+$/, "") || "section";
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** The size of the document as UTF-8 JSON, as stored and as limited. */
export function noteByteSize(doc: LessonNoteDoc): number {
  return new TextEncoder().encode(JSON.stringify(doc)).length;
}

/** The deepest block nesting a note may have (top-level blocks are level 1). */
export const LESSON_NOTE_MAX_DEPTH = 32;

/**
 * Raw JSON nesting no valid note reaches: each block level costs at most 4
 * levels (a list's items, a column's children) and a table cell's marks 8.
 */
const MAX_JSON_DEPTH = 4 * LESSON_NOTE_MAX_DEPTH + 16;

/**
 * How deeply blocks nest in an untrusted document, read before the schema
 * so a hostile one cannot exhaust the stack: the schema, `JSON.stringify`
 * and `noteByteSize` all recurse. Iterative; never throws. Top-level
 * blocks are level 1; a block inside `children` (also a list item's or a
 * column's) is one level deeper. `Infinity` when the raw JSON nests deeper
 * than any valid note could, whatever the keys. 0 for a value with no
 * blocks.
 */
export function noteDocDepth(doc: unknown): number {
  try {
    let deepest = 0;
    const stack: {
      value: unknown;
      blocks: number;
      json: number;
      blockList: boolean;
    }[] = [{ value: doc, blocks: 0, json: 0, blockList: false }];
    while (stack.length > 0) {
      const { value, blocks, json, blockList } = stack.pop()!;
      if (typeof value !== "object" || value === null) continue;
      if (json > MAX_JSON_DEPTH) return Infinity;
      if (Array.isArray(value)) {
        for (const item of value) {
          const isBlock =
            blockList &&
            typeof item === "object" &&
            item !== null &&
            !Array.isArray(item);
          const depth = isBlock ? blocks + 1 : blocks;
          if (depth > deepest) deepest = depth;
          stack.push({
            value: item,
            blocks: depth,
            json: json + 1,
            blockList: false,
          });
        }
        continue;
      }
      for (const key of Object.keys(value)) {
        stack.push({
          value: (value as Record<string, unknown>)[key],
          blocks,
          json: json + 1,
          blockList: key === "blocks" || key === "children" || key === "deeper",
        });
      }
    }
    return deepest;
  } catch {
    return Infinity;
  }
}

/**
 * A copy of the document in which every heading whose id is in `taken`
 * (or repeats one earlier in it) gets a new id, so a pasted part never
 * shares a heading link with the page it is pasted into.
 */
export function withFreshHeadingIds(
  doc: LessonNoteDoc,
  taken: ReadonlySet<string>,
): LessonNoteDoc {
  const copy = structuredClone(doc);
  const used = new Set(taken);
  walkNoteBlocks(copy.blocks, (block) => {
    if (block.type !== "heading" && block.type !== "idea") return;
    if (used.has(block.id)) {
      block.id = newHeadingId(
        inlineText(block.type === "idea" ? block.question : block.content),
        used,
      );
    }
    used.add(block.id);
  });
  return copy;
}
