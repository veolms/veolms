import { z } from "zod";
import { discussionReactionTypeSchema } from "./engagements.ts";

/** One character a reader sees: not a space, nor an invisible one. */
export const VISIBLE_CHARACTER = /[^\s\p{Cf}]/u;

/**
 * What someone writes in a comment, reply or note: at least one visible
 * character. For requests only: blank ones saved before still have to load.
 */
export const writtenContentSchema = (maxLength: number) =>
  z.string().max(maxLength).regex(VISIBLE_CHARACTER, "Write something first.");

export const discussionEntryKindSchema = z.enum([
  "comment",
  "question",
  "note",
  "qna",
]);
export type DiscussionEntryKind = z.infer<typeof discussionEntryKindSchema>;

export const discussionVisibilitySchema = z.enum([
  "public",
  "unlisted",
  "private",
]);
export type DiscussionVisibility = z.infer<typeof discussionVisibilitySchema>;

export const interactionStatusSchema = z.enum(["active", "hidden", "deleted"]);
export type InteractionStatus = z.infer<typeof interactionStatusSchema>;

export const threadSortSchema = z.enum([
  "latest",
  "oldest",
  "recent",
  "activity",
  "replies",
  "popular",
  "highest_engagement",
  "me",
]);
export type ThreadSort = z.infer<typeof threadSortSchema>;

export const discussionTabSchema = z.enum([
  "all",
  "q-and-a",
  "comments",
  "notes",
  "mentions",
  "following",
  "saved",
]);
export type DiscussionTab = z.infer<typeof discussionTabSchema>;

export const questionFilterStatusSchema = z.enum([
  "all",
  "answered",
  "mentioned",
  "solved",
  "open",
  /** Someone on the team (any role but student) replied, or it is solved. */
  "team_answered",
  /** No reply from the team, and not solved. */
  "unanswered",
]);
export type QuestionFilterStatus = z.infer<typeof questionFilterStatusSchema>;

/** Where one question stands (a card's badge); the filter has more choices. */
export const questionStateSchema = z.enum([
  "answered",
  "mentioned",
  "solved",
  "open",
]);
export type QuestionState = z.infer<typeof questionStateSchema>;

export const learningAuthorSchema = z.object({
  id: z.uuid(),
  displayName: z.string().min(1).max(120),
  username: z.string().min(1).max(80),
  avatarUrl: z.string().nullable().optional(),
  role: z.enum(["Student", "Instructor", "Admin"]).default("Student"),
  /** A team member's own title ("Lead Engineer"), shown as their badge. */
  title: z.string().nullable().optional(),
});
export type LearningAuthor = z.infer<typeof learningAuthorSchema>;

/**
 * The author shown on a thread or reply. It carries no user id: a caller only
 * needs to know whether a post is its own, which `isOwn` answers. The
 * username is null when the account behind the post is no longer active.
 */
export const discussionAuthorSchema = z.object({
  displayName: z.string().min(1).max(120),
  username: z.string().min(1).max(80).nullable(),
  avatarUrl: z.string().nullable().optional(),
  role: z.enum(["Student", "Instructor", "Admin"]).default("Student"),
  /** A team member's own title ("Lead Engineer"), shown as their badge. */
  title: z.string().nullable().optional(),
});
export type DiscussionAuthor = z.infer<typeof discussionAuthorSchema>;

/** The author of a workspace feed item, which shows no role badge. */
export const workspaceDiscussionAuthorSchema = discussionAuthorSchema.omit({
  role: true,
  title: true,
});
export type WorkspaceDiscussionAuthor = z.infer<
  typeof workspaceDiscussionAuthorSchema
>;

export const learningThreadAttachmentSummarySchema = z.object({
  id: z.uuid(),
  kind: z.enum(["image", "screenshot", "code", "document"]),
  fileName: z.string().min(1),
  fileUrl: z.string().min(1),
  mimeType: z.string().min(1),
  fileSize: z.number().int().nonnegative(),
  width: z.number().int().positive().nullable().optional(),
  height: z.number().int().positive().nullable().optional(),
});
export type LearningThreadAttachmentSummary = z.infer<
  typeof learningThreadAttachmentSummarySchema
>;

export const discussionAttachmentSummarySchema = z.object({
  count: z.number().int().nonnegative(),
  hasImages: z.boolean(),
  hasVideos: z.boolean(),
  hasFiles: z.boolean(),
});
export type DiscussionAttachmentSummary = z.infer<
  typeof discussionAttachmentSummarySchema
>;

/**
 * The creator's heart on a comment or question: who gave it, shown as their
 * avatar with a small heart, like a creator's heart on a video comment.
 */
export const creatorHeartSchema = z.object({
  displayName: z.string(),
  avatarUrl: z.string().nullable(),
});
export type CreatorHeart = z.infer<typeof creatorHeartSchema>;

/**
 * Marks staff put on a thread. `pinnedAt` is set while it is pinned to the
 * top of its lesson's discussion.
 */
const threadMarksShape = {
  pinnedAt: z.string().nullable().optional(),
  creatorHeart: creatorHeartSchema.nullable().optional(),
};

