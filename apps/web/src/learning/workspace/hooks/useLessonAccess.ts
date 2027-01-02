import { useMemo } from "react";
import { emiTestLocks, emiTestPlan } from "../../../courses/emi/emiTestData";
import type { AdaptedCurriculum } from "../../courseCurriculumAdapter";
import type {
  LessonContentAccessState,
  LessonParticipationState,
} from "../../Discussion";
import type {
  useCourseAccess,
  useCourseOverview,
} from "../../../services/courses";

export interface UseLessonAccessArgs {
  isAuthenticated: boolean;
  isAuthResolutionPending: boolean;
  courseAccessQuery: ReturnType<typeof useCourseAccess>;
  courseOverview: ReturnType<typeof useCourseOverview>["data"];
  selectedLesson: number;
  adaptedCurriculum: AdaptedCurriculum | null;
}

export interface UseLessonAccessResult {
  lessonContentAccess: LessonContentAccessState;
  lockedLessonNumbers: ReadonlySet<number>;
  lessonContentAccessReason: "login" | "access" | null;
  lessonParticipationState: LessonParticipationState;
  canParticipateInLessonDiscussion: boolean;
  /** Paying by EMI: set when the open lesson waits for one. */
  emiLock: { part: number; next: number } | null;
}

/**
 * What the visitor may do on the lesson page, read from the server's answer
 * for the course (`GET /courses/:slug/access`). The server decides by the
 * rule it plays lessons by, so a lesson shown unlocked plays and a locked
 * one is refused: whether it holds a grant, is a free course open to anyone
 * signed in, or is managed or reviewed by the visitor.
 */
export function useLessonAccess({
  isAuthenticated,
  isAuthResolutionPending,
  courseAccessQuery,
  courseOverview,
  selectedLesson,
  adaptedCurriculum,
}: UseLessonAccessArgs): UseLessonAccessResult {
  const courseAccess = courseAccessQuery.data;
  const opensEveryLesson = courseAccess?.access === "full";

  /**
   * The lessons of the sections a learner holding part of the course may
   * open (`openSectionIds`), by number.
   */
  const openLessonNumbers = useMemo<ReadonlySet<number>>(() => {
    const open = new Set<number>();
    const sectionIds = new Set(courseAccess?.openSectionIds ?? []);
    if (!adaptedCurriculum || sectionIds.size === 0) return open;
    for (const section of adaptedCurriculum.sections) {
      if (!sectionIds.has(section.sectionId)) continue;
      for (const lesson of section.lessons) open.add(lesson[0]);
    }
    return open;
  }, [adaptedCurriculum, courseAccess?.openSectionIds]);

  /** TEST DATA: every learner of a paid course has paid EMI 1. */
  const emiLessons = useMemo(() => {
    const lessons = new Map<number, number>();
    if (
      !courseAccess?.enrolled ||
      courseAccess.viewer !== "learner" ||
      courseAccess.pricing.pricingType !== "paid" ||
      !adaptedCurriculum
    ) {
      return lessons;
    }
    const locks = emiTestLocks(emiTestPlan(12000, adaptedCurriculum.sections));
    for (const section of adaptedCurriculum.sections) {
      const part = locks.get(section.sectionId);
      if (part === undefined) continue;
      for (const lesson of section.lessons) {
        if (!lesson[4]) lessons.set(lesson[0], part);
      }
    }
    return lessons;
  }, [adaptedCurriculum, courseAccess]);
  const emiPart = emiLessons.get(selectedLesson);
  const emiNext = emiLessons.size ? Math.min(...emiLessons.values()) : 0;
  const emiLock = useMemo(
    () => (emiPart === undefined ? null : { part: emiPart, next: emiNext }),
    [emiPart, emiNext],
  );

  const lessonContentAccess = useMemo<LessonContentAccessState>(() => {
    if (!courseOverview || !adaptedCurriculum) return "pending";

    const lesson = adaptedCurriculum.lessonsByNumber.get(selectedLesson);
    if (!lesson) return "pending";

    // Anyone may read a published lesson's discussions, enrolled or not and
    // signed in or not, so they do not wait to learn who the visitor is:
    // they load alongside the rest of the lesson. Taking part is another
    // matter (`lessonParticipationState`).
    const isPublicLesson =
      courseOverview.course?.status === "published" && lesson.isPublished;
    if (isPublicLesson) return "granted";
    if (isAuthResolutionPending) return "pending";
    if (!isAuthenticated) return "denied";
    if (!courseAccess) return "pending";
    if (emiLock) return "denied";
    return opensEveryLesson || openLessonNumbers.has(selectedLesson)
      ? "granted"
      : "denied";
  }, [
    adaptedCurriculum,
    courseAccess,
    courseOverview,
    emiLock,
    isAuthResolutionPending,
    isAuthenticated,
    openLessonNumbers,
    opensEveryLesson,
    selectedLesson,
  ]);

  /**
   * The lessons this visitor cannot play: every lesson that is not a
   * preview, unless the server says they open every lesson, and except the
   * course's first lesson when it opens to them and the lessons of the
   * sections they hold. Nothing is marked until the server has answered,
   * so locks never flash on and off.
   */
  const lockedLessonNumbers = useMemo<ReadonlySet<number>>(() => {
    const locked = new Set<number>(emiLessons.keys());
    if (!courseAccess || !adaptedCurriculum || opensEveryLesson) {
      return locked;
    }
    const firstLessonNumber = Math.min(
      ...adaptedCurriculum.lessonsByNumber.keys(),
    );
    for (const [number, lesson] of adaptedCurriculum.lessonsByNumber) {
      if (lesson.isPreview || openLessonNumbers.has(number)) continue;
      if (courseAccess.firstLessonOpen && number === firstLessonNumber) {
        continue;
      }
      locked.add(number);
    }
    return locked;
  }, [
    adaptedCurriculum,
    courseAccess,
    emiLessons,
    openLessonNumbers,
    opensEveryLesson,
  ]);

  const lessonContentAccessReason =
    lessonContentAccess === "denied"
      ? courseAccess?.lockedLessonsNeed === "sign-in" || !isAuthenticated
        ? "login"
        : "access"
      : null;

  const lessonParticipationState = useMemo<LessonParticipationState>(() => {
    if (isAuthResolutionPending || !courseOverview || !adaptedCurriculum) {
      return "pending";
    }
    if (!isAuthenticated) return "denied";
    if (!courseAccess) return "pending";
    // Posting has its own rule: a free course open to everyone plays for a
    // learner who never enrolled, who posts only once enrolled.
    return courseAccess.mayJoinDiscussions ? "granted" : "denied";
  }, [
    adaptedCurriculum,
    courseAccess,
    courseOverview,
    isAuthResolutionPending,
    isAuthenticated,
  ]);

  const canParticipateInLessonDiscussion =
    lessonContentAccess === "granted" && lessonParticipationState === "granted";
  return {
    lessonContentAccess,
    lockedLessonNumbers,
    lessonContentAccessReason,
    lessonParticipationState,
    canParticipateInLessonDiscussion,
    emiLock,
  };
}
