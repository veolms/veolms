import type {
  Permission,
  StaffQuizList,
  StaffQuizListQuery,
  StaffQuizRow,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import { checkPermission } from "../../authorization/index.ts";
import * as repo from "../shared/quiz.repository.ts";
import {
  canManageCourse,
  reachesEveryQuiz,
  requireAcademyId,
  type QuizActor,
  type QuizServiceOptions,
} from "../shared/quiz.types.ts";

const RESULTS: Permission = "submission.read";

const sum = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0);
const mean = (values: readonly number[]) =>
  values.length ? sum(values) / values.length : null;

/**
 * The staff Quizzes page in one call: every quiz the caller may see (their
 * own, or the academy's), with its lessons and results.
 */
export function createOverviewService(options: QuizServiceOptions) {
  const { database, accessService, courseService } = options;

  // shortcut: the whole library is read, then searched, ordered and paged
  // here; move those into SQL when an academy has thousands of quizzes.
  async function list(
    actor: QuizActor,
    query: StaffQuizListQuery,
  ): Promise<StaffQuizList> {
    const canSeeResults = (
      await checkPermission(database, {
        userId: actor.id,
        permissionKey: RESULTS,
      })
    ).allowed;
    // Both of these orders are made of results.
    if ((query.sort === "pass" || query.sort === "tried") && !canSeeResults)
      throw new AppError(
        403,
        "FORBIDDEN",
        "You can't see learner results, so the list can't be ordered by them.",
      );

    const quizzes = await repo.listQuizSummaries(
      database,
      (await reachesEveryQuiz(database, actor, "quiz.read"))
        ? { academyId: await requireAcademyId(options) }
        : { creatorId: actor.id },
    );
    const assignments = await repo.listAssignmentsForQuizzes(
      database,
      quizzes.map((quiz) => quiz.id),
    );
    const [lessons, courses] = await Promise.all([
      repo.listLessonsByIds(database, [
        ...new Set(assignments.map((item) => item.lesson_id)),
      ]),
      courseService.listCourseCardsByIds(
        assignments.map((item) => item.course_id),
      ),
    ]);
    const lessonById = new Map(lessons.map((row) => [row.id, row]));
    const courseById = new Map(courses.map((course) => [course.id, course]));
    // A deleted course or lesson is not shown, nor counted.
    const live = assignments.filter(
      (item) =>
        courseById.has(item.course_id) && lessonById.has(item.lesson_id),
    );
    const records = new Map(
      await Promise.all(
        [...courseById.keys()].map(
          async (id) => [id, await courseService.findCourseById(id)] as const,
        ),
      ),
    );
    // A draft or archived course keeps its names and picture from whoever
    // does not manage it, as the Courses pages do.
    const hidden = new Set<string>();
    for (const [id, course] of courseById) {
      const record = records.get(id);
      if (
        course.status !== "published" &&
        !(
          record &&
          (await canManageCourse(database, actor, record, "quiz.read"))
        )
      )
        hidden.add(id);
    }
    const courseTitle = (id: string) => {
      const course = courseById.get(id)!;
      if (!hidden.has(id)) return course.title;
      return course.status === "draft"
        ? "A draft course"
        : "An archived course";
    };
    const lessonTitle = (item: (typeof live)[number]) =>
      hidden.has(item.course_id)
        ? "Lesson"
        : lessonById.get(item.lesson_id)!.title;

    // Which assignments' results the caller may see: the rule the results of
    // one assignment are read with (analytics.service, assertOwned).
    let visible: typeof live = [];
    if (canSeeResults) {
      const everyQuiz = await reachesEveryQuiz(database, actor, RESULTS);
      const own = new Set(
        everyQuiz
          ? []
          : (await repo.listQuizTitles(database, { creatorId: actor.id })).map(
              (quiz) => quiz.id,
            ),
      );
      const readableCourses = new Set<string>();
      for (const courseId of courseById.keys()) {
        const course = records.get(courseId);
        if (course && (await canManageCourse(database, actor, course, RESULTS)))
          readableCourses.add(courseId);
      }
      visible = live.filter(
        (item) =>
          readableCourses.has(item.course_id) &&
          (everyQuiz || own.has(item.quiz_id)),
      );
    }
    const visibleIds = visible.map((item) => item.id);
    const [outcomes, graded] = await Promise.all([
      repo.countLatestOutcomes(database, visibleIds),
      repo.sumGradedScores(database, visibleIds),
    ]);
    const outcomeOf = new Map(outcomes.map((row) => [row.assignmentId, row]));
    const gradedOf = new Map(graded.map((row) => [row.assignmentId, row]));
    const visibleSet = new Set(visibleIds);

    function resultsOf(
      own: typeof live,
    ): NonNullable<StaffQuizRow["results"]> | null {
      const seen = own.filter((item) => visibleSet.has(item.id));
      // On lessons, and none of them the caller's to see.
      if (!canSeeResults || (own.length > 0 && seen.length === 0)) return null;
      const total = (pick: (id: string) => unknown) =>
        sum(seen.map((item) => Number(pick(item.id) ?? 0)));
      const scores = total((id) => gradedOf.get(id)?.count);
      return {
        attempted: total((id) => outcomeOf.get(id)?.attempted),
        passed: total((id) => outcomeOf.get(id)?.passed),
        failed: total((id) => outcomeOf.get(id)?.failed),
        averageScore: scores
          ? total((id) => gradedOf.get(id)?.total) / scores
          : null,
      };
    }

    // Courses that have switched their quizzes off.
    const shutCourses = await repo.listCoursesWithQuizzesInDraft(database, [
      ...courseById.keys(),
    ]);
    const now = new Date();

    const rows: StaffQuizRow[] = quizzes.map((quiz) => {
      const own = live.filter((item) => item.quiz_id === quiz.id);
      return {
        id: quiz.id,
        title: quiz.title,
        status: quiz.status,
        updatedAt: quiz.updated_at.toISOString(),
        questionCount: Number(quiz.question_count ?? 0),
        publishedVersionCount: Number(quiz.published_version_count ?? 0),
        inNote: Boolean(quiz.in_note),
        lessons: own.map((item) => ({
          assignmentId: item.id,
          courseId: item.course_id,
          lessonId: item.lesson_id,
          lessonTitle: lessonTitle(item),
          required: item.required,
          passPercentage: Number(item.pass_percentage),
          maxAttempts: item.max_attempts,
          timeLimitSeconds: item.time_limit_seconds,
          // A learner of the course could start it now.
          live:
            courseById.get(item.course_id)!.status === "published" &&
            lessonById.get(item.lesson_id)!.is_published &&
            !shutCourses.has(item.course_id) &&
            !(item.available_from && item.available_from > now) &&
            !(item.available_until && item.available_until < now),
          resultsVisible: visibleSet.has(item.id),
        })),
        results: resultsOf(own),
      };
    });

    // The course filter, which the numbers on top follow too.
    const chosen = new Set(query.courseIds ?? []);
    const excluded = query.courseMode === "exclude";
    const inCourses = (row: StaffQuizRow) =>
      chosen.size === 0 ||
      row.lessons.some((lesson) => chosen.has(lesson.courseId)) !== excluded;
    const statuses = new Set(query.statuses ?? []);
    const words = query.search?.toLowerCase() ?? "";
    const titles = (row: StaffQuizRow) =>
      [
        row.title,
        ...row.lessons.flatMap((lesson) => [
          lesson.lessonTitle,
          courseTitle(lesson.courseId),
        ]),
      ].join("\n");

    const passRate = (row: StaffQuizRow) => {
      const graded = (row.results?.passed ?? 0) + (row.results?.failed ?? 0);
      // Without results: after every quiz that has them.
      return graded ? row.results!.passed / graded : Infinity;
    };
    const order = {
      // The library comes newest first.
      recent: () => 0,
      name: (a: StaffQuizRow, b: StaffQuizRow) =>
        a.title.localeCompare(b.title, undefined, { numeric: true }) ||
        // "Quiz 1" and "Quiz 01" are equal here: a fixed order keeps the pages apart.
        a.id.localeCompare(b.id),
      tried: (a: StaffQuizRow, b: StaffQuizRow) =>
        (b.results?.attempted ?? 0) - (a.results?.attempted ?? 0),
      pass: (a: StaffQuizRow, b: StaffQuizRow) =>
        passRate(a) === passRate(b) ? 0 : passRate(a) - passRate(b),
    }[query.sort];

    const matching = query.quizId
      ? rows.filter((row) => row.id === query.quizId)
      : rows
          .filter(
            (row) =>
              inCourses(row) &&
              (statuses.size === 0 ||
                statuses.has(row.status) !==
                  (query.statusMode === "exclude")) &&
              (!words || titles(row).toLowerCase().includes(words)),
          )
          .sort(order);
    const end = query.offset + query.limit;

    // The numbers on top: per course, then the mean over the courses that
    // have something graded, as the page counted them before.
    const inScope = rows.filter(inCourses);
    const courseShown = (courseId: string) =>
      chosen.size === 0 || chosen.has(courseId) !== excluded;
    const perCourse = [...courseById.keys()]
      .filter(courseShown)
      .map((courseId) => {
        const own = visible.filter((item) => item.course_id === courseId);
        const total = (
          key: "passed" | "failed" | "latestSum" | "latestCount",
        ) => sum(own.map((item) => Number(outcomeOf.get(item.id)?.[key] ?? 0)));
        const closed = total("passed") + total("failed");
        const count = total("latestCount");
        return {
          average: count ? total("latestSum") / count : null,
          passRate: closed ? (total("passed") / closed) * 100 : null,
        };
      });
    let learners: number | null = null;
    if (canSeeResults && chosen.size > 0) {
      const ids = new Set<string>();
      for (const courseId of new Set(
        visible.map((item) => item.course_id).filter(courseShown),
      ))
        for (const id of await accessService.listActiveUserIdsForCourse(
          database,
          courseId,
        ))
          ids.add(id);
      learners = ids.size;
    }

    return {
      quizzes: matching.slice(query.offset, end),
      total: matching.length,
      nextOffset: end < matching.length ? end : null,
      courses: courses
        .map((course) => ({
          id: course.id,
          title: courseTitle(course.id),
          thumbnailUrl: hidden.has(course.id) ? null : course.thumbnailUrl,
          quizzes: rows.filter((row) =>
            row.lessons.some((lesson) => lesson.courseId === course.id),
          ).length,
        }))
        .sort((a, b) =>
          a.title.localeCompare(b.title, undefined, { numeric: true }),
        ),
      statusCounts: {
        draft: rows.filter((row) => row.status === "draft").length,
        published: rows.filter((row) => row.status === "published").length,
        archived: rows.filter((row) => row.status === "archived").length,
      },
      canSeeResults,
      summary: {
        totalQuizzes: inScope.length,
        learners,
        averageScore: mean(
          perCourse.flatMap((course) =>
            course.average === null ? [] : [course.average],
          ),
        ),
        passRate: mean(
          perCourse.flatMap((course) =>
            course.passRate === null ? [] : [course.passRate],
          ),
        ),
      },
    };
  }

  return { list };
}
export type OverviewService = ReturnType<typeof createOverviewService>;
