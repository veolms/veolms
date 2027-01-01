import type { LessonPracticeMarks } from "../../coding-practice/learner/useLessonPractice";
import type { LessonNotesMarks } from "../CurriculumLessonRows";
import { useCallback, useLayoutEffect } from "react";
import type { RefObject, Dispatch, SetStateAction } from "react";
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
} from "react";
import { DRAWER_SWIPE_THROUGH_VIEWPORT_CLASS } from "../../gestures/pointerGestureOwnership";
import type { Lesson } from "../courseContent";
import { Curriculum } from "../Curriculum";
import type { AdaptedCurriculumSection } from "../courseCurriculumAdapter";
import {
  LESSON_DRAWER_MAX_FLOATING_WIDTH,
  LESSON_DRAWER_MIN_FLOATING_WIDTH,
  type LessonDrawerHeroControlProps,
} from "../useLessonDrawerHeroControl";
import type { LessonDrawerViewportBounds } from "../useLessonDrawerHeroControl";
import {
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/components/sheet/Sheet";
import type { CurriculumHandle } from "../Curriculum";
import { lessonDrawerBoxStyle } from "./lessonDrawerBox";
import type { TouchEvent as ReactTouchEvent } from "react";
import { useLessonListTheme } from "../player/useLearningPlayerTheme";
import { useMountWhenSettled } from "@/components/ui/useMountWhenSettled";
import { MOBILE_NAV_KEEP_ATTRIBUTE } from "../../shell/academyShellConstants";

export interface CourseLessonsDrawerContentProps {
  lessonDrawerSurfaceRef: RefObject<HTMLDivElement | null>;
  lessonDrawerSkipFinalFocusRef: RefObject<boolean>;
  previousFocusRef: RefObject<HTMLElement | null>;
  lessonTriggerRef: RefObject<HTMLButtonElement | null>;
  phoneLessonDrawer: boolean;
  /** A screen where the lessons open in a sheet. */
  courseContentDrawerViewport: boolean;
  lessonListRef: RefObject<CurriculumHandle | null>;
  /** Puts the closed sheet where it would open now. */
  placeLessonSheet: () => void;
  lessonDrawerCollapsedSnapPoint: number;
  lessonDrawerViewportBounds: LessonDrawerViewportBounds | null;
  floatingLessonDrawerWidth: number;
  floatingLessonDrawerResizing: boolean;
  floatingLessonDrawerViewportWidth: number;
  floatingLessonDrawerSlidingClosed: boolean;
  handleFloatingLessonDrawerResizeKeyDown: (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => void;
  startFloatingLessonDrawerResize: (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => void;
  handleLessonDrawerTouchStartCapture: (
    event: ReactTouchEvent<HTMLElement>,
  ) => void;
  curriculumSections: AdaptedCurriculumSection[];
  curriculumLessonsById: Map<number, Lesson>;
  lessonDrawerScrollportRef: RefObject<HTMLElement | null>;
  selectedLesson: number;
  lessonProgress: Record<number, number>;
  /** See `Curriculum`'s `progressPending`. */
  progressPending?: boolean;
  lockedLessonNumbers: ReadonlySet<number>;
  selectLesson: (lessonNumber: number, view?: "video" | "quiz") => void;
  onOpenCourseOverview: () => void;
  courseNavigationActionLabel: string | undefined;
  courseTitle: string;
  courseThumbnail: string | undefined;
  courseThumbnailSrcSet: string | undefined;
  coursePersistenceKey: string;
  curriculumLessonResources: Map<
    number,
    readonly {
      id: string;
      mediaAssetId: string;
      title: string;
      mediaAsset?:
        | {
            originalFilename: string;
            mimeType: string;
            sizeBytes: number;
            status:
              "uploading" | "uploaded" | "processing" | "ready" | "failed";
          }
        | undefined;
    }[]
  >;
  courseSlug: string | undefined;
  curriculumQuizLessonNumbers: Set<number>;
  showingQuiz: boolean;
  handleOpenLessonQuiz: (lessonNumber: number) => void;
  /** Lessons with coding practice, and opening it. */
  lessonPractice?: LessonPracticeMarks;
  /** Lessons with published notes, and opening them. */
  lessonNotes?: LessonNotesMarks;
  /**
   * "Edit lesson" in a lesson card's More menu, for staff who may edit the
   * course's lessons. Left out, or null for a lesson, and the row is not
   * there.
   */
  editLessonOf?: (lessonNumber: number) => { onOpen(): void } | null;
  isApiRoute: boolean;
  isCourseOverviewLoading: boolean;
  courseUnavailable: "failed" | "not-found" | "no-lessons" | null;
  closeLessonDrawer: () => void;
  setLessonDrawerSnapPoint: Dispatch<SetStateAction<string | number | null>>;
  lessonDrawerHeroControlProps: LessonDrawerHeroControlProps;
}

export function CourseLessonsDrawerContent({
  lessonDrawerSurfaceRef,
  lessonDrawerSkipFinalFocusRef,
  previousFocusRef,
  lessonTriggerRef,
  phoneLessonDrawer,
  courseContentDrawerViewport,
  lessonListRef,
  placeLessonSheet,
  lessonDrawerCollapsedSnapPoint,
  lessonDrawerViewportBounds,
  floatingLessonDrawerWidth,
  floatingLessonDrawerResizing,
  floatingLessonDrawerViewportWidth,
  floatingLessonDrawerSlidingClosed,
  handleFloatingLessonDrawerResizeKeyDown,
  startFloatingLessonDrawerResize,
  handleLessonDrawerTouchStartCapture,
  curriculumSections,
  curriculumLessonsById,
  lessonDrawerScrollportRef,
  selectedLesson,
  lessonProgress,
  progressPending = false,
  lockedLessonNumbers,
  selectLesson,
  onOpenCourseOverview,
  courseNavigationActionLabel,
  courseTitle,
  courseThumbnail,
  courseThumbnailSrcSet,
  coursePersistenceKey,
  curriculumLessonResources,
  courseSlug,
  curriculumQuizLessonNumbers,
  showingQuiz,
  handleOpenLessonQuiz,
  lessonPractice,
  lessonNotes,
  editLessonOf,
  isApiRoute,
  isCourseOverviewLoading,
  courseUnavailable,
  closeLessonDrawer,
  setLessonDrawerSnapPoint,
  lessonDrawerHeroControlProps,
}: CourseLessonsDrawerContentProps) {
  const lessonTheme = useLessonListTheme("drawer");
  // On a phone or tablet the lessons are built once the page has settled and
  // kept while the sheet is closed: built on the tap (1,250 elements for a
  // 30-section course), the sheet stood still for 0.8 to 1 s at phone
  // speed before it moved, and 0.55 s on every later tap (9 Dec 2026).
  const keepBuilt = useMountWhenSettled(courseContentDrawerViewport);
  // The list is given the height it opens with as it is built. Known only at
  // the first tap, it took the list from 727px to 518px under the finger, and
  // the list was drawn again in the middle of the slide.
  useLayoutEffect(() => {
    if (keepBuilt) placeLessonSheet();
    // Another lesson moves the list as well.
  }, [keepBuilt, placeLessonSheet, selectedLesson]);
  // The same handler on every render, so the list (a memo) is not drawn
  // again whenever the page is.
  const expandOnSearch = useCallback(
    () => setLessonDrawerSnapPoint(1),
    [setLessonDrawerSnapPoint],
  );
  // prettier-ignore
  return (
    <SheetContent
      keepMounted={keepBuilt}
      keepDrawn
      data-lesson-theme={lessonTheme}
      // It covers the menu: its scrolling, also its own jump to the lesson
      // being watched, is not the page's and leaves the menu there.
      {...{ [MOBILE_NAV_KEEP_ATTRIBUTE]: "" }}
      ref={lessonDrawerSurfaceRef}
      viewportClassName={DRAWER_SWIPE_THROUGH_VIEWPORT_CLASS}
      aria-label="Course lessons"
      // The sheet itself takes focus as it opens (it is announced as
      // "Course lessons", and Tab goes on into the list). Its first control
      // did before: looking for it checked every card of the list, and
      // focusing it scrolled the list back to its top after it had been put
      // at the lesson being played (9 Dec 2026).
      initialFocus={lessonDrawerSurfaceRef}
      finalFocus={() => {
        if (lessonDrawerSkipFinalFocusRef.current) {
          lessonDrawerSkipFinalFocusRef.current = false;
          return false;
        }
        return previousFocusRef.current || lessonTriggerRef.current;
      }}
      style={
        lessonDrawerBoxStyle({
          phone: phoneLessonDrawer,
          collapsedSnapPoint: lessonDrawerCollapsedSnapPoint,
          bounds: lessonDrawerViewportBounds,
          floatingWidth: floatingLessonDrawerWidth,
        }) as CSSProperties
      }
      className={[
        "learning-course-content-drawer overflow-hidden",
        phoneLessonDrawer
          ? // Square at the top: the sheet hangs from the player's bottom
            // edge, and rounded corners left a notch on each side through
            // which the page behind showed (reading mode's grain, as a
            // patch of noise beside the video). The list in it is not
            // rounded either.
            "[--drawer-bleed-background:var(--canvas)] bg-(--canvas) data-[swipe-direction=down]:border-t-0 data-[swipe-axis=y]:[--drawer-content-max-height:100dvh] shadow-[0_-18px_48px_rgba(0,0,0,0.32)] [&_.learning-curriculum]:rounded-none!"
          : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] [--drawer-bleed-background:color-mix(in_srgb,var(--app-shell)_74%,transparent)] overflow-hidden rounded-l-[12px]! rounded-r-(--learning-floating-curriculum-radius)! bg-[color-mix(in_srgb,var(--app-shell)_74%,transparent)] shadow-(--sidebar-menu-active-shadow) backdrop-blur-[calc(var(--sidebar-floating-base-blur,6px)+var(--sidebar-backdrop-blur,8px))] backdrop-saturate-[1.2] data-[swipe-direction=right]:rounded-l-[12px]! data-[swipe-direction=right]:rounded-r-(--learning-floating-curriculum-radius)! [&_.learning-curriculum]:rounded-none! [&_.learning-curriculum]:bg-transparent!",
      ].join(" ")}
    >
      {!phoneLessonDrawer && (
        <div
          data-base-ui-swipe-ignore=""
          data-floating-curriculum-resize=""
          data-resizing={floatingLessonDrawerResizing ? "" : undefined}
          data-learning-swipe-ignore=""
          className="group/resize absolute inset-y-0 left-0 z-40 flex w-5 cursor-ew-resize touch-none items-center justify-start focus-visible:bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--accent)"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize floating course curriculum"
          aria-valuemin={LESSON_DRAWER_MIN_FLOATING_WIDTH}
          aria-valuemax={LESSON_DRAWER_MAX_FLOATING_WIDTH}
          aria-valuenow={Math.round(
            Math.max(
              LESSON_DRAWER_MIN_FLOATING_WIDTH,
              floatingLessonDrawerViewportWidth,
            ),
          )}
          aria-valuetext={`${Math.round(
            Math.max(
              LESSON_DRAWER_MIN_FLOATING_WIDTH,
              floatingLessonDrawerViewportWidth,
            ),
          )} pixels wide${
            floatingLessonDrawerSlidingClosed ? ", sliding closed" : ""
          }`}
          title="Resize or close floating course content"
          tabIndex={0}
          onKeyDown={handleFloatingLessonDrawerResizeKeyDown}
          onPointerDown={startFloatingLessonDrawerResize}
        >
          <span
            aria-hidden="true"
            className="h-[calc(100%-28px)] w-0.5 rounded-full bg-[linear-gradient(180deg,transparent,color-mix(in_srgb,var(--accent)_54%,var(--border))_16%,color-mix(in_srgb,var(--accent)_54%,var(--border))_84%,transparent)] opacity-0 shadow-[0_0_0_transparent] transition-opacity duration-160 group-hover/resize:opacity-70 group-focus-visible/resize:opacity-70 group-data-resizing/resize:opacity-100"
          />
        </div>
      )}
      <SheetTitle className="sr-only">Course lessons</SheetTitle>
      <SheetDescription className="sr-only">
        Browse sections and choose a lesson.
      </SheetDescription>
      <div
        className="min-h-0 flex-1 overflow-hidden"
        onTouchStartCapture={handleLessonDrawerTouchStartCapture}
      >
        <Curriculum
          handleRef={lessonListRef}
          windowed
          sections={curriculumSections}
          lessonsById={curriculumLessonsById}
          scrollportRef={lessonDrawerScrollportRef}
          scrollportId="lesson-drawer-curriculum-scrollport"
          selectedLesson={selectedLesson}
          lessonProgress={lessonProgress}
          progressPending={progressPending}
          lockedLessonNumbers={lockedLessonNumbers}
          onSelectLesson={selectLesson}
          onOpenCourseOverview={onOpenCourseOverview}
          courseNavigationActionLabel={courseNavigationActionLabel}
          courseTitle={courseTitle}
          courseThumbnail={courseThumbnail}
          courseThumbnailSrcSet={courseThumbnailSrcSet}
          persistenceKey={coursePersistenceKey}
          lessonResources={curriculumLessonResources}
          resourceCourseKey={courseSlug}
          quizLessonNumbers={curriculumQuizLessonNumbers}
          activeQuizLesson={showingQuiz ? selectedLesson : null}
          onOpenLessonQuiz={handleOpenLessonQuiz}
          lessonPractice={lessonPractice}
          lessonNotes={lessonNotes}
          editLessonOf={editLessonOf}
          isLoading={isApiRoute && isCourseOverviewLoading}
          unavailable={courseUnavailable !== null}
          loadFailed={courseUnavailable === "failed"}
          onClose={closeLessonDrawer}
          onHide={closeLessonDrawer}
          overPage
          onLessonSearchOpen={phoneLessonDrawer ? expandOnSearch : undefined}
          drawerHeroControlProps={
            phoneLessonDrawer ? lessonDrawerHeroControlProps : undefined
          }
        />
      </div>
    </SheetContent>
  );
}
