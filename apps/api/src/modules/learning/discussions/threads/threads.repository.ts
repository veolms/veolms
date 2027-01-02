import type {
  Database,
  DatabaseExecutor,
  CourseLessonTable,
  CourseTable,
  LearningThreadTable,
  LearningMentionTable,
  LearningReplyTable,
  LearningNoteTable,
  UserTable,
} from "@veolms/database";
import type {
  DiscussionEntryKind,
  DiscussionReactionType,
  DiscussionVisibility,
  InteractionStatus,
  ListLearningThreadsQuery,
  UpdateLearningThreadRequest,
} from "@veolms/contracts";
import type { ExpressionBuilder, Nullable, SelectQueryBuilder } from "kysely";
import { sql } from "kysely";
import {
  authorRoleSql,
  createdAtIdAscSql,
  createdAtIdDescSql,
  updatedAtIdDescSql,
  type DiscussionListCursor,
  normalizeThreadSort,
} from "../shared/discussion.utils.ts";
import { discussionVisibilityPredicate } from "../shared/discussion.visibility.ts";
import { publicLessonDiscussionPredicate } from "../shared/lesson-discussion-access.ts";
import {
  authorMatchesSql,
  containsPattern,
  teamRepliedSql,
  notAboutAQuestionSql,
  threadRepliesMatchSql,
} from "../shared/discussion.utils.ts";
import { exactCursorTimestamp } from "../../../../lib/keyset.ts";

// Kysely represents a `"learning_threads as t"` aliased query with the alias
// added as its own entry on the DB generic, not the bare table name.
type ThreadsAliasedDB = Database & { t: LearningThreadTable };
type MentionsAliasedDB = Database & {
  m: LearningMentionTable;
  t: Nullable<LearningThreadTable>;
  r: Nullable<LearningReplyTable>;
  pt: Nullable<LearningThreadTable>;
  tu: Nullable<UserTable>;
  ru: Nullable<UserTable>;
  n: Nullable<LearningNoteTable>;
  nu: Nullable<UserTable>;
  tc: Nullable<CourseTable>;
  pc: Nullable<CourseTable>;
  nc: Nullable<CourseTable>;
  tl: Nullable<CourseLessonTable>;
  pl: Nullable<CourseLessonTable>;
  nl: Nullable<CourseLessonTable>;
};
type MentionAliases =
  | "m"
  | "t"
  | "r"
  | "pt"
  | "tu"
  | "ru"
  | "n"
  | "nu"
  | "tc"
  | "pc"
  | "nc"
  | "tl"
  | "pl"
  | "nl";

export interface ThreadRowWithAuthor {
  id: string;
  academyId: string;
  courseId: string;
  courseTitle: string | null;
  lessonId: string | null;
  lessonTitle: string | null;
  codingAssignmentId: string | null;
  userId: string;
  kind: DiscussionEntryKind;
  title: string | null;
  content: string;
  plainText: string;
  timestampSeconds: number | null;
  visibility: DiscussionVisibility;
  status: InteractionStatus;
  isLocked: boolean;
  acceptedAnswerId: string | null;
  likesCount: number;
  repliesCount: number;
  createdAt: Date;
  updatedAt: Date;
  authorName: string | null;
  authorUsername: string | null;
  authorAvatarUrl: string | null;
  authorRole: string | null;
  authorTitle: string | null;
  /** The lab the post is about; read by `findThreadById` only. */
  assignmentId?: string | null;
}

export interface ThreadMarksRow {
  id: string;
  pinnedAt: Date | null;
  heartedAt: Date | null;
  hearterName: string | null;
  hearterAvatarUrl: string | null;
}

export interface PublicPopularThreadRow {
  id: string;
  kind: "comment" | "question";
  title: string | null;
  snippet: string;
  authorName: string | null;
  authorUsername: string | null;
  authorAvatarUrl: string | null;
  courseId: string;
  lessonId: string;
  courseTitle: string;
  lessonTitle: string;
  replyCount: number;
  likeCount: number;
  updatedAt: Date;
}

export interface MentionWorkspaceRow {
  mentionId: string;
  itemType: "thread" | "reply" | "note";
  sourceId: string;
  mentionedAt: Date;
  createdAt: Date;
  updatedAt: Date;
  parentThreadId: string | null;
  parentThreadTitle: string | null;
  kind: DiscussionEntryKind;
  title: string | null;
  content: string;
  plainText: string;
  timestampSeconds: number | null;
  courseId: string;
  courseTitle: string | null;
  lessonId: string | null;
  lessonTitle: string | null;
  userId: string;
  visibility: DiscussionVisibility | null;
  isLocked: boolean | null;
  acceptedAnswerId: string | null;
  likesCount: number;
  repliesCount: number | null;
  authorName: string | null;
  authorUsername: string | null;
  authorAvatarUrl: string | null;
}

export type MentionFilterOptions = Partial<
  Pick<
    ListLearningThreadsQuery,
    "courseId" | "lessonId" | "kind" | "search" | "visibility"
  >
> & {
  academyId: string;
  currentUserId: string;
  accessibleCourseIds?: readonly string[];
  /** Courses whose posts about coding questions this list may hold. */
  staffCourseIds?: readonly string[] | "all";
  pageCursor?: DiscussionListCursor;
  limit: number;
  /** Rows to skip, for a numbered page (in place of `pageCursor`). */
  offset?: number;
  /** Oldest mention first (numbered pages only; a cursor pages newest first). */
  oldestFirst?: boolean;
};

function createMentionSourceQuery(db: DatabaseExecutor) {
  return (
    db
      .selectFrom("learning_mentions as m")
      .leftJoin("learning_threads as t", (join) =>
        join
          .onRef("t.id", "=", "m.source_id")
          .on("m.source_type", "=", "thread"),
      )
      .leftJoin("learning_replies as r", (join) =>
        join
          .onRef("r.id", "=", "m.source_id")
          .on("m.source_type", "=", "reply"),
      )
      .leftJoin("learning_notes as n", (join) =>
        join.onRef("n.id", "=", "m.source_id").on("m.source_type", "=", "note"),
      )
      .leftJoin("learning_threads as pt", "pt.id", "r.thread_id")
      // Active accounts only: a post by a deactivated account keeps its place
      // in the feed and is presented without an author.
      .leftJoin("users as tu", (join) =>
        join.onRef("tu.id", "=", "t.user_id").on("tu.is_deleted", "=", false),
      )
      .leftJoin("users as ru", (join) =>
        join.onRef("ru.id", "=", "r.user_id").on("ru.is_deleted", "=", false),
      )
      .leftJoin("users as nu", (join) =>
        join.onRef("nu.id", "=", "n.user_id").on("nu.is_deleted", "=", false),
      )
      .leftJoin("courses as tc", "tc.id", "t.course_id")
      .leftJoin("courses as pc", "pc.id", "pt.course_id")
      .leftJoin("courses as nc", "nc.id", "n.course_id")
      .leftJoin("course_lessons as tl", "tl.id", "t.lesson_id")
      .leftJoin("course_lessons as pl", "pl.id", "pt.lesson_id")
      .leftJoin("course_lessons as nl", "nl.id", "n.lesson_id")
  );
}

