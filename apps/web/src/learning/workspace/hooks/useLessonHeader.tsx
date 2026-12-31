import {
  useLayoutEffect,
  type RefObject,
  type Dispatch,
  type SetStateAction,
  type JSX,
} from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import type {
  LessonVideoPlayerProps,
  RegisterPersistentLearningPlayer,
} from "../../player";
import type { Lesson } from "../../courseContent";
import type { AdaptedCurriculumSection } from "../../courseCurriculumAdapter";
import type { useLessonTitleHeightSwipe } from "../../player/LessonPlayerHeightHandle";
import type { LiveLessonProgress } from "../../player/liveLessonProgress";
import { endsTextSelection, notePress } from "../../textSelectionClick";
import type { LessonEditPart } from "./useLessonEditPath";

export interface UseLessonHeaderArgs {
  courseSlug: string | undefined;
  persistentPlayerCourseRouteKey: string | undefined;
  persistentPlayerLessonPath: string | undefined;
  persistentPlayerReturnPath: string | undefined;
  registerPersistentPlayer: RegisterPersistentLearningPlayer | undefined;
  isLessonAvailable: (lessonNumber: number) => boolean;
  selectedLesson: number;
  lessonDrawer: boolean;
  playerWrapRef: RefObject<HTMLDivElement | null>;
  lessonTriggerRef: RefObject<HTMLButtonElement | null>;
  curriculumSections: AdaptedCurriculumSection[];
  curriculumLessonsById: Map<number, Lesson>;
  currentLesson: Lesson;
  detachedProgressTarget:
    | {
        userId: string;
        courseKey: string;
        lessonIdsByNumber: ReadonlyMap<number, string> | undefined;
      }
    | undefined;
  liveLessonProgress: LiveLessonProgress;
  stickyPlayer: boolean;
  appliedPlayerHeight: number | null;
  readingGrowable:
    | {
        growth: number | null;
        onGrowthChange: Dispatch<SetStateAction<number | null>>;
      }
    | undefined;
  onHeaderPointerLeave: () => void;
  onHeaderPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  titleSwipeHandlers: Omit<
    ReturnType<typeof useLessonTitleHeightSwipe>,
    "onHeaderPointerMove" | "onHeaderPointerLeave"
  >;
  selectLesson: (lessonNumber: number, view?: "video" | "quiz") => void;
  openLessonDrawerInPlace: () => void;
  lessonPlayerProps: LessonVideoPlayerProps;
  /**
   * This lesson's Edit lesson page, on a part, for those who may edit it
   * (`useLessonEditPath`).
   */
  lessonEditHref: ((part: LessonEditPart) => string) | null;
  /** The lesson's notes are on screen, in the video's place. */
  notesOpen: boolean;
  onOpenLessonEditor?: (path: string) => void;
}

export interface UseLessonHeaderResult {
  lessonHeader: (contained?: boolean, titleLoading?: boolean) => JSX.Element;
}

