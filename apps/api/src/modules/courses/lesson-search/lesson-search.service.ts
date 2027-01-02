import type { LessonSearchResponse } from "@veolms/contracts";
import type { Database } from "@veolms/database";
import type { Kysely } from "kysely";

import { AppError } from "../../../lib/errors.ts";
import type { AccessService } from "../../access/index.ts";
import { hasAcademyPermission } from "../../authorization/index.ts";
import {
  COURSE_UUID_PATTERN,
  type CourseService,
} from "../course/course.service.ts";
import {
  createLessonContentAccess,
  findFirstPublishedLessonId,
} from "../course/lesson-content-access.ts";
import {
  isLessonListedInOverview,
  resolveOverviewVisibility,
  type OverviewViewer,
} from "../course/overview-visibility.ts";
import { searchQuery } from "./lesson-search-words.ts";
import * as repo from "./lesson-search.repository.ts";

const MOMENTS_PER_LESSON = 3;
const MOMENTS_LISTED = 60;

/** Finds where something is said in the lessons of one course. */
export function createLessonSearchService({
  database,
  courseService,
  accessService,
}: {
  database: Kysely<Database>;
  courseService: Pick<
    CourseService,
    "findCourseById" | "findCourseBySlug" | "getCourseContent"
  >;
  accessService: Pick<
    AccessService,
    "getAccessScope" | "isCourseOpenToLearner"
  >;
}) {
  /**
   * The lessons this viewer may open, in the course's order: those the
   * course overview lists for them, by the rule that opens a lesson's
   * content. A course the overview does not show is not found.
   */
  async function openLessonIds(
    courseIdOrSlug: string,
    user: OverviewViewer | undefined,
  ): Promise<string[]> {
    const course = COURSE_UUID_PATTERN.test(courseIdOrSlug)
      ? await courseService.findCourseById(courseIdOrSlug)
      : await courseService.findCourseBySlug(courseIdOrSlug);
    const viewer = user && {
      ...user,
      previewsEveryCourse: await hasAcademyPermission(
        database,
        user.id,
        "course.preview",
      ),
    };
    const visibility = course && resolveOverviewVisibility(course, viewer);
    if (
      !course ||
      !visibility ||
      (!visibility.mayOpen &&
        !(await accessService.isCourseOpenToLearner(
          database,
          user?.id,
          course,
        )))
    ) {
      throw new AppError(404, "COURSE_NOT_FOUND", "Course not found.");
    }

    const { sections, lessons, pricing, accessRule } =
      await courseService.getCourseContent(course);
    const accessTo = createLessonContentAccess({
      viewer,
      course,
      pricingType: pricing?.pricing_type,
      accessType: accessRule?.access_type,
      accessScope: async () =>
        user
          ? await accessService.getAccessScope(database, user.id, course.id)
          : null,
    });
    const firstLessonId = findFirstPublishedLessonId(sections, lessons);
    const sectionPosition = new Map(
      sections.map((section) => [section.id, section.position]),
    );
    const open: typeof lessons = [];
    for (const lesson of lessons) {
      if (
        !sectionPosition.has(lesson.section_id) ||
        !isLessonListedInOverview(lesson, visibility)
      )
        continue;
      const access = await accessTo({
        is_preview: lesson.is_preview,
        isFirstLesson: lesson.id === firstLessonId,
        section_id: lesson.section_id,
      });
      if (access === "open") open.push(lesson);
    }
    return open
      .sort(
        (a, b) =>
          sectionPosition.get(a.section_id)! -
            sectionPosition.get(b.section_id)! || a.position - b.position,
      )
      .map((lesson) => lesson.id);
  }

  async function search(
    courseIdOrSlug: string,
    typed: string,
    user: OverviewViewer | undefined,
  ): Promise<LessonSearchResponse> {
    const lessonIds = await openLessonIds(courseIdOrSlug, user);
    const query = searchQuery(typed);
    if (!query || lessonIds.length === 0)
      return { moments: [], hasMore: false };
    const found = await repo.findMoments(database, {
      lessonIds,
      query,
      perLesson: MOMENTS_PER_LESSON,
      limit: MOMENTS_LISTED,
    });
    return {
      moments: found.map((moment) => ({
        lessonId: moment.lesson_id,
        language: moment.language,
        startSeconds: moment.start_seconds,
        endSeconds: moment.end_seconds,
        text: moment.body,
      })),
      hasMore: (found[0]?.found ?? 0) > found.length,
    };
  }

  return { search };
}

export type LessonSearchService = ReturnType<typeof createLessonSearchService>;
