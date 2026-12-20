import {
  LESSON_NOTE_MAX_BYTES,
  lessonNoteDocSchema,
  type LessonNoteDoc,
} from "@veolms/contracts";
import {
  LESSON_NOTE_MAX_DEPTH,
  noteByteSize,
  noteDocDepth,
  noteLinkRefs,
  TIPTAP_NODE as N,
  type TiptapNode,
} from "@veolms/lesson-notes";
import { getApiError } from "../../lib/api-error";
import { noteLinkProblemReason } from "./noteLinkProblems";

const TOO_LARGE = `These notes are too large to save (the limit is ${LESSON_NOTE_MAX_BYTES / 1_000_000} MB). Take out some pictures or split the notes over two lessons.`;

const UNDATED_EVENT =
  "A timeline event has no date or label yet. Fill in the box beside the icon of each event.";

/**
 * Checked on the editor's own content, before it becomes a note: a
 * timeline with an empty "when" would otherwise be turned into plain text
 * on save. Null when every event has one.
 */
export function checkTimelinesBeforeSave(
  editorJson: TiptapNode,
): string | null {
  const undated = (node: TiptapNode): boolean =>
    (node.type === N.timelineEvent && !String(node.attrs?.when ?? "").trim()) ||
    Boolean(node.content?.some(undated));
  return undated(editorJson) ? UNDATED_EVENT : null;
}

/**
 * The same checks the server makes, before the notes are sent, so a
 * problem is named at once. Null when the notes can be saved.
 */
export function checkNotesBeforeSave(doc: LessonNoteDoc): string | null {
  if (noteDocDepth(doc) > LESSON_NOTE_MAX_DEPTH) {
    return `These notes nest blocks more than ${LESSON_NOTE_MAX_DEPTH} levels deep. Move some blocks out of their toggles, lists or columns.`;
  }
  if (noteByteSize(doc) > LESSON_NOTE_MAX_BYTES) return TOO_LARGE;
  const parsed = lessonNoteDocSchema.safeParse(doc);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return `These notes cannot be saved yet: ${issue?.message ?? "something in them is not allowed"}${issue?.path.length ? ` (at ${issue.path.join(" › ")})` : ""}.`;
  }
  return null;
}

/** The issues the server listed for a note whose quizzes or labs cannot be shown. */
function linkIssues(details: unknown): { path: string; message: string }[] {
  const issues = (details as { error?: { issues?: unknown } } | undefined)
    ?.error?.issues;
  if (!Array.isArray(issues)) return [];
  return issues.filter(
    (issue): issue is { path: string; message: string } =>
      typeof issue?.path === "string" && typeof issue?.message === "string",
  );
}

/**
 * One line per quiz or lab that cannot be shown, such as "Quiz 2: it is
 * now a graded quiz.", numbered by their order in the notes.
 */
function noteLinkLines(
  issues: { path: string; message: string }[],
  doc: LessonNoteDoc | undefined,
): string[] {
  const names = new Map<string, string>();
  if (doc) {
    const count = { quiz: 0, lab: 0 };
    for (const ref of noteLinkRefs(doc)) {
      count[ref.kind] += 1;
      names.set(
        ref.path,
        `${ref.kind === "quiz" ? "Quiz" : "Lab"} ${count[ref.kind]}`,
      );
    }
  }
  return issues.map(
    (issue) =>
      `${names.get(issue.path) ?? "A quiz or lab"}: ${noteLinkProblemReason(issue.message)}.`,
  );
}

/**
 * A failed save, publish or delete, in words for the owner. `doc` is the
 * notes that were sent, so a problem can name which quiz or lab it is.
 */
export function notesErrorMessage(error: unknown, doc?: LessonNoteDoc): string {
  const apiError = getApiError(error);
  switch (apiError.code) {
    case "NOTE_LINK_INVALID": {
      const lines = noteLinkLines(linkIssues(apiError.details), doc);
      return lines.length
        ? `These notes cannot be published yet:\n${lines.join("\n")}`
        : "Some quizzes or labs in these notes cannot be shown to learners.";
    }
    case "NOTES_TOO_LARGE":
      return TOO_LARGE;
    case "NOTES_INVALID":
      return `These notes could not be saved: ${apiError.message}`;
    case "INVALID_MEDIA":
      return "A picture in these notes is missing or cannot be used. Take it out and add it again.";
    case "NOTES_NOT_FOUND":
      return "There are no saved notes to publish yet. Save them first.";
    default:
      return apiError.message;
  }
}