export function useLessonHeader({
  courseSlug,
  persistentPlayerCourseRouteKey,
  persistentPlayerLessonPath,
  persistentPlayerReturnPath,
  registerPersistentPlayer,
  isLessonAvailable,
  selectedLesson,
  lessonDrawer,
  playerWrapRef,
  lessonTriggerRef,
  curriculumSections,
  curriculumLessonsById,
  currentLesson,
  detachedProgressTarget,
  liveLessonProgress,
  stickyPlayer,
  appliedPlayerHeight,
  readingGrowable,
  onHeaderPointerLeave,
  onHeaderPointerMove,
  titleSwipeHandlers,
  selectLesson,
  openLessonDrawerInPlace,
  lessonPlayerProps,
  lessonEditHref,
  notesOpen,
  onOpenLessonEditor,
}: UseLessonHeaderArgs): UseLessonHeaderResult {
  // Registers the player again whenever what it shows changes. Progress is
  // not among those: it is handed over as a live source (see
  // `liveLessonProgress`), since every registration re-renders the academy
  // layout in the middle of this commit.
  useLayoutEffect(() => {
    const anchor = playerWrapRef.current;
    if (
      !anchor ||
      !registerPersistentPlayer ||
      !persistentPlayerCourseRouteKey ||
      !persistentPlayerLessonPath ||
      !persistentPlayerReturnPath
    ) {
      return undefined;
    }

    return registerPersistentPlayer({
      anchor,
      courseRouteKey: persistentPlayerCourseRouteKey,
      lessonPath: persistentPlayerLessonPath,
      mediaKey:
        lessonPlayerProps.resumePersistenceKey ??
        lessonPlayerProps.media.fileName,
      playerProps: lessonPlayerProps,
      returnPath: persistentPlayerReturnPath,
      courseSlug,
      selectedLesson,
      onSelectLesson: selectLesson,
      curriculumSections,
      curriculumLessonsById,
      lessonProgress: liveLessonProgress,
      isLessonAvailable,
      progressTarget: detachedProgressTarget,
    });
  }, [
    courseSlug,
    curriculumLessonsById,
    curriculumSections,
    detachedProgressTarget,
    isLessonAvailable,
    lessonPlayerProps,
    liveLessonProgress,
    persistentPlayerCourseRouteKey,
    persistentPlayerLessonPath,
    persistentPlayerReturnPath,
    registerPersistentPlayer,
    selectLesson,
    selectedLesson,
    playerWrapRef,
  ]);

  // Over the note viewer the button edits the notes: the Edit lesson page
  // opens on Notes, ready to type. Otherwise it opens on Content.
  const lessonEditPath = lessonEditHref?.(notesOpen ? "notes" : "content");
  const lessonHeader = (contained = false, titleLoading = false) => (
    <header
      // At phone width the header goes into the discussion's scroll area,
      // which is padded 10px at its top; this one stands there until the
      // page knows it is on a phone (a page built ahead of time does not),
      // and is set the same so that nothing moves when it is swapped.
      className={`learning-workspace__lesson-header ${
        contained ? "" : "max-[640px]:pt-2.5"
      }`}
      data-lesson-edit={lessonEditPath ? "" : undefined}
      // Tells the video's resize grip when a mouse is over its strip (at
      // phone width the strip lies over the top of this header).
      onPointerMove={stickyPlayer ? onHeaderPointerMove : undefined}
      onPointerLeave={stickyPlayer ? onHeaderPointerLeave : undefined}
    >
      <button
        id="learning-course-content-trigger"
        ref={lessonTriggerRef}
        type="button"
        // On a phone drawn on its own: pressed, it changes, and the page
        // around it was drawn again with it while the lessons slid in.
        className={`learning-workspace__lesson-heading max-sm:will-change-transform ${appliedPlayerHeight === null && !readingGrowable ? "touch-pan-up" : "touch-none"}`}
        {...(stickyPlayer ? titleSwipeHandlers : undefined)}
        aria-label={`Open course lessons for ${currentLesson[1]}`}
        aria-expanded={lessonDrawer}
        // The title can be selected like any text (learning.css); a drag,
        // or a click that only lets go of a selection, does not open the
        // lessons.
        onPointerDownCapture={notePress}
        onClick={(event) => {
          if (endsTextSelection(event)) return;
          openLessonDrawerInPlace();
        }}
      >
        {/* The title, not the button, carries the padding, so it fills the
            button and a drag begun anywhere on it selects the title (one
            begun on the button's own box would not). */}
        <div className="min-w-0 flex-1">
          {titleLoading ? (
            <div className="learning-workspace__lesson-title">
              <span
                className="block h-5 w-40 max-w-full animate-pulse rounded-md bg-[color-mix(in_srgb,var(--text)_12%,transparent)]"
                data-testid="learning-lesson-title-loading"
                aria-hidden="true"
              />
            </div>
          ) : (
            <h1
              id="learning-lesson-title"
              className="learning-workspace__lesson-title"
            >
              {currentLesson[1]}
            </h1>
          )}
        </div>
      </button>
      {lessonEditPath ? (
        // For staff who may change the curriculum: the lesson's Edit lesson
        // page. A link, so it can also be opened in a new tab.
        <a
          href={lessonEditPath}
          className="learning-workspace__lesson-edit inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[color-mix(in_srgb,var(--text)_14%,transparent)] bg-transparent px-3 text-[0.86rem] font-semibold whitespace-nowrap text-(--text) no-underline transition-colors duration-140 hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
          aria-label={
            notesOpen
              ? `Edit notes: ${currentLesson[1]}`
              : `Edit lesson: ${currentLesson[1]}`
          }
          title={notesOpen ? "Edit these notes" : "Edit this lesson"}
          onClick={(event) => {
            if (
              !onOpenLessonEditor ||
              event.button !== 0 ||
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey ||
              event.altKey
            ) {
              return;
            }
            event.preventDefault();
            onOpenLessonEditor(lessonEditPath);
          }}
        >
          <PencilSimple size={15} weight="bold" aria-hidden="true" />
          <span>{notesOpen ? "Edit notes" : "Edit"}</span>
        </a>
      ) : null}
      {/* No quiz button here: the course content list marks a lesson that
          has a quiz and opens it, and the open quiz carries its own way
          back to the video. */}
    </header>
  );
  return {
    lessonHeader,
  };
}
