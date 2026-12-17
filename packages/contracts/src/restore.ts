import { z } from "zod";
import { codingSolutionPolicySchema } from "./coding-practice.ts";
import { assignQuizRequestSchema } from "./quiz.ts";

/** What every restore route answers. */
export const restoreResultSchema = z.object({ success: z.literal(true) });
export type RestoreResult = z.infer<typeof restoreResultSchema>;

/**
 * Why a restore is refused (409). The parent is deleted, the item was
 * changed after it was deleted, or its parent was published after it was
 * deleted.
 */
export const RESTORE_REFUSALS = {
  parentDeleted: "PARENT_DELETED",
  changedSince: "CHANGED_SINCE",
  publishedSince: "PUBLISHED_SINCE",
} as const;

/** Restores a lesson's notes: the `deletedAt` the delete answered. */
export const restoreNotesRequestSchema = z.strictObject({
  deletedAt: z.iso.datetime(),
});
export type RestoreNotesRequest = z.infer<typeof restoreNotesRequestSchema>;

/**
 * Restores a quiz: the lessons it was attached to, as the page that deleted
 * it showed them. Deleting a quiz removes its assignments, so nothing on the
 * server remembers them; they are attached again as new assignments.
 */
export const restoreQuizRequestSchema = z.strictObject({
  assignments: z
    .array(assignQuizRequestSchema.extend({ lessonId: z.uuid() }))
    .default([]),
});
export type RestoreQuizRequest = z.infer<typeof restoreQuizRequestSchema>;

/**
 * Restores a lab: where it was on the lectures, as the page that deleted it
 * showed them. Deleting a lab keeps its placements (hidden with it), so a
 * placement on the same lecture comes back with its id, and the notes that
 * show the lab by that id still do. `id` is the placement's id as the page
 * saw it: used for a placement the server no longer has.
 */
export const restoreCodingExerciseRequestSchema = z.strictObject({
  links: z
    .array(
      z.strictObject({
        id: z.uuid().optional(),
        lessonId: z.uuid().nullable(),
        exerciseVersionId: z.uuid().nullable(),
        required: z.boolean(),
        noteOnly: z.boolean(),
        solutionPolicy: codingSolutionPolicySchema,
        solutionAfterFailedSubmits: z.number().int().min(1).max(50),
      }),
    )
    // Left out: the placements the server kept stay as they are. Sent empty:
    // the lab comes back placed nowhere.
    .optional(),
});
export type RestoreCodingExerciseRequest = z.infer<
  typeof restoreCodingExerciseRequestSchema
>;

/** The things whose delete question asks what uses them. */
export const thingUsesKindSchema = z.enum([
  "quiz",
  "lab",
  "section",
  "lesson",
  "question",
]);
export type ThingUsesKind = z.infer<typeof thingUsesKindSchema>;

/** Which thing of the course to count the uses of. */
export const thingUsesQuerySchema = z.strictObject({
  kind: thingUsesKindSchema,
  id: z.uuid(),
});
export type ThingUsesQuery = z.infer<typeof thingUsesQuerySchema>;

const useCount = z.number().int().min(0);

/**
 * What uses a thing, for its delete question. Only rows that are not
 * deleted count; a count that does not apply to the kind is 0.
 *
 * - `notes`: lesson notes that show the quiz or lab (their draft or their
 *   published copy); for a lesson, its own notes (0 or 1).
 * - `lessons`: lessons the quiz or lab is attached to.
 * - `lessonsInside`: lessons in the section.
 * - `quizzes`, `labs`, `resources`: those attached to the lesson, or to the
 *   section's lessons.
 * - `learnersAnswered`: learners who sent an attempt at the quiz, or
 *   answered the question.
 * - `learnersWithWork`: learners with work saved on the lab (a draft, their
 *   progress or a submission), which stops it being deleted.
 * - `learnersStarted`: learners with progress on the lesson.
 */
export const thingUsesSchema = z.object({
  notes: useCount,
  lessons: useCount,
  lessonsInside: useCount,
  quizzes: useCount,
  labs: useCount,
  resources: useCount,
  learnersAnswered: useCount,
  learnersWithWork: useCount,
  learnersStarted: useCount,
});
export type ThingUses = z.infer<typeof thingUsesSchema>;
