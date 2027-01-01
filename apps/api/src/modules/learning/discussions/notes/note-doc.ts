import {
  LEARNING_NOTE_CONTENT_MAX_LENGTH,
  LEARNING_NOTE_DOC_MAX_BYTES,
  type LessonNoteDoc,
  VISIBLE_CHARACTER,
} from "@veolms/contracts";
import {
  checkNoteDoc,
  cutText,
  LESSON_NOTE_MAX_DEPTH,
  noteHasIdeaBlocks,
  noteHasLinkBlocks,
  noteMarkdownDigest,
  noteMediaIds,
  notePlainText,
} from "@veolms/lesson-notes";
import { httpError } from "../../../../lib/errors.ts";
import { cleanNoteDocSvgs } from "../../../../lib/note-svg-clean.ts";

/**
 * A learner's note document from the client, checked in the order a hostile
 * one cannot exploit (`checkNoteDoc`: depth, present, size, schema), with
 * the error each refusal answers.
 */
export function parseLearnerNoteDoc(input: unknown): LessonNoteDoc {
  const check = checkNoteDoc(input, LEARNING_NOTE_DOC_MAX_BYTES);
  if (check.ok) {
    if (noteHasLinkBlocks(check.doc)) {
      throw httpError(
        400,
        "NOTES_INVALID",
        "Personal notes can't hold quizzes or labs.",
      );
    }
    if (noteHasIdeaBlocks(check.doc)) {
      throw httpError(
        400,
        "NOTES_INVALID",
        "Personal notes can't hold ideas or timelines.",
      );
    }
    // SVG pictures lose script, handlers and outside links before saving.
    const doc = cleanNoteDocSvgs(check.doc);
    if (doc) return doc;
    throw httpError(
      400,
      "NOTES_INVALID",
      "A picture in this note is not an SVG that can be read.",
    );
  }
  switch (check.problem) {
    case "too-deep":
      throw httpError(
        400,
        "NOTES_INVALID",
        `A note can nest blocks up to ${LESSON_NOTE_MAX_DEPTH} levels deep.`,
      );
    case "too-large":
      throw httpError(
        413,
        "NOTES_TOO_LARGE",
        "A note can be up to 500 KB. Use fewer or smaller pictures, or split it into two notes.",
      );
    case "missing":
    case "invalid":
      throw httpError(
        400,
        "NOTES_INVALID",
        "This note cannot be saved as it is.",
        check.issues.length > 0 ? check.issues : undefined,
      );
  }
}

/** A note with nothing in it. */
export function noteEmptyError() {
  return httpError(400, "NOTE_EMPTY", "Write something in the note first.");
}

/**
 * What a note's document is stored beside: its Markdown digest as
 * `content` (read by search, feeds and @mentions like any note's), its
 * words as `plainText`, both cut to the longest a note's text may be, and
 * the ids of its raster pictures. A note whose digest is empty is refused.
 */
export function noteDocColumns(doc: LessonNoteDoc): {
  content: string;
  plainText: string;
  pictureIds: string[];
} {
  const content = noteMarkdownDigest(doc, LEARNING_NOTE_CONTENT_MAX_LENGTH);
  if (!VISIBLE_CHARACTER.test(content)) throw noteEmptyError();
  return {
    content,
    plainText: cutText(notePlainText(doc), LEARNING_NOTE_CONTENT_MAX_LENGTH),
    pictureIds: noteMediaIds(doc),
  };
}