function applyMentionFilters<O>(
  query: SelectQueryBuilder<MentionsAliasedDB, MentionAliases, O>,
  options: MentionFilterOptions,
): SelectQueryBuilder<MentionsAliasedDB, MentionAliases, O> {
  let q = query
    .where("m.mentioned_user_id", "=", options.currentUserId)
    .where(
      sql<boolean>`(
        (
          m.source_type = 'thread'
          and t.id is not null
          and t.status = 'active'
          and t.kind in ('comment', 'question')
        )
        or (
          m.source_type = 'reply'
          and r.id is not null
          and r.status = 'active'
          and pt.id is not null
          and pt.status = 'active'
          and pt.kind in ('comment', 'question')
        )
        or (
          m.source_type = 'note'
          and n.id is not null
        )
      )`,
    )
    .where(
      sql<boolean>`(
        coalesce(tc.id, pc.id, nc.id) is not null
        and coalesce(tc.deleted_at, pc.deleted_at, nc.deleted_at) is null
        and (m.source_type <> 'note' or (nl.id is not null and nl.deleted_at is null and nl.course_id = n.course_id))
      )`,
    )
    .where(
      sql<boolean>`(
        (
          m.source_type in ('thread', 'reply')
          and (
            coalesce(t.visibility, pt.visibility) = 'public'
            or (
              coalesce(t.visibility, pt.visibility) in ('private', 'unlisted')
              and coalesce(t.user_id, pt.user_id) = ${options.currentUserId}
            )
          )
        )
        or (
          m.source_type = 'note'
          and (
            n.user_id = ${options.currentUserId}
            or n.visibility in ('public', 'unlisted')
          )
        )
      )`,
    )
    .where(
      sql<boolean>`coalesce(t.academy_id, pt.academy_id, n.academy_id) = ${options.academyId}`,
    );

  q = q.where(
    notAboutAQuestionSql(
      "coalesce(t.question_assignment_id, pt.question_assignment_id)",
      "coalesce(t.course_id, pt.course_id)",
      options.staffCourseIds,
    ),
  );

  if (options.courseId) {
    q = q.where(
      sql<boolean>`coalesce(t.course_id, pt.course_id, n.course_id) = ${options.courseId}`,
    );
  } else if (options.accessibleCourseIds) {
    if (options.accessibleCourseIds.length === 0) {
      return q.where(sql<boolean>`1 = 0`);
    }
    q = q.where(
      sql<boolean>`coalesce(t.course_id, pt.course_id, n.course_id) in (${sql.join(
        options.accessibleCourseIds.map((courseId) => sql`${courseId}`),
        sql`, `,
      )})`,
    );
  }

  if (options.lessonId) {
    q = q.where(
      sql<boolean>`coalesce(t.lesson_id, pt.lesson_id, n.lesson_id) = ${options.lessonId}`,
    );
  }

  if (options.kind && options.kind !== "all") {
    const normalizedKind = options.kind === "qna" ? "question" : options.kind;
    q = q.where(
      sql<boolean>`coalesce(t.kind, pt.kind, case when m.source_type = 'note' then 'note' else null end) = ${normalizedKind}`,
    );
  }

  if (options.visibility) {
    q = q.where(
      sql<boolean>`coalesce(t.visibility, pt.visibility, n.visibility) = ${options.visibility}`,
    );
  }

  if (options.search) {
    const pattern = containsPattern(options.search);
    q = q.where(
      sql<boolean>`(
        (
          m.source_type = 'thread'
          and (
            lower(coalesce(t.title, '')) like ${pattern}
            or lower(t.plain_text) like ${pattern}
            or ${authorMatchesSql("t.user_id", pattern)}
            or ${threadRepliesMatchSql("t.id", pattern, {
              userId: options.currentUserId,
              staffCourseIds: options.staffCourseIds,
            })}
          )
        )
        or (
          m.source_type = 'reply'
          and (
            lower(r.plain_text) like ${pattern}
            or ${authorMatchesSql("r.user_id", pattern)}
          )
        )
        or (
          m.source_type = 'note'
          and (
            lower(coalesce(n.title, '')) like ${pattern}
            or lower(n.plain_text) like ${pattern}
            or ${authorMatchesSql("n.user_id", pattern)}
          )
        )
      )`,
    );
  }

  if (options.pageCursor) {
    q = q.where(
      createdAtIdDescSql("m", options.pageCursor, "learning_mentions"),
    );
  }

  return q;
}

const mentionWorkspaceSelect = [
  "m.id as mentionId",
  "m.source_type as itemType",
  "m.source_id as sourceId",
  "m.created_at as mentionedAt",
  sql<Date>`case
    when m.source_type = 'thread' then t.created_at
    when m.source_type = 'reply' then r.created_at
    else n.created_at
  end`.as("createdAt"),
  sql<Date>`case
    when m.source_type = 'thread' then t.updated_at
    when m.source_type = 'reply' then r.updated_at
    else n.updated_at
  end`.as("updatedAt"),
  sql<string | null>`case
    when m.source_type = 'reply' then pt.id
    else null
  end`.as("parentThreadId"),
  sql<string | null>`case
    when m.source_type = 'reply' then pt.title
    else null
  end`.as("parentThreadTitle"),
  sql<DiscussionEntryKind>`coalesce(t.kind, pt.kind, case when m.source_type = 'note' then 'note' else null end)`.as(
    "kind",
  ),
  sql<string | null>`case
    when m.source_type = 'note' then n.title
    else coalesce(t.title, pt.title)
  end`.as("title"),
  sql<string>`case
    when m.source_type = 'thread' then t.content
    when m.source_type = 'reply' then r.content
    else n.content
  end`.as("content"),
  sql<string>`case
    when m.source_type = 'thread' then t.plain_text
    when m.source_type = 'reply' then r.plain_text
    else n.plain_text
  end`.as("plainText"),
  sql<number | null>`case
    when m.source_type = 'thread' then t.timestamp_seconds
    when m.source_type = 'reply' then r.timestamp_seconds
    else n.timestamp_seconds
  end`.as("timestampSeconds"),
  sql<string>`coalesce(t.course_id, pt.course_id, n.course_id)`.as("courseId"),
  sql<string | null>`coalesce(tc.title, pc.title, nc.title)`.as("courseTitle"),
  sql<string | null>`coalesce(t.lesson_id, pt.lesson_id, n.lesson_id)`.as(
    "lessonId",
  ),
  sql<string | null>`coalesce(tl.title, pl.title, nl.title)`.as("lessonTitle"),
  sql<string>`coalesce(t.user_id, r.user_id, n.user_id)`.as("userId"),
  sql<string | null>`coalesce(t.visibility, pt.visibility, n.visibility)`.as(
    "visibility",
  ),
  sql<boolean | null>`case
    when m.source_type = 'thread' then t.is_locked
    else null
  end`.as("isLocked"),
  sql<string | null>`case
    when m.source_type = 'thread' then t.accepted_answer_id
    else null
  end`.as("acceptedAnswerId"),
  sql<number>`coalesce(t.likes_count, r.likes_count, n.likes_count, 0)`.as(
    "likesCount",
  ),
  sql<number | null>`case
    when m.source_type = 'thread' then t.replies_count
    else null
  end`.as("repliesCount"),
  sql<
    string | null
  >`coalesce(tu.display_name, ru.display_name, nu.display_name)`.as(
    "authorName",
  ),
  sql<string | null>`coalesce(tu.username, ru.username, nu.username)`.as(
    "authorUsername",
  ),
  sql<
    string | null
  >`coalesce(tu.avatar_data_url, ru.avatar_data_url, nu.avatar_data_url)`.as(
    "authorAvatarUrl",
  ),
] as const;

