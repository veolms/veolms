import { z } from "zod";

/**
 * Lesson notes: one versioned JSON tree per lesson, written by the course
 * owner (often pasted from Notion) and read by learners beside the video.
 * The schema is strict on purpose: unknown block types, marks and keys are
 * refused, links are limited to safe schemes, embeds to a list of hosts, and
 * pictures are either a protected media id or SVG text shown only through a
 * data: image (where script never runs). Never raw HTML.
 */

export const LESSON_NOTE_SCHEMA_VERSION = 1;

/** The largest a note document may be, as UTF-8 JSON. Error `NOTES_TOO_LARGE`. */
export const LESSON_NOTE_MAX_BYTES = 1_500_000;

/** The longest SVG picture a note may hold inline. */
export const NOTE_SVG_MAX_LENGTH = 150_000;

export const NOTE_BASE_COLORS = [
  "default",
  "gray",
  "brown",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
  "red",
] as const;

/** Notion's colours: each as text colour and as `<name>_background`. */
export const NOTE_COLORS = [
  ...NOTE_BASE_COLORS,
  ...NOTE_BASE_COLORS.map((name) => `${name}_background` as const),
] as const;
export const noteColorSchema = z.enum(NOTE_COLORS);
export type NoteColor = z.infer<typeof noteColorSchema>;

/** The spacing scale, in px, for gaps between columns and callout icon and text. */
export const NOTE_GAPS = [0, 4, 8, 12, 16, 24, 32, 48] as const;
export const noteGapSchema = z.literal(NOTE_GAPS);
export type NoteGap = z.infer<typeof noteGapSchema>;

export const NOTE_LINK_PROTOCOLS = ["http:", "https:", "mailto:"] as const;

/** Hosts an embed may show, without and with `www.`, and the provider each means. */
export const NOTE_EMBED_HOSTS = {
  "youtube.com": "youtube",
  "youtu.be": "youtube",
  "vimeo.com": "vimeo",
  "loom.com": "loom",
  "codepen.io": "codepen",
  "codesandbox.io": "codesandbox",
  "stackblitz.com": "stackblitz",
  "gist.github.com": "gist",
  "figma.com": "figma",
} as const;
export const NOTE_EMBED_PROVIDERS = [
  "youtube",
  "vimeo",
  "loom",
  "codepen",
  "codesandbox",
  "stackblitz",
  "gist",
  "figma",
] as const;
export const noteEmbedProviderSchema = z.enum(NOTE_EMBED_PROVIDERS);
export type NoteEmbedProvider = z.infer<typeof noteEmbedProviderSchema>;

/**
 * Spaces at either end, or a control character anywhere. `new URL` trims
 * the first and drops tabs and newlines inside, so such an address would be
 * accepted as something other than what is stored.
 */
const UNSAFE_URL_TEXT = /^\s|\s$|[\u0000-\u001f\u007f-\u009f]/;

function parseUrl(value: string): URL | null {
  if (UNSAFE_URL_TEXT.test(value)) return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** True when the address is absolute and uses http, https or mailto. */
export function isAllowedNoteLink(value: string): boolean {
  const url = parseUrl(value);
  return (
    url !== null &&
    (NOTE_LINK_PROTOCOLS as readonly string[]).includes(url.protocol)
  );
}

/** The embed provider for an https address on the allowed hosts, or null. */
export function noteEmbedProviderForUrl(
  value: string,
): NoteEmbedProvider | null {
  const url = parseUrl(value);
  if (
    !url ||
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    // `new URL` drops a default port (`:443`); an embed names none at all.
    /^https:\/\/[^/?#]*:/i.test(value)
  ) {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  return Object.hasOwn(NOTE_EMBED_HOSTS, host)
    ? NOTE_EMBED_HOSTS[host as keyof typeof NOTE_EMBED_HOSTS]
    : null;
}

/** SVG text a note may hold: starts with `<svg` or `<?xml`, holds `<svg`, at most 150,000 characters. */
export function isNoteSvg(value: string): boolean {
  if (value.length > NOTE_SVG_MAX_LENGTH) return false;
  const start = value.trimStart();
  return (
    (start.startsWith("<svg") || start.startsWith("<?xml")) &&
    value.includes("<svg")
  );
}

const linkUrlSchema = z
  .string()
  .max(2048)
  .refine(isAllowedNoteLink, "Links must be http, https or mailto addresses");
/** SVG text a note may hold (`isNoteSvg`), shown only as a `data:` image. */
export const noteSvgSchema = z
  .string()
  .refine(isNoteSvg, "Pictures must be SVG text of at most 150,000 characters");

/** A heading anchor: a lower-case slug, unique in the document. */
export const noteHeadingIdSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

// ---------------------------------------------------------------------------
// Inline text

export const noteMarkSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("bold") }),
  z.strictObject({ type: z.literal("italic") }),
  z.strictObject({ type: z.literal("underline") }),
  z.strictObject({ type: z.literal("strike") }),
  z.strictObject({ type: z.literal("code") }),
  z.strictObject({ type: z.literal("link"), href: linkUrlSchema }),
  z.strictObject({ type: z.literal("color"), value: noteColorSchema }),
  z.strictObject({
    type: z.literal("inlineMath"),
    latex: z.string().min(1).max(10_000),
  }),
]);
export type NoteMark = z.infer<typeof noteMarkSchema>;

