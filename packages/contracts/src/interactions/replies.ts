import { z } from "zod";
import { discussionReactionTypeSchema } from "./engagements.ts";
import {
  creatorHeartSchema,
  discussionAuthorSchema,
  learningThreadAttachmentSummarySchema,
  writtenContentSchema,
} from "./threads.ts";

export const learningReplySchema = z.object({
  id: z.uuid(),
  threadId: z.uuid(),
  author: discussionAuthorSchema,
  content: z.string().min(1),
  plainText: z.string(),
  isAccepted: z.boolean().default(false),
  likesCount: z.number().int().nonnegative().default(0),
  attachments: z.array(learningThreadAttachmentSummarySchema).optional(),
  isLiked: z.boolean().optional(),
  userReaction: discussionReactionTypeSchema.nullable().optional(),
  topReactions: z.array(discussionReactionTypeSchema).optional(),
  isOwn: z.boolean().optional(),
  /** Pieces of code (and pictures) left out until the question is solved. */
  coveredParts: z.number().int().positive().optional(),
  /** The creator's heart, when staff gave one; as on a comment. */
  creatorHeart: creatorHeartSchema.nullable().optional(),
  createdAt: z.string(),
});
export type LearningReply = z.infer<typeof learningReplySchema>;

/** What an edit returns: the fields an edit can change, and nothing else. */
export const learningReplyEditResponseSchema = z.object({
  id: z.uuid(),
  content: z.string().min(1),
  plainText: z.string(),
  attachments: z.array(learningThreadAttachmentSummarySchema),
  updatedAt: z.string(),
});
export type LearningReplyEditResponse = z.infer<
  typeof learningReplyEditResponseSchema
>;

export const createLearningReplyRequestSchema = z.object({
  /**
   * The new entry's own id, chosen by the app, so that sending it again (no
   * answer came, or it waited on the device for a connection) gives back
   * the first one instead of a second.
   */
  id: z.uuid().optional(),
  content: writtenContentSchema(20000),
  parentReplyId: z.uuid().nullable().optional(),
  replyToReplyId: z.uuid().nullable().optional(),
  timestampSeconds: z.number().int().nonnegative().nullable().optional(),
  attachmentIds: z.array(z.uuid()).max(50).optional(),
});
export type CreateLearningReplyRequest = z.infer<
  typeof createLearningReplyRequestSchema
>;

export const updateLearningReplyRequestSchema = z.object({
  content: writtenContentSchema(20000).optional(),
  timestampSeconds: z.number().int().nonnegative().nullable().optional(),
  /** Uploads to add; the files the reply already has stay. */
  attachmentIds: z.array(z.uuid()).max(50).optional(),
});
export type UpdateLearningReplyRequest = z.infer<
  typeof updateLearningReplyRequestSchema
>;

export const listLearningRepliesQuerySchema = z.object({
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListLearningRepliesQuery = z.infer<
  typeof listLearningRepliesQuerySchema
>;

export const learningRepliesListResponseSchema = z.object({
  replies: z.array(learningReplySchema),
  nextCursor: z.string().nullable(),
  totalCount: z.number().int().nonnegative().optional(),
});
export type LearningRepliesListResponse = z.infer<
  typeof learningRepliesListResponseSchema
>;

export const acceptReplyRequestSchema = z.object({
  accepted: z.boolean().default(true),
});
export type AcceptReplyRequest = z.infer<typeof acceptReplyRequestSchema>;

export const acceptReplyResponseSchema = z.object({
  acceptedAnswerId: z.uuid().nullable(),
});
export type AcceptReplyResponse = z.infer<typeof acceptReplyResponseSchema>;
