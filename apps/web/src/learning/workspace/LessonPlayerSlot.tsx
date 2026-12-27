import { lazy, Suspense, useEffect, useRef } from "react";
import type { RefObject, Dispatch, SetStateAction } from "react";
import type { CSSProperties } from "react";
import { LoadError } from "../../components/LoadError";
import { getApiError } from "../../lib/api-error";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { LessonVideoPlayer } from "../player/LessonVideoPlayer";
import { LessonPlayerChromePlaceholder } from "../player/LessonPlayerChromePlaceholder";
import type {
  LessonVideoPlayerProps,
  RegisterPersistentLearningPlayer,
} from "../player";
import {
  LESSON_PLAYER_COMPACT_HEIGHT,
  LESSON_PLAYER_GROWTH_PROPERTY,
  LESSON_PLAYER_MAX_HEIGHT_PROPERTY,
  LESSON_PLAYER_TINY_HEIGHT,
  LessonPlayerHeightHandle,
  ReadingFullHeightGuide,
} from "../player/LessonPlayerHeightHandle";
import { QuizStageMessage } from "../../quizzes/attempt/QuizStageMessage";
import { ExamIcon as Exam } from "@phosphor-icons/react/Exam";
import type { MyQuizAssignment } from "@veolms/contracts";
import type { useCourseQuizAssignments } from "../../services/quizzes/quizzes.queries";
import type { CoursePlayerView } from "../coursePlayerNavigation";
import { NotesStageFallback } from "../../lesson-notes/reader/NotesStageFallback";

// The notes reader (blocks, highlighter, its styles) is fetched only when
// a lesson's notes are opened.
const NotesStage = lazy(() => import("../../lesson-notes/reader/NotesStage"));

/** The lesson's title button (`useLessonHeader`), focused on leaving the notes. */
const LESSON_TITLE_TRIGGER_ID = "learning-course-content-trigger";

// The quiz attempt and its animations load only when a learner opens a quiz.
const LazyQuizAttempt = lazy(
  () => import("../../quizzes/attempt/LazyQuizAttempt"),
);

export interface LessonPlayerSlotProps {
  playerWrapRef: RefObject<HTMLDivElement | null>;
  stickyPlayer: boolean;
  showingQuiz: boolean;
  /**
   * The notes in the video's place. False on a lesson the learner cannot
   * open: the player stays, showing the lesson's lock.
   */
  showingNotes: boolean;
  lessonTitle: string;
  /** The server refused the notes: show the lesson's lock instead. */
  onNotesAccessRefused: () => void;
  currentQuizAssignment:
    | MyQuizAssignment
    | {
        id: string;
        courseId: string;
        quizTitle: string;
        maxAttempts: number;
        passPercentage: number;
        activeAttemptId: null;
        attemptCount: number;
        bestScore: null;
        latestPassed: null;
      }
    | null;
  currentLessonUuid: string | undefined;
  selectedLesson: number;
  courseId: string | undefined;
  courseSlug: string | undefined;
  resumeLessonVideoPlayback: () => void;
  updateSelectedLessonProgress: (progress: number) => void;
  nextLessonId: number | undefined;
  onSelectLesson: (lessonId: number, view?: CoursePlayerView) => void;
  quizAssignmentLoading: boolean;
  /** The learner's own quiz list has answered: attempts are known. */
  quizAssignmentsAnswered: boolean;
  quizAssignmentsFailed: boolean;
  onRetryQuizAssignments: (() => void) | undefined;
  courseQuizAssignments: ReturnType<typeof useCourseQuizAssignments>;
  isDedicatedQuizLesson: boolean;
  hasLessonQuiz: (lessonNumber: number) => boolean;
  registerPersistentPlayer: RegisterPersistentLearningPlayer | undefined;
  appliedReadingGrowth: number | null;
  appliedPlayerHeight: number | null;
  shortPlayer: boolean;
  seekTimeOnly: boolean;
  persistentPlayerMounted: boolean;
  lessonPlayerProps: LessonVideoPlayerProps;
  playerHeight: number | null;
  setPlayerHeight: (next: number | null) => void;
  readingGrowable:
    | {
        growth: number | null;
        onGrowthChange: Dispatch<SetStateAction<number | null>>;
      }
    | undefined;
}

