import { lessonPictureUrl } from "../../../courses/lessonPicture";
import { useEffect, useMemo, useRef } from "react";
import type { NextLessonInfo } from "../../player";
import type { Lesson } from "../../courseContent";
import { NON_VIDEO_LESSON_LABELS } from "../../lessonWithoutVideo";
import {
  getCourseThumbnail,
  getCourseThumbnailSrcSet,
} from "../../courseMetadata";
import type {
  AdaptedCurriculum,
  AdaptedCurriculumSection,
} from "../../courseCurriculumAdapter";
import { useLearningProgress } from "../../useLearningProgress";
import {
  useLiveLessonProgressSource,
  type LiveLessonProgress,
} from "../../player/liveLessonProgress";
import {
  readResumePosition,
  seedResumePositionFromProgress,
} from "../../player/lessonPlayerPersistence";
import { noteLessonPosition } from "../../lessonPositionOutbox";
import { LESSON_PROGRESS_COMPLETE_THRESHOLD } from "../workspaceConstants";
import { isPlaceholderLesson } from "../../staticLessonPage";
import {
  useCourseAccess,
  type useCourseOverview,
} from "../../../services/courses";

export interface UseLessonProgressStateArgs {
  awaitedLessonUuid: string | null;
  courseSlug: string | undefined;
  userId: string | undefined;
  isApiRoute: boolean;
  courseOverview: ReturnType<typeof useCourseOverview>["data"];
  isCourseOverviewError: boolean;
  selectedLesson: number;
  localLessonProgress: Record<number, number>;
  adaptedCurriculum: AdaptedCurriculum | null;
  curriculumSections: AdaptedCurriculumSection[];
  curriculumLessonsById: Map<number, Lesson>;
  courseAccessRefused: boolean;
}

export interface UseLessonProgressStateResult {
  lessonSequence: number[];
  recordProgress: (lessonNumber: number, progressPercent: number) => void;
  detachedProgressTarget:
    | {
        userId: string;
        courseKey: string;
        lessonIdsByNumber: ReadonlyMap<number, string> | undefined;
      }
    | undefined;
  lessonProgress: Record<number, number>;
  /** The learner's progress has arrived (see `useLearningProgress`). */
  progressKnown: boolean;
  /** The same progress for the player, which must not re-render with it. */
  liveLessonProgress: LiveLessonProgress;
  courseComplete: boolean;
  currentLessonIndex: number;
  previousLessonId: number | undefined;
  nextLessonId: number | undefined;
  courseThumbnail: string | undefined;
  courseThumbnailSrcSet: string | undefined;
  nextLessonInfo: NextLessonInfo | undefined;
}

