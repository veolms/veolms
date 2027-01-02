import {
  exitPageFullscreen,
  getPageFullscreenElement,
} from "@veolms/video-player";
import { getDocumentFullscreenElement } from "../../../fullscreen";
import {
  startTransition,
  useCallback,
  useEffect,
  type Dispatch,
  type SetStateAction,
  type RefObject,
} from "react";
import { publishLearningPlayerBootstrap } from "../../learningPlayerPreferences";
import { writeAutoplayPreference } from "../../player/lessonPlayerPersistence";
import { endOtherPreparations } from "../../player/prepareLessonStart";
import type { Lesson } from "../../courseContent";
import type { LessonStagePlan } from "../../lessonWithoutVideo";
import {
  getPhoneLessonDrawerCollapsedSnapPoint,
  getSideLessonDrawerBounds,
} from "../../useLessonDrawerHeroControl";
import {
  LESSON_DRAWER_FALLBACK_SNAP_POINT,
  LESSON_PROGRESS_COMPLETE_THRESHOLD,
} from "../workspaceConstants";
import { safeResumeVideo } from "../workspaceDom";
import { getVideoPlaybackBootstrap } from "../../videoPlaybackBootstrap";
import { noteLessonSwitch } from "../../../lib/scheduleWarmUp";
import type { CoursePlayerView } from "../../coursePlayerNavigation";

/**
 * Puts `?view=notes` in the address without a navigation, as the quiz does
 * with `?view=quiz`. A heading of the notes (`#id`) is kept when the notes
 * were already shown, and dropped otherwise.
 */
function writeNotesViewToUrl() {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (url.searchParams.get("view") !== "notes") url.hash = "";
  url.searchParams.set("view", "notes");
  window.history.replaceState(
    null,
    "",
    `${url.pathname}${url.search}${url.hash}`,
  );
}

export interface UseLessonNavigationArgs {
  awaitedLessonUuid: string | null;
  /** That, or a link's lesson while its number is being found. */
  heldLessonUuid: string | null;
  /** The lesson the address names by id, also once it is waited for no more. */
  targetLessonUuid: string | null;
  lessonId: number;
  courseSlug: string | undefined;
  onSelectLesson: (lessonId: number, view?: CoursePlayerView) => void;
  selectedLesson: number;
  setSelectedLesson: Dispatch<SetStateAction<number>>;
  pendingLessonSelectionRef: RefObject<number | null>;
  setLocalLessonProgress: Dispatch<SetStateAction<Record<number, number>>>;
  setAutoPlayOnLessonChange: Dispatch<SetStateAction<boolean>>;
  setAutoplayEnabled: Dispatch<SetStateAction<boolean>>;
  setLessonDrawer: Dispatch<SetStateAction<boolean>>;
  phoneLessonDrawer: boolean;
  playerWrapRef: RefObject<HTMLDivElement | null>;
  curriculumLessonsById: Map<number, Lesson>;
  firstCurriculumLessonId: number | undefined;
  setActiveLessonView: Dispatch<SetStateAction<CoursePlayerView>>;
  hasLessonQuiz: (lessonNumber: number) => boolean;
  lessonStagePlan: LessonStagePlan;
  recordProgress: (lessonNumber: number, progressPercent: number) => void;
  previousLessonId: number | undefined;
  nextLessonId: number | undefined;
}

export interface UseLessonNavigationResult {
  getLessonDrawerCollapsedSnapPoint: () => number;
  getLessonDrawerViewportBounds: (preferredWidth: number) => {
    top: number;
    bottom: number;
    borderRadius: string;
    left: number;
    width: number;
  } | null;
  resumeLessonVideoPlayback: () => void;
  selectLesson: (lessonNumber: number, view?: CoursePlayerView) => void;
  handleOpenLessonQuiz: (lessonNumber: number) => void;
  /**
   * Shows a lesson's notes in the video's place (`?view=notes`), from any
   * path: the lesson card's menu, a link.
   */
  handleOpenLessonNotes: (lessonNumber: number) => void;
  updateAutoplayEnabled: (enabled: boolean) => void;
  goToPreviousLesson: () => void;
  goToNextLesson: () => void;
  updateSelectedLessonProgress: (progress: number) => void;
  handleLessonEnded: () => void;
}

