import {
  getCourseOutlineInputSchema,
  getCourseOutlineOutputSchema,
  listMyCoursesInputSchema,
  listMyCoursesOutputSchema,
} from "@veolms/contracts";
import { AppError } from "../../../lib/errors.ts";
import { defineTool } from "./registry.ts";
import type { ToolServices } from "./tool-services.ts";

/** The courses this person may manage: the course editor's list. */
export const listMyCourses = defineTool({
  name: "list_my_courses",
  kind: "read",
  untrusted: true,
  door: "list_my_courses",
  ownership: { by: "service", where: "course.service.ts:listMyCourses" },
  input: listMyCoursesInputSchema,
  output: listMyCoursesOutputSchema,
  permission: "course.read",
  courseOf: () => null,
  run: async (services: ToolServices, actor) => {
    const { courses } = await services.courseService.listMyCourses(
      actor.id,
      actor.roles,
    );
    return {
      courses: courses.map((course) => ({
        id: course.id,
        title: course.title,
        status: course.status,
        totalSections: course.totalSections,
        totalLessons: course.totalLessons,
      })),
    };
  },
});

/** Sections and lessons in order, and what each lesson already has. */
export const getCourseOutline = defineTool({
  name: "get_course_outline",
  kind: "read",
  untrusted: true,
  door: "get_course_outline",
  ownership: { by: "registry" },
  input: getCourseOutlineInputSchema,
  output: getCourseOutlineOutputSchema,
  permission: "course.read",
  courseOf: (input) => input.courseId,
  run: async (services: ToolServices, _actor, input) => {
    const course = await services.courseService.findCourseById(input.courseId);
    if (!course)
      throw new AppError(404, "COURSE_NOT_FOUND", "Course not found.");
    const content = await services.courseService.getCourseContent(course);
    const flags = await services.lessonFlags(
      content.lessons.map((lesson) => lesson.id),
    );
    const byPosition = (left: { position: number }, right: typeof left) =>
      left.position - right.position;
    return {
      courseId: course.id,
      title: course.title,
      sections: [...content.sections].sort(byPosition).map((section) => ({
        id: section.id,
        title: section.title,
        lessons: content.lessons
          .filter((lesson) => lesson.section_id === section.id)
          .sort(byPosition)
          .map((lesson) => ({
            id: lesson.id,
            title: lesson.title,
            kind: lesson.content_type,
            hasVideo:
              lesson.content_type === "video" &&
              Boolean(lesson.content_media_id),
            hasSubtitles: flags.subtitles.has(lesson.id),
            hasNotes: flags.notes.has(lesson.id),
            hasQuiz: flags.quizzes.has(lesson.id),
            hasLab: flags.labs.has(lesson.id),
          })),
      })),
    };
  },
});
