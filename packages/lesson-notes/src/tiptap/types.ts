/**
 * The JSON the owner's editor (Tiptap, on ProseMirror) reads and writes.
 * Only the shape: this package never loads Tiptap, so the converters stay
 * pure and testable without a DOM.
 */
export interface TiptapMark {
  type: string;
  attrs?: Record<string, unknown>;
}

export interface TiptapNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: TiptapNode[];
  text?: string;
  marks?: TiptapMark[];
}

/**
 * The editor's node and mark names. The editor's extensions use these same
 * names, so a change here is a change there.
 *
 * - A toggle heading is a `toggle` whose first child is a `heading`; a
 *   plain toggle's first child is a `toggleSummary`.
 * - A list item, quote and callout hold their own text as a first
 *   `paragraph`, then their children (a callout only when `lead` is true).
 * - An idea is a `noteIdea` holding a `noteIdeaQuestion`, then its blocks,
 *   then an optional last `noteIdeaDeeper` (the Go deeper fold). Its `id` is
 *   a node attr. A timeline holds `noteTimelineEvent`s with attrs
 *   `{ when, icon, picture }` and inline text.
 * - Text colours and backgrounds are two marks, so a run can have both.
 */
export const TIPTAP_NODE = {
  doc: "doc",
  paragraph: "paragraph",
  heading: "heading",
  toggle: "toggle",
  toggleSummary: "toggleSummary",
  bulletList: "bulletList",
  orderedList: "orderedList",
  taskList: "taskList",
  listItem: "listItem",
  taskItem: "taskItem",
  blockquote: "blockquote",
  callout: "callout",
  horizontalRule: "horizontalRule",
  codeBlock: "codeBlock",
  table: "table",
  tableRow: "tableRow",
  tableCell: "tableCell",
  tableHeader: "tableHeader",
  columns: "columns",
  column: "column",
  image: "noteImage",
  embed: "noteEmbed",
  bookmark: "noteBookmark",
  math: "noteMath",
  toc: "noteToc",
  quiz: "noteQuiz",
  lab: "noteLab",
  idea: "noteIdea",
  ideaQuestion: "noteIdeaQuestion",
  ideaDeeper: "noteIdeaDeeper",
  timeline: "noteTimeline",
  timelineEvent: "noteTimelineEvent",
  hardBreak: "hardBreak",
  text: "text",
} as const;

export const TIPTAP_MARK = {
  bold: "bold",
  italic: "italic",
  underline: "underline",
  strike: "strike",
  code: "code",
  link: "link",
  textColor: "noteColor",
  backgroundColor: "noteBackground",
  inlineMath: "inlineMath",
} as const;