export type ThreadFilterOptions = ListLearningThreadsQuery & {
  academyId: string;
  currentUserId?: string;
  accessibleCourseIds?: readonly string[];
  pageCursor?: DiscussionListCursor;
  ids?: readonly string[];
  /** Rows to skip, for a numbered page (in place of `pageCursor`). */
  offset?: number;
  /** One coding question's posts; without it lists leave such posts out. */
  codingAssignmentId?: string;
  /** Courses whose posts about coding questions this list may hold. */
  staffCourseIds?: readonly string[] | "all";
};

export interface ThreadsRepository {
  createThread(
    db: DatabaseExecutor,
    thread: {
      id: string;
      academyId: string;
      courseId: string;
      lessonId?: string | null;
      /** Set on a post in one coding question's own room. */
      codingAssignmentId?: string;
      /** The lab a lesson's post is about. */
      assignmentId?: string | null;
      userId: string;
      kind: DiscussionEntryKind;
      title: string | null;
      content: string;
      plainText: string;
      timestampSeconds: number | null;
      visibility: DiscussionVisibility;
    },
  ): Promise<void>;

  findThreadById(
    db: DatabaseExecutor,
    threadId: string,
  ): Promise<ThreadRowWithAuthor | null>;

  lockThreadById(db: DatabaseExecutor, threadId: string): Promise<boolean>;

  listThreads(
    db: DatabaseExecutor,
    options: ThreadFilterOptions,
  ): Promise<ThreadRowWithAuthor[]>;

  /** How many threads `listThreads` finds with these filters, all pages. */
  countThreads(
    db: DatabaseExecutor,
    options: ThreadFilterOptions,
  ): Promise<number>;

  listPublicPopularThreads(
    db: DatabaseExecutor,
    options: {
      academyId: string;
      limit: number;
      /** Keep only each author's most popular thread. */
      onePerAuthor?: boolean;
      /**
       * Read only these threads, chosen by an admin for the home page. They
       * may be on any published lesson, not only the preview and free ones,
       * and are not capped at 40.
       */
      threadIds?: readonly string[];
    },
  ): Promise<PublicPopularThreadRow[]>;

  listMentionItems(
    db: DatabaseExecutor,
    options: MentionFilterOptions,
  ): Promise<MentionWorkspaceRow[]>;

  /** How many mentions `listMentionItems` finds, all pages. */
  countMentionItems(
    db: DatabaseExecutor,
    options: MentionFilterOptions,
  ): Promise<number>;

  updateThread(
    db: DatabaseExecutor,
    threadId: string,
    updates: UpdateLearningThreadRequest & { plainText?: string },
  ): Promise<void>;

  deleteThread(db: DatabaseExecutor, threadId: string): Promise<void>;

  /** One reply more, just written. */
  incrementRepliesCount(db: DatabaseExecutor, threadId: string): Promise<void>;

  /**
   * Sets the thread's reply count to the replies that can be read, after one
   * was hidden, shown again or deleted. Counted rather than added to or taken
   * from, so a reply hidden and then deleted is not taken off twice. Call it
   * in the transaction that changed the reply.
   */
  recountReplies(db: DatabaseExecutor, threadId: string): Promise<void>;

  incrementLikesCount(
    db: DatabaseExecutor,
    threadId: string,
    delta: number,
  ): Promise<void>;

  setAcceptedAnswer(
    db: DatabaseExecutor,
    threadId: string,
    replyId: string | null,
  ): Promise<void>;

  /** `lockedByUserId` is recorded on lock and cleared on unlock. */
  setLocked(
    db: DatabaseExecutor,
    threadId: string,
    isLocked: boolean,
    lockedByUserId: string,
  ): Promise<void>;

  /** Who holds the lock on a locked thread, if that was recorded. */
  findLockOwner(db: DatabaseExecutor, threadId: string): Promise<string | null>;

  setStatus(
    db: DatabaseExecutor,
    threadId: string,
    status: InteractionStatus,
  ): Promise<void>;

  /**
   * Pins the thread to the top of its lesson's discussion, or unpins it
   * (`byUserId` null). Its `updated_at` is left alone: a pin is not activity.
   */
  setPinned(
    db: DatabaseExecutor,
    threadId: string,
    byUserId: string | null,
  ): Promise<void>;

  /** Gives the creator's heart, or takes it back (`byUserId` null). */
  setHearted(
    db: DatabaseExecutor,
    threadId: string,
    byUserId: string | null,
  ): Promise<void>;

  /** The pin and heart of each of the given threads that has either. */
  listThreadMarks(
    db: DatabaseExecutor,
    threadIds: readonly string[],
  ): Promise<ThreadMarksRow[]>;

  /** Which of the given threads the user has liked and with what reaction. */
  listThreadLikes(
    db: DatabaseExecutor,
    userId: string,
    threadIds: readonly string[],
  ): Promise<
    Array<{ target_id: string; reaction_type: DiscussionReactionType }>
  >;

  /** Top up to 3 reaction types for each thread. */
  listTopThreadReactions(
    db: DatabaseExecutor,
    threadIds: readonly string[],
  ): Promise<Map<string, DiscussionReactionType[]>>;

  listThreadBookmarks(
    db: DatabaseExecutor,
    userId: string,
    threadIds: readonly string[],
  ): Promise<Array<{ thread_id: string | null }>>;

  /** Each lesson's number in its course, counted from 1 across all its
   * sections in curriculum order (published lessons only), and the name its
   * course has in addresses. */
  listLessonNumbers(
    db: DatabaseExecutor,
    lessonIds: readonly string[],
  ): Promise<Array<{ id: string; lessonNumber: number; courseSlug: string }>>;

  /** Which of the threads are about a coding question, and where it is. */
  listQuestionThreadPlaces(
    db: DatabaseExecutor,
    threadIds: readonly string[],
  ): Promise<
    Array<{
      id: string;
      codingAssignmentId: string | null;
      courseSlug: string;
    }>
  >;

  /** The viewer's likes among threads, replies and notes, in one lookup. */
  listViewerLikes(
    db: DatabaseExecutor,
    userId: string,
    targetIds: readonly string[],
  ): Promise<
    Array<{
      target_type: string;
      target_id: string;
      reaction_type?: DiscussionReactionType;
    }>
  >;

  listTopWorkspaceReactions(
    db: DatabaseExecutor,
    targetIds: readonly string[],
  ): Promise<Map<string, DiscussionReactionType[]>>;

  listThreadFollows(
    db: DatabaseExecutor,
    userId: string,
    threadIds: readonly string[],
  ): Promise<Array<{ thread_id: string }>>;

  listNoteBookmarks(
    db: DatabaseExecutor,
    userId: string,
    noteIds: readonly string[],
  ): Promise<Array<{ note_id: string | null }>>;

  /**
   * Attaches the owner's own ready, still-unattached uploads to the thread
   * in one statement. An id that does not qualify is left as it is.
   */
  attachOwnedUploads(
    db: DatabaseExecutor,
    input: { attachmentIds: string[]; ownerId: string; threadId: string },
  ): Promise<void>;

  /** One page (plus one row) of the workspace's Notes tab. */
  listWorkspaceNotes(
    db: DatabaseExecutor,
    options: WorkspaceNoteFilterOptions,
  ): Promise<WorkspaceNoteRow[]>;

  /** How many notes `listWorkspaceNotes` finds, all pages. */
  countWorkspaceNotes(
    db: DatabaseExecutor,
    options: WorkspaceNoteFilterOptions,
  ): Promise<number>;

  /** Active direct replies under each of the given replies. */
  countActiveRepliesByParent(
    db: DatabaseExecutor,
    replyIds: string[],
  ): Promise<Array<{ parent_reply_id: string | null; count: number }>>;

