import type {
  StudentContactUpdateRequest,
  StudentContactUpdateResponse,
  StudentCourseDetail,
  StudentDetailResponse,
  StudentListItem,
  StudentListQuery,
  StudentListResponse,
} from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { AppError } from "../../lib/errors.ts";
import { createAccessService } from "../access/index.ts";
import { createAuthService, type AuthService } from "../auth/index.ts";
import {
  hasAcademyPermission,
  listPlatformRoleNames,
} from "../authorization/index.ts";
import { findDeactivation } from "../account-closing/account-closing.repository.ts";
import * as studentsRepo from "./students.repository.ts";

const accessService = createAccessService();

export interface StudentsServiceOptions {
  database: Kysely<Database>;
  authService?: AuthService;
}

/** The staff member asking for student data. */
export interface StudentsActor {
  id: string;
  roles: readonly string[];
}

/**
 * A learner's progress through one course: completed lessons over published
 * lessons, or — for a course with no published lessons left — the average of
 * whatever progress rows remain.
 */
function resolveCourseProgressPercent(
  publishedLessonsCount: number,
  summary:
    | { completed_lessons: number; progress_rows: number; avg_progress: number }
    | undefined,
): number {
  if (publishedLessonsCount > 0) {
    return Math.min(
      100,
      Math.round(
        ((summary?.completed_lessons ?? 0) / publishedLessonsCount) * 100,
      ),
    );
  }
  if (summary && summary.progress_rows > 0) {
    return Math.min(100, Math.round(summary.avg_progress));
  }
  return 0;
}

export function resolveStudentAvatar(
  userAvatarDataUrl: string | null | undefined,
  avatars: {
    source: string;
    avatar_data_url: string;
    created_at?: Date | string;
    last_used_at?: Date | string;
  }[] = [],
): string | null {
  if (avatars && avatars.length > 0) {
    // Priority 1: Google provider photo
    const googleAvatar = avatars.find(
      (a) =>
        a.source === "google" &&
        typeof a.avatar_data_url === "string" &&
        a.avatar_data_url.trim().length > 0,
    );
    if (googleAvatar) {
      return googleAvatar.avatar_data_url;
    }

    // Priority 1b: User's avatar_data_url if it is a Google photo
    if (
      userAvatarDataUrl &&
      (userAvatarDataUrl.includes("googleusercontent.com") ||
        userAvatarDataUrl.includes("google.com/"))
    ) {
      return userAvatarDataUrl;
    }

    // Priority 2: Other provider photo (e.g. GitHub)
    const providerAvatar = avatars.find(
      (a) =>
        a.source !== "upload" &&
        typeof a.avatar_data_url === "string" &&
        a.avatar_data_url.trim().length > 0,
    );
    if (providerAvatar) {
      return providerAvatar.avatar_data_url;
    }

    // Priority 3: Uploaded avatar in user_avatars
    const uploadedAvatar = avatars.find(
      (a) =>
        typeof a.avatar_data_url === "string" &&
        a.avatar_data_url.trim().length > 0,
    );
    if (uploadedAvatar) {
      return uploadedAvatar.avatar_data_url;
    }
  }

  // Priority 4: Active avatar on user table
  if (
    userAvatarDataUrl &&
    typeof userAvatarDataUrl === "string" &&
    userAvatarDataUrl.trim().length > 0
  ) {
    return userAvatarDataUrl;
  }

  return null;
}

