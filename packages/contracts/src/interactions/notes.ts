import { z } from "zod";
import { discussionReactionTypeSchema } from "./engagements.ts";
import {
  importNotionImageRequestSchema,
  lessonNoteDocSchema,
  noteSvgSchema,
} from "../course/lesson-notes.ts";
import {
  discussionVisibilitySchema,
  learningThreadAttachmentSummarySchema,
  writtenContentSchema,
} from "./threads.ts";

/**
 * The longest `content` and `plainText` a note is written with. A note
 * written in the notes editor keeps its Markdown digest and its words cut to
 * this.
 */
export const LEARNING_NOTE_CONTENT_MAX_LENGTH = 50_000;

/**
 * The largest a note's document may be, as UTF-8 JSON. Error
 * `NOTES_TOO_LARGE`. It fits under the API's default 1 MiB request body.
 */
export const LEARNING_NOTE_DOC_MAX_BYTES = 500_000;

/** The most attachments one note may link. */
export const LEARNING_NOTE_MAX_ATTACHMENTS = 20;

export const learningNoteSchema = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  authorName: z.string().nullable().optional(),
  authorUsername: z.string().nullable().optional(),
  authorAvatarUrl: z.string().nullable().optional(),
  courseId: z.uuid(),
  lessonId: z.uuid(),
  timestampSeconds: z.number().int().nonnegative().nullable().optional(),
  // No length cap on what is sent back, as for a thread.
  title: z.string().nullable().optional(),
  content: z.string().min(1),
  plainText: z.string(),
  /**
   * The note's document when it was written in the notes editor (`content`
   * is then its Markdown digest), or null for a note written in Markdown.
   * Defaults to null so an answer cached before notes had documents parses.
   */
  doc: lessonNoteDocSchema.nullable().default(null),
  visibility: discussionVisibilitySchema.default("private"),
  tags: z.array(z.string().min(1).max(50)).default([]),
  likesCount: z.number().int().nonnegative().default(0).optional(),
  repliesCount: z.number().int().nonnegative().default(0).optional(),
  isLiked: z.boolean().optional(),
  userReaction: discussionReactionTypeSchema.nullable().optional(),
  topReactions: z.array(discussionReactionTypeSchema).optional(),
  isBookmarked: z.boolean().optional(),
  isOwn: z.boolean().optional(),
  attachments: z
    .array(learningThreadAttachmentSummarySchema)
    .optional()
    .default([]),
  createdAt: z.string(),
  updatedAt: z.string(),
  /**
   * Only in the answer to a change: the note was changed elsewhere meanwhile,
   * and the older of the two versions is kept as this private note.
   */
  otherVersionId: z.uuid().optional(),
});
export type LearningNote = z.infer<typeof learningNoteSchema>;

/** A note's tags as written: a handful of words. */
export const LEARNING_NOTE_MAX_TAGS = 20;
const noteTagsInputSchema = z
  .array(z.string().min(1).max(50))
  .max(LEARNING_NOTE_MAX_TAGS);

/** A new note's body: exactly one of Markdown `content` and a `doc`. */
export function hasOneNoteBody(body: {
  content?: unknown;
  doc?: unknown;
}): boolean {
  return (body.content === undefined) !== (body.doc === undefined);
}

/** A note's change: at most one of Markdown `content` and a `doc`. */
export function hasAtMostOneNoteBody(body: {
  content?: unknown;
  doc?: unknown;
}): boolean {
  return body.content === undefined || body.doc === undefined;
}

/**
 * The fields of a new note, without the rule that exactly one of `content`
 * and `doc` is sent (a refined schema cannot be extended; the API's route
 * extends these and adds the rule again).
 */
export const createLearningNoteFieldsSchema = z.object({
  /**
   * The new entry's own id, chosen by the app, so that sending it again (no
   * answer came, or it waited on the device for a connection) gives back
   * the first one instead of a second.
   */
  id: z.uuid().optional(),
  courseId: z.uuid(),
  lessonId: z.uuid(),
  title: z.string().max(255).optional(),
  content: writtenContentSchema(LEARNING_NOTE_CONTENT_MAX_LENGTH).optional(),
  /**
   * A note written in the notes editor.
   *
   * Never use this field's schema in a route body: a route body takes `doc`
   * as `z.unknown()`, so the nesting depth is checked before this strict
   * schema walks the tree (as `notes.routes.ts` does).
   */
  doc: lessonNoteDocSchema.optional(),
  timestampSeconds: z.number().int().nonnegative().nullable().optional(),
  visibility: discussionVisibilitySchema.default("private").optional(),
  tags: noteTagsInputSchema.optional(),
  attachmentIds: z
    .array(z.uuid())
    .max(LEARNING_NOTE_MAX_ATTACHMENTS)
    .optional(),
});

export const createLearningNoteRequestSchema =
  createLearningNoteFieldsSchema.refine(hasOneNoteBody, {
    message: "Send either content or doc",
    path: ["doc"],
  });