  /**
   * Row-locks the thread for the rest of the transaction and returns its
   * current accepted answer.
   */
  lockAcceptedAnswer(
    db: DatabaseExecutor,
    threadId: string,
  ): Promise<{ id: string; acceptedAnswerId: string | null } | undefined>;
}

export interface WorkspaceNoteRow {
  id: string;
  userId: string;
  authorName: string | null;
  authorUsername: string | null;
  authorAvatarUrl: string | null;
  courseId: string;
  courseTitle: string;
  lessonId: string;
  lessonTitle: string;
  timestampSeconds: number | null;
  title: string | null;
  content: string;
  plainText: string;
  visibility: DiscussionVisibility;
  likesCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface WorkspaceNoteFilterOptions {
  academyId: string;
  /** The viewer: whose own notes are listed alongside public ones. */
  userId: string;
  courseId?: string;
  /** Applied only when no `courseId` is given. */
  accessibleCourseIds: readonly string[] | "all";
  lessonId?: string;
  /** `true` restricts the list to the viewer's own notes. */
  mine?: boolean;
  visibility?: DiscussionVisibility;
  search?: string;
  pageCursor?: DiscussionListCursor;
  sort: "latest" | "oldest" | "activity";
  limit: number;
  /** Rows to skip, for a numbered page (in place of `pageCursor`). */
  offset?: number;
}

/**
 * The workspace's Notes tab before its paging and order: the one place its
 * filters live, so the page and its count agree.
 */
function filterWorkspaceNotes(
  db: DatabaseExecutor,
  options: WorkspaceNoteFilterOptions,
) {
  let query = db
    .selectFrom("learning_notes as n")
    // Active accounts only: a note by a deactivated account stays
    // listed and is presented without an author.
    .leftJoin("users as u", (join) =>
      join.onRef("u.id", "=", "n.user_id").on("u.is_deleted", "=", false),
    )
    .innerJoin("courses as c", "c.id", "n.course_id")
    .innerJoin("course_lessons as l", "l.id", "n.lesson_id")
    .select([
      "n.id",
      "n.user_id as userId",
      "u.display_name as authorName",
      "u.username as authorUsername",
      "u.avatar_data_url as authorAvatarUrl",
      "n.course_id as courseId",
      "c.title as courseTitle",
      "n.lesson_id as lessonId",
      "l.title as lessonTitle",
      "n.timestamp_seconds as timestampSeconds",
      "n.title",
      "n.content",
      "n.plain_text as plainText",
      "n.visibility",
      "n.likes_count as likesCount",
      "n.created_at as createdAt",
      "n.updated_at as updatedAt",
    ])
    .where("n.academy_id", "=", options.academyId)
    .where("c.deleted_at", "is", null)
    .whereRef("l.course_id", "=", "n.course_id");

  if (options.courseId) {
    query = query.where("n.course_id", "=", options.courseId);
  } else if (options.accessibleCourseIds !== "all") {
    query = query.where("n.course_id", "in", [...options.accessibleCourseIds]);
  }

  if (options.lessonId) {
    query = query.where("n.lesson_id", "=", options.lessonId);
  }

  if (options.mine === true) {
    // `mine=true` is an ownership constraint for every role.
    query = query.where("n.user_id", "=", options.userId);
    if (options.visibility) {
      query = query.where("n.visibility", "=", options.visibility);
    }
  } else if (
    options.visibility === "private" ||
    options.visibility === "unlisted"
  ) {
    // Canonical Note discovery does not list another user's private or
    // unlisted Notes. Preserve that rule for the workspace feed.
    query = query
      .where("n.user_id", "=", options.userId)
      .where("n.visibility", "=", options.visibility);
  } else if (options.visibility === "public") {
    query = query.where("n.visibility", "=", "public");
  } else {
    query = query.where((eb) =>
      eb.or([
        eb("n.user_id", "=", options.userId),
        eb("n.visibility", "=", "public"),
      ]),
    );
  }

  if (options.search) {
    const pattern = containsPattern(options.search);
    query = query.where((eb) =>
      eb.or([
        eb(sql`lower(n.title)`, "like", pattern),
        eb(sql`lower(n.plain_text)`, "like", pattern),
        authorMatchesSql("n.user_id", pattern),
      ]),
    );
  }

  return query;
}

function applyThreadFilters<O>(
  query: SelectQueryBuilder<ThreadsAliasedDB, "t", O>,
  options: ThreadFilterOptions,
): SelectQueryBuilder<ThreadsAliasedDB, "t", O> {
  let q = query
    .where("t.status", "=", "active")
    .where("t.academy_id", "=", options.academyId)
    // A thread is listed only while it can still be opened: reading one
    // thread already requires a live course and a published, undeleted
    // lesson (see `assertCanReadLesson`).
    .where(
      sql<boolean>`exists (
        select 1
        from courses as live_course
        where live_course.id = t.course_id
          and live_course.deleted_at is null
      )`,
    );

  if (options.codingAssignmentId) {
    // Who may read them was asked of the question itself.
    q = q.where("t.question_assignment_id", "=", options.codingAssignmentId);
  } else {
    q = q.where(
      sql<boolean>`(
        t.lesson_id is null
        or exists (
          select 1
          from course_lessons as live_lesson
          inner join course_sections as live_section
            on live_section.id = live_lesson.section_id
          where live_lesson.id = t.lesson_id
            and live_lesson.is_published = true
            and live_lesson.deleted_at is null
            and live_section.deleted_at is null
        )
      )`,
    );
    // A writer's own list keeps their posts about questions.
    if (!(options.mine || options.sort === "me")) {
      q = q.where(
        notAboutAQuestionSql(
          "t.question_assignment_id",
          "t.course_id",
          options.staffCourseIds,
        ),
      );
    }
  }

  if (options.courseId) {
    q = q.where("t.course_id", "=", options.courseId);
  } else if (
    options.accessibleCourseIds &&
    options.accessibleCourseIds.length > 0
  ) {
    q = q.where("t.course_id", "in", [...options.accessibleCourseIds]);
  }

  if (options.lessonId) {
    q = q.where("t.lesson_id", "=", options.lessonId);
  }

  if (options.assignmentId) {
    q = q.where("t.coding_assignment_id", "=", options.assignmentId);
  }

  if (options.ids) {
    q = q.where("t.id", "in", [...options.ids]);
  }

  if (options.kind && options.kind !== "all") {
    const normalizedKind = options.kind === "qna" ? "question" : options.kind;
    q = q.where("t.kind", "=", normalizedKind);
  }

  if (options.mine || options.sort === "me") {
    if (options.currentUserId) {
      q = q.where("t.user_id", "=", options.currentUserId);
    } else {
      q = q.where(sql<boolean>`1 = 0`);
    }
  } else if (options.currentUserId) {
    const currentUserId = options.currentUserId;
    if (options.visibility === "private") {
      q = q
        .where("t.visibility", "=", "private")
        .where("t.user_id", "=", currentUserId);
    } else if (options.visibility === "unlisted") {
      if (options.tab === "following") {
        q = q
          .where("t.visibility", "=", "unlisted")
          .where((eb: ExpressionBuilder<ThreadsAliasedDB, "t">) =>
            eb.or([
              eb("t.user_id", "=", currentUserId),
              eb.exists(
                eb
                  .selectFrom("learning_follows as lf")
                  .select(sql`1`.as("one"))
                  .whereRef("lf.thread_id", "=", "t.id")
                  .where("lf.user_id", "=", currentUserId),
              ),
            ]),
          );
      } else {
        q = q
          .where("t.visibility", "=", "unlisted")
          .where("t.user_id", "=", currentUserId);
      }
    } else if (options.visibility === "public") {
      q = q.where("t.visibility", "=", "public");
    } else {
      q = q.where((eb: ExpressionBuilder<ThreadsAliasedDB, "t">) => {
        const visibilityConditions = [
          eb("t.visibility", "=", "public"),
          eb.and([
            eb("t.visibility", "in", ["private", "unlisted"]),
            eb("t.user_id", "=", currentUserId),
          ]),
        ];

        // An unlisted thread is not generally discoverable, but a user who
        // explicitly follows one should still see it in their Following
        // feed while canonical course access remains valid. The Following
        // filter below still requires the relationship to exist.
        if (options.tab === "following") {
          visibilityConditions.push(
            eb.and([
              eb("t.visibility", "=", "unlisted"),
              eb.exists(
                eb
                  .selectFrom("learning_follows as lf")
                  .select(sql`1`.as("one"))
                  .whereRef("lf.thread_id", "=", "t.id")
                  .where("lf.user_id", "=", currentUserId),
              ),
            ]),
          );
        }

        return eb.or(visibilityConditions);
      });
    }
  } else {
    q = q.where("t.visibility", "=", "public");
  }

  if (options.search) {
    const searchPattern = containsPattern(options.search);
    q = q.where((eb: ExpressionBuilder<ThreadsAliasedDB, "t">) =>
      eb.or([
        eb(sql`lower(t.title)`, "like", searchPattern),
        eb(sql`lower(t.plain_text)`, "like", searchPattern),
        // The author, and anyone who replied (or what they wrote).
        authorMatchesSql("t.user_id", searchPattern),
        threadRepliesMatchSql("t.id", searchPattern, {
          userId: options.currentUserId,
          staffCourseIds: options.staffCourseIds,
        }),
      ]),
    );
  }

  if (options.status === "answered") {
    q = q.where("t.replies_count", ">", 0);
  } else if (options.status === "solved") {
    q = q.where("t.accepted_answer_id", "is not", null);
  } else if (options.status === "open") {
    q = q
      .where("t.replies_count", "=", 0)
      .where("t.accepted_answer_id", "is", null);
  } else if (options.status === "team_answered") {
    q = q.where((eb: ExpressionBuilder<ThreadsAliasedDB, "t">) =>
      eb.or([
        eb("t.accepted_answer_id", "is not", null),
        teamRepliedSql("t.id"),
      ]),
    );
  } else if (options.status === "unanswered") {
    q = q
      .where("t.accepted_answer_id", "is", null)
      .where(sql<boolean>`not ${teamRepliedSql("t.id")}`);
  } else if (options.status === "mentioned") {
    if (!options.currentUserId) {
      q = q.where(sql<boolean>`1 = 0`);
    } else {
      const currentUserId = options.currentUserId;
      q = q.where((eb: ExpressionBuilder<ThreadsAliasedDB, "t">) =>
        eb.or([
          eb.exists(
            eb
              .selectFrom("learning_mentions as m")
              .select(sql`1`.as("one"))
              .whereRef("m.source_id", "=", "t.id")
              .where("m.source_type", "=", "thread")
              .where("m.mentioned_user_id", "=", currentUserId),
          ),
          eb.exists(
            eb
              .selectFrom("learning_mentions as m")
              .innerJoin("learning_replies as lr", "lr.id", "m.source_id")
              .select(sql`1`.as("one"))
              .whereRef("lr.thread_id", "=", "t.id")
              .where("m.source_type", "=", "reply")
              .where("lr.status", "=", "active")
              .where("m.mentioned_user_id", "=", currentUserId),
          ),
        ]),
      );
    }
  }

  if (options.tab === "q-and-a") {
    q = q.where("t.kind", "=", "question");
  } else if (options.tab === "comments") {
    q = q.where("t.kind", "=", "comment");
  } else if (options.tab === "following") {
    q = q.where("t.kind", "in", ["comment", "question"]);
    if (!options.currentUserId) {
      q = q.where(sql<boolean>`1 = 0`);
    } else {
      const currentUserId = options.currentUserId;
      q = q.where((eb: ExpressionBuilder<ThreadsAliasedDB, "t">) =>
        eb.exists(
          eb
            .selectFrom("learning_follows as lf")
            .select(sql`1`.as("one"))
            .whereRef("lf.thread_id", "=", "t.id")
            .where("lf.user_id", "=", currentUserId),
        ),
      );
    }
  } else if (options.tab === "saved") {
    if (!options.currentUserId) {
      q = q.where(sql<boolean>`1 = 0`);
    } else {
      const currentUserId = options.currentUserId;
      q = q.where((eb: ExpressionBuilder<ThreadsAliasedDB, "t">) =>
        eb.exists(
          eb
            .selectFrom("learning_bookmarks as lb")
            .select(sql`1`.as("one"))
            .whereRef("lb.thread_id", "=", "t.id")
            .where("lb.user_id", "=", currentUserId),
        ),
      );
    }
  } else if (options.tab === "mentions") {
    if (!options.currentUserId) {
      q = q.where(sql<boolean>`1 = 0`);
    } else {
      const currentUserId = options.currentUserId;
      q = q.where((eb: ExpressionBuilder<ThreadsAliasedDB, "t">) =>
        eb.or([
          eb.exists(
            eb
              .selectFrom("learning_mentions as m")
              .select(sql`1`.as("one"))
              .whereRef("m.source_id", "=", "t.id")
              .where("m.source_type", "=", "thread")
              .where("m.mentioned_user_id", "=", currentUserId),
          ),
          eb.exists(
            eb
              .selectFrom("learning_mentions as m")
              .innerJoin("learning_replies as lr", "lr.id", "m.source_id")
              .select(sql`1`.as("one"))
              .whereRef("lr.thread_id", "=", "t.id")
              .where("m.source_type", "=", "reply")
              .where("lr.status", "=", "active")
              .where("m.mentioned_user_id", "=", currentUserId),
          ),
        ]),
      );
    }
  }

  return q;
}

function applyThreadCursor<O>(
  query: SelectQueryBuilder<ThreadsAliasedDB, "t", O>,
  options: ThreadFilterOptions,
): SelectQueryBuilder<ThreadsAliasedDB, "t", O> {
  const cursor = options.pageCursor;
  if (!cursor) return query;
  const sort = normalizeThreadSort(options.sort);
  if (sort === "oldest") {
    return query.where(createdAtIdAscSql("t", cursor, "learning_threads"));
  }
  if (sort === "activity" && cursor.updatedAt) {
    return query.where(updatedAtIdDescSql("t", cursor, "learning_threads"));
  }
  const createdAt = exactCursorTimestamp(
    ["learning_threads"],
    "created_at",
    cursor.id,
    cursor.createdAt,
  );
  if (sort === "replies" && cursor.repliesCount !== undefined) {
    return query.where(
      sql<boolean>`(
        t.replies_count < ${cursor.repliesCount}
        or (t.replies_count = ${cursor.repliesCount} and t.created_at < ${createdAt})
        or (
          t.replies_count = ${cursor.repliesCount}
          and t.created_at = ${createdAt}
          and t.id < ${cursor.id}::uuid
        )
      )`,
    );
  }
  if (sort === "popular" && cursor.engagement !== undefined) {
    return query.where(
      sql<boolean>`(
        (t.likes_count + t.replies_count) < ${cursor.engagement}
        or (
          (t.likes_count + t.replies_count) = ${cursor.engagement}
          and t.created_at < ${createdAt}
        )
        or (
          (t.likes_count + t.replies_count) = ${cursor.engagement}
          and t.created_at = ${createdAt}
          and t.id < ${cursor.id}::uuid
        )
      )`,
    );
  }
  return query.where(createdAtIdDescSql("t", cursor, "learning_threads"));
}

export function createThreadsRepository(): ThreadsRepository {
  return {
    async createThread(db, thread) {
      await db
        .insertInto("learning_threads")
        .values({
          id: thread.id,
          academy_id: thread.academyId,
          course_id: thread.courseId,
          lesson_id: thread.lessonId || null,
          question_assignment_id: thread.codingAssignmentId ?? null,
          coding_assignment_id: thread.assignmentId ?? null,
          user_id: thread.userId,
          kind: thread.kind === "qna" ? "question" : thread.kind,
          title: thread.title,
          content: thread.content,
          plain_text: thread.plainText,
          timestamp_seconds: thread.timestampSeconds,
          visibility: thread.visibility,
          status: "active",
          is_locked: false,
          likes_count: 0,
          replies_count: 0,
        })
        .execute();
    },

    async findThreadById(db, threadId) {
      const row = await db
        .selectFrom("learning_threads as t")
        .leftJoin("users as u", (join) =>
          join.onRef("u.id", "=", "t.user_id").on("u.is_deleted", "=", false),
        )
        .leftJoin("courses as c", "c.id", "t.course_id")
        .leftJoin("course_lessons as cl", "cl.id", "t.lesson_id")
        .select([
          "t.id as id",
          "t.academy_id as academyId",
          "t.course_id as courseId",
          "c.title as courseTitle",
          "t.lesson_id as lessonId",
          "cl.title as lessonTitle",
          "t.question_assignment_id as codingAssignmentId",
          "t.user_id as userId",
          "t.kind as kind",
          "t.title as title",
          "t.content as content",
          "t.plain_text as plainText",
          "t.timestamp_seconds as timestampSeconds",
          "t.visibility as visibility",
          "t.status as status",
          "t.is_locked as isLocked",
          "t.accepted_answer_id as acceptedAnswerId",
          "t.likes_count as likesCount",
          "t.replies_count as repliesCount",
          "t.created_at as createdAt",
          "t.updated_at as updatedAt",
          "u.display_name as authorName",
          "u.username as authorUsername",
          "u.avatar_data_url as authorAvatarUrl",
          authorRoleSql("t.user_id"),
          "u.team_title as authorTitle",
          "t.coding_assignment_id as assignmentId",
        ])
        .where("t.id", "=", threadId)
        .executeTakeFirst();

      return (row as ThreadRowWithAuthor | undefined) ?? null;
    },

    async lockThreadById(db, threadId) {
      const row = await db
        .selectFrom("learning_threads")
        .select("id")
        .where("id", "=", threadId)
        .forUpdate()
        .executeTakeFirst();

      return Boolean(row);
    },

    async listThreads(db, options) {
      let filtered = db.selectFrom("learning_threads as t");
      filtered = applyThreadFilters(filtered, options);
      filtered = applyThreadCursor(filtered, options);

      let query = filtered
        .leftJoin("users as u", (join) =>
          join.onRef("u.id", "=", "t.user_id").on("u.is_deleted", "=", false),
        )
        .leftJoin("courses as c", "c.id", "t.course_id")
        .leftJoin("course_lessons as cl", "cl.id", "t.lesson_id")
        .select([
          "t.id as id",
          "t.academy_id as academyId",
          "t.course_id as courseId",
          "c.title as courseTitle",
          "t.lesson_id as lessonId",
          "cl.title as lessonTitle",
          "t.question_assignment_id as codingAssignmentId",
          "t.user_id as userId",
          "t.kind as kind",
          "t.title as title",
          "t.content as content",
          "t.plain_text as plainText",
          "t.timestamp_seconds as timestampSeconds",
          "t.visibility as visibility",
          "t.status as status",
          "t.is_locked as isLocked",
          "t.accepted_answer_id as acceptedAnswerId",
          "t.likes_count as likesCount",
          "t.replies_count as repliesCount",
          "t.created_at as createdAt",
          "t.updated_at as updatedAt",
          "u.display_name as authorName",
          "u.username as authorUsername",
          "u.avatar_data_url as authorAvatarUrl",
          authorRoleSql("t.user_id"),
          "u.team_title as authorTitle",
        ]);

      if (options.sort === "highest_engagement" || options.sort === "popular") {
        query = query
          .orderBy(
            sql`(${sql.ref("t.likes_count")} + ${sql.ref("t.replies_count")})`,
            "desc",
          )
          .orderBy("t.created_at", "desc")
          .orderBy("t.id", "desc");
      } else if (options.sort === "replies") {
        query = query
          .orderBy("t.replies_count", "desc")
          .orderBy("t.created_at", "desc")
          .orderBy("t.id", "desc");
      } else if (options.sort === "oldest") {
        query = query.orderBy("t.created_at", "asc").orderBy("t.id", "asc");
      } else if (options.sort === "activity") {
        query = query.orderBy("t.updated_at", "desc").orderBy("t.id", "desc");
      } else {
        query = query.orderBy("t.created_at", "desc").orderBy("t.id", "desc");
      }

      query = query.limit(options.limit + 1);
      if (options.offset) query = query.offset(options.offset);
      const rows = await query.execute();
      return rows as ThreadRowWithAuthor[];
    },

    async countThreads(db, options) {
      const row = await applyThreadFilters(
        db.selectFrom("learning_threads as t"),
        options,
      )
        .select(sql<number>`count(*)::int`.as("total"))
        .executeTakeFirst();
      return Number(row?.total ?? 0);
    },

    async listPublicPopularThreads(
      db,
      { academyId, limit, onePerAuthor, threadIds },
    ) {
      if (threadIds && threadIds.length === 0) return [];
      let ranked = db
        .selectFrom("learning_threads as t")
        .innerJoin("courses as c", "c.id", "t.course_id")
        .innerJoin("course_lessons as l", "l.id", "t.lesson_id")
        .innerJoin("course_sections as s", "s.id", "l.section_id")
        .leftJoin("users as u", (join) =>
          join.onRef("u.id", "=", "t.user_id").on("u.is_deleted", "=", false),
        )
        .leftJoin("course_pricing as p", "p.course_id", "c.id")
        .leftJoin("course_access_rules as ar", "ar.course_id", "c.id")
        .select([
          "t.id as id",
          "t.kind as kind",
          "t.title as title",
          sql<string>`left(t.plain_text, 500)`.as("snippet"),
          "u.display_name as authorName",
          "u.username as authorUsername",
          "u.avatar_data_url as authorAvatarUrl",
          "c.id as courseId",
          "l.id as lessonId",
          "c.title as courseTitle",
          "l.title as lessonTitle",
          "t.replies_count as replyCount",
          "t.likes_count as likeCount",
          "t.updated_at as updatedAt",
          // Only orders the outer query; it is not part of the returned row.
          sql<number>`(
            coalesce(t.replies_count, 0) + coalesce(t.likes_count, 0)
          )::int`.as("engagementScore"),
          sql<number>`row_number() over (
            partition by t.user_id
            order by
              (coalesce(t.replies_count, 0) + coalesce(t.likes_count, 0)) desc,
              t.updated_at desc,
              t.id desc
          )`.as("authorRank"),
        ])
        .where("t.academy_id", "=", academyId)
        .where("t.kind", "in", ["comment", "question"])
        .where("t.status", "=", "active")
        .where("t.question_assignment_id", "is", null)
        .where(discussionVisibilityPredicate("t", null, false));
      ranked = threadIds
        ? ranked
            .where("t.id", "in", [...threadIds])
            .where("c.status", "=", "published")
            .where("c.deleted_at", "is", null)
            .where("l.is_published", "=", true)
            .where("l.deleted_at", "is", null)
            .where("s.deleted_at", "is", null)
        : ranked.where(
            publicLessonDiscussionPredicate({
              course: "c",
              lesson: "l",
              section: "s",
              pricing: "p",
              accessRules: "ar",
            }),
          );

      let query = db.selectFrom(ranked.as("r")).selectAll("r");
      if (onePerAuthor) query = query.where("r.authorRank", "=", 1);
      const rows = await query
        .orderBy("r.engagementScore", "desc")
        .orderBy("r.updatedAt", "desc")
        .orderBy("r.id", "desc")
        .limit(threadIds ? threadIds.length : Math.min(40, limit))
        .execute();

      return rows.map(
        ({
          authorRank: _authorRank,
          engagementScore: _engagementScore,
          ...row
        }) => ({
          ...row,
          kind: row.kind as "comment" | "question",
          replyCount: Number(row.replyCount ?? 0),
          likeCount: Number(row.likeCount ?? 0),
          updatedAt:
            row.updatedAt instanceof Date
              ? row.updatedAt
              : new Date(row.updatedAt),
        }),
      );
    },

    async listMentionItems(db, options) {
      let query = createMentionSourceQuery(db);
      query = applyMentionFilters(query, options);
      const direction = options.oldestFirst ? "asc" : "desc";
      let listQuery = query
        .select(mentionWorkspaceSelect)
        .orderBy("m.created_at", direction)
        .orderBy("m.id", direction)
        .limit(options.limit + 1);
      if (options.offset) listQuery = listQuery.offset(options.offset);
      const rows = await listQuery.execute();
      return rows as MentionWorkspaceRow[];
    },

    async countMentionItems(db, options) {
      const row = await applyMentionFilters(createMentionSourceQuery(db), {
        ...options,
        pageCursor: undefined,
      })
        .select(sql<number>`count(*)::int`.as("total"))
        .executeTakeFirst();
      return Number(row?.total ?? 0);
    },

    async updateThread(db, threadId, updates) {
      const updateData: {
        updated_at: Date;
        title?: string | null;
        content?: string;
        plain_text?: string;
        timestamp_seconds?: number | null;
        visibility?: DiscussionVisibility;
      } = {
        updated_at: new Date(),
      };
      if (updates.title !== undefined) updateData.title = updates.title;
      if (updates.content !== undefined) updateData.content = updates.content;
      if (updates.plainText !== undefined)
        updateData.plain_text = updates.plainText;
      if (updates.timestampSeconds !== undefined)
        updateData.timestamp_seconds = updates.timestampSeconds;
      if (updates.visibility !== undefined)
        updateData.visibility = updates.visibility;

      await db
        .updateTable("learning_threads")
        .set(updateData)
        .where("id", "=", threadId)
        .execute();
    },

    async deleteThread(db, threadId) {
      const replyRows = await db
        .selectFrom("learning_replies")
        .select("id")
        .where("thread_id", "=", threadId)
        .execute();

      await db
        .updateTable("learning_threads")
        .set({
          status: "deleted",
          updated_at: new Date(),
        })
        .where("id", "=", threadId)
        .where("status", "!=", "deleted")
        .execute();

      await db
        .updateTable("learning_replies")
        .set({
          status: "deleted",
          updated_at: new Date(),
        })
        .where("thread_id", "=", threadId)
        .where("status", "!=", "deleted")
        .execute();

      await db
        .deleteFrom("learning_follows")
        .where("thread_id", "=", threadId)
        .execute();

      await db
        .deleteFrom("learning_mentions")
        .where("source_type", "=", "thread")
        .where("source_id", "=", threadId)
        .execute();

      const replyIds = replyRows.map((row) => row.id);
      if (replyIds.length > 0) {
        await db
          .deleteFrom("learning_mentions")
          .where("source_type", "=", "reply")
          .where("source_id", "in", replyIds)
          .execute();
      }

      await db
        .updateTable("learning_attachments")
        .set({ status: "deleted" })
        .where((eb) =>
          eb.or([
            eb.and([
              eb("target_type", "=", "thread"),
              eb("target_id", "=", threadId),
            ]),
            eb.and([
              eb("target_type", "=", "reply"),
              eb(
                "target_id",
                "in",
                eb
                  .selectFrom("learning_replies")
                  .select("id")
                  .where("thread_id", "=", threadId),
              ),
            ]),
          ]),
        )
        .where("status", "!=", "deleted")
        .execute();
    },

    async incrementRepliesCount(db, threadId) {
      await db
        .updateTable("learning_threads")
        .set((eb) => ({
          replies_count: eb("replies_count", "+", 1),
          updated_at: new Date(),
        }))
        .where("id", "=", threadId)
        .execute();
    },

    async recountReplies(db, threadId) {
      // Locked first, in a statement of its own: the count after it then sees
      // every change to the count that was waited for.
      await db
        .selectFrom("learning_threads")
        .select("id")
        .where("id", "=", threadId)
        .forUpdate()
        .execute();
      await db
        .updateTable("learning_threads")
        .set((eb) => ({
          replies_count: eb
            .selectFrom("learning_replies")
            .select(sql<number>`count(*)::int`.as("count"))
            .where("thread_id", "=", threadId)
            .where("status", "=", "active"),
        }))
        .where("id", "=", threadId)
        .execute();
    },

    async incrementLikesCount(db, threadId, delta) {
      await db
        .updateTable("learning_threads")
        .set((eb) => ({
          likes_count: sql`GREATEST(0, ${eb.ref("likes_count")} + ${delta})`,
        }))
        .where("id", "=", threadId)
        .execute();
    },

    async setAcceptedAnswer(db, threadId, replyId) {
      await db
        .updateTable("learning_threads")
        .set({
          accepted_answer_id: replyId,
        })
        .where("id", "=", threadId)
        .execute();
    },

    async findLockOwner(db, threadId) {
      const row = await db
        .selectFrom("learning_threads")
        .select("locked_by_user_id")
        .where("id", "=", threadId)
        .where("is_locked", "=", true)
        .executeTakeFirst();
      return row?.locked_by_user_id ?? null;
    },

    async setLocked(db, threadId, isLocked, lockedByUserId) {
      await db
        .updateTable("learning_threads")
        .set({
          is_locked: isLocked,
          locked_by_user_id: isLocked ? lockedByUserId : null,
        })
        .where("id", "=", threadId)
        .execute();
    },

    async setPinned(db, threadId, byUserId) {
      await db
        .updateTable("learning_threads")
        .set({
          pinned_at: byUserId ? new Date() : null,
          pinned_by_user_id: byUserId,
        })
        .where("id", "=", threadId)
        .execute();
    },

    async setHearted(db, threadId, byUserId) {
      await db
        .updateTable("learning_threads")
        .set({
          hearted_at: byUserId ? new Date() : null,
          hearted_by_user_id: byUserId,
        })
        .where("id", "=", threadId)
        .execute();
    },

    async listThreadMarks(db, threadIds) {
      if (threadIds.length === 0) return [];
      return await db
        .selectFrom("learning_threads as t")
        .leftJoin("users as hu", (join) =>
          join
            .onRef("hu.id", "=", "t.hearted_by_user_id")
            .on("hu.is_deleted", "=", false),
        )
        .select([
          "t.id as id",
          "t.pinned_at as pinnedAt",
          "t.hearted_at as heartedAt",
          "hu.display_name as hearterName",
          "hu.avatar_data_url as hearterAvatarUrl",
        ])
        .where("t.id", "in", threadIds)
        .where((eb) =>
          eb.or([
            eb("t.pinned_at", "is not", null),
            eb("t.hearted_at", "is not", null),
          ]),
        )
        .execute();
    },

    async setStatus(db, threadId, status) {
      await db
        .updateTable("learning_threads")
        .set({
          status,
        })
        .where("id", "=", threadId)
        .execute();
    },

    async listThreadLikes(db, userId, threadIds) {
      if (threadIds.length === 0) return [];
      return db
        .selectFrom("learning_likes")
        .select([
          "target_id",
          sql<DiscussionReactionType>`coalesce(reaction_type, 'like')`.as(
            "reaction_type",
          ),
        ])
        .where("user_id", "=", userId)
        .where("target_type", "=", "thread")
        .where("target_id", "in", [...threadIds])
        .execute();
    },

    async listTopThreadReactions(db, threadIds) {
      if (threadIds.length === 0) return new Map();
      const rows = await db
        .selectFrom("learning_likes")
        .select([
          "target_id",
          sql<DiscussionReactionType>`coalesce(reaction_type, 'like')`.as(
            "reaction_type",
          ),
          sql<number>`count(*)::int`.as("count"),
        ])
        .where("target_type", "=", "thread")
        .where("target_id", "in", [...threadIds])
        .groupBy(["target_id", sql`coalesce(reaction_type, 'like')`])
        .orderBy("count", "desc")
        .execute();

      const map = new Map<string, DiscussionReactionType[]>();
      for (const row of rows) {
        const list = map.get(row.target_id) ?? [];
        if (list.length < 3) {
          list.push(row.reaction_type);
          map.set(row.target_id, list);
        }
      }
      return map;
    },

    async listLessonNumbers(db, lessonIds) {
      const result = await sql<{
        id: string;
        lessonNumber: number;
        courseSlug: string;
      }>`
        select numbered.id, numbered.lesson_number::int as "lessonNumber",
          c.slug as "courseSlug"
        from (
          select
            l.id,
            l.course_id,
            row_number() over (
              partition by l.course_id
              order by s.position, l.position, l.id
            ) as lesson_number
          from course_lessons l
          join course_sections s on s.id = l.section_id
          where l.deleted_at is null
            and s.deleted_at is null
            and l.is_published = true
            and l.course_id in (
              select course_id from course_lessons
              where id in (${sql.join([...lessonIds])})
            )
        ) numbered
        join courses c on c.id = numbered.course_id
        where numbered.id in (${sql.join([...lessonIds])})
      `.execute(db);
      return result.rows;
    },

    async listQuestionThreadPlaces(db, threadIds) {
      if (threadIds.length === 0) return [];
      return db
        .selectFrom("learning_threads as t")
        .innerJoin("courses as c", "c.id", "t.course_id")
        .select([
          "t.id as id",
          "t.question_assignment_id as codingAssignmentId",
          "c.slug as courseSlug",
        ])
        .where("t.id", "in", [...threadIds])
        .where("t.question_assignment_id", "is not", null)
        .execute();
    },

    async listViewerLikes(db, userId, targetIds) {
      if (targetIds.length === 0) return [];
      return db
        .selectFrom("learning_likes")
        .select([
          "target_type",
          "target_id",
          sql<DiscussionReactionType>`coalesce(reaction_type, 'like')`.as(
            "reaction_type",
          ),
        ])
        .where("user_id", "=", userId)
        .where("target_type", "in", ["thread", "reply", "note"])
        .where("target_id", "in", [...targetIds])
        .execute();
    },

    async listTopWorkspaceReactions(db, targetIds) {
      if (targetIds.length === 0) return new Map();
      const rows = await db
        .selectFrom("learning_likes")
        .select([
          "target_id",
          sql<DiscussionReactionType>`coalesce(reaction_type, 'like')`.as(
            "reaction_type",
          ),
          sql<number>`count(*)::int`.as("count"),
        ])
        .where("target_id", "in", [...targetIds])
        .groupBy(["target_id", sql`coalesce(reaction_type, 'like')`])
        .orderBy("count", "desc")
        .execute();

      const map = new Map<string, DiscussionReactionType[]>();
      for (const row of rows) {
        const list = map.get(row.target_id) ?? [];
        if (list.length < 3) {
          list.push(row.reaction_type);
          map.set(row.target_id, list);
        }
      }
      return map;
    },

    async listThreadBookmarks(db, userId, threadIds) {
      return db
        .selectFrom("learning_bookmarks")
        .select("thread_id")
        .where("user_id", "=", userId)
        .where("thread_id", "in", [...threadIds])
        .execute();
    },

    async listThreadFollows(db, userId, threadIds) {
      return db
        .selectFrom("learning_follows")
        .select("thread_id")
        .where("user_id", "=", userId)
        .where("thread_id", "in", [...threadIds])
        .execute();
    },

    async listNoteBookmarks(db, userId, noteIds) {
      return db
        .selectFrom("learning_bookmarks")
        .select("note_id")
        .where("user_id", "=", userId)
        .where("note_id", "in", [...noteIds])
        .execute();
    },

    async attachOwnedUploads(db, { attachmentIds, ownerId, threadId }) {
      await db
        .updateTable("learning_attachments")
        .set({
          target_type: "thread",
          target_id: threadId,
        })
        .where("id", "in", attachmentIds)
        .where("owner_id", "=", ownerId)
        .where("status", "=", "ready")
        .where("target_id", "is", null)
        .execute();
    },

    async listWorkspaceNotes(db, options) {
      let notesQuery = filterWorkspaceNotes(db, options);

      if (options.pageCursor) {
        notesQuery = notesQuery.where(
          options.sort === "activity"
            ? updatedAtIdDescSql("n", options.pageCursor, "learning_notes")
            : options.sort === "oldest"
              ? createdAtIdAscSql("n", options.pageCursor, "learning_notes")
              : createdAtIdDescSql("n", options.pageCursor, "learning_notes"),
        );
      }

      notesQuery =
        options.sort === "activity"
          ? notesQuery
              .orderBy("n.updated_at", "desc")
              .orderBy("n.id", "desc")
              .limit(options.limit + 1)
          : options.sort === "oldest"
            ? notesQuery
                .orderBy("n.created_at", "asc")
                .orderBy("n.id", "asc")
                .limit(options.limit + 1)
            : notesQuery
                .orderBy("n.created_at", "desc")
                .orderBy("n.id", "desc")
                .limit(options.limit + 1);
      if (options.offset) notesQuery = notesQuery.offset(options.offset);

      return notesQuery.execute();
    },

    async countWorkspaceNotes(db, options) {
      const row = await filterWorkspaceNotes(db, options)
        .clearSelect()
        .select(sql<number>`count(*)::int`.as("total"))
        .executeTakeFirst();
      return Number(row?.total ?? 0);
    },

    async countActiveRepliesByParent(db, replyIds) {
      return db
        .selectFrom("learning_replies")
        .select("parent_reply_id")
        .select(sql<number>`count(*)::int`.as("count"))
        .where("parent_reply_id", "in", replyIds)
        .where("status", "=", "active")
        .groupBy("parent_reply_id")
        .execute();
    },

    async lockAcceptedAnswer(db, threadId) {
      return db
        .selectFrom("learning_threads")
        .select(["id", "accepted_answer_id as acceptedAnswerId"])
        .where("id", "=", threadId)
        .forUpdate()
        .executeTakeFirst();
    },
  };
}
