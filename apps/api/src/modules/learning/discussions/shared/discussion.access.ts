import { cacheTags, createCache } from "@veolms/api-core";
import type { DatabaseExecutor } from "@veolms/database";
import type { DiscussionVisibility } from "@veolms/contracts";
import { findCourseSettings } from "../../../courses/index.ts";
import {
  createAccessService,
  isOpenFreeCourse,
} from "../../../access/index.ts";
import { hasAcademyPermission } from "../../../authorization/index.ts";
import { AppError, httpError } from "../../../../lib/errors.ts";
import type {
  QuestionPosts,
  QuestionPostsAccess,
} from "../../../coding-practice/challenge/question-posts.service.ts";
import { DiscussionErrors } from "./discussion.errors.ts";
import { createDiscussionRepository } from "./discussion.repository.ts";

/**
 * Every published course with its price and access rule: read by every
 * notes, threads, workspace and bookmarks listing to find the free courses
 * a learner may read. The same for everyone; any course change clears it
 * (`catalog`).
 */
const publishedCourseOpenness = createCache<
  Awaited<
    ReturnType<
      ReturnType<
        typeof createDiscussionRepository
      >["listPublishedCourseOpenness"]
    >
  >
>({
  name: "discussions.published-course-openness",
  ttlMs: 5 * 60_000,
  maxBytes: 4 * 1024 * 1024,
});

// "Is this course open to a signed-in learner who holds no grant" is asked
// of `isOpenFreeCourse`, the rule lesson playback, quizzes and the course
// overview use: free and not access-restricted. It used to be written out
// here as "not restricted and not paid", which also opened a published
// course that has no pricing row; the shared rule does not. Both the
// single-course check in `canAccessCourse` and the bulk listing in
// `listAccessibleCourseIds` read the two columns and ask the same function,
// so they cannot drift from each other or from the rest of the API.

export interface DiscussionActor {
  userId: string;
  roles: readonly string[];
}

export interface ThreadAccessTarget {
  userId: string;
  courseId: string;
  visibility: string;
  status?: string;
  isLocked?: boolean;
  /** Set on a thread about a coding question: read by the question's rule. */
  codingAssignmentId: string | null;
}

/**
 * How much of a thread the viewer reads. `covered` leaves out other people's
 * code; `closed` leaves only the viewer's own posts, in their own thread.
 */
export type ThreadView = "full" | "covered" | "closed";

const VIEW_OF_STATE = {
  open: "full",
  covered: "covered",
  closed: "closed",
} as const;

export interface NoteAccessTarget {
  userId: string;
  courseId: string;
  visibility: DiscussionVisibility;
}

