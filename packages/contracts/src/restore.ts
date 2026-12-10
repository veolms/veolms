import { z } from "zod";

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