export const noteInlineSchema = z.strictObject({
  type: z.literal("text"),
  text: z.string().min(1).max(100_000),
  marks: z.array(noteMarkSchema).max(8).optional(),
});
export type NoteInline = z.infer<typeof noteInlineSchema>;

const inlineContentSchema = z.array(noteInlineSchema).max(5_000);

// ---------------------------------------------------------------------------
// Blocks

export interface NoteParagraphBlock {
  type: "paragraph";
  content: NoteInline[];
  color?: NoteColor;
}
export interface NoteHeadingBlock {
  type: "heading";
  level: 1 | 2 | 3;
  id: string;
  toggle: boolean;
  /** Toggle headings only: shown open at first. */
  open?: boolean;
  content: NoteInline[];
  color?: NoteColor;
  /** Toggle headings only: what opens beneath the heading. */
  children?: NoteBlock[];
}
export interface NoteListItem {
  type: "listItem";
  content: NoteInline[];
  /** To-do lists only. */
  checked?: boolean;
  color?: NoteColor;
  /** Nested lists and blocks under this item. */
  children?: NoteBlock[];
}
export interface NoteListBlock {
  type: "bulletList" | "orderedList" | "todoList";
  items: NoteListItem[];
}
export interface NoteToggleBlock {
  type: "toggle";
  summary: NoteInline[];
  open: boolean;
  children: NoteBlock[];
  color?: NoteColor;
}
export interface NoteQuoteBlock {
  type: "quote";
  content: NoteInline[];
  color?: NoteColor;
  children?: NoteBlock[];
}
export type NoteCalloutIcon = string | { svg: string } | null;
export interface NoteCalloutBlock {
  type: "callout";
  icon: NoteCalloutIcon;
  color: NoteColor;
  /** Space between the icon and the text, from the gap scale. */
  gap: NoteGap;
  content: NoteInline[];
  children: NoteBlock[];
}
export interface NoteDividerBlock {
  type: "divider";
}
export interface NoteCodeBlock {
  type: "code";
  language: string;
  caption: NoteInline[];
  wrap: boolean;
  code: string;
  /** Shown above the code, e.g. "math.js". */
  fileName?: string;
  /** A number on each line. */
  lineNumbers?: boolean;
}
export interface NoteTableCell {
  content: NoteInline[];
}
export interface NoteTableRow {
  cells: NoteTableCell[];
}
export interface NoteTableBlock {
  type: "table";
  headerRow: boolean;
  headerColumn: boolean;
  rows: NoteTableRow[];
}
export interface NoteColumn {
  type: "column";
  children: NoteBlock[];
}
export type NoteStackOrder = "normal" | "reverse";
export interface NoteColumnsBlock {
  type: "columns";
  /** One fraction per column, summing to 1. */
  widths: number[];
  gap: NoteGap;
  /** On narrow screens columns stack: in order, or last column first. */
  stackOrder: NoteStackOrder;
  columns: NoteColumn[];
}
export type NoteImageAlign = "left" | "center" | "right";
export interface NoteImageBlock {
  type: "image";
  /** A protected media asset. Exactly one of mediaId and svg. */
  mediaId?: string;
  /** SVG text, shown only as a data: image. Exactly one of mediaId and svg. */
  svg?: string;
  alt: string;
  caption: NoteInline[];
  /** Fraction of the text width, 0.1 to 1. */
  width: number;
  align: NoteImageAlign;
}
export interface NoteEmbedBlock {
  type: "embed";
  provider: NoteEmbedProvider;
  url: string;
}
export interface NoteBookmarkBlock {
  type: "bookmark";
  url: string;
  title: string;
  description: string;
}
export interface NoteMathBlock {
  type: "math";
  latex: string;
}
export interface NoteTocBlock {
  type: "toc";
}
/** A practice quiz of the lesson, shown in the note. */
export interface NoteQuizBlock {
  type: "quiz";
  quizId: string;
}
/** A practice lab (assignment) of the lesson, shown in the note. */
export interface NoteLabBlock {
  type: "lab";
  assignmentId: string;
}

