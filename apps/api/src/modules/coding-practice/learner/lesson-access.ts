import { AppError } from "../../../lib/errors.ts";
import { isOpenFreeCourse, scopeOpensSection } from "../../access/index.ts";
import { actsAsCourseCreator } from "../../authorization/course-creator.ts";
import type { CourseService } from "../../courses/course/course.service.ts";
import { mayManageCourse } from "../../courses/shared/courses.utils.ts";
import type { AssignmentRow } from "../shared/coding.presenters.ts";
import {
  CodingErrors,
  isAdmin,
  type CodingActor,
  type CodingServiceOptions,
} from "../shared/coding.types.ts";

export type LessonAccessOptions = Pick<
  CodingServiceOptions,
  "database" | "accessService"
> & {
  courseService: Pick<CourseService, "findCourseById" | "getCourseContent">;
};

type Course = NonNullable<Awaited<ReturnType<CourseService["findCourseById"]>>>;

/** Who may practise what: the lab pages and the challenge gates ask here. */
export function createLessonAccess({
  database,
  courseService,
  accessService,
}: LessonAccessOptions) {
  /** Admins, the course's creator and staff who manage it. */
  async function managesCourse(actor: CodingActor, course: Course) {
    return (
      isAdmin(actor) ||
      actsAsCourseCreator(course, actor) ||
      (await mayManageCourse(
        database,
        course,
        actor.id,
        actor.roles,
        "coding.read",
      ))
    );
  }

  /**
   * Who may practise a lesson: the rule lesson playback applies. Admins,
   * the course's creator and staff who manage it always; anyone on a
   * preview lesson; anyone on a free course that is not restricted; anyone
   * else while they hold the course (and the lesson's section, for part of
   * a course). An unpublished lesson or course answers "not found".
   */
  async function requireLessonAccess(
    actor: CodingActor,
    assignment: Pick<AssignmentRow, "course_id" | "lesson_id">,
  ) {
    const course = await courseService.findCourseById(assignment.course_id);
    if (!course || course.deleted_at) throw CodingErrors.assignmentNotFound();
    const isManager = await managesCourse(actor, course);
    if (isManager) return { course, isManager };
    if (!assignment.lesson_id) return await requireCourseAccess(actor, course);
    const content = await courseService.getCourseContent(course);
    const lesson = content.lessons.find(
      (item) => item.id === assignment.lesson_id,
    );
    if (
      !lesson?.is_published ||
      !(await accessService.isCourseOpenToLearner(database, actor.id, course))
    )
      throw CodingErrors.assignmentNotFound();
    if (lesson.is_preview) return { course, isManager };
    if (
      isOpenFreeCourse({
        pricing_type: content.pricing?.pricing_type,
        access_type: content.accessRule?.access_type,
      })
    )
      return { course, isManager };
    const scope = await accessService.getAccessScope(
      database,
      actor.id,
      course.id,
    );
    if (!scope)
      throw new AppError(
        403,
        "COURSE_ACCESS_REQUIRED",
        "Get the course to practise this lesson.",
      );
    if (!scopeOpensSection(scope, lesson.section_id))
      throw new AppError(
        403,
        "LESSON_ACCESS_DENIED",
        "This lesson is not part of your access to the course.",
      );
    return { course, isManager };
  }

  /**
   * The course's practice list (not under a lecture): open to whoever holds
   * any part of the course, and to everyone on an open free course.
   */
  async function requireCourseAccess(actor: CodingActor, course: Course) {
    if (
      !(await accessService.isCourseOpenToLearner(database, actor.id, course))
    )
      throw CodingErrors.assignmentNotFound();
    const content = await courseService.getCourseContent(course);
    if (
      isOpenFreeCourse({
        pricing_type: content.pricing?.pricing_type,
        access_type: content.accessRule?.access_type,
      })
    )
      return { course, isManager: false };
    const scope = await accessService.getAccessScope(
      database,
      actor.id,
      course.id,
    );
    if (!scope)
      throw new AppError(
        403,
        "COURSE_ACCESS_REQUIRED",
        "Get the course to practise.",
      );
    return { course, isManager: false };
  }

  /**
   * The lessons of a course whose practice this learner may open, by the
   * rule of requireLessonAccess: every published lesson for staff, on an
   * open free course and for whoever holds the course (their sections);
   * otherwise only the free-preview lessons. Null: every lesson.
   */
  async function practisableLessons(
    actor: CodingActor,
    courseId: string,
  ): Promise<Set<string> | null> {
    const course = await courseService.findCourseById(courseId);
    if (!course || course.deleted_at) throw CodingErrors.assignmentNotFound();
    if (await managesCourse(actor, course)) return null;
    if (
      !(await accessService.isCourseOpenToLearner(database, actor.id, course))
    )
      throw CodingErrors.assignmentNotFound();
    const content = await courseService.getCourseContent(course);
    const published = content.lessons.filter((lesson) => lesson.is_published);
    if (
      isOpenFreeCourse({
        pricing_type: content.pricing?.pricing_type,
        access_type: content.accessRule?.access_type,
      })
    )
      return new Set(published.map((lesson) => lesson.id));
    const scope = await accessService.getAccessScope(
      database,
      actor.id,
      course.id,
    );
    return new Set(
      published
        .filter(
          (lesson) =>
            lesson.is_preview ||
            (scope ? scopeOpensSection(scope, lesson.section_id) : false),
        )
        .map((lesson) => lesson.id),
    );
  }

  return { managesCourse, requireLessonAccess, practisableLessons };
}
