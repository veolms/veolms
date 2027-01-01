import { z } from "zod";

/** POST /students/:username/deactivate */
export const studentDeactivateRequestSchema = z.strictObject({
  reason: z
    .string()
    .trim()
    .max(500, "Keep the reason under 500 characters.")
    .optional(),
});
export type StudentDeactivateRequest = z.infer<
  typeof studentDeactivateRequestSchema
>;

/** What deleting a student for good would erase (GET .../deletion). */
export const studentDeletionPreviewSchema = z.strictObject({
  studentId: z.uuid(),
  username: z.string(),
  courses: z.number().int().nonnegative(),
  certificates: z.number().int().nonnegative(),
  /** Questions, comments and replies in lessons. */
  posts: z.number().int().nonnegative(),
  notes: z.number().int().nonnegative(),
  /** Chat messages. */
  messages: z.number().int().nonnegative(),
  tickets: z.number().int().nonnegative(),
  files: z.number().int().nonnegative(),
  /** Kept, without the student's name. */
  orders: z.number().int().nonnegative(),
});
export type StudentDeletionPreview = z.infer<
  typeof studentDeletionPreviewSchema
>;

/**
 * DELETE for good (POST /students/:username/delete). The id is the one the
 * person was shown, so a new account that took the username meanwhile is
 * never the one deleted.
 */
export const studentDeleteRequestSchema = z.strictObject({
  studentId: z.uuid(),
  /** Typed by the person who deletes. */
  confirmUsername: z.string().trim().min(1).max(101),
});
export type StudentDeleteRequest = z.infer<typeof studentDeleteRequestSchema>;