/** The kinds of timeline event icon, in the order the picker shows them. */
export const TIMELINE_ICONS = [
  "start",
  "release",
  "package",
  "platform",
  "person",
  "handover",
  "fork",
  "merge",
  "group",
  "milestone",
] as const;
export type TimelineIcon = (typeof TIMELINE_ICONS)[number];

export const NOTE_TIMELINE_MIN_EVENTS = 2;
export const NOTE_TIMELINE_MAX_EVENTS = 12;
/** The longest `when` of a timeline event, after trimming. */
export const NOTE_TIMELINE_WHEN_MAX = 24;

/**
 * One idea of a one-idea note: the learner's question, the blocks that
 * answer it, and an optional "Go deeper" fold. Sits at the top of the note.
 */
export interface NoteIdeaBlock {
  type: "idea";
  /** The idea's link anchor; shares one id space with heading ids. */
  id: string;
  question: NoteInline[];
  /** At least one block. */
  children: NoteBlock[];
  /** The Go deeper fold, drawn last and closed. At least one block when present. */
  deeper?: NoteBlock[];
}
/** A timeline event's picture: exactly one of mediaId and svg. */
export type NoteTimelinePicture = ({ mediaId: string } | { svg: string }) & {
  alt: string;
};
export interface NoteTimelineEvent {
  when: string;
  icon: TimelineIcon;
  picture?: NoteTimelinePicture;
  content: NoteInline[];
}
/** A story as events in order, 2 to 12, each with an icon. */
export interface NoteTimelineBlock {
  type: "timeline";
  events: NoteTimelineEvent[];
}

/** Most quiz blocks, and most lab blocks, one note may hold. */
export const NOTE_LINK_BLOCK_LIMIT = 3;

export type NoteBlock =
  | NoteParagraphBlock
  | NoteHeadingBlock
  | NoteListBlock
  | NoteToggleBlock
  | NoteQuoteBlock
  | NoteCalloutBlock
  | NoteDividerBlock
  | NoteCodeBlock
  | NoteTableBlock
  | NoteColumnsBlock
  | NoteImageBlock
  | NoteEmbedBlock
  | NoteBookmarkBlock
  | NoteMathBlock
  | NoteTocBlock
  | NoteQuizBlock
  | NoteLabBlock
  | NoteIdeaBlock
  | NoteTimelineBlock;

export interface LessonNoteDoc {
  schemaVersion: 1;
  blocks: NoteBlock[];
}

const childBlocksSchema = z.array(
  z.lazy((): z.ZodType<NoteBlock> => noteBlockSchema),
);

export const noteListItemSchema: z.ZodType<NoteListItem> = z.strictObject({
  type: z.literal("listItem"),
  content: inlineContentSchema,
  checked: z.boolean().optional(),
  color: noteColorSchema.optional(),
  children: childBlocksSchema.optional(),
});

const listSchema = <T extends NoteListBlock["type"]>(type: T) =>
  z.strictObject({
    type: z.literal(type),
    items: z.array(noteListItemSchema).min(1),
  });

const calloutIconSchema: z.ZodType<NoteCalloutIcon> = z.union([
  z
    .string()
    .min(1)
    .refine((value) => Array.from(value).length <= 8, "An icon is one emoji"),
  z.strictObject({ svg: noteSvgSchema }),
  z.null(),
]);

const tableCellSchema = z.strictObject({ content: inlineContentSchema });
const tableRowSchema = z.strictObject({
  cells: z.array(tableCellSchema).min(1).max(50),
});

const columnSchema = z.strictObject({
  type: z.literal("column"),
  children: childBlocksSchema,
});

