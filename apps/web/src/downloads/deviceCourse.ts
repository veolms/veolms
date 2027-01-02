/**
 * One course as this device knows it: the overview answer kept with the
 * downloads, the kept lessons, and the progress this browser holds. Nothing
 * here asks the server.
 */

import type { CourseOverviewResponse } from "@veolms/contracts";
import type { OfflineLesson } from "@veolms/web-core";
import type { Course } from "../courses/catalogue";
import { formatCourseDuration } from "../courses/courseAdapter";
import { getCatalogueCardProgressPercent } from "../learning/catalogueCardProgress";
import { adaptCourseOverviewToCurriculum } from "../learning/courseCurriculumAdapter";
import type { StoredCourseLesson } from "../learning/coursePlayerNavigation";
import type { LocalLearningProgressItem } from "../learning/learningProgressStorage";

/** As the lesson list counts a lesson watched. */
const COMPLETE_PERCENT = 99.5;

/** What is read from the device once for a course. */
export interface SavedCourse {
  overview: CourseOverviewResponse | null;
  picture: string | null;
  progress: readonly LocalLearningProgressItem[];
  /** The lesson the learner had open last. */
  lastLesson: StoredCourseLesson;
  signedIn: boolean;
}

export interface DeviceCourse {
  slug: string;
  course: Course;
  copies: readonly OfflineLesson[];
  /** The lesson pressing the course opens. */
  playNumber: number;
}

export function asCourseOverview(
  value: unknown,
): CourseOverviewResponse | null {
  const overview = value as Partial<CourseOverviewResponse> | null;
  return overview?.course && Array.isArray(overview.sections)
    ? (overview as CourseOverviewResponse)
    : null;
}

export function buildDeviceCourse(
  slug: string,
  copies: readonly OfflineLesson[],
  saved: SavedCourse,
): DeviceCourse {
  const { overview, picture, progress } = saved;
  const doneIds = new Set<string>();
  const doneNumbers = new Set<number>();
  for (const item of progress) {
    if (item.progressPercent < COMPLETE_PERCENT) continue;
    if (item.lessonId) doneIds.add(item.lessonId);
    else doneNumbers.add(item.lessonNumber);
  }

  const adapted = overview ? adaptCourseOverviewToCurriculum(overview) : null;
  const numberById = new Map(
    [...(adapted?.lessonsByNumber ?? [])].map(([number, lesson]) => [
      lesson.id,
      number,
    ]),
  );
  // A kept lesson opens at the number it has now: lessons can have moved
  // since it was downloaded.
  const kept = copies
    .map((copy) => ({
      copy,
      number: numberById.get(copy.lessonId) ?? copy.lessonNumber,
    }))
    .sort((a, b) => a.number - b.number);

  const lectures = adapted ? adapted.totalLessons : copies.length;
  const percent = getCatalogueCardProgressPercent({
    signedIn: saved.signedIn,
    serverPercent: null,
    totalLessons: lectures,
    localItems: progress,
  });
  const durationSeconds = [...(adapted?.lessonsByNumber.values() ?? [])].reduce(
    (sum, lesson) => sum + (lesson.durationSeconds ?? 0),
    0,
  );
  const playable = kept.filter(({ copy }) => copy.playable);
  const lastNumber =
    numberById.get(saved.lastLesson.uuid ?? "") ?? saved.lastLesson.number;
  // With none that plays, the first kept one: its page says why.
  const chosen =
    playable.find(({ number }) => number === lastNumber) ??
    playable.find(
      ({ copy, number }) =>
        !doneIds.has(copy.lessonId) && !doneNumbers.has(number),
    ) ??
    playable[0] ??
    kept[0];

  return {
    slug,
    course: {
      id: overview?.course.id ?? slug,
      slug,
      title: overview?.course.title ?? copies[0]?.courseTitle ?? slug,
      description: overview?.course.shortDescription ?? "",
      // Cards show neither.
      level: "Beginner",
      category: "Development",
      sections: adapted?.sections.length ?? 1,
      lectures,
      progress: percent,
      started: progress.some((item) => item.progressPercent > 0),
      enrolled: true,
      duration: formatCourseDuration(durationSeconds),
      students: 0,
      thumbnail: picture ?? "",
      lifecycleStatus: "published",
      isApi: true,
    },
    copies,
    playNumber: chosen?.number ?? 1,
  };
}
