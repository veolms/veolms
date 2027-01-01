import type { DatabaseExecutor } from "@veolms/database";
import { sql } from "kysely";
import type { RawBuilder } from "kysely";
import { ADMIN_ROLE } from "../../../auth/index.ts";
import { hasAcademyPermission } from "../../../authorization/index.ts";
import {
  createAccessService,
  type AccessService,
} from "../../../access/index.ts";
import { DiscussionErrors } from "./discussion.errors.ts";
import type {
  DiscussionAccess,
  DiscussionActor,
  ThreadAccessTarget,
  ThreadView,
} from "./discussion.access.ts";
import { createDiscussionRepository } from "./discussion.repository.ts";

export interface LessonDiscussionReadAccess {
  /** Whether the caller may see authenticated-only discussion state such as notes. */
  canReadPrivateState: boolean;
  /** Whether the caller is an administrator or the course's creator. */
  canModerate: boolean;
}

export interface PublicLessonDiscussionSqlAliases {
  course: string;
  lesson: string;
  section: string;
  pricing: string;
  /** The course's access rules row (left-joined; a course may have none). */
  accessRules: string;
}

/**
 * The visibility rule of public discovery queries (discussions shown outside
 * their lesson, such as a home page's popular ones): the course is published,
 * the lesson is published and not deleted, the section is not deleted, and
 * the course is free or the lesson is previewable. Reading a lesson's own
 * discussions is wider than this, see `assertCanReadLesson`.
 *
 * "Free" means open: free and not access-restricted. A restricted course
 * needs a grant even when it costs nothing, so its discussions are not
 * offered for discovery either.
 */
export function publicLessonDiscussionPredicate({
  course,
  lesson,
  section,
  pricing,
  accessRules,
}: PublicLessonDiscussionSqlAliases): RawBuilder<boolean> {
  return sql<boolean>`(
    ${sql.ref(`${course}.status`)} = 'published'
    and ${sql.ref(`${course}.deleted_at`)} is null
    and ${sql.ref(`${lesson}.is_published`)} = true
    and ${sql.ref(`${lesson}.deleted_at`)} is null
    and ${sql.ref(`${section}.deleted_at`)} is null
    and (
      ${sql.ref(`${lesson}.is_preview`)} = true
      or (
        ${sql.ref(`${pricing}.pricing_type`)} = 'free'
        and ${sql.ref(`${accessRules}.access_type`)} is distinct from 'restricted'
      )
    )
  )`;
}

export interface LessonDiscussionAccess {
  assertCanReadLesson(
    db: DatabaseExecutor,
    input: {
      courseId: string;
      lessonId: string;
      actor: DiscussionActor | null;
    },
  ): Promise<LessonDiscussionReadAccess>;
}

export function createLessonDiscussionAccess(options?: {
  access?: AccessService;
}): LessonDiscussionAccess {
  const access = options?.access ?? createAccessService();
  const discussionRepo = createDiscussionRepository();

  /** Whoever may read a draft course's or a draft lesson's discussion. */
  async function readsUnpublished(
    db: DatabaseExecutor,
    actor: DiscussionActor | null,
    moderates: boolean,
  ): Promise<boolean> {
    if (moderates) return true;
    if (!actor) return false;
    if (actor.roles.some((role) => role.toLowerCase() === ADMIN_ROLE)) {
      return true;
    }
    return (
      (await hasAcademyPermission(db, actor.userId, "course.preview")) ||
      (await hasAcademyPermission(db, actor.userId, "discussion.read"))
    );
  }

  return {
    async assertCanReadLesson(db, { courseId, lessonId, actor }) {
      const lesson = await discussionRepo.findLessonReadTarget(db, {
        courseId,
        lessonId,
      });

      if (!lesson) {
        throw DiscussionErrors.notFound("Lesson discussion");
      }

      const isCourseOwner = Boolean(
        actor && lesson.courseCreatorId === actor.userId,
      );
      const moderates =
        isCourseOwner ||
        (await hasAcademyPermission(db, actor?.userId, "discussion.moderate"));

      // A published lesson of a course learners may be shown (an archived
      // course's to those who hold access to it). A draft course or a draft
      // lesson opens on the lesson page to its creator, an admin and a
      // reviewer who previews every course (`viewerIsCourseStaff`), so its
      // discussion opens to them too, and to staff who read or moderate
      // every course's discussions; to anyone else it is not there.
      const openToLearners =
        lesson.isPublished &&
        (await access.isCourseOpenToLearner(db, actor?.userId, {
          id: courseId,
          status: lesson.courseStatus,
        }));
      if (!openToLearners && !(await readsUnpublished(db, actor, moderates))) {
        throw DiscussionErrors.notFound("Lesson discussion");
      }

      if (moderates) {
        return { canReadPrivateState: true, canModerate: true };
      }

      // "View discussions" for every course reads a lesson's discussion as a
      // member of the course does; hidden posts stay with moderators.
      if (
        actor &&
        ((await hasAcademyPermission(db, actor.userId, "discussion.read")) ||
          // A TA, in a published lesson only (drafts are never theirs).
          (openToLearners &&
            (await hasAcademyPermission(
              db,
              actor.userId,
              "discussion.respond",
            ))) ||
          (await access.hasActiveAccess(db, actor.userId, courseId)))
      ) {
        return { canReadPrivateState: true, canModerate: false };
      }

      // Anyone may read the discussions of a published lesson of a published
      // course, signed in or not, with access to the course or without. They
      // are read-only to such a reader: taking part (posting, replying,
      // reacting) is checked where it happens and still needs access, and
      // private state such as notes stays with those who have it. A reviewer
      // reading a draft's discussion is answered the same way.
      return { canReadPrivateState: false, canModerate: false };
    },
  };
}

/** Who may read one thread by its id, and how much: every such read asks here. */
export async function assertCanReadThread(
  db: DatabaseExecutor,
  {
    lessonAccess,
    courseAccess,
  }: {
    lessonAccess: LessonDiscussionAccess;
    courseAccess: DiscussionAccess;
  },
  actor: DiscussionActor | null,
  thread: ThreadAccessTarget & { lessonId: string | null },
  reply?: { userId: string },
): Promise<{ canReadPrivateState: boolean; view: ThreadView }> {
  // A question's thread is read by its question's rule, never the lesson's.
  const lesson =
    thread.lessonId && !thread.codingAssignmentId
      ? await lessonAccess.assertCanReadLesson(db, {
          courseId: thread.courseId,
          lessonId: thread.lessonId,
          actor,
        })
      : null;
  if (lesson?.canReadPrivateState) {
    // The lesson check has already established course access.
    courseAccess.assertThreadVisibleToMember(
      actor!,
      thread,
      lesson.canModerate,
    );
    return { canReadPrivateState: true, view: "full" };
  }
  if (lesson) {
    courseAccess.assertThreadIsActive(thread);
    if (thread.visibility !== "public") {
      throw DiscussionErrors.threadNotFound();
    }
    return { canReadPrivateState: false, view: "full" };
  }
  if (!actor) {
    throw thread.codingAssignmentId
      ? DiscussionErrors.threadNotFound()
      : DiscussionErrors.unauthorized();
  }
  const view = await courseAccess.assertCanAccessThread(
    db,
    actor,
    thread,
    reply,
  );
  return { canReadPrivateState: true, view };
}