const timelinePictureSchema: z.ZodType<NoteTimelinePicture> = z
  .strictObject({
    mediaId: z.uuid().optional(),
    svg: noteSvgSchema.optional(),
    alt: z.string().max(500),
  })
  .refine(
    (picture) =>
      (picture.mediaId === undefined) !== (picture.svg === undefined),
    "A picture has exactly one of mediaId and svg",
  ) as z.ZodType<NoteTimelinePicture>;

const timelineEventSchema = z.strictObject({
  // Saved without the spaces around it, as the editor sends it.
  when: z
    .string()
    .trim()
    .refine(
      (when) => when.length >= 1 && when.length <= NOTE_TIMELINE_WHEN_MAX,
      `A date or label is 1 to ${NOTE_TIMELINE_WHEN_MAX} characters`,
    ),
  icon: z.enum(TIMELINE_ICONS),
  picture: timelinePictureSchema.optional(),
  content: inlineContentSchema,
});

const blockSchemas = [
  z.strictObject({
    type: z.literal("paragraph"),
    content: inlineContentSchema,
    color: noteColorSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("heading"),
    level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    id: noteHeadingIdSchema,
    toggle: z.boolean(),
    open: z.boolean().optional(),
    content: inlineContentSchema,
    color: noteColorSchema.optional(),
    children: childBlocksSchema.optional(),
  }),
  listSchema("bulletList"),
  listSchema("orderedList"),
  listSchema("todoList"),
  z.strictObject({
    type: z.literal("toggle"),
    summary: inlineContentSchema,
    open: z.boolean(),
    children: childBlocksSchema,
    color: noteColorSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("quote"),
    content: inlineContentSchema,
    color: noteColorSchema.optional(),
    children: childBlocksSchema.optional(),
  }),
  z.strictObject({
    type: z.literal("callout"),
    icon: calloutIconSchema,
    color: noteColorSchema,
    gap: noteGapSchema,
    content: inlineContentSchema,
    children: childBlocksSchema,
  }),
  z.strictObject({ type: z.literal("divider") }),
  z.strictObject({
    type: z.literal("code"),
    language: z.string().max(40),
    caption: inlineContentSchema,
    wrap: z.boolean(),
    code: z.string().max(200_000),
    fileName: z.string().max(80).optional(),
    lineNumbers: z.boolean().optional(),
  }),
  z
    .strictObject({
      type: z.literal("table"),
      headerRow: z.boolean(),
      headerColumn: z.boolean(),
      rows: z.array(tableRowSchema).min(1).max(1_000),
    })
    .refine(
      (table) =>
        table.rows.every(
          (row) => row.cells.length === table.rows[0]!.cells.length,
        ),
      "Every table row has the same number of cells",
    ),
  z
    .strictObject({
      type: z.literal("columns"),
      widths: z.array(z.number().gt(0).lt(1)).min(2).max(5),
      gap: noteGapSchema,
      stackOrder: z.enum(["normal", "reverse"]),
      columns: z.array(columnSchema).min(2).max(5),
    })
    .refine(
      (block) => block.widths.length === block.columns.length,
      "One width per column",
    )
    .refine(
      (block) =>
        Math.abs(block.widths.reduce((sum, width) => sum + width, 0) - 1) <=
        0.001,
      "Column widths add up to 1",
    ),
  z
    .strictObject({
      type: z.literal("image"),
      mediaId: z.uuid().optional(),
      svg: noteSvgSchema.optional(),
      alt: z.string().max(500),
      caption: inlineContentSchema,
      width: z.number().min(0.1).max(1),
      align: z.enum(["left", "center", "right"]),
    })
    .refine(
      (image) => (image.mediaId === undefined) !== (image.svg === undefined),
      "An image has exactly one of mediaId and svg",
    ),
  z
    .strictObject({
      type: z.literal("embed"),
      provider: noteEmbedProviderSchema,
      url: z.string().max(2048),
    })
    .refine(
      (embed) => noteEmbedProviderForUrl(embed.url) === embed.provider,
      "Embeds come from the allowed hosts only",
    ),
  z.strictObject({
    type: z.literal("bookmark"),
    url: linkUrlSchema,
    title: z.string().max(500),
    description: z.string().max(2_000),
  }),
  z.strictObject({
    type: z.literal("math"),
    latex: z.string().min(1).max(10_000),
  }),
  z.strictObject({ type: z.literal("toc") }),
  z.strictObject({ type: z.literal("quiz"), quizId: z.uuid() }),
  z.strictObject({ type: z.literal("lab"), assignmentId: z.uuid() }),
  z.strictObject({
    type: z.literal("idea"),
    id: noteHeadingIdSchema,
    question: inlineContentSchema,
    children: childBlocksSchema.min(1),
    deeper: childBlocksSchema.min(1).optional(),
  }),
  z.strictObject({
    type: z.literal("timeline"),
    events: z
      .array(timelineEventSchema)
      .min(NOTE_TIMELINE_MIN_EVENTS)
      .max(NOTE_TIMELINE_MAX_EVENTS),
  }),
] as const;

