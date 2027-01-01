import { z } from "zod";
import { lessonDiscussionSortSchema } from "./lesson-discussions.ts";
import { learningThreadSchema } from "./threads.ts";

/** Posts about one coding question (a lab). */
export const listQuestionThreadsQuerySchema = z.object({
  sort: lessonDiscussionSortSchema.default("newest"),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type ListQuestionThreadsQuery = z.infer<
  typeof listQuestionThreadsQuerySchema
>;

/**
 * What the viewer may read. `covered`: the posts without the code in them.
 * `closed`: no posts, for `reason`.
 */
export const questionThreadsAccessSchema = z.object({
  state: z.enum(["open", "covered", "closed"]),
  reason: z.enum(["hidden_pattern", "quick_check", "locked"]).nullable(),
});
export type QuestionThreadsAccess = z.infer<typeof questionThreadsAccessSchema>;

export const questionThreadsListResponseSchema = z.object({
  access: questionThreadsAccessSchema,
  threads: z.array(learningThreadSchema),
  nextCursor: z.string().nullable(),
  total: z.number().int().nonnegative(),
});
export type QuestionThreadsListResponse = z.infer<
  typeof questionThreadsListResponseSchema
>;

/** The course and the lesson come from the question, not from the caller. */
export const createQuestionThreadRequestSchema = z.object({
  kind: z.enum(["comment", "question", "qna"]).default("question"),
  title: z.string().max(255).optional(),
  content: z.string().min(1).max(20000),
  visibility: z.enum(["public", "unlisted"]).default("public"),
  attachmentIds: z.array(z.uuid()).max(50).optional(),
});
export type CreateQuestionThreadRequest = z.infer<
  typeof createQuestionThreadRequestSchema
>;
