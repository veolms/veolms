import type {
  LearningThreadAttachmentSummary,
  LessonNoteDoc,
} from "@veolms/contracts";

export type DiscussionEntryKind = "comment" | "question" | "note";
export type DiscussionVisibility = "public" | "private" | "unlisted";

export interface DiscussionContent {
  format: "markdown";
  markdown: string;
  plainText: string;
  /** A note written in the notes editor; `markdown` is then its digest. */
  noteDoc?: LessonNoteDoc;
  /**
   * The attachments of a note written in the notes editor, which its
   * pictures are drawn from; `markdown` is then its digest.
   */
  noteAttachments?: readonly LearningThreadAttachmentSummary[];
}

export type DiscussionDraft = DiscussionContent;

export const createDiscussionDraft = (markdown = ""): DiscussionDraft => ({
  format: "markdown",
  markdown,
  plainText: markdownToPlainText(markdown),
});

export const createEmptyDiscussionDraft = (): DiscussionDraft =>
  createDiscussionDraft();

/**
 * Whether there is anything to post. A note written in the notes editor has
 * something exactly when its digest does (the server refuses an empty
 * digest as `NOTE_EMPTY`).
 */
export const hasDiscussionDraftContent = (draft: DiscussionDraft): boolean =>
  draft.noteDoc
    ? draft.markdown.trim() !== ""
    : Boolean(draft.plainText.trim()) ||
      getDiscussionAttachmentCount(draft.markdown) > 0;

export const getDiscussionAttachmentCount = (markdown: string): number =>
  Array.from(
    markdown.matchAll(/!\[[^\]]*\]\((?:<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\)/g),
  ).length;

export function isDiscussionContent(
  value: unknown,
): value is DiscussionContent {
  if (!value || typeof value !== "object") return false;
  const content = value as Partial<DiscussionContent>;
  return (
    content.format === "markdown" &&
    typeof content.markdown === "string" &&
    typeof content.plainText === "string"
  );
}

export const isStoredDiscussionDraft = isDiscussionContent;

// Splits a table row on every "|" that does not follow a "\". Written without
// a regex lookbehind ((?<!…)): Safari before iOS 16.4 rejects the whole script
// file when one appears, and every page then fails to load.
function splitTableRow(cells: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === "|" && cells[i - 1] !== "\\") {
      parts.push(cells.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(cells.slice(start));
  return parts;
}

// "_so_" and "__so__", but not the underscores inside a word or a username
// ("my_file", "@john_doe"): those are part of it, as Markdown shows them.
const UNDERSCORE_EMPHASIS =
  /(^|[^\p{L}\p{N}_@\\])(__|_)(?=[^\s_])([^\n]{0,1000}?[^\s_\\])\2(?![\p{L}\p{N}_])/gmu;

export function markdownToPlainText(markdown: string): string {
  return (
    markdown
      .replace(/```[^\n]*\n([\s\S]*?)```/g, "$1")
      // A table's rows become tab-separated lines, which paste as a table
      // into a spreadsheet or a document; its "| --- |" line goes.
      .replace(
        /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*(?:\n|$)/gm,
        "",
      )
      .replace(/^[ \t]*\|(.*)\|[ \t]*$/gm, (_row, cells: string) =>
        splitTableRow(cells)
          .map((cell) => cell.trim().replace(/\\\|/g, "|"))
          .join("\t"),
      )
      .replace(/!\[video:\s*([^\]]*)\]\([^)]+\)/gi, "$1")
      .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-+*]\s+|\d+[.)]\s+)/gm, "")
      .replace(/\*\*(.*?)\*\*/g, "$1")
      .replace(UNDERSCORE_EMPHASIS, "$1$3")
      .replace(/~~(.*?)~~/g, "$1")
      .replace(/==(.*?)==/g, "$1")
      .replace(/[*`~]/g, "")
      .replace(/\\([\\`*{}\[\]()#+\-.!_>])/g, "$1")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}