export const noteBlockSchema: z.ZodType<NoteBlock> = z.lazy(() =>
  z.discriminatedUnion("type", blockSchemas),
);

function collectHeadingIds(blocks: NoteBlock[], into: string[]): void {
  for (const block of blocks) {
    if (block.type === "heading" || block.type === "idea") {
      into.push(block.id);
    }
    if ("children" in block && block.children) {
      collectHeadingIds(block.children, into);
    }
    if (block.type === "idea" && block.deeper) {
      collectHeadingIds(block.deeper, into);
    }
    if (block.type === "columns") {
      for (const column of block.columns) {
        collectHeadingIds(column.children, into);
      }
    }
    if (
      block.type === "bulletList" ||
      block.type === "orderedList" ||
      block.type === "todoList"
    ) {
      for (const item of block.items) {
        collectHeadingIds(item.children ?? [], into);
      }
    }
  }
}

/**
 * Quiz and lab blocks sit at the top of the note, in a toggle, in a toggle
 * heading (not a plain heading: the reader draws a heading's children only
 * for toggle headings) or in an idea's children or Go deeper fold, and a
 * note holds at most NOTE_LINK_BLOCK_LIMIT of each kind. An idea sits at the
 * top of the note only. Walks the same child lists as `childBlockLists` in
 * @veolms/lesson-notes.
 */
function checkLinkBlocks(
  blocks: readonly NoteBlock[],
  path: (string | number)[],
  roomy: boolean,
  counts: { quiz: number; lab: number },
  ctx: z.RefinementCtx,
  root = false,
): void {
  blocks.forEach((block, index) => {
    const here = [...path, index];
    if (block.type === "idea" && !root) {
      ctx.addIssue({
        code: "custom",
        message: "An idea can only sit at the top of the note",
        path: here,
      });
    }
    if (block.type === "quiz" || block.type === "lab") {
      if (!roomy) {
        ctx.addIssue({
          code: "custom",
          message: `A ${block.type} block sits at the top of the note, in a toggle, in a toggle heading or in an idea only`,
          path: here,
        });
      }
      counts[block.type] += 1;
      if (counts[block.type] === NOTE_LINK_BLOCK_LIMIT + 1) {
        ctx.addIssue({
          code: "custom",
          message: `A note holds at most ${NOTE_LINK_BLOCK_LIMIT} ${block.type} blocks`,
          path: here,
        });
      }
      return;
    }
    const inside = (children: readonly NoteBlock[], key: (string | number)[]) =>
      checkLinkBlocks(
        children,
        [...here, ...key],
        block.type === "toggle" ||
          block.type === "idea" ||
          (block.type === "heading" && block.toggle),
        counts,
        ctx,
      );
    switch (block.type) {
      case "idea":
        inside(block.children, ["children"]);
        if (block.deeper) inside(block.deeper, ["deeper"]);
        break;
      case "heading":
      case "quote":
        if (block.children) inside(block.children, ["children"]);
        break;
      case "toggle":
      case "callout":
        inside(block.children, ["children"]);
        break;
      case "columns":
        block.columns.forEach((column, i) =>
          inside(column.children, ["columns", i, "children"]),
        );
        break;
      case "bulletList":
      case "orderedList":
      case "todoList":
        block.items.forEach((item, i) => {
          if (item.children) inside(item.children, ["items", i, "children"]);
        });
        break;
      default:
        break;
    }
  });
}

export const lessonNoteDocSchema: z.ZodType<LessonNoteDoc> = z
  .strictObject({
    schemaVersion: z.literal(LESSON_NOTE_SCHEMA_VERSION),
    blocks: z.array(noteBlockSchema).max(20_000),
  })
  .superRefine((doc, ctx) => {
    const ids: string[] = [];
    collectHeadingIds(doc.blocks, ids);
    const seen = new Set<string>();
    for (const id of ids) {
      if (seen.has(id)) {
        ctx.addIssue({
          code: "custom",
          message: `Heading id "${id}" is used twice`,
          path: ["blocks"],
        });
      }
      seen.add(id);
    }
    checkLinkBlocks(
      doc.blocks,
      ["blocks"],
      true,
      { quiz: 0, lab: 0 },
      ctx,
      true,
    );
  });