export const learningThreadSchema = z.object({
  id: z.uuid(),
  courseId: z.uuid(),
  lessonId: z.uuid().nullable().optional(),
  /** Set only on a post about a coding question. */
  codingAssignmentId: z.uuid().optional(),
  author: discussionAuthorSchema,
  kind: discussionEntryKindSchema,
  // No length cap on what is sent back: a stored entry may be longer than
  // a request may carry (it once failed a whole list).
  title: z.string().nullable().optional(),
  content: z.string().min(1),
  plainText: z.string(),
  timestampSeconds: z.number().int().nonnegative().nullable().optional(),
  visibility: discussionVisibilitySchema,
  isLocked: z.boolean().default(false),
  acceptedAnswerId: z.uuid().nullable().optional(),
  likesCount: z.number().int().nonnegative().default(0),
  repliesCount: z.number().int().nonnegative().default(0),
  attachments: z.array(learningThreadAttachmentSummarySchema).optional(),
  isLiked: z.boolean().optional(),
  userReaction: discussionReactionTypeSchema.nullable().optional(),
  topReactions: z.array(discussionReactionTypeSchema).optional(),
  isBookmarked: z.boolean().optional(),
  isFollowing: z.boolean().optional(),
  isOwn: z.boolean().optional(),
  /** Pieces of code (and pictures) left out until the question is solved. */
  coveredParts: z.number().int().positive().optional(),
  ...threadMarksShape,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type LearningThread = z.infer<typeof learningThreadSchema>;

/** What an edit returns: the fields an edit can change, and nothing else. */
export const learningThreadEditResponseSchema = z.object({
  id: z.uuid(),
  title: z.string().nullable(),
  content: z.string().min(1),
  plainText: z.string(),
  timestampSeconds: z.number().int().nonnegative().nullable(),
  visibility: discussionVisibilitySchema,
  attachments: z.array(learningThreadAttachmentSummarySchema),
  updatedAt: z.string(),
});
export type LearningThreadEditResponse = z.infer<
  typeof learningThreadEditResponseSchema
>;

export const createLearningThreadRequestSchema = z
  .object({
    /**
     * The new entry's own id, chosen by the app, so that sending it again (no
     * answer came, or it waited on the device for a connection) gives back
     * the first one instead of a second.
     */
    id: z.uuid().optional(),
    courseId: z.uuid(),
    lessonId: z.uuid().optional(),
    /** The lab this post is about; it must be in the same lesson. */
    assignmentId: z.uuid().optional(),
    kind: discussionEntryKindSchema.default("comment"),
    title: z.string().max(255).optional(),
    content: writtenContentSchema(20000),
    timestampSeconds: z.number().int().nonnegative().nullable().optional(),
    visibility: discussionVisibilitySchema.default("public"),
    // Bounded: each id is looked up and attached.
    attachmentIds: z.array(z.uuid()).max(50).optional(),
  })
  .refine(
    (data) => {
      const normalized = data.kind === "qna" ? "question" : data.kind;
      if (normalized === "comment" || normalized === "question") {
        return data.visibility === "public" || data.visibility === "unlisted";
      }
      return true;
    },
    {
      message:
        "Comments and Q&A can only be 'public' or 'unlisted'. Notes can be 'public', 'unlisted', or 'private'.",
    },
  );
export type CreateLearningThreadRequest = z.infer<
  typeof createLearningThreadRequestSchema
>;

export const updateLearningThreadRequestSchema = z.object({
  title: z.string().max(255).nullable().optional(),
  content: writtenContentSchema(20000).optional(),
  timestampSeconds: z.number().int().nonnegative().nullable().optional(),
  visibility: discussionVisibilitySchema.optional(),
  /** Uploads to add; the files the thread already has stay. */
  attachmentIds: z.array(z.uuid()).max(50).optional(),
});
export type UpdateLearningThreadRequest = z.infer<
  typeof updateLearningThreadRequestSchema
>;

export const listLearningThreadsQuerySchema = z.object({
  kind: z.enum(["all", "comment", "question", "note", "qna"]).default("all"),
  tab: discussionTabSchema.optional(),
  courseId: z.uuid().optional(),
  /**
   * Several courses at once (the Discussions page's course filter), as
   * comma-separated ids: only their discussions. Used in place of
   * `courseId`; the workspace feed reads it.
   */
  courseIds: z
    .preprocess(
      (value) =>
        typeof value === "string"
          ? value
              .split(",")
              .map((id) => id.trim())
              .filter(Boolean)
          : value,
      z.array(z.uuid()).min(1).max(50),
    )
    .optional(),
  lessonId: z.uuid().optional(),
  /** Only posts about this lab. */
  assignmentId: z.uuid().optional(),
  search: z.string().trim().max(200).optional(),
  status: questionFilterStatusSchema.default("all"),
  visibility: discussionVisibilitySchema.optional(),
  sort: threadSortSchema.default("latest"),
  mine: z.stringbool().optional(),
  cursor: z.string().max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  /**
   * A numbered page (1 is the first), in place of `cursor`: the workspace
   * feed then skips `(page - 1) * limit` items and also sends `total`.
   */
  page: z.coerce.number().int().min(1).max(100_000).optional(),
});
export type ListLearningThreadsQuery = z.infer<
  typeof listLearningThreadsQuerySchema
>;

export const learningThreadsListResponseSchema = z.object({
  threads: z.array(learningThreadSchema),
  nextCursor: z.string().nullable(),
});
export type LearningThreadsListResponse = z.infer<
  typeof learningThreadsListResponseSchema
>;

export const userDiscussionActivitySchema = z.object({
  questionsAsked: z.number().int().nonnegative(),
  repliesCount: z.number().int().nonnegative(),
  answersAccepted: z.number().int().nonnegative(),
  helpfulVotes: z.number().int().nonnegative(),
});
export type UserDiscussionActivity = z.infer<
  typeof userDiscussionActivitySchema
>;

export const userMentionNotificationSchema = z.object({
  id: z.uuid(),
  sourceType: z.enum(["thread", "reply"]),
  sourceId: z.uuid(),
  threadId: z.uuid(),
  threadTitle: z.string().nullable().optional(),
  courseId: z.uuid(),
  courseTitle: z.string().nullable().optional(),
  lessonId: z.uuid().nullable().optional(),
  lessonTitle: z.string().nullable().optional(),
  author: learningAuthorSchema,
  snippet: z.string(),
  createdAt: z.string(),
});
export type UserMentionNotification = z.infer<
  typeof userMentionNotificationSchema
>;

export const userMentionsListResponseSchema = z.object({
  mentions: z.array(userMentionNotificationSchema),
  totalCount: z.number().int().nonnegative().optional(),
});
export type UserMentionsListResponse = z.infer<
  typeof userMentionsListResponseSchema
>;

export const discussionsWorkspaceCourseOptionSchema = z.object({
  id: z.uuid(),
  title: z.string().min(1),
  /** The course's thumbnail, for the small picture beside a discussion:
   * its stored address, and its media id for the CDN's sized copies. */
  thumbnailUrl: z.string().nullable().optional(),
  thumbnailMediaId: z.string().nullable().optional(),
});
export type DiscussionsWorkspaceCourseOption = z.infer<
  typeof discussionsWorkspaceCourseOptionSchema
>;

export const workspaceDiscussionItemSchema = z.object({
  id: z.uuid(),
  itemType: z.enum(["thread", "note", "reply"]),
  kind: discussionEntryKindSchema,
  title: z.string().nullable().optional(),
  parentThreadId: z.uuid().nullable().optional(),
  parentThreadTitle: z.string().nullable().optional(),
  content: z.string(),
  plainText: z.string(),
  courseId: z.uuid(),
  courseTitle: z.string().nullable().optional(),
  lessonId: z.uuid().nullable().optional(),
  lessonTitle: z.string().nullable().optional(),
  /** The lesson's number in its course, 1 to the last, across sections. */
  lessonNumber: z.number().int().positive().nullable().optional(),
  /** Set only on a row about a coding question: it opens that problem. */
  codingAssignmentId: z.uuid().optional(),
  /** The course's name in addresses; missing when its lesson is not open. */
  courseSlug: z.string().optional(),
  timestampSeconds: z.number().int().nonnegative().nullable().optional(),
  author: workspaceDiscussionAuthorSchema,
  status: questionStateSchema.optional(),
  visibility: discussionVisibilitySchema.optional(),
  isLocked: z.boolean().optional(),
  repliesCount: z.number().int().nonnegative().default(0),
  likesCount: z.number().int().nonnegative().default(0),
  isBookmarked: z.boolean().optional(),
  isFollowing: z.boolean().optional(),
  isOwn: z.boolean().optional(),
  /** Whether the viewer has liked this thread, reply or note. */
  isLiked: z.boolean().optional(),
  userReaction: discussionReactionTypeSchema.nullable().optional(),
  topReactions: z.array(discussionReactionTypeSchema).optional(),
  mentionedAt: z.string().optional(),
  /** Threads only. */
  ...threadMarksShape,
  attachmentSummary: discussionAttachmentSummarySchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  // Present for bookmark workspace items; omitted by existing tabs.
  bookmarkedAt: z.string().optional(),
  /**
   * With a search, on a thread it found by a reply: the first such reply,
   * shown on the row so the match is visible without opening the thread.
   */
  searchMatchedReply: z
    .object({
      id: z.uuid(),
      authorName: z.string(),
      authorUsername: z.string().nullable(),
      plainText: z.string(),
    })
    .optional(),
});
export type WorkspaceDiscussionItem = z.infer<
  typeof workspaceDiscussionItemSchema
>;

export const discussionsWorkspaceResponseSchema = z.object({
  items: z.array(workspaceDiscussionItemSchema),
  /** The course filter options. Sent with the first page only. */
  courses: z.array(discussionsWorkspaceCourseOptionSchema),
  nextCursor: z.string().nullable(),
  /** How many items the whole list holds. Sent when `page` was asked for. */
  total: z.number().int().nonnegative().optional(),
});
export type DiscussionsWorkspaceResponse = z.infer<
  typeof discussionsWorkspaceResponseSchema
>;
