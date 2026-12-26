/**
 * One course as this device knows it: the course page's answer kept with the
 * downloads, the kept lessons, and the progress this browser holds. Nothing
 * here asks the server.
 */

import type { CourseOverviewResponse } from "@veolms/contracts";
import type { OfflineLesson } from "@veolms/web-core";
import type { Course } from "../courses/catalogue";
import { formatCourseDuration, formatDuration } from "../courses/courseAdapter";
import { getCatalogueCardProgressPercent } from "../learning/catalogueCardProgress";
import type { CourseSection, Lesson } from "../learning/courseContent";
import { adaptCourseOverviewToCurriculum } from "../learning/courseCurriculumAdapter";
import type { LocalLearningProgressItem } from "../learning/learningProgressStorage";

/** As the lesson list counts a lesson watched. */
const COMPLETE_PERCENT = 99.5;

/** What is read from the device once for a course. */
export interface SavedCourse {
  overview: CourseOverviewResponse | null;
  picture: string | null;
  progress: readonly LocalLearningProgressItem[];
  /** The lesson the learner had open last, by its number. */
  lastLesson: number | null;
  signedIn: boolean;
}

export interface DeviceLessonRow {
  /** Its place in the list. */
  number: number;
  /** The number in the lesson's address. */
  openNumber: number;
  lessonId: string;
  title: string;
  contentType: string;
  done: boolean;
  copy: OfflineLesson | null;
}

export interface DeviceCourse {
  slug: string;
  course: Course;
  shortDescription: string | undefined;
  /** Every section, as the course page lists them. */
  sections: CourseSection[];
  /** The sections are the course's own, from its saved overview. */
  outlined: boolean;
  rows: ReadonlyMap<number, DeviceLessonRow>;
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
  const rows = new Map<number, DeviceLessonRow>();
  const unplaced = new Set(copies);
  const byLessonId = new Map(copies.map((copy) => [copy.lessonId, copy]));
  const addRow = (row: Omit<DeviceLessonRow, "done">): Lesson => {
    const done = doneIds.has(row.lessonId) || doneNumbers.has(row.openNumber);
    rows.set(row.number, { ...row, done });
    if (row.copy) unplaced.delete(row.copy);
    const seconds = adapted?.lessonsByNumber.get(row.number)?.durationSeconds;
    return [
      row.number,
      row.title,
      seconds ? formatDuration(seconds) : "",
      done ? "done" : "todo",
      false,
      row.contentType as Lesson[5],
      row.lessonId,
    ];
  };

  const lessonIds = new Set(
    [...(adapted?.lessonsByNumber.values() ?? [])].map((lesson) => lesson.id),
  );
  // A kept lesson is found by its id; its number only when the id is gone,
  // since lessons can have moved since it was downloaded.
  const byNumber = new Map(
    copies
      .filter((copy) => !lessonIds.has(copy.lessonId))
      .map((copy) => [copy.lessonNumber, copy]),
  );
  const sections: CourseSection[] = (adapted?.sections ?? []).map(
    (section) => ({
      ...section,
      lessons: section.lessons.map(([number]) => {
        const lesson = adapted!.lessonsByNumber.get(number)!;
        return addRow({
          number,
          openNumber: number,
          lessonId: lesson.id,
          title: lesson.title,
          contentType: lesson.contentType ?? "video",
          copy: byLessonId.get(lesson.id) ?? byNumber.get(number) ?? null,
        });
      }),
    }),
  );

  // Kept lessons the saved course does not list (or there is no saved
  // course): a section of their own, so each can be played and removed.
  if (unplaced.size) {
    const first = rows.size;
    const rest = [...unplaced].sort((a, b) => a.lessonNumber - b.lessonNumber);
    sections.push({
      id: sections.length + 1,
      title: overview ? "Other downloaded lessons" : "Downloaded lessons",
      progress: `0/${rest.length}`,
      lessons: rest.map((copy, index) =>
        addRow({
          number: overview ? first + index + 1 : copy.lessonNumber,
          openNumber: copy.lessonNumber,
          lessonId: copy.lessonId,
          title: copy.lessonTitle,
          contentType: "video",
          copy,
        }),
      ),
    });
  }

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
  const playable = [...rows.values()]
    .filter((row) => row.copy?.playable)
    .sort((a, b) => a.number - b.number);
  const chosen =
    playable.find((row) => row.openNumber === saved.lastLesson) ??
    playable.find((row) => !row.done) ??
    playable[0] ??
    // None plays: the first kept one, whose page says why.
    [...rows.values()]
      .filter((row) => row.copy)
      .sort((a, b) => a.number - b.number)[0];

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
      sections: sections.length,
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
    shortDescription: overview?.course.shortDescription?.trim() || undefined,
    sections,
    outlined: overview !== null,
    rows,
    copies,
    playNumber: chosen?.openNumber ?? copies[0]?.lessonNumber ?? 1,
  };
}