export function createStudentsService({
  database,
  authService,
}: StudentsServiceOptions) {
  /**
   * Whoever reads students through a role that reaches every course (admin,
   * or a team role with student.read) sees every student. Anyone else, an
   * instructor, is limited to learners enrolled in courses they created and
   * to those courses' enrollments and progress: the returned id is that
   * restriction; undefined means unrestricted.
   */
  async function resolveCreatorScope(
    actor: StudentsActor,
  ): Promise<string | undefined> {
    return (await hasAcademyPermission(database, actor.id, "student.read"))
      ? undefined
      : actor.id;
  }

  /** Who bought, what was paid and the invoices are for these only. */
  const canSeePayments = (actor: StudentsActor) =>
    hasAcademyPermission(database, actor.id, "billing.read");

  async function resolveStudentAvatars(
    users: readonly {
      id: string;
      avatarDataUrl: string | null;
    }[],
  ): Promise<Map<string, string | null>> {
    const uniqueUsers = Array.from(
      new Map(users.map((user) => [user.id, user])).values(),
    );
    const allAvatars = await studentsRepo.listAvatarsForUserIds(
      database,
      uniqueUsers.map((user) => user.id),
    );
    const avatarsByUserId = new Map<string, typeof allAvatars>();

    for (const avatar of allAvatars) {
      const list = avatarsByUserId.get(avatar.user_id) ?? [];
      list.push(avatar);
      avatarsByUserId.set(avatar.user_id, list);
    }

    return new Map(
      uniqueUsers.map((user) => [
        user.id,
        resolveStudentAvatar(
          user.avatarDataUrl,
          avatarsByUserId.get(user.id) ?? [],
        ),
      ]),
    );
  }

  /** Closed accounts show only to those who may restore or delete them. */
  async function mayReadClosedAccounts(userId: string): Promise<boolean> {
    return (
      (await hasAcademyPermission(database, userId, "student.deactivate")) ||
      (await hasAcademyPermission(database, userId, "student.delete"))
    );
  }

  async function listStudents(
    query: StudentListQuery,
    actor: StudentsActor,
  ): Promise<StudentListResponse> {
    const limit = query.limit || 50;
    const creatorId = await resolveCreatorScope(actor);
    // Phone numbers are admin-only, and so is finding a learner by one: an
    // instructor could otherwise test whether a number is a learner's.
    const searchPhone = !creatorId;
    const seesPayments = await canSeePayments(actor);
    if (query.studentType && !seesPayments) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Only those who can see payments can filter students by free or paid.",
      );
    }

    if (
      query.status === "deactivated" &&
      !(await mayReadClosedAccounts(actor.id))
    ) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Only those who can deactivate students can list deactivated ones.",
      );
    }

    const filters = {
      search: query.search,
      courseId: query.courseIds ?? query.courseId,
      courseMode: query.courseMode,
      studentType: query.studentType,
      status: query.status,
      creatorId,
      searchPhone,
    };
    const filtered = Boolean(
      filters.search ||
      filters.courseId ||
      filters.studentType ||
      (filters.status && filters.status !== "all") ||
      // It leaves out everyone without a course.
      query.sortBy === "enrolled",
    );

    // Only the first page carries the numbers; later pages would recount the
    // same rows. Those above the list are of the whole academy.
    const [rows, academy, matching] = await Promise.all([
      studentsRepo.listStudentsPaginated(database, {
        ...filters,
        cursor: query.cursor,
        limit,
        sortBy: query.sortBy,
        reverse: query.reverse,
      }),
      query.cursor
        ? undefined
        : studentsRepo.getStudentListTotals(database, { creatorId }),
      query.cursor || !filtered
        ? undefined
        : studentsRepo.countTotalStudents(database, {
            ...filters,
            withCourse: query.sortBy === "enrolled",
          }),
    ]);
    const totalCount = matching ?? academy?.matchingStudents;
    const totals = academy && {
      learnersCount: academy.matchingStudents,
      ...(seesPayments && { paidLearnersCount: academy.paidLearners }),
      activeLearnersCount: academy.activeLearners,
      totalEnrollmentsCount: academy.enrollments,
      averageProgressPercent: academy.matchingStudents
        ? Math.round(academy.progressSum / academy.matchingStudents)
        : 0,
    };

    const hasNextPage = rows.length > limit;
    const pageRows = hasNextPage ? rows.slice(0, limit) : rows;

    if (pageRows.length === 0) {
      return {
        students: [],
        nextCursor: null,
        totalCount,
        totals,
      };
    }

    const userIds = pageRows.map((u) => u.id);

    const [allEnrollments, allProgress, allAvatars] = await Promise.all([
      studentsRepo.listEnrollmentsForUserIds(database, userIds, creatorId),
      // Aggregated per (user, course) in SQL: the raw-row variant shipped
      // thousands of progress rows per page and page throughput was bound
      // by Node parsing them (measured ~21 req/s at 25 connections while
      // every individual query finished in tens of milliseconds).
      studentsRepo.listProgressSummariesForUserIds(
        database,
        userIds,
        creatorId,
      ),
      studentsRepo.listAvatarsForUserIds(database, userIds),
    ]);

    // Distinct course IDs across all returned students
    const courseIds = Array.from(
      new Set(allEnrollments.map((e) => e.course_id)),
    );
    const lessonCounts = await studentsRepo.listCourseLessonCounts(
      database,
      courseIds,
    );

    // Group enrollments and progress by userId
    const enrollmentsByUserId = new Map<string, typeof allEnrollments>();
    for (const e of allEnrollments) {
      const list = enrollmentsByUserId.get(e.user_id) ?? [];
      list.push(e);
      enrollmentsByUserId.set(e.user_id, list);
    }

    const progressByUserId = new Map<string, typeof allProgress>();
    for (const p of allProgress) {
      const list = progressByUserId.get(p.user_id) ?? [];
      list.push(p);
      progressByUserId.set(p.user_id, list);
    }

    const avatarsByUserId = new Map<string, typeof allAvatars>();
    for (const a of allAvatars) {
      const list = avatarsByUserId.get(a.user_id) ?? [];
      list.push(a);
      avatarsByUserId.set(a.user_id, list);
    }

    const students: StudentListItem[] = pageRows.map((user) => {
      const userEnrollments = enrollmentsByUserId.get(user.id) ?? [];
      const userProgress = progressByUserId.get(user.id) ?? [];
      const userAvatars = avatarsByUserId.get(user.id) ?? [];
      const avatarUrl = resolveStudentAvatar(user.avatar_data_url, userAvatars);

      // Progress summaries are pre-aggregated per (user, course) in SQL.
      const progressByCourse = new Map(
        userProgress.map((p) => [p.course_id, p]),
      );

      let totalProgressSum = 0;
      let completedCoursesCount = 0;

      for (const enrollment of userEnrollments) {
        const courseProgressPercent = resolveCourseProgressPercent(
          lessonCounts.get(enrollment.course_id) ?? 0,
          progressByCourse.get(enrollment.course_id),
        );

        if (courseProgressPercent >= 100) {
          completedCoursesCount += 1;
        }

        totalProgressSum += courseProgressPercent;
      }

      const enrolledCoursesCount = userEnrollments.length;
      const averageProgressPercent =
        enrolledCoursesCount > 0
          ? Math.round(totalProgressSum / enrolledCoursesCount)
          : 0;

      return {
        id: user.id,
        username: user.username,
        displayName: user.display_name,
        email: user.email,
        phoneNo: searchPhone ? user.phone_no : null,
        avatarUrl,
        joinedAt: user.created_at.toISOString(),
        enrolledAt: userEnrollments.length
          ? new Date(
              Math.max(...userEnrollments.map((e) => e.created_at.getTime())),
            ).toISOString()
          : null,
        enrolledCoursesCount,
        completedCoursesCount,
        averageProgressPercent,
      };
    });

    const lastStudent = pageRows[pageRows.length - 1]!;
    const sortBy = query.sortBy ?? "recent";
    const nextCursor = hasNextPage
      ? studentsRepo.encodeStudentListCursor(
          sortBy === "recent"
            ? {
                sortBy,
                createdAt: lastStudent.created_at.toISOString(),
                id: lastStudent.id,
              }
            : sortBy === "name"
              ? { sortBy, name: lastStudent.display_name, id: lastStudent.id }
              : sortBy === "enrolled"
                ? {
                    sortBy,
                    enrolledAt: String(lastStudent.sort_key),
                    id: lastStudent.id,
                  }
                : sortBy === "courses"
                  ? {
                      sortBy,
                      courses: Number(lastStudent.sort_key),
                      id: lastStudent.id,
                    }
                  : {
                      sortBy,
                      progress: Number(lastStudent.sort_key),
                      id: lastStudent.id,
                    },
        )
      : null;

    return {
      students,
      nextCursor,
      totalCount,
      totals,
    };
  }

  async function getActiveLearnerCount(filters: {
    courseId?: string | string[];
    from?: Date;
    to?: Date;
  }) {
    return await studentsRepo.getActiveLearnerCount(database, filters);
  }

  async function getStudentPopulationCounts(filters: {
    courseId?: string | string[];
    createdFrom: Date;
    createdTo: Date;
  }) {
    const [total, newThisMonth] = await Promise.all([
      studentsRepo.countTotalStudents(database, {
        courseId: filters.courseId,
      }),
      studentsRepo.countStudentsCreatedBetween(database, {
        courseId: filters.courseId,
        from: filters.createdFrom,
        to: filters.createdTo,
      }),
    ]);

    return { total, newThisMonth };
  }

  async function getStudentByUsername(
    username: string,
    actor: StudentsActor,
  ): Promise<StudentDetailResponse> {
    const creatorId = await resolveCreatorScope(actor);
    // Out-of-scope accounts answer exactly like unknown usernames, so the
    // endpoint cannot be used to probe who exists or studies elsewhere.
    const user = await studentsRepo.findStudentByUsername(database, username, {
      creatorId,
      closedToo: !creatorId && (await mayReadClosedAccounts(actor.id)),
    });
    if (!user) {
      throw new AppError(
        404,
        "STUDENT_NOT_FOUND",
        `Student with username '${username}' was not found.`,
      );
    }

    const [enrolledCourses, progressSummaries, userAvatars] = await Promise.all(
      [
        studentsRepo.getStudentEnrolledCourses(database, user.id, creatorId),
        studentsRepo.listProgressSummariesForUserIds(
          database,
          [user.id],
          creatorId,
        ),
        studentsRepo.listAvatarsForUserIds(database, [user.id]),
      ],
    );

    // Part of a course sold on its own (a partial access) is an unlisted
    // course, kept for its order. Staff see the course it opens instead,
    // as partial access, with the part's order behind it (to refund it),
    // and the progress counted over the sections it opens.
    // A part is left out only where the course it opens is listed in its
    // place; otherwise it stays, with its order.
    const parts = enrolledCourses.filter((c) => c.course_unlisted);
    const shownCourseIds = new Set(
      enrolledCourses.filter((c) => !c.course_unlisted).map((c) => c.course_id),
    );
    const partByCourse = new Map<string, (typeof parts)[number]>();
    for (const target of await studentsRepo.listPartialAccessTargets(
      database,
      parts.map((c) => c.course_id),
    )) {
      const part = parts.find((c) => c.course_id === target.course_id);
      if (
        part &&
        shownCourseIds.has(target.linked_course_id) &&
        !partByCourse.has(target.linked_course_id)
      ) {
        partByCourse.set(target.linked_course_id, part);
      }
    }
    const replacedPartIds = new Set(
      [...partByCourse.values()].map((part) => part.course_id),
    );
    const listedCourses = enrolledCourses.filter(
      (c) => !replacedPartIds.has(c.course_id),
    );
    const partialCourses = listedCourses.filter(
      (c) =>
        c.enrollment_source === "linked_course" &&
        partByCourse.has(c.course_id),
    );
    const scopes =
      partialCourses.length > 0
        ? await accessService.listAccessScopes(database, user.id)
        : new Map<string, { sectionIds: readonly string[] | null }>();
    const scopedProgress = new Map(
      await Promise.all(
        partialCourses.flatMap((c) => {
          const sectionIds = scopes.get(c.course_id)?.sectionIds;
          return sectionIds
            ? [
                studentsRepo
                  .getSectionScopedProgress(
                    database,
                    user.id,
                    c.course_id,
                    sectionIds,
                  )
                  .then((scoped) => [c.course_id, scoped] as const),
              ]
            : [];
        }),
      ),
    );

    const courseIds = listedCourses.map((c) => c.course_id);
    const lessonCounts = await studentsRepo.listCourseLessonCounts(
      database,
      courseIds,
    );

    const progressByCourse = new Map(
      progressSummaries.map((summary) => [summary.course_id, summary]),
    );
    const totalLessonsCompleted = progressSummaries.reduce(
      (sum, summary) =>
        replacedPartIds.has(summary.course_id)
          ? sum
          : sum +
            (scopedProgress.get(summary.course_id)?.completed_lessons ??
              summary.completed_lessons),
      0,
    );

    let completedCoursesCount = 0;
    let inProgressCoursesCount = 0;
    let totalProgressSum = 0;

    const seesInvoices = !creatorId && (await canSeePayments(actor));
    const now = new Date();
    const courses: StudentCourseDetail[] = listedCourses.map((c) => {
      const scoped = scopedProgress.get(c.course_id);
      const part = scoped ? partByCourse.get(c.course_id) : undefined;
      const totalLessonsCount = scoped
        ? scoped.total_lessons
        : (lessonCounts.get(c.course_id) ?? 0);
      const summary = scoped
        ? scoped.last_activity_at
          ? { ...scoped, last_activity_at: scoped.last_activity_at }
          : undefined
        : progressByCourse.get(c.course_id);
      // The order behind the place: the part's, for a partial access.
      const order = part ?? c;
      const progressPercent = resolveCourseProgressPercent(
        totalLessonsCount,
        summary,
      );

      if (progressPercent >= 100) {
        completedCoursesCount += 1;
      } else if (progressPercent > 0) {
        inProgressCoursesCount += 1;
      }

      totalProgressSum += progressPercent;

      return {
        courseId: c.course_id,
        courseTitle: c.course_title,
        courseSlug: c.course_slug,
        courseDescription: c.course_description,
        courseThumbnailUrl: c.course_thumbnail_url,
        difficulty: c.difficulty,
        enrolledAt: c.enrolled_at.toISOString(),
        enrollmentSource: part ? "partial_access" : c.enrollment_source,
        accessStatus:
          c.enrollment_status === "active" &&
          c.access_expires_at &&
          c.access_expires_at <= now
            ? "expired"
            : c.enrollment_status,
        accessStartsAt: new Date(c.access_starts_at).toISOString(),
        accessExpiresAt: c.access_expires_at
          ? new Date(c.access_expires_at).toISOString()
          : null,
        // Refunds are an admin's job; an instructor is not told which order
        // paid for a place in their course.
        orderId: creatorId ? null : order.order_id,
        refundable:
          !creatorId &&
          (order.order_status === "paid" ||
            order.order_status === "partially_refunded") &&
          (order.order_total_amount ?? 0) > 0,
        hasInvoice:
          seesInvoices &&
          ["paid", "partially_refunded", "refunded"].includes(
            order.order_status ?? "",
          ) &&
          (order.order_total_amount ?? 0) > 0,
        refundedAt:
          seesInvoices &&
          order.order_status === "refunded" &&
          order.order_refunded_at
            ? new Date(order.order_refunded_at).toISOString()
            : null,
        progressPercent,
        completedLessonsCount: summary?.completed_lessons ?? 0,
        totalLessonsCount,
        lastAccessedAt: summary
          ? new Date(summary.last_activity_at).toISOString()
          : null,
      };
    });

    const enrolledCoursesCount = courses.length;
    const averageProgressPercent =
      enrolledCoursesCount > 0
        ? Math.round(totalProgressSum / enrolledCoursesCount)
        : 0;

    // An instructor sees a learner's links only where the learner chose to
    // publish them, exactly as on the public profile. Admins see them all.
    const visibleLink = (url: string | null, isPublic: boolean) =>
      !creatorId || isPublic ? url : null;

    const closed = user.is_deleted
      ? await findDeactivation(database, user.id)
      : undefined;

    return {
      student: {
        id: user.id,
        username: user.username,
        displayName: user.display_name,
        email: user.email,
        // Phone numbers are admin-only: an instructor reaches their learners
        // through the platform, not through a personal number.
        phoneNo: creatorId ? null : user.phone_no,
        avatarUrl: resolveStudentAvatar(user.avatar_data_url, userAvatars),
        bio: user.bio,
        joinedAt: user.created_at.toISOString(),
        socials: {
          githubUrl: visibleLink(user.github_url, user.github_public),
          linkedinUrl: visibleLink(user.linkedin_url, user.linkedin_public),
          websiteUrl: visibleLink(user.website_url, user.website_public),
        },
        deactivation: user.is_deleted
          ? {
              at: closed?.created_at.toISOString() ?? null,
              byName: closed?.by_name ?? null,
              reason: closed?.reason ?? null,
            }
          : null,
      },
      metrics: {
        enrolledCoursesCount,
        completedCoursesCount,
        inProgressCoursesCount,
        averageProgressPercent,
        totalLessonsCompleted,
      },
      courses,
    };
  }

  /**
   * An admin changes a learner's email or phone number, or removes the
   * number. Instructors may not: contact details are admin-only, as the
   * phone number already is on the details page.
   */
  async function updateStudentContact(
    username: string,
    input: StudentContactUpdateRequest,
    actor: StudentsActor & { sessionId: string | null },
  ): Promise<StudentContactUpdateResponse> {
    if (
      !(await hasAcademyPermission(
        database,
        actor.id,
        "student.contact.update",
      ))
    ) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Only admins can change a learner's contact details.",
      );
    }
    const user = await studentsRepo.findStudentByUsername(database, username);
    if (!user) {
      throw new AppError(
        404,
        "STUDENT_NOT_FOUND",
        `Student with username '${username}' was not found.`,
      );
    }
    // Team members keep the student role, so they are found here too. A
    // sign-in address is the key to an account: changing a team member's
    // (an admin's included) is for admins only, or a support role holding
    // this one permission could move an admin's sign-in to an address of
    // its own and sign in as them.
    const targetRoles = await listPlatformRoleNames(database, user.id);
    const targetIsTeam = targetRoles.some(
      (role) => role.toLowerCase() !== "student",
    );
    const actorIsAdmin = actor.roles.some(
      (role) => role.toLowerCase() === "admin",
    );
    if (targetIsTeam && !actorIsAdmin) {
      throw new AppError(
        403,
        "FORBIDDEN",
        "Only an admin can change a team member's contact details.",
      );
    }
    // Built on first use: the other modules that make a students service
    // never change contact details.
    authService ??= createAuthService({ database });
    return authService.updateContactAsAdmin(
      user.id,
      input,
      user.id === actor.id ? actor.sessionId : null,
    );
  }

  return {
    listStudents,
    getStudentByUsername,
    updateStudentContact,
    resolveStudentAvatars,
    getActiveLearnerCount,
    getStudentPopulationCounts,
  };
}

export type StudentsService = ReturnType<typeof createStudentsService>;