export interface DiscussionAccess {
  canAccessCourse(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    courseId: string,
  ): Promise<boolean>;
  assertCanAccessCourse(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    courseId: string,
  ): Promise<void>;
  assertCanParticipateInCourse(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    courseId: string,
  ): Promise<void>;
  assertNotesEnabled(db: DatabaseExecutor, courseId: string): Promise<void>;
  assertThreadKindEnabled(
    db: DatabaseExecutor,
    courseId: string,
    kind: string,
  ): Promise<void>;
  /** With `reply`, whether that reply in the thread may be seen too. */
  assertCanAccessThread(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    thread: ThreadAccessTarget,
    reply?: { userId: string },
  ): Promise<ThreadView>;
  /**
   * `assertCanParticipateInCourse`, except on a question's thread: whoever
   * may practise it takes part, joined or not (`assertCanAccessThread` asks).
   */
  assertCanParticipateInThread(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    thread: ThreadAccessTarget,
  ): Promise<void>;
  /**
   * What the viewer may read about one coding question. Throws when they may
   * not practise it and are not staff who read every post of its course.
   */
  questionDiscussion(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    assignmentId: string,
  ): Promise<QuestionPostsAccess>;
  /** `questionDiscussion` for someone who posts there: refused while closed. */
  assertCanPostAboutQuestion(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    assignmentId: string,
  ): Promise<QuestionPostsAccess>;
  /** Whether a mention or a reply in this thread may still be sent to them. */
  canStillReach(
    db: DatabaseExecutor,
    userId: string,
    thread: { courseId: string; codingAssignmentId: string | null },
  ): Promise<boolean>;
  /**
   * The thread-level half of `assertCanAccessThread`, for a caller that has
   * already established the actor's access to the thread's course and knows
   * whether the actor moderates it. Reads nothing.
   */
  assertThreadVisibleToMember(
    actor: DiscussionActor,
    thread: ThreadAccessTarget,
    canModerate: boolean,
  ): void;
  assertCanAccessNote(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    note: NoteAccessTarget,
    maskedNotFoundError?: unknown,
  ): Promise<void>;
  assertThreadIsActive(thread: ThreadAccessTarget): void;
  assertReplyIsActive(reply: { status?: string }): void;
  assertThreadNotLocked(thread: ThreadAccessTarget): void;
  assertNotSuspended(
    db: DatabaseExecutor,
    userId: string,
    courseId: string,
    kind: string,
  ): Promise<void>;
  listAccessibleCourseIds(
    db: DatabaseExecutor,
    actor: DiscussionActor,
  ): Promise<readonly string[] | "all">;
  /**
   * Courses whose discussions the actor may see as staff (everyone's
   * threads, moderation reports): every course for an admin, otherwise only
   * the courses the actor created.
   */
  listModeratableCourseIds(
    db: DatabaseExecutor,
    actor: DiscussionActor,
  ): Promise<readonly string[] | "all">;
  /**
   * Courses whose discussions the actor reads as staff (everyone's threads,
   * read-only): every course with discussion.read or discussion.moderate
   * held for every course, otherwise the courses the actor created.
   * Moderating is still `canModerateCourse`'s.
   */
  listStaffReadableCourseIds(
    db: DatabaseExecutor,
    actor: DiscussionActor,
  ): Promise<readonly string[] | "all">;
  canModerateCourse(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    courseId: string,
  ): Promise<boolean>;
  assertCanModerateCourse(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    courseId: string,
  ): Promise<void>;
  assertCanModeratePlatform(
    db: DatabaseExecutor,
    actor: DiscussionActor,
  ): Promise<void>;
}

/**
 * `questionPosts` reads on the connection it is given, so a check inside a
 * transaction takes no second one. Without it, a question's thread is read by
 * staff alone.
 */