export type CreateLearningNoteRequest = z.infer<
  typeof createLearningNoteRequestSchema
>;

/** The fields of a note's change, without the at-most-one-body rule. */
export const updateLearningNoteFieldsSchema = z.object({
  title: z.string().max(255).nullable().optional(),
  content: writtenContentSchema(LEARNING_NOTE_CONTENT_MAX_LENGTH).optional(),
  /**
   * Only for a note written in the notes editor.
   *
   * Never use this field's schema in a route body: a route body takes `doc`
   * as `z.unknown()`, so the nesting depth is checked before this strict
   * schema walks the tree (as `notes.routes.ts` does).
   */
  doc: lessonNoteDocSchema.optional(),
  timestampSeconds: z.number().int().nonnegative().nullable().optional(),
  visibility: discussionVisibilitySchema.optional(),
  tags: noteTagsInputSchema.optional(),
  attachmentIds: z
    .array(z.uuid())
    .max(LEARNING_NOTE_MAX_ATTACHMENTS)
    .optional(),
  /**
   * The note's `content` this change was made to. When the note has other
   * words by now (changed on another device), the newest of the two is the
   * note and the other one is kept as a private note, `otherVersionId`.
   * Without both of these the change replaces what is there.
   */
  basedOn: z.string().optional(),
  /** The id the app chose for that other note, so it is made only once. */
  otherVersionId: z.uuid().optional(),
  /** How long ago it was written, when it waited for a connection. */
  ageMs: z.number().int().nonnegative().optional(),
});

export const updateLearningNoteRequestSchema =
  updateLearningNoteFieldsSchema.refine(hasAtMostOneNoteBody, {
    message: "Send content or doc, not both",
    path: ["doc"],
  });
export type UpdateLearningNoteRequest = z.infer<
  typeof updateLearningNoteRequestSchema
>;

/**
 * A picture of a Notion paste into a learner's note, from one of the three
 * Notion sources the owner's import accepts, for a lesson of a course the
 * learner may write notes in.
 */
export const importLearnerNoteImageRequestSchema =
  importNotionImageRequestSchema.extend({
    courseId: z.uuid(),
    lessonId: z.uuid(),
  });
export type ImportLearnerNoteImageRequest = z.infer<
  typeof importLearnerNoteImageRequestSchema
>;

/**
 * SVG as text, for the note's document to hold; any other picture stored
 * as the learner's upload, named in the document by `mediaId` (the
 * attachment's id). The owner's answer (`ImportNotionImageResponse`) with
 * the attachment added.
 */
export const importLearnerNoteImageResponseSchema = z.discriminatedUnion(
  "kind",
  [
    z.object({ kind: z.literal("svg"), svg: noteSvgSchema }),
    z.object({
      kind: z.literal("media"),
      mediaId: z.uuid(),
      attachment: learningThreadAttachmentSummarySchema,
    }),
  ],
);
export type ImportLearnerNoteImageResponse = z.infer<
  typeof importLearnerNoteImageResponseSchema
>;

export const listLearningNotesQuerySchema = z.object({
  courseId: z.uuid().optional(),
  lessonId: z.uuid().optional(),
  visibility: discussionVisibilitySchema.optional(),
  mine: z.stringbool().optional(),
  query: z.string().max(200).optional(),
  tag: z.string().max(50).optional(),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListLearningNotesQuery = z.infer<
  typeof listLearningNotesQuerySchema
>;

export const learningNotesListResponseSchema = z.object({
  notes: z.array(learningNoteSchema),
  nextCursor: z.string().nullable(),
  totalCount: z.number().int().nonnegative().optional(),
});
export type LearningNotesListResponse = z.infer<
  typeof learningNotesListResponseSchema
>;

export const lessonNotesOverviewItemSchema = z.object({
  lessonId: z.uuid(),
  lessonTitle: z.string(),
  lessonPosition: z.number().int(),
  notesCount: z.number().int().nonnegative(),
  notes: z.array(learningNoteSchema),
});
export type LessonNotesOverviewItem = z.infer<
  typeof lessonNotesOverviewItemSchema
>;

export const sectionNotesOverviewItemSchema = z.object({
  sectionId: z.uuid(),
  sectionTitle: z.string(),
  sectionPosition: z.number().int(),
  notesCount: z.number().int().nonnegative(),
  lessons: z.array(lessonNotesOverviewItemSchema),
});
export type SectionNotesOverviewItem = z.infer<
  typeof sectionNotesOverviewItemSchema
>;

export const courseNotesOverviewResponseSchema = z.object({
  courseId: z.uuid(),
  courseTitle: z.string(),
  totalNotesCount: z.number().int().nonnegative(),
  sections: z.array(sectionNotesOverviewItemSchema),
});
export type CourseNotesOverviewResponse = z.infer<
  typeof courseNotesOverviewResponseSchema
>;
