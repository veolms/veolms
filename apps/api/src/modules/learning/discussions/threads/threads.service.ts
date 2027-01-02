import { cacheTags, createCache } from "@veolms/api-core";
import type { DatabaseExecutor } from "@veolms/database";
import type {
  CreateLearningThreadRequest,
  CreateQuestionThreadRequest,
  DiscussionAttachmentSummary,
  DiscussionReactionType,
  DiscussionsWorkspaceResponse,
  LearningThread,
  LearningThreadEditResponse,
  LearningThreadsListResponse,
  ListLearningThreadsQuery,
  ListQuestionThreadsQuery,
  PublicPopularDiscussionsResponse,
  QuestionThreadsListResponse,
  UpdateLearningThreadRequest,
  WorkspaceDiscussionItem,
} from "@veolms/contracts";
import { httpError } from "../../../../lib/errors.ts";
import { clampText } from "../../../../lib/text.ts";
import { avatarSrcSetFromUrl } from "../../../avatars/index.ts";
import { DiscussionErrors } from "../shared/discussion.errors.ts";
import {
  createDiscussionOutbox,
  syncMentionsAndNotify,
  withWriteTransaction,
} from "../shared/discussion.mentions.ts";
import { createOnce } from "../shared/create-once.ts";
import { createDiscussionRepository } from "../shared/discussion.repository.ts";
import {
  decodeDiscussionCursor,
  encodeDiscussionCursor,
  extractPlainText,
  normalizeThreadSort,
  resolveAcademyId,
  takePage,
  toDate,
  containsPattern,
  findFirstMatchingReplies,
} from "../shared/discussion.utils.ts";
import {
  coverPost,
  presentDiscussionAuthor,
  presentWorkspaceAuthor,
  threadQaStatus,
  toIsoString,
} from "../shared/discussion.presenters.ts";
import {
  listAttachmentsAfterEdit,
  listReadyAttachments,
  presentDiscussionAttachment,
  type DiscussionAttachmentRow,
} from "../shared/discussion-attachments.ts";
import {
  createDiscussionAccess,
  type DiscussionAccess,
  type DiscussionActor,
} from "../shared/discussion.access.ts";
import {
  assertCanReadThread,
  createLessonDiscussionAccess,
  type LessonDiscussionAccess,
} from "../shared/lesson-discussion-access.ts";
import { isCourseOfChallenge } from "../../../coding-practice/challenge/challenge.repository.ts";
import { findLabPlace } from "../../../coding-practice/learner/learner.service.ts";
import type { CodingActor } from "../../../coding-practice/shared/coding.types.ts";
import type {
  PublicPopularThreadRow,
  ThreadsRepository,
  ThreadRowWithAuthor,
} from "./threads.repository.ts";
import {
  BOOKMARKS_WORKSPACE_SORT,
  createBookmarksRepository,
  type BookmarkWorkspaceRow,
  type BookmarksRepository,
} from "../bookmarks/bookmarks.repository.ts";
import type {
  AttachmentsRepository,
  AttachmentSummaryRow,
} from "../attachments/attachments.repository.ts";
import type { S3StorageService } from "@veolms/storage";

const MENTIONS_WORKSPACE_SORT = "mentions";

const QUESTION_SORTS = {
  newest: "latest",
  oldest: "oldest",
  top: "popular",
} as const;

/**
 * The public popular discussions (the home page, the discussions page): the
 * same for every visitor. Activity is not tracked here, so the list follows
 * it within this time, as the guest home page that shows it always has.
 */
const popularDiscussions = createCache<PublicPopularDiscussionsResponse>({
  name: "discussions.public-popular",
  ttlMs: 30_000,
  maxEntries: 100,
  maxBytes: 4 * 1024 * 1024,
});

export type ThreadsListQuery = ListLearningThreadsQuery & {
  currentUserId?: string;
  roles?: readonly string[];
  ids?: readonly string[];
  /** Internal lesson-feed call after lesson-level read authorization. */
  skipCourseAccessCheck?: boolean;
};

function assertVisibilityAllowed(
  kind: string,
  visibility: string | undefined,
): void {
  if (!visibility) return;
  const normalized = kind === "qna" ? "question" : kind;
  if (
    (normalized === "comment" || normalized === "question") &&
    visibility === "private"
  ) {
    throw httpError(
      400,
      "INVALID_VISIBILITY",
      "Comments and Q&A questions can only be 'public' or 'unlisted'.",
    );
  }
}

export interface ThreadsService {
  createThread(
    db: DatabaseExecutor,
    input: {
      id?: string;
      userId: string;
      roles: readonly string[];
      courseId: string;
      lessonId?: string | null;
      assignmentId?: string;
      kind: CreateLearningThreadRequest["kind"];
      title?: string;
      content: string;
      timestampSeconds?: number | null;
      visibility?: CreateLearningThreadRequest["visibility"];
      attachmentIds?: string[];
      /** A post about this coding question; course and lesson are its. */
      codingAssignmentId?: string;
    },
  ): Promise<LearningThread>;

  createQuestionThread(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    assignmentId: string,
    input: CreateQuestionThreadRequest,
  ): Promise<LearningThread>;

  listQuestionThreads(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    assignmentId: string,
    query: ListQuestionThreadsQuery,
  ): Promise<QuestionThreadsListResponse>;

  getThread(
    db: DatabaseExecutor,
    threadId: string,
    actor: DiscussionActor | null,
  ): Promise<LearningThread>;

  listThreads(
    db: DatabaseExecutor,
    query: ThreadsListQuery,
  ): Promise<LearningThreadsListResponse>;

  updateThread(
    db: DatabaseExecutor,
    threadId: string,
    actor: DiscussionActor,
    updates: UpdateLearningThreadRequest,
  ): Promise<LearningThreadEditResponse>;

  deleteThread(
    db: DatabaseExecutor,
    threadId: string,
    actor: DiscussionActor,
  ): Promise<void>;

  getDiscussionsWorkspace(
    db: DatabaseExecutor,
    query: ListLearningThreadsQuery & {
      currentUserId?: string;
      roles?: readonly string[];
    },
  ): Promise<DiscussionsWorkspaceResponse>;

  listPublicPopularDiscussions(
    db: DatabaseExecutor,
    options?: {
      /** At most 40; 20 when left out. */
      limit?: number;
      /** Keep only each author's most popular discussion. */
      onePerAuthor?: boolean;
      /** Read only these discussions (see the repository), in any order. */
      threadIds?: readonly string[];
    },
  ): Promise<PublicPopularDiscussionsResponse>;
}

