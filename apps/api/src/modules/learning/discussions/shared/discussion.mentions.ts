import crypto from "node:crypto";
import type { Database, DatabaseExecutor } from "@veolms/database";
import { countInWindow } from "@veolms/api-core";
import type {
  DiscussionVisibility,
  EngagementTargetType,
} from "@veolms/contracts";
import { findMentions } from "@veolms/contracts/username-rules";
import type { Kysely, Transaction } from "kysely";
import {
  createOutboxService,
  type OutboxService,
} from "../../../../events/outbox.service.ts";
import { extractPlainText } from "./discussion.utils.ts";
import { DISCUSSION_CONSTANTS } from "./discussion.constants.ts";
import {
  createDiscussionAccess,
  type DiscussionAccess,
} from "./discussion.access.ts";
import { createDiscussionRepository } from "./discussion.repository.ts";
import {
  commentDeepLink,
  findReplyAuthorAndText,
  findThreadNotificationContext,
  type ThreadNotificationContext,
} from "./discussion-notification.context.ts";

export { isCourseParticipant } from "./discussion.repository.ts";

const MAX_ACTOR_NAME = 255;
const MAX_CONTEXT = 1000;
const MAX_TITLE = 255;
const HOUR_MS = 60 * 60 * 1000;
/**
 * What a notification calls a thread about a coding question. It quotes no
 * post and no title: the receiver may not have solved the question.
 */
export const QUESTION_THREAD_LABEL = "a problem's discussion";

const discussionRepo = createDiscussionRepository();
const discussionAccess = createDiscussionAccess();

export function createDiscussionOutbox(): OutboxService {
  return createOutboxService();
}

/**
 * The different "@name"s of a post, each as the usernames it may be, the
 * likeliest first (see `findMentions`).
 */
function extractMentions(content: string): string[][] {
  const mentions = new Map<string, string[]>();
  for (const { candidates } of findMentions(extractPlainText(content))) {
    mentions.set(candidates[0]!, candidates);
  }
  return [...mentions.values()];
}

/**
 * Who the mentions name: for each, the first of its usernames that is a
 * member's (the one the web app links), if they take part in the course.
 */
async function resolveMentionedUserIds(
  db: DatabaseExecutor,
  mentions: readonly string[][],
  courseId: string,
): Promise<string[]> {
  if (mentions.length === 0) return [];

  const members = new Map(
    (
      await discussionRepo.listMembersByUsername(
        db,
        [...new Set(mentions.flat())],
        courseId,
      )
    ).map((member) => [member.username, member]),
  );
  return mentions.flatMap((candidates) => {
    const name = candidates.find((candidate) => members.has(candidate));
    const member = name === undefined ? undefined : members.get(name);
    return member?.inCourse ? [member.id] : [];
  });
}

export async function withWriteTransaction<T>(
  db: DatabaseExecutor,
  work: (trx: Transaction<Database>) => Promise<T>,
): Promise<T> {
  if ((db as { isTransaction?: boolean }).isTransaction) {
    return work(db as Transaction<Database>);
  }
  return (db as Kysely<Database>).transaction().execute(work);
}

function clamp(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max);
}

function mentionContext(plainText: string): string {
  const snippet = plainText.trim().replace(/\s+/g, " ");
  if (!snippet) return "You were mentioned in a discussion.";
  return clamp(snippet, MAX_CONTEXT);
}

/** A comment's text on one line, clamped, or null when it has none. */
function snippetOf(plainText: string, max: number): string | null {
  const snippet = plainText.trim().replace(/\s+/g, " ");
  return snippet ? clamp(snippet, max) : null;
}

/**
 * The lecture and course a comment is under, and when it was posted, for
 * the emails. Keys without a value are left out: the event payload is JSON.
 */
function emailContextOf(
  thread: ThreadNotificationContext | undefined,
  occurredAt: Date,
): Record<string, string> {
  const context: Record<string, string> = {
    occurredAt: occurredAt.toISOString(),
  };
  const lessonTitle = thread?.lessonTitle?.trim();
  const courseTitle = thread?.courseTitle?.trim();
  if (lessonTitle) context.lessonTitle = clamp(lessonTitle, MAX_TITLE);
  if (courseTitle) context.courseTitle = clamp(courseTitle, MAX_TITLE);
  return context;
}

export async function resolveDeepLink(
  db: DatabaseExecutor,
  courseId: string,
  target:
    | string
    | {
        type: "question";
        assignmentId: string;
        threadId: string;
        replyId?: string | null;
      }
    | {
        type: "note";
        noteId: string;
        lessonId: string;
      },
): Promise<string> {
  const course = await discussionRepo.findCourseSlug(db, courseId);
  if (course?.slug) {
    if (typeof target === "string") {
      return `/learn/${encodeURIComponent(course.slug)}?thread=${target}`;
    }
    if (target.type === "question") {
      const reply = target.replyId ? `&reply=${target.replyId}` : "";
      return `/practice/${encodeURIComponent(course.slug)}/${target.assignmentId}?panel=discussion&thread=${target.threadId}${reply}`;
    }
    return `/learn/${encodeURIComponent(course.slug)}?lessonId=${encodeURIComponent(target.lessonId)}&noteId=${encodeURIComponent(target.noteId)}`;
  }
  return "/discussions";
}

