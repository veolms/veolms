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
 * showed them. Deleting a lab removes its placements, so nothing on the
 * server remembers them; they are put back as they were.
 */
export const restoreCodingExerciseRequestSchema = z.strictObject({
  links: z
    .array(
      z.strictObject({
        lessonId: z.uuid().nullable(),
        exerciseVersionId: z.uuid().nullable(),
        required: z.boolean(),
        noteOnly: z.boolean(),
        solutionPolicy: codingSolutionPolicySchema,
        solutionAfterFailedSubmits: z.number().int().min(1).max(50),
      }),
    )
    .default([]),
});
export type RestoreCodingExerciseRequest = z.infer<
  typeof restoreCodingExerciseRequestSchema
>;