export function createThreadsService(
  threadsRepo: ThreadsRepository,
  attachmentsRepo: AttachmentsRepository,
  courseAccess: DiscussionAccess = createDiscussionAccess(),
  bookmarksRepo: BookmarksRepository = createBookmarksRepository(),
  lessonAccess: LessonDiscussionAccess = createLessonDiscussionAccess(),
  storage?: S3StorageService,
  // Only the routes that take `assignmentId` pass it; without it, refused.
  requireLabAccess: (
    actor: CodingActor,
    assignmentId: string,
  ) => Promise<void> = () => Promise.reject(DiscussionErrors.threadNotFound()),
): ThreadsService {
  const outbox = createDiscussionOutbox();
  const discussionRepo = createDiscussionRepository();

  // A course with only an uploaded thumbnail has no stored address. It is made
  // here, from the API's media address, as the course lists do: the website's
  // own setting is fixed when it is built and can point nowhere.
  const withCoursePicture = (
    course: DiscussionsWorkspaceResponse["courses"][number],
  ): DiscussionsWorkspaceResponse["courses"][number] => {
    if (course.thumbnailUrl || !course.thumbnailMediaId) return course;
    const url = storage?.getPublicObjectUrl(
      `public/thumbnails/${course.thumbnailMediaId}/160.webp`,
    );
    return url ? { ...course, thumbnailUrl: url } : course;
  };

  const emptyAttachmentSummary = (): DiscussionAttachmentSummary => ({
    count: 0,
    hasImages: false,
    hasVideos: false,
    hasFiles: false,
  });

  const indexAttachmentSummaries = (
    summaries: readonly AttachmentSummaryRow[],
  ): Map<string, DiscussionAttachmentSummary> =>
    new Map(
      summaries.map((summary) => [summary.targetId, summary.attachmentSummary]),
    );

  // What the viewer has done with the threads on a page. Each read is one
  // indexed lookup by (user, thread ids); an anonymous viewer has none.
  async function listLikedThreadIds(
    db: DatabaseExecutor,
    userId: string | null | undefined,
    threadIds: readonly string[],
  ): Promise<{
    likedThreadIds: Set<string>;
    threadReactions: Map<string, DiscussionReactionType>;
  }> {
    if (!userId || threadIds.length === 0) {
      return { likedThreadIds: new Set(), threadReactions: new Map() };
    }
    const rows = await threadsRepo.listThreadLikes(db, userId, threadIds);
    const likedThreadIds = new Set<string>();
    const threadReactions = new Map<string, DiscussionReactionType>();
    for (const row of rows) {
      likedThreadIds.add(row.target_id);
      threadReactions.set(row.target_id, row.reaction_type);
    }
    return { likedThreadIds, threadReactions };
  }

  async function listBookmarkedThreadIds(
    db: DatabaseExecutor,
    userId: string | null | undefined,
    threadIds: readonly string[],
  ): Promise<Set<string>> {
    if (!userId || threadIds.length === 0) return new Set();
    const rows = await threadsRepo.listThreadBookmarks(db, userId, threadIds);
    return new Set(
      rows.flatMap((row) => (row.thread_id ? [row.thread_id] : [])),
    );
  }

  async function listFollowedThreadIds(
    db: DatabaseExecutor,
    userId: string | null | undefined,
    threadIds: readonly string[],
  ): Promise<Set<string>> {
    if (!userId || threadIds.length === 0) return new Set();
    const rows = await threadsRepo.listThreadFollows(db, userId, threadIds);
    return new Set(rows.map((row) => row.thread_id));
  }

  async function listBookmarkedNoteIds(
    db: DatabaseExecutor,
    userId: string | null | undefined,
    noteIds: readonly string[],
  ): Promise<Set<string>> {
    if (!userId || noteIds.length === 0) return new Set();
    const rows = await threadsRepo.listNoteBookmarks(db, userId, noteIds);
    return new Set(rows.flatMap((row) => (row.note_id ? [row.note_id] : [])));
  }

  function mapBookmarkWorkspaceItem(
    row: BookmarkWorkspaceRow,
    attachmentSummary: DiscussionAttachmentSummary,
    followedThreadIds: Set<string>,
    currentUserId: string,
  ): WorkspaceDiscussionItem {
    const isThread = row.itemType === "thread";

    const item: WorkspaceDiscussionItem = {
      id: row.id,
      itemType: row.itemType,
      kind: row.kind,
      title: row.title ?? null,
      content: row.content,
      plainText: row.plainText,
      courseId: row.courseId,
      courseTitle: row.courseTitle ?? null,
      lessonId: row.lessonId ?? null,
      lessonTitle: row.lessonTitle ?? null,
      timestampSeconds: row.timestampSeconds ?? null,
      author: presentWorkspaceAuthor(row),
      visibility: row.visibility,
      repliesCount: isThread ? Number(row.repliesCount || 0) : 0,
      likesCount: Number(row.likesCount || 0),
      isBookmarked: true,
      isOwn: row.userId === currentUserId,
      attachmentSummary,
      createdAt: toIsoString(row.createdAt),
      updatedAt: toIsoString(row.updatedAt),
      bookmarkedAt: toIsoString(row.bookmarkedAt),
    };

    if (isThread) {
      item.status = threadQaStatus(row);
      item.isLocked = Boolean(row.isLocked);
      item.isFollowing = followedThreadIds.has(row.id);
    }

    return item;
  }

  const normalizeNotesWorkspaceSort = (
    sort: ListLearningThreadsQuery["sort"] | undefined,
  ): "latest" | "oldest" | "activity" =>
    sort === "activity" ? "activity" : sort === "oldest" ? "oldest" : "latest";

  function mapThreadRow(
    row: ThreadRowWithAuthor,
    currentUserId?: string | null,
    attachments: DiscussionAttachmentRow[] = [],
    viewer?: {
      likedThreadIds?: Set<string>;
      threadReactions?: Map<string, DiscussionReactionType>;
      topReactions?: Map<string, DiscussionReactionType[]>;
      bookmarkedThreadIds: Set<string>;
      followedThreadIds: Set<string>;
    },
  ): LearningThread {
    const userReaction = viewer?.threadReactions?.get(row.id) ?? null;
    const isLiked =
      viewer?.likedThreadIds?.has(row.id) ?? Boolean(userReaction);
    const topReactions =
      viewer?.topReactions?.get(row.id) ??
      (Number(row.likesCount || 0) > 0 ? ["like"] : []);

    return {
      id: row.id,
      courseId: row.courseId,
      lessonId: row.lessonId ?? null,
      ...(row.codingAssignmentId
        ? { codingAssignmentId: row.codingAssignmentId }
        : {}),
      author: presentDiscussionAuthor(row),
      kind: row.kind,
      title: row.title ?? null,
      content: row.content,
      plainText: row.plainText,
      timestampSeconds: row.timestampSeconds ?? null,
      visibility: row.visibility,
      isLocked: Boolean(row.isLocked),
      acceptedAnswerId: row.acceptedAnswerId ?? null,
      likesCount: Number(row.likesCount || 0),
      repliesCount: Number(row.repliesCount || 0),
      attachments: attachments.map((attachment) =>
        presentDiscussionAttachment(attachment, storage),
      ),
      isLiked,
      userReaction,
      topReactions,
      isBookmarked: viewer?.bookmarkedThreadIds.has(row.id) ?? false,
      isFollowing: viewer?.followedThreadIds.has(row.id) ?? false,
      isOwn: currentUserId ? row.userId === currentUserId : false,
      createdAt: toIsoString(row.createdAt),
      updatedAt: toIsoString(row.updatedAt),
    };
  }

  /** A page of rows with what the viewer has done with each. */
  async function presentThreads(
    db: DatabaseExecutor,
    page: readonly ThreadRowWithAuthor[],
    userId: string | undefined,
  ): Promise<LearningThread[]> {
    const threadIds = page.map((row) => row.id);
    const [
      { likedThreadIds, threadReactions },
      topReactions,
      bookmarkedThreadIds,
      followedThreadIds,
      attachmentsByThreadId,
    ] = await Promise.all([
      listLikedThreadIds(db, userId, threadIds),
      threadsRepo.listTopThreadReactions(db, threadIds),
      listBookmarkedThreadIds(db, userId, threadIds),
      listFollowedThreadIds(db, userId, threadIds),
      listReadyAttachments(db, "thread", threadIds),
    ]);

    return page.map((row) =>
      mapThreadRow(row, userId, attachmentsByThreadId.get(row.id), {
        likedThreadIds,
        threadReactions,
        topReactions,
        bookmarkedThreadIds,
        followedThreadIds,
      }),
    );
  }

  function nextThreadCursor(
    page: readonly ThreadRowWithAuthor[],
    hasMore: boolean,
    sort: string,
  ): string | null {
    const last = page.at(-1);
    if (!hasMore || !last) return null;
    return encodeDiscussionCursor({
      id: last.id,
      createdAt: toDate(last.createdAt),
      sort,
      updatedAt: last.updatedAt ? toDate(last.updatedAt) : undefined,
      repliesCount: Number(last.repliesCount || 0),
      engagement: Number(last.likesCount || 0) + Number(last.repliesCount || 0),
    });
  }

  function threadPageCursor(cursor: string | undefined, sort: string) {
    const pageCursor = decodeDiscussionCursor(cursor);
    if (pageCursor?.sort && pageCursor.sort !== sort) {
      throw httpError(
        400,
        "INVALID_CURSOR",
        "The pagination cursor does not match the current sort.",
      );
    }
    return pageCursor;
  }

  async function createNewThread(
    db: DatabaseExecutor,
    id: string,
    input: Parameters<ThreadsService["createThread"]>[1],
  ): Promise<LearningThread> {
    const academyId = await resolveAcademyId(db);

    // Validate course exists
    const course = await discussionRepo.findCourseId(db, input.courseId);

    if (!course) {
      throw httpError(404, "COURSE_NOT_FOUND", "Course not found");
    }

    // Whoever may practise a question posts there, joined or not.
    if (!input.codingAssignmentId) {
      await courseAccess.assertCanParticipateInCourse(
        db,
        {
          userId: input.userId,
          roles: input.roles,
        },
        input.courseId,
      );
    }

    const threadKind =
      input.kind === "qna" ? "question" : input.kind || "comment";

    // Notes have their own endpoint and their own list. One created here
    // was stored as a thread of kind "note", which no feed shows: the
    // request succeeded and the note was never seen again.
    if (threadKind === "note") {
      throw httpError(
        400,
        "INVALID_THREAD_KIND",
        "Notes are created through the notes endpoint.",
      );
    }

    await courseAccess.assertThreadKindEnabled(db, input.courseId, threadKind);

    // Validate lesson hierarchy
    if (input.lessonId && !input.codingAssignmentId) {
      // A lesson that has been removed is not one to post under: the
      // post would be attached to something nobody can open.
      const lesson = await discussionRepo.findActiveLessonCourseId(
        db,
        input.lessonId,
      );

      if (!lesson || lesson.course_id !== input.courseId) {
        throw httpError(
          400,
          "INVALID_LESSON",
          "Lesson does not belong to this course",
        );
      }
    }

    if (input.assignmentId) {
      const lab = await findLabPlace(db, input.assignmentId);
      if (
        !lab ||
        lab.course_id !== input.courseId ||
        lab.lesson_id !== input.lessonId
      ) {
        throw httpError(
          400,
          "INVALID_LAB",
          "This lab is not part of this lesson.",
        );
      }
      // A challenge's labs have posts of their own, with the code covered.
      if (await isCourseOfChallenge(db, input.courseId))
        throw DiscussionErrors.askAboutQuestionInstead();
    }

    await courseAccess.assertNotSuspended(
      db,
      input.userId,
      input.courseId,
      threadKind,
    );

    const visibility = input.visibility || "public";
    assertVisibilityAllowed(threadKind, visibility);

    const plainText = extractPlainText(input.content);

    return withWriteTransaction(db, async (trx) => {
      await threadsRepo.createThread(trx, {
        id,
        academyId,
        courseId: input.courseId,
        lessonId: input.lessonId || null,
        codingAssignmentId: input.codingAssignmentId,
        assignmentId: input.assignmentId,
        userId: input.userId,
        kind: threadKind,
        title: input.title || null,
        content: input.content,
        plainText,
        timestampSeconds: input.timestampSeconds ?? null,
        visibility,
      });

      // A private post is visible to its author only, so mentioning
      // someone in it must not notify them (notes already work this way).
      // Without the guard a private thread was an invisible, unmoderated
      // way to send email to other users.
      if (visibility !== "private") {
        await syncMentionsAndNotify(trx, outbox, {
          sourceType: "thread",
          sourceId: id,
          actorUserId: input.userId,
          content: input.content,
          courseId: input.courseId,
          threadId: id,
          plainText,
          access: courseAccess,
        });
      }

      // Attach the caller's own ready, still-unattached uploads in one
      // statement. An id that does not qualify is left as it is.
      if (input.attachmentIds && input.attachmentIds.length > 0) {
        await threadsRepo.attachOwnedUploads(trx, {
          attachmentIds: input.attachmentIds,
          ownerId: input.userId,
          threadId: id,
        });
      }

      const created = await threadsRepo.findThreadById(trx, id);
      if (!created) {
        throw httpError(500, "CREATE_FAILED", "Failed to load created thread");
      }

      const attachments = await listReadyAttachments(trx, "thread", [id]);

      return mapThreadRow(created, input.userId, attachments.get(id));
    });
  }

  const service: ThreadsService = {
    async createQuestionThread(db, actor, assignmentId, input) {
      const question = await courseAccess.assertCanPostAboutQuestion(
        db,
        actor,
        assignmentId,
      );
      return service.createThread(db, {
        ...input,
        userId: actor.userId,
        roles: actor.roles,
        courseId: question.courseId,
        lessonId: question.lessonId,
        codingAssignmentId: assignmentId,
      });
    },

    async listQuestionThreads(db, actor, assignmentId, query) {
      const question = await courseAccess.questionDiscussion(
        db,
        actor,
        assignmentId,
      );
      if (question.state === "closed") {
        return {
          access: { state: question.state, reason: question.reason },
          threads: [],
          nextCursor: null,
          total: 0,
        };
      }
      const sort = QUESTION_SORTS[query.sort];
      const options = {
        kind: "all" as const,
        status: "all" as const,
        sort,
        limit: query.limit,
        courseId: question.courseId,
        codingAssignmentId: assignmentId,
        currentUserId: actor.userId,
        academyId: await resolveAcademyId(db),
        pageCursor: threadPageCursor(query.cursor, sort),
      };
      const [rows, total] = await Promise.all([
        threadsRepo.listThreads(db, options),
        threadsRepo.countThreads(db, options),
      ]);
      const { page, hasMore } = takePage(rows, query.limit);
      const threads = await addThreadMarks(
        db,
        await presentThreads(db, page, actor.userId),
      );
      return {
        access: { state: question.state, reason: null },
        threads:
          question.state === "covered" ? threads.map(coverPost) : threads,
        nextCursor: nextThreadCursor(page, hasMore, sort),
        total,
      };
    },

    createThread(db, input) {
      return createOnce({
        id: input.id,
        userId: input.userId,
        find: (id) => threadsRepo.findThreadById(db, id),
        present: async (row) =>
          mapThreadRow(
            row,
            input.userId,
            (await listReadyAttachments(db, "thread", [row.id])).get(row.id),
          ),
        create: (id) => createNewThread(db, id, input),
      });
    },

    async getThread(db, threadId, actor) {
      const row = await threadsRepo.findThreadById(db, threadId);
      if (!row) {
        throw httpError(404, "THREAD_NOT_FOUND", "Discussion thread not found");
      }

      const { canReadPrivateState, view } = await assertCanReadThread(
        db,
        { lessonAccess, courseAccess },
        actor,
        row,
      );

      const viewerUserId = actor && canReadPrivateState ? actor.userId : null;
      const [
        attachments,
        { likedThreadIds, threadReactions },
        topReactions,
        bookmarkedThreadIds,
        followedThreadIds,
      ] = await Promise.all([
        listReadyAttachments(db, "thread", [threadId]),
        listLikedThreadIds(db, viewerUserId, [threadId]),
        threadsRepo.listTopThreadReactions(db, [threadId]),
        listBookmarkedThreadIds(db, viewerUserId, [threadId]),
        listFollowedThreadIds(db, viewerUserId, [threadId]),
      ]);

      const thread = mapThreadRow(
        row,
        actor?.userId,
        attachments.get(threadId),
        {
          likedThreadIds,
          threadReactions,
          topReactions,
          bookmarkedThreadIds,
          followedThreadIds,
        },
      );
      return view === "covered" ? coverPost(thread) : thread;
    },

    async listThreads(db, query) {
      const actor: DiscussionActor = {
        userId: query.currentUserId || "",
        roles: query.roles || [],
      };
      if (query.courseId && !query.skipCourseAccessCheck) {
        const course = await discussionRepo.findCourseId(db, query.courseId);
        if (!course) {
          throw httpError(404, "COURSE_NOT_FOUND", "Course not found");
        }
        await courseAccess.assertCanAccessCourse(db, actor, query.courseId);
      }
      // A lab's posts are for those who can open the lab.
      if (query.assignmentId) {
        await requireLabAccess(
          { id: actor.userId, roles: [...actor.roles] },
          query.assignmentId,
        );
        const lab = await findLabPlace(db, query.assignmentId);
        if (lab && (await isCourseOfChallenge(db, lab.course_id)))
          return { threads: [], nextCursor: null };
      }

      const accessibleCourseIds = query.courseId
        ? undefined
        : await courseAccess.listAccessibleCourseIds(db, actor);

      if (
        accessibleCourseIds &&
        accessibleCourseIds !== "all" &&
        accessibleCourseIds.length === 0
      ) {
        return { threads: [], nextCursor: null };
      }

      const academyId = await resolveAcademyId(db);
      const sort = normalizeThreadSort(query.sort);
      const pageCursor = threadPageCursor(query.cursor, sort);

      const listOptions = {
        ...query,
        academyId,
        pageCursor,
        ...(accessibleCourseIds && accessibleCourseIds !== "all"
          ? { accessibleCourseIds }
          : {}),
      };

      const rows = await threadsRepo.listThreads(db, listOptions);
      const { page, hasMore } = takePage(rows, query.limit);

      return {
        threads: await presentThreads(db, page, query.currentUserId),
        nextCursor: nextThreadCursor(page, hasMore, sort),
      };
    },

    async updateThread(db, threadId, actor, updates) {
      return withWriteTransaction(db, async (trx) => {
        const row = await threadsRepo.findThreadById(trx, threadId);
        if (!row) {
          throw httpError(
            404,
            "THREAD_NOT_FOUND",
            "Discussion thread not found",
          );
        }

        await courseAccess.assertCanParticipateInThread(trx, actor, row);
        await courseAccess.assertCanAccessThread(trx, actor, row);
        courseAccess.assertThreadIsActive(row);

        if (row.userId !== actor.userId) {
          throw httpError(
            403,
            "FORBIDDEN",
            "You are only allowed to edit your own discussion threads",
          );
        }

        if (row.isLocked) {
          throw httpError(
            400,
            "THREAD_LOCKED",
            "Cannot edit locked discussion thread",
          );
        }

        await courseAccess.assertNotSuspended(
          trx,
          actor.userId,
          row.courseId,
          row.kind,
        );

        if (updates.visibility) {
          assertVisibilityAllowed(row.kind, updates.visibility);
        }

        const plainText = updates.content
          ? extractPlainText(updates.content)
          : undefined;

        await threadsRepo.updateThread(trx, threadId, {
          ...updates,
          plainText,
        });

        // Same rule as create (and as notes): a private thread carries no
        // mentions. Turning a thread private drops the ones it had; making
        // it public tells those it names, who were not told before.
        const finalVisibility = updates.visibility ?? row.visibility;
        const becamePublic =
          finalVisibility === "public" && row.visibility !== "public";
        if (finalVisibility === "private") {
          await discussionRepo.deleteMentionsBySource(trx, "thread", threadId);
        } else if (updates.content || becamePublic) {
          await syncMentionsAndNotify(trx, outbox, {
            sourceType: "thread",
            sourceId: threadId,
            actorUserId: actor.userId,
            content: updates.content ?? row.content,
            courseId: row.courseId,
            threadId,
            plainText,
            becamePublic,
            access: courseAccess,
          });
        }

        if (updates.attachmentIds?.length) {
          await threadsRepo.attachOwnedUploads(trx, {
            attachmentIds: updates.attachmentIds,
            ownerId: actor.userId,
            threadId,
          });
        }
        const attachments = await listAttachmentsAfterEdit(
          trx,
          "thread",
          threadId,
          updates.attachmentIds,
        );

        const updated = await threadsRepo.findThreadById(trx, threadId);
        if (!updated) {
          throw httpError(
            500,
            "UPDATE_FAILED",
            "Failed to load updated discussion thread",
          );
        }
        return {
          id: updated.id,
          title: updated.title ?? null,
          content: updated.content,
          plainText: updated.plainText,
          timestampSeconds: updated.timestampSeconds ?? null,
          visibility: updated.visibility,
          attachments: attachments.map((it) =>
            presentDiscussionAttachment(it, storage),
          ),
          updatedAt: toIsoString(updated.updatedAt),
        };
      });
    },

    async deleteThread(db, threadId, actor) {
      const row = await threadsRepo.findThreadById(db, threadId);
      if (!row) {
        throw httpError(404, "THREAD_NOT_FOUND", "Discussion thread not found");
      }

      await courseAccess.assertCanParticipateInThread(db, actor, row);
      await courseAccess.assertCanAccessThread(db, actor, row);
      courseAccess.assertThreadIsActive(row);

      const canStaffModerate = await courseAccess.canModerateCourse(
        db,
        actor,
        row.courseId,
      );
      if (row.userId !== actor.userId && !canStaffModerate) {
        throw httpError(
          403,
          "FORBIDDEN",
          "You are not allowed to delete this discussion thread",
        );
      }

      await withWriteTransaction(db, async (trx) => {
        await threadsRepo.deleteThread(trx, threadId);
      });
    },

    async listPublicPopularDiscussions(db, options) {
      // A chosen set of discussions (pinned ones) is read live.
      if (options?.threadIds) return await read();
      return await popularDiscussions.fetch(
        JSON.stringify([options?.limit ?? 20, options?.onePerAuthor ?? false]),
        read,
        { tags: [cacheTags.site] },
      );

      async function read() {
        const academyId = await resolveAcademyId(db);
        const rows: PublicPopularThreadRow[] =
          await threadsRepo.listPublicPopularThreads(db, {
            academyId,
            limit: options?.limit ?? 20,
            onePerAuthor: options?.onePerAuthor,
            threadIds: options?.threadIds,
          });

        return {
          discussions: rows.map((row) => ({
            id: row.id,
            kind: row.kind,
            // SQL left(…, 500) counts code points; the schema counts UTF-16
            // units, so one emoji in a long post made this public endpoint
            // return 500 for everyone.
            title: row.title === null ? null : clampText(row.title, 255),
            snippet: clampText(row.snippet ?? "", 500),
            author: {
              displayName: clampText(
                row.authorName?.trim() || "Anonymous Learner",
                100,
              ),
              username: row.authorUsername,
              avatarUrl: row.authorAvatarUrl,
              avatarSrcSet: avatarSrcSetFromUrl(row.authorAvatarUrl),
            },
            courseId: row.courseId,
            lessonId: row.lessonId,
            courseTitle: row.courseTitle,
            lessonTitle: row.lessonTitle,
            replyCount: row.replyCount,
            likeCount: row.likeCount,
            updatedAt: toIsoString(row.updatedAt),
          })),
        };
      }
    },

    async getDiscussionsWorkspace(db, query) {
      const actor: DiscussionActor = {
        userId: query.currentUserId || "",
        roles: query.roles || [],
      };
      const tab = query.tab || "q-and-a";
      // The course filter may pick several courses; one is the usual
      // single-course case.
      const pickedCourseIds = query.courseIds?.length
        ? [...new Set(query.courseIds)]
        : null;
      if (pickedCourseIds?.length === 1 && !query.courseId) {
        query = { ...query, courseId: pickedCourseIds[0] };
      }
      const severalCourses =
        pickedCourseIds && pickedCourseIds.length > 1 && !query.courseId
          ? pickedCourseIds
          : null;
      // Anyone on the team may have something to moderate; which courses,
      // if any, is the permission check in listStaffReadableCourseIds.
      const isStaff = actor.roles.some((r) => r.toLowerCase() !== "student");
      const isAuthorRestrictedTab =
        tab === "all" ||
        tab === "q-and-a" ||
        tab === "comments" ||
        tab === "notes";

      // Validate courseId if supplied
      if (query.courseId) {
        const course = await discussionRepo.findActiveCourseId(
          db,
          query.courseId,
        );
        if (!course) {
          throw httpError(404, "COURSE_NOT_FOUND", "Course not found");
        }
        // Saved Notes use the canonical Note rule that lets their owner read
        // the Note even if course access has otherwise lapsed. Thread
        // bookmarks still require canonical course access in the repository.
        if (tab !== "saved") {
          await courseAccess.assertCanAccessCourse(db, actor, query.courseId);
        }
      }
      for (const courseId of severalCourses ?? []) {
        if (!(await discussionRepo.findActiveCourseId(db, courseId))) {
          throw httpError(404, "COURSE_NOT_FOUND", "Course not found");
        }
        if (tab !== "saved") {
          await courseAccess.assertCanAccessCourse(db, actor, courseId);
        }
      }

      // The staff view (everyone's threads, read-only) covers the courses
      // the actor reads as staff: every course with "View discussions" (or
      // moderation) held for every course, the courses they created
      // otherwise. Asking for a course outside that set, or holding none,
      // drops the actor back to the ordinary learner view rather than an
      // empty staff one. Moderating stays per thread (canModerateCourse).
      const staffCourseIds = isStaff
        ? await courseAccess.listStaffReadableCourseIds(db, actor)
        : [];
      const hasStaffView =
        isStaff &&
        (staffCourseIds === "all" ||
          (staffCourseIds.length > 0 &&
            (!query.courseId || staffCourseIds.includes(query.courseId)) &&
            (!severalCourses ||
              severalCourses.every((id) => staffCourseIds.includes(id)))));
      const effectiveMine =
        isAuthorRestrictedTab && !hasStaffView ? true : query.mine;
      // Where the staff view reads everyone's posts, those about coding
      // questions are among them.
      const staffQuestions = hasStaffView ? staffCourseIds : undefined;

      // Notes use the canonical course-access policy for every role.
      let accessibleCourseIds =
        tab === "saved" ||
        tab === "following" ||
        tab === "notes" ||
        tab === "mentions" ||
        !hasStaffView
          ? await courseAccess.listAccessibleCourseIds(db, actor)
          : staffCourseIds;

      if (
        accessibleCourseIds !== "all" &&
        accessibleCourseIds.length === 0 &&
        tab !== "saved"
      ) {
        return {
          items: [],
          courses: [],
          nextCursor: null,
          ...(query.page ? { total: 0 } : {}),
        };
      }

      // The course options feed the filter dropdown, which the client fills
      // from the first page; a later page does not repeat them.
      let courses: DiscussionsWorkspaceResponse["courses"] = [];
      if (
        !query.cursor &&
        (accessibleCourseIds === "all" || accessibleCourseIds.length > 0)
      ) {
        courses = (
          await discussionRepo.listPublishedCourseTitles(
            db,
            accessibleCourseIds,
          )
        ).map(withCoursePicture);
      }
      // Several courses picked: every tab filters by this set (the filter
      // above still lists all the courses the actor reads).
      if (severalCourses) {
        const readable = accessibleCourseIds;
        accessibleCourseIds =
          readable === "all"
            ? severalCourses
            : severalCourses.filter((id) => readable.includes(id));
      }

      const academyId = await resolveAcademyId(db);
      const limit = query.limit || 20;
      const sort =
        tab === "saved"
          ? BOOKMARKS_WORKSPACE_SORT
          : tab === "mentions"
            ? MENTIONS_WORKSPACE_SORT
            : normalizeThreadSort(query.sort);
      // A numbered page (the Discussions page's page bar) skips rows by
      // offset, sends the list's total, and has no cursor to a next page;
      // otherwise the cursor pages on as before.
      const pageNumber = query.page;
      const offset = pageNumber ? (pageNumber - 1) * limit : undefined;
      const pageCursor = pageNumber
        ? undefined
        : decodeDiscussionCursor(query.cursor);
      const paged = <T extends { nextCursor: string | null }>(
        response: T,
        total: number | undefined,
      ): T & { total?: number } =>
        pageNumber ? { ...response, nextCursor: null, total } : response;

      if (
        tab === "saved" &&
        pageCursor &&
        pageCursor.sort !== BOOKMARKS_WORKSPACE_SORT
      ) {
        throw httpError(
          400,
          "INVALID_CURSOR",
          "The pagination cursor does not match the Bookmarks sort.",
        );
      }

      if (
        tab === "mentions" &&
        pageCursor?.sort &&
        pageCursor.sort !== MENTIONS_WORKSPACE_SORT
      ) {
        throw httpError(
          400,
          "INVALID_CURSOR",
          "The pagination cursor does not match the Mentions sort.",
        );
      }

      // Tab: Notes
      if (tab === "notes") {
        const noteSort = normalizeNotesWorkspaceSort(query.sort);
        if (pageCursor?.sort && pageCursor.sort !== noteSort) {
          throw httpError(
            400,
            "INVALID_CURSOR",
            "The pagination cursor does not match the requested Note sort.",
          );
        }
        const noteOptions = {
          academyId,
          userId: actor.userId,
          courseId: query.courseId,
          accessibleCourseIds,
          lessonId: query.lessonId,
          mine: effectiveMine,
          visibility: query.visibility,
          search: query.search,
          pageCursor,
          sort: noteSort,
          limit,
          offset,
        };
        const [noteRows, noteTotal] = await Promise.all([
          threadsRepo.listWorkspaceNotes(db, noteOptions),
          pageNumber
            ? threadsRepo.countWorkspaceNotes(db, noteOptions)
            : undefined,
        ]);
        const { page, hasMore } = takePage(noteRows, limit);

        const noteIds = page.map((n) => n.id);
        const [bookmarkedNoteIds, attachmentSummaryRows] = await Promise.all([
          listBookmarkedNoteIds(db, actor.userId, noteIds),
          attachmentsRepo.listNoteAttachmentSummaries(db, noteIds),
        ]);
        const attachmentSummariesByNoteId = indexAttachmentSummaries(
          attachmentSummaryRows,
        );

        const items: WorkspaceDiscussionItem[] = page.map((row) => ({
          id: row.id,
          itemType: "note",
          kind: "note",
          title: row.title ?? null,
          content: row.content,
          plainText: row.plainText,
          courseId: row.courseId,
          courseTitle: row.courseTitle ?? null,
          lessonId: row.lessonId ?? null,
          lessonTitle: row.lessonTitle ?? null,
          timestampSeconds: row.timestampSeconds ?? null,
          visibility: row.visibility,
          author: presentWorkspaceAuthor(row),
          repliesCount: 0,
          likesCount: Number(row.likesCount || 0),
          isBookmarked: bookmarkedNoteIds.has(row.id),
          isFollowing: false,
          isOwn: row.userId === actor.userId,
          attachmentSummary:
            attachmentSummariesByNoteId.get(row.id) ?? emptyAttachmentSummary(),
          createdAt: toIsoString(row.createdAt),
          updatedAt: toIsoString(row.updatedAt),
        }));

        let nextCursor: string | null = null;
        const last = page.at(-1);
        if (hasMore && last) {
          nextCursor = encodeDiscussionCursor({
            id: last.id,
            createdAt: toDate(last.createdAt),
            ...(noteSort === "activity"
              ? { updatedAt: toDate(last.updatedAt) }
              : {}),
            sort: noteSort,
          });
        }

        return paged({ items, courses, nextCursor }, noteTotal);
      }

      // Tab: Mentions (one workspace item per exact mention source)
      if (tab === "mentions") {
        const mentionOptions = {
          academyId,
          currentUserId: actor.userId,
          staffCourseIds: staffQuestions,
          pageCursor,
          limit,
          offset,
          oldestFirst: Boolean(pageNumber) && query.sort === "oldest",
          ...(accessibleCourseIds !== "all" ? { accessibleCourseIds } : {}),
          ...(query.courseId ? { courseId: query.courseId } : {}),
          ...(query.lessonId ? { lessonId: query.lessonId } : {}),
          ...(query.kind ? { kind: query.kind } : {}),
          ...(query.search ? { search: query.search } : {}),
          ...(query.visibility ? { visibility: query.visibility } : {}),
        };
        const [mentionRows, mentionTotal] = await Promise.all([
          threadsRepo.listMentionItems(db, mentionOptions),
          pageNumber
            ? threadsRepo.countMentionItems(db, mentionOptions)
            : undefined,
        ]);

        const { page, hasMore } = takePage(mentionRows, limit);
        const threadIds = page
          .filter((row) => row.itemType === "thread")
          .map((row) => row.sourceId);
        const replyIds = page
          .filter((row) => row.itemType === "reply")
          .map((row) => row.sourceId);
        const noteIds = page
          .filter((row) => row.itemType === "note")
          .map((row) => row.sourceId);

        const [
          bookmarkedThreadIds,
          bookmarkedNoteIds,
          followedThreadIds,
          replyCounts,
          threadAttachmentRows,
          replyAttachmentRows,
          noteAttachmentRows,
        ] = await Promise.all([
          listBookmarkedThreadIds(db, actor.userId, threadIds),
          listBookmarkedNoteIds(db, actor.userId, noteIds),
          listFollowedThreadIds(db, actor.userId, threadIds),
          replyIds.length > 0
            ? threadsRepo.countActiveRepliesByParent(db, replyIds)
            : Promise.resolve([]),
          attachmentsRepo.listThreadAttachmentSummaries(db, threadIds),
          attachmentsRepo.listReplyAttachmentSummaries(db, replyIds),
          attachmentsRepo.listNoteAttachmentSummaries(db, noteIds),
        ]);

        const replyReplyCounts = new Map(
          replyCounts.flatMap((row) =>
            row.parent_reply_id
              ? [[row.parent_reply_id, Number(row.count)]]
              : [],
          ),
        );
        const threadAttachmentSummaries =
          indexAttachmentSummaries(threadAttachmentRows);
        const replyAttachmentSummaries =
          indexAttachmentSummaries(replyAttachmentRows);
        const noteAttachmentSummaries =
          indexAttachmentSummaries(noteAttachmentRows);

        const items: WorkspaceDiscussionItem[] = page.map((row) => {
          const isThread = row.itemType === "thread";
          const isNote = row.itemType === "note";

          return {
            id: row.sourceId,
            itemType: row.itemType,
            kind: row.kind,
            title: row.title,
            ...(isThread || isNote
              ? {}
              : {
                  parentThreadId: row.parentThreadId,
                  parentThreadTitle: row.parentThreadTitle,
                }),
            content: row.content,
            plainText: row.plainText,
            courseId: row.courseId,
            courseTitle: row.courseTitle,
            lessonId: row.lessonId,
            lessonTitle: row.lessonTitle,
            timestampSeconds: row.timestampSeconds,
            author: presentWorkspaceAuthor(row),
            ...(isThread
              ? {
                  status: threadQaStatus(row),
                  visibility: row.visibility ?? undefined,
                  isLocked: Boolean(row.isLocked),
                  repliesCount: Number(row.repliesCount || 0),
                  likesCount: Number(row.likesCount || 0),
                  isBookmarked: bookmarkedThreadIds.has(row.sourceId),
                  isFollowing: followedThreadIds.has(row.sourceId),
                  attachmentSummary:
                    threadAttachmentSummaries.get(row.sourceId) ??
                    emptyAttachmentSummary(),
                }
              : isNote
                ? {
                    visibility: row.visibility ?? undefined,
                    repliesCount: 0,
                    likesCount: Number(row.likesCount || 0),
                    isBookmarked: bookmarkedNoteIds.has(row.sourceId),
                    attachmentSummary:
                      noteAttachmentSummaries.get(row.sourceId) ??
                      emptyAttachmentSummary(),
                  }
                : {
                    visibility: row.visibility ?? undefined,
                    repliesCount: replyReplyCounts.get(row.sourceId) ?? 0,
                    likesCount: Number(row.likesCount || 0),
                    attachmentSummary:
                      replyAttachmentSummaries.get(row.sourceId) ??
                      emptyAttachmentSummary(),
                  }),
            isOwn: row.userId === actor.userId,
            mentionedAt: toIsoString(row.mentionedAt),
            createdAt: toIsoString(row.createdAt),
            updatedAt: toIsoString(row.updatedAt),
          };
        });

        const last = page.at(-1);
        const nextCursor =
          hasMore && last
            ? encodeDiscussionCursor({
                id: last.mentionId,
                createdAt: toDate(last.mentionedAt),
                sort: MENTIONS_WORKSPACE_SORT,
              })
            : null;

        return paged({ items, courses, nextCursor }, mentionTotal);
      }

      // Tab: Saved / Bookmarks. The bookmark relationship is the driving
      // dataset so threads and notes share one globally ordered stream.
      if (tab === "saved") {
        const bookmarkOptions = {
          academyId,
          currentUserId: actor.userId,
          accessibleCourseIds,
          staffCourseIds: staffQuestions,
          courseId: query.courseId,
          lessonId: query.lessonId,
          kind: query.kind,
          search: query.search,
          visibility: query.visibility,
          pageCursor,
          limit,
          offset,
          oldestFirst: Boolean(pageNumber) && query.sort === "oldest",
        };
        const [bookmarkRows, bookmarkTotal] = await Promise.all([
          bookmarksRepo.listWorkspaceBookmarks(db, bookmarkOptions),
          pageNumber
            ? bookmarksRepo.countWorkspaceBookmarks(db, bookmarkOptions)
            : undefined,
        ]);

        const { page, hasMore } = takePage(bookmarkRows, limit);
        const threadIds = page
          .filter((row) => row.itemType === "thread")
          .map((row) => row.id);
        const noteIds = page
          .filter((row) => row.itemType === "note")
          .map((row) => row.id);

        const [followedThreadIds, threadAttachmentRows, noteAttachmentRows] =
          await Promise.all([
            listFollowedThreadIds(db, actor.userId, threadIds),
            attachmentsRepo.listThreadAttachmentSummaries(db, threadIds),
            attachmentsRepo.listNoteAttachmentSummaries(db, noteIds),
          ]);

        const threadAttachmentSummaries =
          indexAttachmentSummaries(threadAttachmentRows);
        const noteAttachmentSummaries =
          indexAttachmentSummaries(noteAttachmentRows);

        const items = page.map((row) =>
          mapBookmarkWorkspaceItem(
            row,
            row.itemType === "thread"
              ? (threadAttachmentSummaries.get(row.id) ??
                  emptyAttachmentSummary())
              : (noteAttachmentSummaries.get(row.id) ??
                  emptyAttachmentSummary()),
            followedThreadIds,
            actor.userId,
          ),
        );

        const last = page.at(-1);
        const nextCursor =
          hasMore && last
            ? encodeDiscussionCursor({
                id: last.bookmarkId,
                createdAt: toDate(last.bookmarkedAt),
                sort: BOOKMARKS_WORKSPACE_SORT,
              })
            : null;

        return paged({ items, courses, nextCursor }, bookmarkTotal);
      }

      if (
        (tab === "all" ||
          tab === "q-and-a" ||
          tab === "comments" ||
          tab === "following") &&
        pageCursor?.sort &&
        pageCursor.sort !== sort
      ) {
        throw httpError(
          400,
          "INVALID_CURSOR",
          "The pagination cursor does not match the current sort.",
        );
      }

      // Other tabs: "comments", "q-and-a", "following", "all"
      // Status filtering is only applicable to the "q-and-a" tab. Ownership
      // is controlled by the effective `mine` value; the repository continues
      // to enforce accessible visibility when it is omitted.
      const effectiveStatus = tab === "q-and-a" ? query.status : "all";

      const threadOptions = {
        ...query,
        // The workspace has no lab filter.
        assignmentId: undefined,
        tab,
        status: effectiveStatus,
        mine: effectiveMine,
        academyId,
        currentUserId: actor.userId,
        staffCourseIds: staffQuestions,
        pageCursor,
        offset,
        ...(accessibleCourseIds !== "all" ? { accessibleCourseIds } : {}),
      };

      const [threadRows, threadTotal] = await Promise.all([
        threadsRepo.listThreads(db, threadOptions),
        pageNumber ? threadsRepo.countThreads(db, threadOptions) : undefined,
      ]);

      const { page, hasMore } = takePage(threadRows, limit);

      const threadIds = page.map((row) => row.id);
      const [bookmarkedThreadIds, followedThreadIds, attachmentSummaryRows] =
        await Promise.all([
          listBookmarkedThreadIds(db, actor.userId, threadIds),
          listFollowedThreadIds(db, actor.userId, threadIds),
          attachmentsRepo.listThreadAttachmentSummaries(db, threadIds),
        ]);
      const attachmentSummariesByThreadId = indexAttachmentSummaries(
        attachmentSummaryRows,
      );

      const items: WorkspaceDiscussionItem[] = page.map((row) => ({
        id: row.id,
        itemType: "thread",
        kind: row.kind,
        title: row.title ?? null,
        content: row.content,
        plainText: row.plainText,
        courseId: row.courseId,
        courseTitle: row.courseTitle ?? null,
        lessonId: row.lessonId ?? null,
        lessonTitle: row.lessonTitle ?? null,
        timestampSeconds: row.timestampSeconds ?? null,
        author: presentWorkspaceAuthor(row),
        status: threadQaStatus(row),
        visibility: row.visibility,
        isLocked: Boolean(row.isLocked),
        repliesCount: Number(row.repliesCount || 0),
        likesCount: Number(row.likesCount || 0),
        isBookmarked: bookmarkedThreadIds.has(row.id),
        isFollowing: followedThreadIds.has(row.id),
        isOwn: row.userId === actor.userId,
        attachmentSummary:
          attachmentSummariesByThreadId.get(row.id) ?? emptyAttachmentSummary(),
        createdAt: toIsoString(row.createdAt),
        updatedAt: toIsoString(row.updatedAt),
      }));

      let nextCursor: string | null = null;
      const last = page.at(-1);
      if (hasMore && last) {
        nextCursor = encodeDiscussionCursor({
          id: last.id,
          createdAt: toDate(last.createdAt),
          sort,
          updatedAt: last.updatedAt ? toDate(last.updatedAt) : undefined,
          repliesCount: Number(last.repliesCount || 0),
          engagement:
            Number(last.likesCount || 0) + Number(last.repliesCount || 0),
        });
      }

      return paged({ items, courses, nextCursor }, threadTotal);
    },
  };

  /**
   * The pin and creator's heart of each thread, read in one lookup for a page
   * rather than joined into every query that lists threads.
   */
  async function addThreadMarks<
    T extends { id: string; itemType?: "thread" | "note" | "reply" },
  >(db: DatabaseExecutor, items: readonly T[]): Promise<T[]> {
    const threadIds = items.flatMap((item) =>
      !item.itemType || item.itemType === "thread" ? [item.id] : [],
    );
    if (threadIds.length === 0) return [...items];
    const marks = new Map(
      (await threadsRepo.listThreadMarks(db, threadIds)).map((row) => [
        row.id,
        row,
      ]),
    );
    return items.map((item) => {
      if (item.itemType && item.itemType !== "thread") return item;
      const mark = marks.get(item.id);
      return {
        ...item,
        pinnedAt: mark?.pinnedAt ? toIsoString(mark.pinnedAt) : null,
        creatorHeart: mark?.heartedAt
          ? {
              displayName: mark.hearterName || "Creator",
              avatarUrl: mark.hearterAvatarUrl,
            }
          : null,
      };
    });
  }

  const getThreadWithoutMarks = service.getThread;
  service.getThread = async (db, threadId, actor) => {
    const thread = await getThreadWithoutMarks(db, threadId, actor);
    const [marked] = await addThreadMarks(db, [thread]);
    return marked ?? thread;
  };

  const listThreadsWithoutMarks = service.listThreads;
  service.listThreads = async (db, query) => {
    const response = await listThreadsWithoutMarks(db, query);
    return {
      ...response,
      threads: await addThreadMarks(db, response.threads),
    };
  };

  // Every tab of the Discussions page shows a Like button, so each item says
  // whether the viewer liked it. Added here, in one lookup for the page,
  // rather than in each tab's own query.
  /**
   * A search also finds a thread by its replies, which its row does not
   * show: for each thread found that way (its own words and author do not
   * contain the search), the first reply that matched, for the row to show.
   */
  async function searchMatchedReplies(
    db: DatabaseExecutor,
    items: readonly {
      id: string;
      itemType: "thread" | "note" | "reply";
      title?: string | null;
      plainText: string;
      author: { displayName: string; username: string | null };
    }[],
    search: string | undefined,
    viewer: DiscussionActor,
  ) {
    const term = search?.trim().toLowerCase();
    if (!term) return new Map<string, never>();
    const contains = (value: string | null | undefined) =>
      Boolean(value?.toLowerCase().includes(term));
    const threadIds = items
      .filter(
        (item) =>
          item.itemType === "thread" &&
          !contains(item.title) &&
          !contains(item.plainText) &&
          !contains(item.author.displayName) &&
          !contains(item.author.username),
      )
      .map((item) => item.id);
    if (threadIds.length === 0) return new Map<string, never>();
    return findFirstMatchingReplies(db, threadIds, containsPattern(term), {
      userId: viewer.userId,
      staffCourseIds: await courseAccess.listStaffReadableCourseIds(db, viewer),
    });
  }

  const getDiscussionsWorkspaceItems = service.getDiscussionsWorkspace;
  service.getDiscussionsWorkspace = async (db, query) => {
    const response = await getDiscussionsWorkspaceItems(db, query);
    if (response.items.length === 0) return response;
    const lessonIds = [
      ...new Set(
        response.items.flatMap((item) =>
          item.lessonId ? [item.lessonId] : [],
        ),
      ),
    ];
    const itemIds = response.items.map((item) => item.id);
    const threadIdOf = (item: WorkspaceDiscussionItem) =>
      item.itemType === "reply" ? item.parentThreadId : item.id;
    const [likes, topReactionsMap, lessonNumbers, places] = await Promise.all([
      query.currentUserId && itemIds.length > 0
        ? threadsRepo.listViewerLikes(db, query.currentUserId, itemIds)
        : null,
      itemIds.length > 0
        ? threadsRepo.listTopWorkspaceReactions(db, itemIds)
        : new Map<string, DiscussionReactionType[]>(),
      lessonIds.length > 0 ? threadsRepo.listLessonNumbers(db, lessonIds) : [],
      threadsRepo.listQuestionThreadPlaces(
        db,
        response.items.flatMap((item) => threadIdOf(item) ?? []),
      ),
    ]);
    const placeByThread = new Map(places.map((place) => [place.id, place]));
    const liked = new Set(
      (likes ?? []).map((like) => `${like.target_type}:${like.target_id}`),
    );
    const viewerReactions = new Map(
      (likes ?? []).map((like) => [
        `${like.target_type}:${like.target_id}`,
        like.reaction_type ?? "like",
      ]),
    );
    const placeByLesson = new Map(lessonNumbers.map((row) => [row.id, row]));
    const [marked, matchedReplies] = await Promise.all([
      addThreadMarks(db, response.items),
      searchMatchedReplies(db, response.items, query.search, {
        userId: query.currentUserId || "",
        roles: query.roles || [],
      }),
    ]);
    return {
      ...response,
      items: marked.map((item) => {
        const itemKey = `${item.itemType}:${item.id}`;
        const isItemLiked = likes ? liked.has(itemKey) : undefined;
        const userReaction =
          likes && liked.has(itemKey)
            ? (viewerReactions.get(itemKey) ?? "like")
            : null;
        const top =
          topReactionsMap.get(item.id) ?? (item.likesCount > 0 ? ["like"] : []);
        const place = placeByThread.get(threadIdOf(item) ?? "");
        const lesson = placeByLesson.get(item.lessonId ?? "");
        return {
          ...item,
          ...(matchedReplies.has(item.id)
            ? { searchMatchedReply: matchedReplies.get(item.id) }
            : {}),
          ...(likes ? { isLiked: isItemLiked, userReaction } : {}),
          topReactions: top,
          lessonNumber: lesson?.lessonNumber ?? null,
          ...(lesson ? { courseSlug: lesson.courseSlug } : {}),
          // The lesson's name may give a hidden pattern away, so a row about
          // a question carries the problem's address instead.
          ...(place
            ? {
                codingAssignmentId: place.codingAssignmentId!,
                courseSlug: place.courseSlug,
                lessonTitle: null,
                lessonNumber: null,
              }
            : {}),
        };
      }),
    };
  };

  return service;
}