export async function resolveActorName(
  db: DatabaseExecutor,
  userId: string,
): Promise<string> {
  const user = await discussionRepo.findUserNames(db, userId);
  const name =
    user?.display_name?.trim() || user?.username?.trim() || "Someone";
  return clamp(name, MAX_ACTOR_NAME);
}

export async function syncMentionsAndNotify(
  db: Transaction<Database>,
  outbox: OutboxService,
  input:
    | {
        sourceType: "thread" | "reply";
        sourceId: string;
        actorUserId: string;
        content: string;
        extraUserIds?: readonly string[];
        courseId: string;
        threadId: string;
        plainText?: string;
        /** The thread just became public: its mentions were not told yet. */
        becamePublic?: boolean;
        /** For a reply to a reply: the reply it answers. */
        replyToReplyId?: string | null;
        /** The caller's rules; a question's thread needs theirs. */
        access?: DiscussionAccess;
      }
    | {
        sourceType: "note";
        sourceId: string;
        actorUserId: string;
        content: string;
        extraUserIds?: readonly string[];
        courseId: string;
        lessonId: string;
        plainText?: string;
        visibility: DiscussionVisibility;
        /** The note just became public: its mentions were not told yet. */
        becamePublic?: boolean;
      },
): Promise<void> {
  const mentions = extractMentions(input.content).slice(
    0,
    DISCUSSION_CONSTANTS.MAX_MENTIONS_PER_POST,
  );
  const mentionedIds = new Set<string>();

  if (mentions.length > 0) {
    const resolvedIds = await resolveMentionedUserIds(
      db,
      mentions,
      input.courseId,
    );
    for (const userId of resolvedIds) mentionedIds.add(userId);
  }

  // The author of the reply answered is told of the answer, named or not.
  const replyTargetIds = new Set<string>();
  for (const extraId of input.extraUserIds ?? []) {
    if (!extraId || mentionedIds.has(extraId)) continue;
    mentionedIds.add(extraId);
    replyTargetIds.add(extraId);
  }

  mentionedIds.delete(input.actorUserId);

  const existing = await discussionRepo.listMentionsBySource(
    db,
    input.sourceType,
    input.sourceId,
  );

  const keepIds = mentionedIds;
  const removedIds = existing
    .filter((row) => !keepIds.has(row.mentioned_user_id))
    .map((row) => row.id);
  const alreadyMentioned = new Set(
    existing.map((row) => row.mentioned_user_id),
  );
  const addedIds = [...keepIds].filter((id) => !alreadyMentioned.has(id));

  if (removedIds.length > 0) {
    await discussionRepo.deleteMentionsByIds(db, removedIds);
  }

  const actorName = await resolveActorName(db, input.actorUserId);
  // A comment or reply links to the lecture with the comment highlighted
  // (and the reply on top of it); a note to the note, as before.
  const thread =
    input.sourceType === "note"
      ? undefined
      : await findThreadNotificationContext(db, input.threadId);
  const assignmentId = thread?.codingAssignmentId ?? null;
  const context = assignmentId
    ? `In ${QUESTION_THREAD_LABEL}.`
    : mentionContext(input.plainText ?? extractPlainText(input.content));
  const access =
    (input.sourceType === "note" ? undefined : input.access) ??
    discussionAccess;
  const canStillRead = (userId: string) =>
    access.canStillReach(db, userId, {
      courseId: input.courseId,
      codingAssignmentId: assignmentId,
    });
  const deepLink =
    input.sourceType === "note"
      ? await resolveDeepLink(db, input.courseId, {
          type: "note",
          noteId: input.sourceId,
          lessonId: input.lessonId,
        })
      : assignmentId
        ? await resolveDeepLink(db, input.courseId, {
            type: "question",
            assignmentId,
            threadId: input.threadId,
            replyId: input.sourceType === "reply" ? input.sourceId : null,
          })
        : thread
          ? commentDeepLink({
              courseSlug: thread.courseSlug,
              threadId: input.threadId,
              lessonId: thread.lessonId,
              replyId: input.sourceType === "reply" ? input.sourceId : null,
            })
          : await resolveDeepLink(db, input.courseId, input.threadId);
  const occurredAt = new Date();
  const emailContext =
    input.sourceType === "note"
      ? {}
      : emailContextOf(
          // The lesson's name may give a hidden pattern away.
          thread && assignmentId ? { ...thread, lessonTitle: null } : thread,
          occurredAt,
        );

  // 1. Record new @mentions
  const insertedIds: string[] = [];
  for (const mentionedUserId of addedIds) {
    const inserted = await discussionRepo.insertMention(db, {
      id: crypto.randomUUID(),
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      mentionedUserId,
    });
    if (inserted) insertedIds.push(mentionedUserId);
  }

  // 2. Notify them: only of a public post. An unlisted or private one is
  // listed to nobody else, so it could carry email to classmates unnoticed.
  // At most once for each post and person, whatever is edited, hidden or
  // shared again later (the dedupe key), and no more than an hour's
  // allowance for each author.
  const visibility =
    input.sourceType === "note" ? input.visibility : thread?.visibility;
  const toNotify =
    visibility !== "public"
      ? []
      : input.sourceType !== "reply" && input.becamePublic
        ? [...keepIds]
        : insertedIds;
  const notifiedIds = new Set<string>();
  for (const mentionedUserId of toNotify) {
    if (!(await canStillRead(mentionedUserId))) continue;
    if (!replyTargetIds.has(mentionedUserId)) {
      const { current } = await countInWindow(
        db,
        `mention notifications|${input.actorUserId}`,
        HOUR_MS,
      );
      if (current > DISCUSSION_CONSTANTS.MAX_MENTION_NOTIFICATIONS_PER_HOUR) {
        continue;
      }
    }

    notifiedIds.add(mentionedUserId);
    await outbox.publish(db, {
      type: "user.mentioned",
      version: 1,
      dedupeKey: `user.mentioned:${input.sourceType}:${input.sourceId}:${mentionedUserId}`,
      occurredAt,
      payload: {
        recipientUserId: mentionedUserId,
        actorName,
        context,
        deepLink,
        ...emailContext,
        ...(input.sourceType === "reply" ? { inReply: true } : {}),
      },
    });
  }

  // 3. If this is a new reply, notify thread author and followers
  if (input.sourceType === "reply") {
    const [followers, repliedTo] = await Promise.all([
      discussionRepo.listThreadFollowerIds(db, input.threadId),
      input.replyToReplyId
        ? findReplyAuthorAndText(db, input.replyToReplyId)
        : Promise.resolve(undefined),
    ]);

    const subscriberIds = new Set<string>();

    // Add thread author
    if (thread?.authorId && thread.authorId !== input.actorUserId) {
      subscriberIds.add(thread.authorId);
    }

    // Add thread followers
    for (const follower of followers) {
      if (follower.user_id !== input.actorUserId) {
        subscriberIds.add(follower.user_id);
      }
    }

    // Add parent reply author if direct reply
    for (const extraId of input.extraUserIds ?? []) {
      if (extraId && extraId !== input.actorUserId) {
        subscriberIds.add(extraId);
      }
    }

    // Exclude users already notified via @mention: now, or when the reply
    // was written (this is an edit of it)
    for (const mentionedId of [...notifiedIds, ...alreadyMentioned]) {
      subscriberIds.delete(mentionedId);
    }

    // Comments have no title. The old "Discussion Thread" stand-in ended up
    // in subjects ("New reply on Discussion Thread"); the comment's own
    // words say which one it is.
    const commentSnippet =
      thread && !assignmentId ? snippetOf(thread.plainText, 1000) : null;
    const threadTitle = assignmentId
      ? QUESTION_THREAD_LABEL
      : clamp(
          thread?.title?.trim() || commentSnippet || "a discussion",
          MAX_TITLE,
        );
    const repliedToSnippet =
      repliedTo && !assignmentId ? snippetOf(repliedTo.plainText, 1000) : null;
    for (const subscriberUserId of subscriberIds) {
      if (!(await canStillRead(subscriberUserId))) {
        continue;
      }
      // The reply is under the comment, answering it or a reply in it. The
      // comment's author, and whoever wrote the reply answered, are told it
      // was theirs and shown it. Anyone else follows the discussion, and is
      // shown the comment.
      const ownsAnswered =
        repliedTo?.authorId === subscriberUserId ||
        thread?.authorId === subscriberUserId;
      const originalSnippet =
        repliedTo && repliedTo.authorId === subscriberUserId
          ? repliedToSnippet
          : commentSnippet;
      await outbox.publish(db, {
        type: "discussion.reply_created",
        version: 1,
        dedupeKey: `discussion.reply_created:${input.sourceId}:${subscriberUserId}`,
        occurredAt,
        payload: {
          recipientUserId: subscriberUserId,
          actorName,
          threadTitle,
          replySnippet: context,
          deepLink,
          ...emailContext,
          recipientRole: ownsAnswered ? "author" : "follower",
          ...(originalSnippet ? { originalSnippet } : {}),
        },
      });
    }
  }
}