export function useLessonProgressState({
  awaitedLessonUuid,
  courseSlug,
  userId,
  isApiRoute,
  courseOverview,
  isCourseOverviewError,
  selectedLesson,
  localLessonProgress,
  adaptedCurriculum,
  curriculumSections,
  curriculumLessonsById,
  courseAccessRefused,
}: UseLessonProgressStateArgs): UseLessonProgressStateResult {
  const lessonSequence = useMemo(
    () =>
      curriculumSections.flatMap(({ lessons }) => lessons.map(([id]) => id)),
    [curriculumSections],
  );
  // Without the stand-ins a page built for one lesson numbers the other
  // sections with (`isPlaceholderLesson`): they have no lesson's id, and
  // matched against the kept progress they had every item of those
  // sections dropped until the curriculum file was in (a change on screen
  // after the first paint, and progress not sent yet lost with it).
  const lessonIdsByNumber = useMemo<ReadonlyMap<number, string> | undefined>(
    () =>
      adaptedCurriculum
        ? new Map(
            [...adaptedCurriculum.lessonsByNumber.entries()]
              .filter(([, lesson]) => !isPlaceholderLesson(lesson))
              .map(
                ([lessonNumber, lesson]) => [lessonNumber, lesson.id] as const,
              ),
          )
        : undefined,
    [adaptedCurriculum],
  );
  // Progress is kept by the server only for a learner holding a grant to
  // the course or a free course open to everyone (learning-progress.service's
  // rule). Anyone else watching a free preview lesson of a course they do
  // not hold had every read and every save refused (403), every few
  // seconds and on from the mini player after they left. The access answer
  // is the one the page already holds (no request of its own).
  const courseAccess = useCourseAccess(courseOverview?.course?.slug, {
    enabled: Boolean(userId),
    fromTabCopy: true,
  }).data;
  // The server says so itself (`keepsProgress`): a grant, or a free course
  // open to everyone. Full access alone is not enough (an admin, a creator
  // or staff previewing every course keep none). An older answer without
  // it falls back to enrolment or an open free course.
  const progressKept =
    courseAccess !== undefined &&
    (courseAccess.keepsProgress ??
      (courseAccess.enrolled ||
        (courseAccess.pricing.pricingType === "free" &&
          courseAccess.canSelfEnroll)));
  const {
    lessonProgress: persistedLessonProgress,
    progressKnown,
    recordProgress,
  } = useLearningProgress({
    courseKey: courseOverview?.course?.slug,
    userId,
    lessonIdsByNumber,
    enabled:
      Boolean(courseOverview?.course?.slug) &&
      progressKept &&
      !(
        courseAccessRefused &&
        (courseOverview?.pricing?.pricingType === "paid" ||
          courseOverview?.canSelfEnroll === false)
      ),
  });
  // Handed to the persistent player so progress is still recorded while it
  // plays as the mini player, after this page has unmounted.
  const progressCourseKey = courseOverview?.course?.slug;
  const detachedProgressTarget = useMemo(
    () =>
      userId && progressCourseKey && progressKept
        ? { userId, courseKey: progressCourseKey, lessonIdsByNumber }
        : undefined,
    [lessonIdsByNumber, progressCourseKey, progressKept, userId],
  );
  // Lessons this account has started elsewhere resume where it left them,
  // for the player and for the hover/next-lesson preload alike (both read
  // the position stored in this browser).
  useEffect(() => {
    if (!courseSlug || !adaptedCurriculum) return;
    const coursePersistenceKey = encodeURIComponent(courseSlug);
    for (const [lessonNumber, progress] of Object.entries(
      persistedLessonProgress,
    )) {
      const durationSeconds = adaptedCurriculum.lessonsByNumber.get(
        Number(lessonNumber),
      )?.durationSeconds;
      if (!durationSeconds) continue;
      seedResumePositionFromProgress(
        `${coursePersistenceKey}-lesson-${lessonNumber}`,
        progress,
        durationSeconds,
      );
    }
  }, [adaptedCurriculum, courseSlug, persistedLessonProgress]);

  const lessonProgress = useMemo(() => {
    if (Object.keys(localLessonProgress).length === 0) {
      return persistedLessonProgress;
    }
    const merged = { ...persistedLessonProgress };
    for (const [lessonNumber, progress] of Object.entries(
      localLessonProgress,
    )) {
      const number = Number(lessonNumber);
      merged[number] = Math.max(merged[number] ?? 0, progress);
    }
    return merged;
  }, [localLessonProgress, persistedLessonProgress]);
  const liveLessonProgress = useLiveLessonProgressSource(lessonProgress);
  // A finished lesson opened again is where the learner carries on, even
  // left before it played a moment (its video still loading): "Continue"
  // took them back to the lesson they had stopped at before (a learner
  // starting the course over, 2026-11-14). Only a lesson played counts as
  // played last, so opening it is noted as played, at the place it opens
  // at. At least 1 second: a position of 0 is what a lesson watched to its
  // end leaves, and from there the server moves on to the next one. Once
  // per lesson opened, and only for one finished when it was opened (one
  // finishing while it plays is not opened again).
  const notedOpenRef = useRef<number | null>(null);
  useEffect(() => {
    if (awaitedLessonUuid) return;
    if (!progressKept || !progressKnown || !progressCourseKey) return;
    const durationSeconds =
      adaptedCurriculum?.lessonsByNumber.get(selectedLesson)?.durationSeconds;
    if (!durationSeconds || notedOpenRef.current === selectedLesson) return;
    notedOpenRef.current = selectedLesson;
    if ((lessonProgress[selectedLesson] ?? 0) < 100) return;
    noteLessonPosition(
      progressCourseKey,
      selectedLesson,
      Math.max(
        1,
        readResumePosition(
          `${encodeURIComponent(progressCourseKey)}-lesson-${selectedLesson}`,
          durationSeconds,
        ),
      ),
    );
  }, [
    adaptedCurriculum,
    awaitedLessonUuid,
    lessonProgress,
    progressCourseKey,
    progressKept,
    progressKnown,
    selectedLesson,
  ]);
  // Every lesson is finished, by the rule that gives a lesson its check mark
  // in the list. The end screen says the course is complete only then.
  const courseComplete = useMemo(
    () =>
      lessonSequence.every(
        (lessonNumber) =>
          curriculumLessonsById.get(lessonNumber)?.[3] === "done" ||
          (lessonProgress[lessonNumber] ?? 0) >=
            LESSON_PROGRESS_COMPLETE_THRESHOLD,
      ),
    [curriculumLessonsById, lessonProgress, lessonSequence],
  );
  const currentLessonIndex = lessonSequence.indexOf(selectedLesson);
  const previousLessonId =
    currentLessonIndex > 0 ? lessonSequence[currentLessonIndex - 1] : undefined;
  const nextLessonId =
    currentLessonIndex >= 0 && currentLessonIndex < lessonSequence.length - 1
      ? lessonSequence[currentLessonIndex + 1]
      : undefined;
  const courseThumbnail = useMemo(() => {
    if (courseOverview) {
      return courseOverview?.course?.thumbnailUrl || undefined;
    }
    if (isCourseOverviewError) {
      return undefined;
    }
    return isApiRoute ? undefined : getCourseThumbnail(courseSlug);
  }, [courseOverview, courseSlug, isApiRoute, isCourseOverviewError]);
  const courseThumbnailSrcSet =
    courseOverview?.course?.thumbnailSrcSet
      ?.map(({ url, width }) => `${url} ${width}w`)
      .join(", ") ||
    (!isApiRoute && !isCourseOverviewError
      ? getCourseThumbnailSrcSet(courseSlug)
      : undefined);
  const nextLessonInfo = useMemo<NextLessonInfo | undefined>(() => {
    if (nextLessonId === undefined) return undefined;
    const lesson = curriculumLessonsById.get(nextLessonId);
    if (!lesson) return undefined;
    const section = curriculumSections.find(({ lessons }) =>
      lessons.some(([id]) => id === nextLessonId),
    );
    const nextLessonRecord =
      adaptedCurriculum?.lessonsByNumber.get(nextLessonId);
    const nextLessonMediaId = nextLessonRecord?.contentMediaId;
    const nextIndex = lessonSequence.indexOf(nextLessonId);
    return {
      id: nextLessonId,
      title: lesson[1],
      // A reading or a quiz has no length to show; it is named instead.
      duration: (lesson[5] && NON_VIDEO_LESSON_LABELS[lesson[5]]) || lesson[2],
      sectionTitle: section?.title,
      thumbnailSrc: lessonPictureUrl({
        thumbnailMediaId: nextLessonRecord?.thumbnailMediaId,
        videoMediaId: nextLessonMediaId,
        fallback: courseThumbnail,
        width: 640,
      }),
      lectureNumber: nextIndex >= 0 ? nextIndex + 1 : undefined,
      totalLessons: lessonSequence.length,
    };
  }, [
    adaptedCurriculum,
    courseThumbnail,
    curriculumLessonsById,
    curriculumSections,
    lessonSequence,
    nextLessonId,
  ]);
  return {
    lessonSequence,
    recordProgress,
    detachedProgressTarget,
    lessonProgress,
    progressKnown,
    liveLessonProgress,
    courseComplete,
    currentLessonIndex,
    previousLessonId,
    nextLessonId,
    courseThumbnail,
    courseThumbnailSrcSet,
    nextLessonInfo,
  };
}