/**
 * Ends the lesson player's full screen, the browser's or the page's own
 * (iPhone), if it is on. Anything shown beside the player is unreachable
 * while the player is the full screen element.
 */
function leavePlayerFullscreen() {
  if (typeof document === "undefined") return;
  const element = getDocumentFullscreenElement();
  if (element?.closest("[data-learning-persistent-player]")) {
    const doc = document as Document & { webkitExitFullscreen?: () => void };
    if (document.exitFullscreen)
      void document.exitFullscreen().catch(() => undefined);
    else doc.webkitExitFullscreen?.();
  }
  const page = getPageFullscreenElement();
  if (page?.closest("[data-learning-persistent-player]"))
    exitPageFullscreen(page);
}

export function useLessonNavigation({
  awaitedLessonUuid,
  heldLessonUuid,
  targetLessonUuid,
  lessonId,
  onSelectLesson,
  selectedLesson,
  setSelectedLesson,
  pendingLessonSelectionRef,
  setLocalLessonProgress,
  setAutoPlayOnLessonChange,
  setAutoplayEnabled,
  setLessonDrawer,
  phoneLessonDrawer,
  playerWrapRef,
  curriculumLessonsById,
  firstCurriculumLessonId,
  setActiveLessonView,
  hasLessonQuiz,
  lessonStagePlan,
  recordProgress,
  previousLessonId,
  nextLessonId,
  courseSlug,
}: UseLessonNavigationArgs): UseLessonNavigationResult {
  const getLessonDrawerCollapsedSnapPoint = useCallback(() => {
    return getPhoneLessonDrawerCollapsedSnapPoint(
      window.innerHeight,
      playerWrapRef.current?.getBoundingClientRect().bottom,
      LESSON_DRAWER_FALLBACK_SNAP_POINT,
    );
  }, [playerWrapRef]);

  const getLessonDrawerViewportBounds = useCallback(
    (preferredWidth: number) => {
      if (phoneLessonDrawer) return null;

      const playerBounds = playerWrapRef.current?.getBoundingClientRect();
      if (
        !playerBounds ||
        !Number.isFinite(playerBounds.left) ||
        !Number.isFinite(playerBounds.width) ||
        playerBounds.width <= 0
      ) {
        return null;
      }

      const mainSurface =
        playerWrapRef.current?.closest<HTMLElement>(".courses-main");
      const frameSurface =
        playerWrapRef.current?.closest<HTMLElement>(".courses-main-frame") ??
        mainSurface;
      const mainSurfaceBounds = mainSurface?.getBoundingClientRect();
      const horizontalSurfaceBounds =
        mainSurfaceBounds && mainSurfaceBounds.width > 0
          ? mainSurfaceBounds
          : playerBounds;
      const sideBounds = getSideLessonDrawerBounds(
        horizontalSurfaceBounds,
        window.innerWidth,
        preferredWidth,
      );
      if (!sideBounds) return null;

      const verticalSurfaceBounds = mainSurfaceBounds ?? playerBounds;
      const readVisibleRadius = (element: HTMLElement | null | undefined) => {
        if (!element) return null;
        const radius = window.getComputedStyle(element).borderTopRightRadius;
        const pixels = Number.parseFloat(radius);
        return Number.isFinite(pixels) && pixels > 0 ? radius : null;
      };

      return {
        ...sideBounds,
        top: Math.max(0, verticalSurfaceBounds.top),
        bottom: Math.max(0, window.innerHeight - verticalSurfaceBounds.bottom),
        borderRadius:
          readVisibleRadius(frameSurface) ??
          readVisibleRadius(mainSurface) ??
          "18px",
      };
    },
    [phoneLessonDrawer, playerWrapRef],
  );

  const resumeLessonVideoPlayback = useCallback(() => {
    setActiveLessonView("video");
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      if (url.searchParams.has("view")) {
        // A heading of the notes means nothing once the video is back.
        if (url.searchParams.get("view") === "notes") url.hash = "";
        url.searchParams.delete("view");
        window.history.replaceState(
          null,
          "",
          `${url.pathname}${url.search}${url.hash}`,
        );
      }
    }
    setAutoPlayOnLessonChange(true);
    requestAnimationFrame(() => {
      const video = document.querySelector<HTMLVideoElement>(
        "video:not([data-player-standby])",
      );
      safeResumeVideo(video);
    });
  }, [setActiveLessonView, setAutoPlayOnLessonChange]);

  const selectLesson = useCallback(
    (lessonNumber: number, view?: CoursePlayerView) => {
      const targetLesson = curriculumLessonsById.get(lessonNumber);
      const isTargetDedicatedQuiz = targetLesson?.[5] === "quiz";
      const targetHasQuiz = hasLessonQuiz(lessonNumber);

      if (view === "notes") {
        setActiveLessonView("notes");
        writeNotesViewToUrl();
      } else if (
        view === "quiz" ||
        (view === undefined && isTargetDedicatedQuiz && targetHasQuiz)
      ) {
        setActiveLessonView("quiz");
        if (typeof window !== "undefined") {
          const url = new URL(window.location.href);
          url.searchParams.set("view", "quiz");
          window.history.replaceState(
            null,
            "",
            `${url.pathname}${url.search}${url.hash}`,
          );
        }
      } else {
        resumeLessonVideoPlayback();
      }
      // Chosen while another lesson is looked up, the shown one is a choice
      // too: its own address ends the look-up.
      if (
        lessonNumber === selectedLesson &&
        !heldLessonUuid &&
        !targetLessonUuid
      )
        return;
      // The lesson's bootstrap is asked for at the click, not once the page
      // has rendered for the new lesson (0.3-0.75 s later on production);
      // the player's own request for it shares this one.
      if (courseSlug && !isTargetDedicatedQuiz && view !== "quiz") {
        // Only a video has a first frame to wait for (a reading shows its
        // discussions as before).
        if ((targetLesson?.[5] ?? "video") === "video") {
          noteLessonSwitch(lessonNumber);
        }
        void getVideoPlaybackBootstrap({ courseSlug, lessonNumber }).catch(
          () => undefined,
        );
      }
      pendingLessonSelectionRef.current = lessonNumber;
      setSelectedLesson(lessonNumber);
      if (courseSlug) endOtherPreparations(courseSlug, lessonNumber);
      if (view !== undefined) {
        onSelectLesson(lessonNumber, view);
      } else {
        onSelectLesson(lessonNumber);
      }
    },
    [
      courseSlug,
      curriculumLessonsById,
      hasLessonQuiz,
      heldLessonUuid,
      onSelectLesson,
      resumeLessonVideoPlayback,
      selectedLesson,
      pendingLessonSelectionRef,
      setActiveLessonView,
      setSelectedLesson,
      targetLessonUuid,
    ],
  );

  const handleOpenLessonQuiz = useCallback(
    (lessonNumber: number) => {
      // From any path (the end screen, the lessons list over a full screen
      // video): the quiz opens outside the player, so the player must not
      // stay full screen, or the quiz can't be clicked.
      leavePlayerFullscreen();
      setActiveLessonView("quiz");
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("view", "quiz");
        window.history.replaceState(
          null,
          "",
          `${url.pathname}${url.search}${url.hash}`,
        );
      }
      selectLesson(lessonNumber, "quiz");
      // Not read from the sheet's state: a handler that changed with it
      // drew every lesson card again as the sheet opened. Shutting a
      // closed sheet changes nothing.
      if (phoneLessonDrawer) setLessonDrawer(false);
    },
    [phoneLessonDrawer, selectLesson, setActiveLessonView, setLessonDrawer],
  );

  const handleOpenLessonNotes = useCallback(
    (lessonNumber: number) => {
      // As the quiz: the notes open outside the player, which must not stay
      // full screen over them.
      leavePlayerFullscreen();
      setActiveLessonView("notes");
      writeNotesViewToUrl();
      if (lessonNumber !== selectedLesson) {
        selectLesson(lessonNumber, "notes");
      }
      // Not read from the sheet's state: a handler that changed with it
      // drew every lesson card again as the sheet opened. Shutting a
      // closed sheet changes nothing.
      if (phoneLessonDrawer) setLessonDrawer(false);
    },
    [
      phoneLessonDrawer,
      selectLesson,
      selectedLesson,
      setActiveLessonView,
      setLessonDrawer,
    ],
  );

  const updateAutoplayEnabled = useCallback(
    (enabled: boolean) => {
      setAutoplayEnabled(enabled);
      writeAutoplayPreference(enabled);
      publishLearningPlayerBootstrap({ autoplay: enabled });
    },
    [setAutoplayEnabled],
  );

  const goToPreviousLesson = useCallback(() => {
    if (previousLessonId !== undefined) selectLesson(previousLessonId);
  }, [previousLessonId, selectLesson]);

  const goToNextLesson = useCallback(() => {
    if (nextLessonId !== undefined) selectLesson(nextLessonId);
  }, [nextLessonId, selectLesson]);

  const updateSelectedLessonProgress = useCallback(
    (progress: number) => {
      const roundedProgress = Math.max(0, Math.min(100, Math.round(progress)));
      const nextProgress =
        roundedProgress >= LESSON_PROGRESS_COMPLETE_THRESHOLD
          ? 100
          : roundedProgress;
      // A transition, so React renders the lesson page for the new percent
      // in small slices: as one task it took 25 to 60 ms once per percent
      // (every second on a short lesson) and dropped frames of a scroll
      // while playing (measured 2026-11-02).
      //
      // On 2026-10-22 a transition here looped until React stopped with
      // "Maximum update depth exceeded" (error #185) after a seek: every
      // progress change registered the persistent player again, a sync
      // update in the layout's commit; the transition kept losing to those
      // renders and was replayed on each, and `recordProgress` stamped a new
      // time on every replay. Neither holds any more: progress reaches the
      // player through `liveLessonProgress`, and a replayed `recordProgress`
      // gives back the same state. Check seeking while playing again if
      // either changes.
      startTransition(() => {
        setLocalLessonProgress((current) => {
          if (current[selectedLesson] === nextProgress) return current;
          return { ...current, [selectedLesson]: nextProgress };
        });
        // Kept by `recordProgress` under the learner's account; the course
        // cards read it from there (`catalogueCardProgress.ts`).
        recordProgress(selectedLesson, nextProgress);
      });
    },
    [recordProgress, selectedLesson, setLocalLessonProgress],
  );

  const handleLessonEnded = useCallback(() => {
    updateSelectedLessonProgress(100);
  }, [updateSelectedLessonProgress]);

  // A lesson with no video and no quiz has nothing to watch or pass: its
  // title, description and resources are all of it. Opening it is finishing
  // it, so the course can still reach 100%. Recorded once the route and the
  // selection agree on the lesson, for a viewer whose progress the server
  // accepts.
  const selectedLessonCompletesWhenOpened = lessonStagePlan.completesWhenOpened;
  useEffect(() => {
    if (
      !selectedLessonCompletesWhenOpened ||
      heldLessonUuid ||
      lessonId !== selectedLesson
    ) {
      return;
    }
    updateSelectedLessonProgress(100);
  }, [
    heldLessonUuid,
    lessonId,
    selectedLesson,
    selectedLessonCompletesWhenOpened,
    updateSelectedLessonProgress,
  ]);

  useEffect(() => {
    const pendingLessonSelection = pendingLessonSelectionRef.current;
    if (pendingLessonSelection !== null) {
      if (lessonId !== pendingLessonSelection) return;
      pendingLessonSelectionRef.current = null;
    }

    // A list without the lesson being looked up can be an older one.
    if (heldLessonUuid && !curriculumLessonsById.has(lessonId)) return;
    const requestedLessonId = lessonId;
    const nextLessonId = curriculumLessonsById.has(requestedLessonId)
      ? requestedLessonId
      : firstCurriculumLessonId;
    if (nextLessonId === undefined || nextLessonId === selectedLesson) return;
    // The page correcting its own number is nobody's wish to play.
    if (!awaitedLessonUuid) setAutoPlayOnLessonChange(true);
    setSelectedLesson(nextLessonId);
    if (nextLessonId !== lessonId) onSelectLesson(nextLessonId);
  }, [
    awaitedLessonUuid,
    curriculumLessonsById,
    firstCurriculumLessonId,
    heldLessonUuid,
    lessonId,
    onSelectLesson,
    selectedLesson,
    pendingLessonSelectionRef,
    setAutoPlayOnLessonChange,
    setSelectedLesson,
  ]);
  return {
    getLessonDrawerCollapsedSnapPoint,
    getLessonDrawerViewportBounds,
    resumeLessonVideoPlayback,
    selectLesson,
    handleOpenLessonQuiz,
    handleOpenLessonNotes,
    updateAutoplayEnabled,
    goToPreviousLesson,
    goToNextLesson,
    updateSelectedLessonProgress,
    handleLessonEnded,
  };
}