export function createDiscussionAccess(
  questionPosts?: (db: DatabaseExecutor) => QuestionPosts,
): DiscussionAccess {
  const access = createAccessService();
  const discussionRepo = createDiscussionRepository();

  /**
   * Discussion permissions held through a role that reaches every course
   * (admin, or a team role): what "is admin" used to mean here. A course's
   * creator is handled separately, course by course.
   */
  function readsEveryCourse(db: DatabaseExecutor, actor: DiscussionActor) {
    return hasAcademyPermission(db, actor.userId, "discussion.read");
  }

  /**
   * A TA (`discussion.respond`): reads every learner's public posts and
   * answers them in every published course. Never a draft or a deleted
   * course, never a private note, and no moderation.
   */
  function respondsInPublishedCourses(
    db: DatabaseExecutor,
    actor: DiscussionActor,
  ) {
    return hasAcademyPermission(db, actor.userId, "discussion.respond");
  }

  async function listPublishedCourses(db: DatabaseExecutor) {
    return db.isTransaction
      ? await discussionRepo.listPublishedCourseOpenness(db)
      : await publishedCourseOpenness.fetch(
          "all",
          () => discussionRepo.listPublishedCourseOpenness(db),
          { tags: [cacheTags.catalog, cacheTags.site] },
        );
  }

  function moderatesEveryCourse(db: DatabaseExecutor, actor: DiscussionActor) {
    return hasAcademyPermission(db, actor.userId, "discussion.moderate");
  }

  async function isCourseCreator(
    db: DatabaseExecutor,
    userId: string,
    courseId: string,
  ): Promise<boolean> {
    const course = await discussionRepo.findCourseCreatorId(db, courseId);
    return course?.creator_id === userId;
  }

  async function canAccessCourse(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    courseId: string,
  ): Promise<boolean> {
    if (await readsEveryCourse(db, actor)) return true;

    // One read answers both "is the actor the creator" and "is the course
    // open". The creator keeps access to a deleted course; nobody else does.
    const course = await discussionRepo.findCourseAccessState(db, courseId);

    if (!course) return false;
    if (course.creator_id === actor.userId) return true;
    if (course.deleted_at !== null) return false;

    if (course.status === "published" && isOpenFreeCourse(course)) {
      return true;
    }
    if (
      course.status === "published" &&
      (await respondsInPublishedCourses(db, actor))
    ) {
      return true;
    }

    return access.hasActiveAccess(db, actor.userId, courseId);
  }

  async function canModerateCourse(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    courseId: string,
  ): Promise<boolean> {
    if (await moderatesEveryCourse(db, actor)) return true;
    return isCourseCreator(db, actor.userId, courseId);
  }

  async function listStaffReadableCourseIds(
    db: DatabaseExecutor,
    actor: DiscussionActor,
  ): Promise<readonly string[] | "all"> {
    if (
      (await readsEveryCourse(db, actor)) ||
      (await moderatesEveryCourse(db, actor))
    ) {
      return "all";
    }
    const rows = await discussionRepo.listActiveCreatedCourseIds(
      db,
      actor.userId,
    );
    const ids = new Set(rows.map((row) => row.id));
    if (await respondsInPublishedCourses(db, actor)) {
      for (const course of await listPublishedCourses(db)) {
        ids.add(course.id);
      }
    }
    return [...ids];
  }

  async function readsAsStaff(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    courseId: string,
  ) {
    const ids = await listStaffReadableCourseIds(db, actor);
    return ids === "all" || ids.includes(courseId);
  }

  /** The question's own answer, or "no such thread" to one it refuses. */
  async function threadView(
    db: DatabaseExecutor,
    actor: DiscussionActor,
    thread: ThreadAccessTarget,
  ): Promise<ThreadView> {
    if (await readsAsStaff(db, actor, thread.courseId)) return "full";
    if (!questionPosts) throw DiscussionErrors.threadNotFound();
    try {
      const { state } = await questionPosts(db).access(
        { id: actor.userId, roles: actor.roles },
        thread.codingAssignmentId!,
      );
      return VIEW_OF_STATE[state];
    } catch (error) {
      if (error instanceof AppError && error.statusCode < 500) {
        throw DiscussionErrors.threadNotFound();
      }
      throw error;
    }
  }

  function scopesForKind(kind: string): Array<"commenting" | "qa" | "all"> {
    const normalized = kind === "qna" ? "question" : kind;
    if (normalized === "question") return ["qa", "all"];
    return ["commenting", "all"];
  }

  return {
    canAccessCourse,

    async assertCanAccessCourse(db, actor, courseId) {
      const allowed = await canAccessCourse(db, actor, courseId);
      if (!allowed) {
        throw DiscussionErrors.courseAccessDenied();
      }
    },

    async assertCanParticipateInCourse(db, actor, courseId) {
      if (await readsEveryCourse(db, actor)) return;
      if (await isCourseCreator(db, actor.userId, courseId)) return;
      if (await access.hasActiveAccess(db, actor.userId, courseId)) return;
      if (await respondsInPublishedCourses(db, actor)) {
        const course = await discussionRepo.findCourseAccessState(db, courseId);
        if (course?.status === "published" && course.deleted_at === null) {
          return;
        }
      }
      throw DiscussionErrors.courseAccessDenied();
    },

    async assertNotesEnabled(db, courseId) {
      const settings = await findCourseSettings(db, courseId);
      if (settings && settings.allow_notes === false) {
        throw DiscussionErrors.notesDisabled();
      }
    },

    async assertThreadKindEnabled(db, courseId, kind) {
      const normalized = kind === "qna" ? "question" : kind;
      if (normalized === "question") {
        const settings = await findCourseSettings(db, courseId);
        if (settings && settings.allow_qa === false) {
          throw DiscussionErrors.qaDisabled();
        }
      } else if (normalized === "comment") {
        const settings = await findCourseSettings(db, courseId);
        if (settings && settings.allow_comments === false) {
          throw DiscussionErrors.commentsDisabled();
        }
      } else if (normalized === "note") {
        const settings = await findCourseSettings(db, courseId);
        if (settings && settings.allow_notes === false) {
          throw DiscussionErrors.notesDisabled();
        }
      }
    },

    assertThreadVisibleToMember(actor, thread, canModerate) {
      // A question's thread is never read by a lesson's rule.
      if (thread.codingAssignmentId) throw DiscussionErrors.threadNotFound();
      if (thread.visibility === "private" && thread.userId !== actor.userId) {
        throw DiscussionErrors.threadNotFound();
      }
      if (
        (thread.status === "hidden" || thread.status === "deleted") &&
        !canModerate
      ) {
        throw DiscussionErrors.threadNotFound();
      }
    },

    async assertCanAccessThread(db, actor, thread, reply) {
      let view: ThreadView = "full";
      if (thread.codingAssignmentId) {
        view = await threadView(db, actor, thread);
      } else if (!(await canAccessCourse(db, actor, thread.courseId))) {
        throw DiscussionErrors.threadNotFound();
      }

      const isOwner = thread.userId === actor.userId;
      if (thread.visibility === "private" && !isOwner) {
        throw DiscussionErrors.threadNotFound();
      }

      if (thread.status === "hidden" || thread.status === "deleted") {
        const staff = await canModerateCourse(db, actor, thread.courseId);
        if (!staff) {
          throw DiscussionErrors.threadNotFound();
        }
      }

      if (view === "closed") {
        if (!isOwner) throw DiscussionErrors.threadNotFound();
        if (reply && reply.userId !== actor.userId) {
          throw DiscussionErrors.replyNotFound();
        }
      }
      return view;
    },

    async assertCanParticipateInThread(db, actor, thread) {
      if (thread.codingAssignmentId) return;
      await this.assertCanParticipateInCourse(db, actor, thread.courseId);
    },

    async questionDiscussion(db, actor, assignmentId) {
      try {
        if (!questionPosts) throw DiscussionErrors.threadNotFound();
        const place = await questionPosts(db).access(
          { id: actor.userId, roles: actor.roles },
          assignmentId,
        );
        if (
          place.state !== "open" &&
          (await readsAsStaff(db, actor, place.courseId))
        ) {
          const { courseId, lessonId } = place;
          return { courseId, lessonId, state: "open" };
        }
        return place;
      } catch (error) {
        // Staff who read every post need not be able to practise it.
        const posted = await discussionRepo.findPostedQuestion(
          db,
          assignmentId,
        );
        if (posted && (await readsAsStaff(db, actor, posted.courseId))) {
          return { ...posted, state: "open" };
        }
        throw error;
      }
    },

    async assertCanPostAboutQuestion(db, actor, assignmentId) {
      const question = await this.questionDiscussion(db, actor, assignmentId);
      if (question.state === "closed") {
        throw DiscussionErrors.questionDiscussionClosed();
      }
      return question;
    },

    async canStillReach(db, userId, thread) {
      const actor = { userId, roles: [] };
      if (thread.codingAssignmentId && questionPosts) {
        try {
          await questionPosts(db).access(
            { id: userId, roles: [] },
            thread.codingAssignmentId,
          );
          return true;
        } catch (error) {
          if (!(error instanceof AppError)) throw error;
        }
      }
      return canAccessCourse(db, actor, thread.courseId);
    },

    async assertCanAccessNote(db, actor, note, maskedNotFoundError) {
      const isOwner = note.userId === actor.userId;
      if (isOwner) {
        return;
      }

      if (note.visibility === "private") {
        throw maskedNotFoundError ?? DiscussionErrors.noteNotFound();
      }

      const allowed = await canAccessCourse(db, actor, note.courseId);
      if (!allowed) {
        throw DiscussionErrors.courseAccessDenied();
      }
    },

    assertThreadIsActive(thread) {
      if (thread.status && thread.status !== "active") {
        throw DiscussionErrors.threadNotFound();
      }
    },

    assertReplyIsActive(reply) {
      if (reply.status && reply.status !== "active") {
        throw DiscussionErrors.replyNotFound();
      }
    },

    assertThreadNotLocked(thread) {
      if (thread.isLocked) {
        throw DiscussionErrors.threadLocked();
      }
    },

    async assertNotSuspended(db, userId, courseId, kind) {
      const activeSuspension = await discussionRepo.findActiveSuspension(db, {
        userId,
        courseId,
        scopes: scopesForKind(kind),
      });

      if (activeSuspension) {
        throw DiscussionErrors.suspended(
          activeSuspension.reason,
          activeSuspension.scope,
        );
      }
    },

    async listAccessibleCourseIds(db, actor) {
      if (await readsEveryCourse(db, actor)) return "all";

      // Independent reads: one parallel round trip instead of several
      // serial ones on every notes, threads, workspace and bookmarks listing.
      const [grants, created, publishedCourses, browses] = await Promise.all([
        access.listUserGrants(db, actor.userId),
        discussionRepo.listCreatedCourseIds(db, actor.userId),
        listPublishedCourses(db),
        // A TA reads every published course's discussions.
        respondsInPublishedCourses(db, actor),
      ]);

      const now = new Date();
      const ids = new Set<string>();
      for (const grant of grants) {
        if (grant.status !== "active") continue;
        if (grant.validUntil && now > new Date(grant.validUntil)) continue;
        ids.add(grant.courseId);
      }
      for (const course of created) ids.add(course.id);
      for (const course of publishedCourses) {
        if (browses || isOpenFreeCourse(course)) ids.add(course.id);
      }

      return [...ids];
    },

    async listModeratableCourseIds(db, actor) {
      if (await moderatesEveryCourse(db, actor)) return "all";
      const rows = await discussionRepo.listActiveCreatedCourseIds(
        db,
        actor.userId,
      );
      return rows.map((row) => row.id);
    },

    listStaffReadableCourseIds,

    async canModerateCourse(db, actor, courseId) {
      return canModerateCourse(db, actor, courseId);
    },

    async assertCanModerateCourse(db, actor, courseId) {
      const course = await discussionRepo.findCourseCreatorId(db, courseId);
      if (!course) {
        throw httpError(404, "COURSE_NOT_FOUND", "Course not found");
      }
      if (
        course.creator_id !== actor.userId &&
        !(await moderatesEveryCourse(db, actor))
      ) {
        throw httpError(
          403,
          "FORBIDDEN",
          "You do not have permission to moderate this course.",
        );
      }
    },

    async assertCanModeratePlatform(db, actor) {
      if (!(await moderatesEveryCourse(db, actor))) {
        throw httpError(
          403,
          "FORBIDDEN",
          "Administrator access is required for platform moderation.",
        );
      }
    },
  };
}

export function discussionActor(user: {
  id: string;
  roles: readonly string[];
}): DiscussionActor {
  return { userId: user.id, roles: user.roles };
}

export async function assertCanAccessNote(
  db: DatabaseExecutor,
  actor: DiscussionActor,
  note: NoteAccessTarget,
  maskedNotFoundError?: unknown,
): Promise<void> {
  const access = createDiscussionAccess();
  return access.assertCanAccessNote(db, actor, note, maskedNotFoundError);
}
