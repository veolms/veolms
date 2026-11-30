import { LEARNING_NOTE_DOC_MAX_BYTES } from "@veolms/contracts";
import { noteByteSize } from "@veolms/lesson-notes";
import { getApiError } from "../../lib/api-error";
import type { InteractionCapabilities } from "../discussionFeed";
import {
  createEmptyDiscussionDraft,
  type DiscussionDraft,
} from "../discussion-editor/types";
import { createEmptyNoteDocDraft } from "../note-doc/noteDocDraft";

export const DEFAULT_CAPABILITIES: InteractionCapabilities = {
  allowComments: true,
  allowNotes: true,
  allowQa: true,
};

export const DISCUSSION_COMMENT_CHARACTER_LIMIT = 10_000;
export const COMMENT_LENGTH_NOTICE = `Comments, Q&As, and notes can be up to ${DISCUSSION_COMMENT_CHARACTER_LIMIT.toLocaleString("en-US")} characters.`;
export const NOTE_DOC_SIZE_NOTICE =
  "A note can be up to 500 KB. Use fewer or smaller pictures, or split it into two notes.";
export const initialDraft = createEmptyDiscussionDraft();
export const initialNoteDocDraft = createEmptyNoteDocDraft();
export const countCharacters = (value: string) => Array.from(value).length;

/**
 * Longer than may be posted: a note written in the notes editor by the size
 * of its document, anything else by its characters.
 */
export function isDraftTooLong(draft: DiscussionDraft): boolean {
  return draft.noteDoc
    ? noteByteSize(draft.noteDoc) > LEARNING_NOTE_DOC_MAX_BYTES
    : countCharacters(draft.plainText) > DISCUSSION_COMMENT_CHARACTER_LIMIT;
}

/** What a draft that is too long is told. */
export function draftTooLongNotice(draft: DiscussionDraft): string {
  return draft.noteDoc ? NOTE_DOC_SIZE_NOTICE : COMMENT_LENGTH_NOTICE;
}

/** The server's refusals of a note whose own words say what to change. */
const NOTE_REFUSAL_CODES = new Set([
  "NOTES_TOO_LARGE",
  "NOTES_INVALID",
  "NOTE_EMPTY",
  "NOTE_PICTURE_INVALID",
  "NOTE_TOO_MANY_PICTURES",
]);

/** The server's reason for refusing a note, when it is one the learner can act on. */
export function noteRefusalNotice(error: unknown): string | null {
  const refusal = getApiError(error);
  return NOTE_REFUSAL_CODES.has(refusal.code) ? refusal.message : null;
}