// ---------------------------------------------------------------------------
// Requests and responses

export const lessonNoteStatusSchema = z.enum(["draft", "published"]);
export type LessonNoteStatus = z.infer<typeof lessonNoteStatusSchema>;

/** The owner's view of a lesson's notes: the draft, and when it was last published. */
export const lessonNoteDraftResponseSchema = z.object({
  status: lessonNoteStatusSchema,
  doc: lessonNoteDocSchema,
  publishedAt: z.iso.datetime().nullable(),
  updatedAt: z.iso.datetime(),
});
export type LessonNoteDraftResponse = z.infer<
  typeof lessonNoteDraftResponseSchema
>;

/**
 * Save the draft. A stale `expectedUpdatedAt` is refused with `NOTES_CHANGED`;
 * `null` says "there were no notes", and is refused once there are.
 */
export const saveLessonNoteRequestSchema = z.object({
  doc: lessonNoteDocSchema,
  expectedUpdatedAt: z.iso.datetime().nullable().optional(),
});
export type SaveLessonNoteRequest = z.infer<typeof saveLessonNoteRequestSchema>;

/** What a learner receives: only ever the published copy. */
export const learnerLessonNoteSchema = z.object({
  doc: lessonNoteDocSchema,
  publishedAt: z.iso.datetime(),
});
export type LearnerLessonNote = z.infer<typeof learnerLessonNoteSchema>;

/**
 * Hosts the server may fetch a Notion picture from, including redirects.
 * Path-style S3 (`s3.us-west-2.amazonaws.com`) is left out on purpose: it
 * serves any customer's bucket, not only Notion's.
 */
export const NOTION_IMAGE_HOSTS = [
  "www.notion.so",
  "app.notion.com",
  "file.notion.so",
  "img.notionusercontent.com",
  "prod-files-secure.s3.us-west-2.amazonaws.com",
] as const;

const NOTION_ATTACHMENT_SOURCE =
  /^attachment:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[^/\\\u0000-\u001f\u007f-\u009f]{1,255}$/i;

/** Notion's built-in icons (callouts use them), fetched at this address. */
const NOTION_ICON_SOURCE =
  /^https:\/\/www\.notion\.so\/icons\/[a-z0-9_-]+\.svg$/;

export type NotionImageSourceKind = "attachment" | "icon" | "https";

/**
 * Which of the three picture sources the import-image route accepts this
 * is, or null for anything else:
 * - `attachment`: `attachment:<uuid>:<file name>`, a file uploaded to Notion;
 * - `icon`: `https://www.notion.so/icons/<name>.svg`, a built-in icon;
 * - `https`: an https address on `NOTION_IMAGE_HOSTS`, with no port or user.
 */
export function notionImageSourceKind(
  source: string,
): NotionImageSourceKind | null {
  if (NOTION_ATTACHMENT_SOURCE.test(source)) return "attachment";
  if (NOTION_ICON_SOURCE.test(source)) return "icon";
  const url = parseUrl(source);
  return url !== null &&
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port &&
    !/^https:\/\/[^/?#]*:/i.test(source) &&
    (NOTION_IMAGE_HOSTS as readonly string[]).includes(url.hostname)
    ? "https"
    : null;
}

/** A picture source the import-image route accepts (see `notionImageSourceKind`). */
export function isNotionImageSource(source: string): boolean {
  return notionImageSourceKind(source) !== null;
}

export const importNotionImageRequestSchema = z.object({
  blockId: z.uuid(),
  /** Left out of Notion's address when absent. */
  spaceId: z.uuid().optional(),
  source: z
    .string()
    .max(2048)
    .refine(isNotionImageSource, "Not a Notion picture source"),
});
export type ImportNotionImageRequest = z.infer<
  typeof importNotionImageRequestSchema
>;

export const importNotionImageResponseSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("svg"), svg: noteSvgSchema }),
  z.object({ kind: z.literal("media"), mediaId: z.uuid() }),
]);
export type ImportNotionImageResponse = z.infer<
  typeof importNotionImageResponseSchema
>;