export function LessonPlayerSlot({
  playerWrapRef,
  stickyPlayer,
  showingQuiz,
  showingNotes,
  lessonTitle,
  onNotesAccessRefused,
  currentQuizAssignment,
  currentLessonUuid,
  selectedLesson,
  courseId,
  courseSlug,
  resumeLessonVideoPlayback,
  updateSelectedLessonProgress,
  nextLessonId,
  onSelectLesson,
  quizAssignmentLoading,
  quizAssignmentsAnswered,
  quizAssignmentsFailed,
  onRetryQuizAssignments,
  courseQuizAssignments,
  isDedicatedQuizLesson,
  hasLessonQuiz,
  registerPersistentPlayer,
  appliedReadingGrowth,
  appliedPlayerHeight,
  shortPlayer,
  seekTimeOnly,
  persistentPlayerMounted,
  lessonPlayerProps,
  playerHeight,
  setPlayerHeight,
  readingGrowable,
}: LessonPlayerSlotProps) {
  // "Back to video" goes away with the notes, and focus with it. Once the
  // notes are gone, focus lands on the lesson's title under the video.
  const focusTitleAfterNotes = useRef(false);
  useEffect(() => {
    if (showingNotes || !focusTitleAfterNotes.current) return;
    focusTitleAfterNotes.current = false;
    document
      .getElementById(LESSON_TITLE_TRIGGER_ID)
      ?.focus({ preventScroll: true });
  }, [showingNotes]);
  // Not a refusal (4xx): the quiz may be theirs, it could not be asked for.
  const quizFailed =
    courseQuizAssignments.isError &&
    !courseQuizAssignments.data &&
    getApiError(courseQuizAssignments.error).status >= 500;
  // The quiz is drawn only once the learner's own attempts are known. The
  // course's list carries none, and the panel starts an attempt by itself
  // when it is told there are none.
  const quizLoading =
    quizAssignmentLoading ||
    courseQuizAssignments.isLoading ||
    Boolean(currentQuizAssignment);
  // prettier-ignore
  return (
    <div
      ref={playerWrapRef}
      // A video at its full height scrolls away with the page. Once
      // the viewer has resized it (the grip, or the title on a touch
      // screen) it stays at the top while the title and description
      // scroll away beneath it. The grip marks the slot inside while
      // it is dragged, before the new height is saved, so the rule
      // reads that mark. The player itself is positioned on this slot,
      // so it follows. The slot sits above the page that scrolls
      // behind it, so the strip that resizes the video is never
      // covered. It never shrinks: on a phone its column scrolls, and the
      // overflow a minimize swipe puts on it would otherwise let it shrink
      // to nothing, hiding the player positioned on it mid-swipe.
      // In the iOS app the phone's status bar sits over the top of the
      // slot: a black band of that height (a border, as the slot's own
      // background is kept transparent) puts the video and its controls
      // below it, and the band stays above the video when it sticks.
      className={`learning-workspace__player-wrap shrink-0 max-[640px]:border-t-(length:--app-inset-top) max-[640px]:border-t-black ${stickyPlayer ? "z-40 has-[[data-learning-player-shortened]]:sticky! has-[[data-learning-player-shortened]]:top-0 has-[[data-learning-player-held]]:sticky! has-[[data-learning-player-held]]:top-0" : ""}`}
      data-learning-player-motion-target=""
    >
      {showingQuiz ? (
        // The quiz takes the video's place edge to edge, as the video
        // does. It used to sit in a padded box holding a second card.
        <div className="w-full min-w-0">
          {currentQuizAssignment && quizAssignmentsAnswered ? (
            <Suspense
              // The screen the quiz shows first, so nothing loads twice.
              fallback={
                <QuizStageMessage
                  lessonBadge={`Lesson ${selectedLesson} Quiz`}
                  onBackToVideo={
                    isDedicatedQuizLesson ? undefined : resumeLessonVideoPlayback
                  }
                  role="status"
                  label="Loading quiz"
                  visual={
                    <span className="text-(--muted)">
                      <LoadingSpinnerIcon size={26} />
                    </span>
                  }
                />
              }
            >
              <LazyQuizAttempt
                key={`${currentQuizAssignment.id}-${currentLessonUuid ?? selectedLesson}`}
                assignmentId={currentQuizAssignment.id}
                courseId={courseId ?? currentQuizAssignment.courseId}
                quizTitle={currentQuizAssignment.quizTitle}
                activeAttemptId={currentQuizAssignment.activeAttemptId}
                maxAttempts={currentQuizAssignment.maxAttempts}
                attemptCount={currentQuizAssignment.attemptCount}
                bestScore={currentQuizAssignment.bestScore}
                passPercentage={currentQuizAssignment.passPercentage}
                latestPassed={currentQuizAssignment.latestPassed}
                onBackToVideo={
                  isDedicatedQuizLesson ? undefined : resumeLessonVideoPlayback
                }
                onQuizRemoved={resumeLessonVideoPlayback}
                onPassed={() => updateSelectedLessonProgress(100)}
                lessonBadge={`Lesson ${selectedLesson} Quiz`}
                onContinueCourse={
                  nextLessonId === undefined
                    ? undefined
                    : () => {
                        resumeLessonVideoPlayback();
                        onSelectLesson(nextLessonId);
                      }
                }
              />
            </Suspense>
          ) : quizAssignmentsFailed ||
            (quizFailed && !quizAssignmentLoading) ? (
            <QuizStageMessage
              lessonBadge={`Lesson ${selectedLesson} Quiz`}
              onBackToVideo={
                isDedicatedQuizLesson ? undefined : resumeLessonVideoPlayback
              }
            >
              <LoadError
                subject="this quiz"
                message="Your answers and scores are safe. Check your connection and try again."
                onRetry={() => {
                  if (quizAssignmentsFailed) onRetryQuizAssignments?.();
                  if (courseQuizAssignments.isError)
                    void courseQuizAssignments.refetch();
                }}
              />
            </QuizStageMessage>
          ) : (
            <QuizStageMessage
              lessonBadge={`Lesson ${selectedLesson} Quiz`}
              onBackToVideo={
                isDedicatedQuizLesson ? undefined : resumeLessonVideoPlayback
              }
              role={quizLoading ? "status" : "alert"}
              label={quizLoading ? "Loading quiz assignment" : undefined}
              visual={
                quizLoading ? (
                  <span className="text-(--muted)">
                    <LoadingSpinnerIcon size={26} />
                  </span>
                ) : undefined
              }
              title={
                quizLoading ? undefined : "This quiz is not available to you"
              }
            >
              {quizLoading
                ? null
                : "It is not currently assigned to your course access."}
            </QuizStageMessage>
          )}
        </div>
      ) : showingNotes ? (
        // The notes take the video's place edge to edge, as the quiz does.
        <div className="w-full min-w-0">
          <Suspense fallback={<NotesStageFallback />}>
            <NotesStage
              key={currentLessonUuid ?? selectedLesson}
              courseId={courseId}
              courseSlug={courseSlug}
              lessonId={currentLessonUuid}
              lessonTitle={lessonTitle}
              onBackToVideo={() => {
                focusTitleAfterNotes.current = true;
                resumeLessonVideoPlayback();
              }}
              onAccessRefused={onNotesAccessRefused}
            />
          </Suspense>
        </div>
      ) : isDedicatedQuizLesson && !hasLessonQuiz(selectedLesson) ? (
        <div className="w-full max-w-4xl mx-auto p-8 sm:p-12 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-(--accent-ink,var(--accent))">
            <Exam size={28} weight="duotone" />
          </div>
          <h2 className="text-base font-semibold text-(--text)">
            Quiz Assessment Not Available
          </h2>
          <p className="mt-1.5 text-xs sm:text-sm text-(--muted) max-w-md mx-auto">
            This lesson does not currently have an active quiz assessment
            assigned.
          </p>
        </div>
      ) : registerPersistentPlayer ? (
        <div
          // A reading pulled taller keeps its 16:9 box and adds the
          // extra height under it (content-box, so the padding is
          // added to the ratio's height, not taken from it).
          className="pointer-events-none relative z-10 aspect-video w-full overflow-visible bg-black max-h-(--learning-player-max-height) data-learning-player-grown:box-content! data-learning-player-grown:pb-(--learning-player-growth)"
          aria-hidden="true"
          data-learning-player-anchor=""
          data-learning-player-grown={
            appliedReadingGrowth === null ? undefined : ""
          }
          data-learning-player-shortened={
            appliedPlayerHeight === null ? undefined : ""
          }
          data-learning-player-hidden={
            appliedPlayerHeight === 0 ? "" : undefined
          }
          data-learning-player-tiny={
            appliedPlayerHeight !== null &&
            appliedPlayerHeight <= LESSON_PLAYER_TINY_HEIGHT
              ? ""
              : undefined
          }
          data-learning-player-short={shortPlayer ? "" : undefined}
          data-learning-player-very-short={seekTimeOnly ? "" : undefined}
          data-learning-player-compact={
            appliedPlayerHeight !== null &&
            appliedPlayerHeight <= LESSON_PLAYER_COMPACT_HEIGHT
              ? ""
              : undefined
          }
          style={
            appliedPlayerHeight !== null
              ? ({
                  [LESSON_PLAYER_MAX_HEIGHT_PROPERTY]: `${appliedPlayerHeight}px`,
                } as CSSProperties)
              : appliedReadingGrowth !== null
                ? ({
                    [LESSON_PLAYER_GROWTH_PROPERTY]: `${appliedReadingGrowth}px`,
                  } as CSSProperties)
                : undefined
          }
        >
          {persistentPlayerMounted ? null : (
            <div
              className="absolute inset-0 z-10 overflow-visible text-white"
              data-learning-player-initial-loader=""
            >
              <LessonPlayerChromePlaceholder {...lessonPlayerProps} />
            </div>
          )}
        </div>
      ) : (
        <LessonVideoPlayer {...lessonPlayerProps} />
      )}
      {stickyPlayer && registerPersistentPlayer ? (
        <LessonPlayerHeightHandle
          height={playerHeight}
          onChange={setPlayerHeight}
          growable={readingGrowable}
        />
      ) : null}
      {readingGrowable && registerPersistentPlayer ? (
        <ReadingFullHeightGuide />
      ) : null}
    </div>
  );
}
