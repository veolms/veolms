import { OfflineLine } from "../components/OfflineLine";
import "./learning-feature.css";
import "./learning-split-layout.css";
import type { LessonNotesMarks } from "./CurriculumLessonRows";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLessonPractice } from "../coding-practice/learner/useLessonPractice";
import type { MyQuizAssignment } from "@veolms/contracts";
import { FloatingScrollbar } from "../shell/FloatingScrollbar";
import { useEmbedMode } from "../shell/embedMode";
import type {
  LessonPlayerMinimizeGestureState,
  RegisterPersistentLearningPlayer,
} from "./player";
import type { LearningMiniPlayerRequest } from "./player/learningMiniPlayerTypes";
import { PrerenderedMobileCommentComposer } from "./Discussion";
import { Sheet } from "@/components/sheet/Sheet";
import { useSheet } from "@/components/sheet/useSheet";
import type { CurriculumHandle } from "./Curriculum";
import { LessonPlayerSlot } from "./workspace/LessonPlayerSlot";
import { LessonContentPanel } from "./workspace/LessonContentPanel";
import { CurriculumColumn } from "./workspace/CurriculumColumn";

// Fetched, with the payment code it brings, only when it is opened.
import { EmiPhoneCheck } from "../courses/emi/EmiPhoneCheck";
import { useCourseUpgradePurchase } from "./upgrade/useCourseUpgradePurchase";
const UpgradeCourseDialog = lazy(() => import("./upgrade/UpgradeCourseDialog"));
import { CourseLessonsDrawerContent } from "./workspace/CourseLessonsDrawerContent";
import { useLearningCourseData } from "./workspace/hooks/useLearningCourseData";
import { useLessonSelectionState } from "./workspace/hooks/useLessonSelectionState";
import { useLearningShellState } from "./workspace/hooks/useLearningShellState";
import { useWorkspaceRefs } from "./workspace/hooks/useWorkspaceRefs";
import { useCurriculumModel } from "./workspace/hooks/useCurriculumModel";
import { usePlaybackBootstrapState } from "./workspace/hooks/usePlaybackBootstrapState";
import { useLessonDescriptionState } from "./workspace/hooks/useLessonDescriptionState";
import { useLessonStagePlan } from "./workspace/hooks/useLessonStagePlan";
import { useLessonAccess } from "./workspace/hooks/useLessonAccess";
import { useLessonProgressState } from "./workspace/hooks/useLessonProgressState";
import { useLessonPlayerSizing } from "./workspace/hooks/useLessonPlayerSizing";
import { useLearningDeepLinkState } from "./workspace/hooks/useLearningDeepLinkState";
import { useLessonNavigation } from "./workspace/hooks/useLessonNavigation";
import { useLessonDrawerControls } from "./workspace/hooks/useLessonDrawerControls";
import { useCurriculumScreenSwipe } from "./workspace/hooks/useCurriculumScreenSwipe";
import { useFloatingLessonDrawerResize } from "./workspace/hooks/useFloatingLessonDrawerResize";
import { useCurriculumResize } from "./workspace/hooks/useCurriculumResize";
import { usePlayerCourseLessons } from "./workspace/hooks/usePlayerCourseLessons";
import { useLessonPlayerProps } from "./workspace/hooks/useLessonPlayerProps";
import {
  useLessonEditHrefOf,
  useLessonEditPath,
} from "./workspace/hooks/useLessonEditPath";
import { useLessonHeader } from "./workspace/hooks/useLessonHeader";
import { useShownAfterFirstPaint } from "./workspace/hooks/useShownAfterFirstPaint";
import { useStageCoversPlayer } from "./workspace/hooks/useStageCoversPlayer";
import { LEARNING_SPLIT_MIN_WIDTH } from "./learningShellPreferences";
import type { CoursePlayerView } from "./coursePlayerNavigation";
import { getCourseCoverArtUrl } from "../courses/courseMedia";

interface LearningWorkspaceProps {
  courseSlug: string | undefined;
  userId?: string;
  lessonId: number;
  /**
   * The lesson the page is opening, while its number is not certain yet:
   * nothing of another lesson plays or counts as opened meanwhile.
   */
  awaitedLessonUuid?: string | null;
  /**
   * A link's lesson, while its number is being found: held like
   * `awaitedLessonUuid`, but opening it is the learner's wish to play it.
   */
  linkedLessonUuid?: string | null;
  /** The lesson the address names by id, whether the course has it or not. */
  targetLessonUuid?: string | null;
  deepLinkLessonUuid?: string | null;
  isDiscussionDeepLink?: boolean;
  deepLinkRouteSettled?: boolean;
  noteDeepLinkId?: string | null;
  courseNavigationActionLabel?: string;
  initialLessonView?: CoursePlayerView;
  mobileBottomNavigation: boolean;
  onSelectLesson: (lessonId: number, view?: CoursePlayerView) => void;
  onOpenCourseOverview: () => void;
  /** "Unlock the course" on a locked lesson. */
  onUnlockCourse: () => void;
  onOpenLogin: () => void;
  /** Opens a page of the app (the course editor, for "Edit"). */
  onOpenEditor?: (path: string) => void;
  onMinimizePlayer?: (request: LearningMiniPlayerRequest) => void;
  onMinimizeGestureChange?: (state: LessonPlayerMinimizeGestureState) => void;
  onMiniPlayerRestoreReady?: () => void;
  persistentPlayerCourseRouteKey?: string;
  persistentPlayerLessonPath?: string;
  persistentPlayerReturnPath?: string;
  persistentPlayerMounted?: boolean;
  registerPersistentPlayer?: RegisterPersistentLearningPlayer;
  quizAssignment?: MyQuizAssignment | null;
  quizAssignments?: readonly MyQuizAssignment[] | null;
  quizAssignmentLoading?: boolean;
  /** The learner's own quiz list could not be loaded at all. */
  quizAssignmentsFailed?: boolean;
  onRetryQuizAssignments?: () => void;
}

export function LearningWorkspace({
  courseSlug,
  userId,
  lessonId,
  awaitedLessonUuid = null,
  linkedLessonUuid = null,
  targetLessonUuid = null,
  deepLinkLessonUuid = null,
  isDiscussionDeepLink = false,
  deepLinkRouteSettled = true,
  noteDeepLinkId = null,
  courseNavigationActionLabel,
  initialLessonView = "video",
  mobileBottomNavigation,
  onSelectLesson,
  onOpenCourseOverview,
  onUnlockCourse,
  onOpenLogin,
  onOpenEditor,
  onMinimizePlayer,
  onMinimizeGestureChange,
  onMiniPlayerRestoreReady,
  persistentPlayerCourseRouteKey,
  persistentPlayerLessonPath,
  persistentPlayerReturnPath,
  persistentPlayerMounted = false,
  registerPersistentPlayer,
  quizAssignment = null,
  quizAssignments = null,
  quizAssignmentLoading = false,
  quizAssignmentsFailed = false,
  onRetryQuizAssignments,
}: LearningWorkspaceProps) {
  const {
    isAuthenticated,
    resolvedAuthUser,
    isAuthResolutionPending,
    rememberedAccount,
    courseAccessQuery,
    isApiRoute,
    courseOverview,
    isCourseOverviewLoading,
    isCourseOverviewError,
    courseOverviewError,
    isCourseOverviewFetching,
    refetchCourseOverview,
    isInteractionCapabilitiesLoading,
    interactionCapabilities,
    isLessonAvailable,
  } = useLearningCourseData({
    courseSlug,
  });
  // A learner holding part of the course (some of its sections) unlocks
  // the rest here, from the upgrade pop-up, instead of on the course page,
  // which they are already enrolled on.
  const holdsPartOfCourse = Boolean(
    courseAccessQuery.data?.openSectionIds?.length,
  );
  // The editor's panel shows the lesson's content only: no description, no discussion.
  const embedded = useEmbedMode();
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  // Stable: the locked lesson's prompt is built from it and handed up to
  // the page header, which a new function every render kept updating.
  const openUpgrade = useCallback(() => setUpgradeOpen(true), []);
  // A learner paying by EMI unlocks by paying the next one instead.
  const emiPayment = useCourseUpgradePurchase({
    courseId: courseOverview?.course?.id ?? "",
    courseTitle: courseOverview?.course?.title ?? "this course",
    onUnlocked: () => {},
  });
  const emiPlan = courseAccessQuery.data?.emiPlan;
  const nextEmi =
    emiPlan && emiPlan.paid < emiPlan.parts.length ? emiPlan.paid + 1 : null;
  const payEmiRef = useRef(() => {});
  useEffect(() => {
    payEmiRef.current = () => {
      if (nextEmi) void emiPayment.pay({ number: nextEmi });
    };
  });
  const payEmi = useCallback(() => payEmiRef.current(), []);
  const unlockCourse = nextEmi
    ? payEmi
    : holdsPartOfCourse
      ? openUpgrade
      : onUnlockCourse;
  const {
    shortcutPlatform,
    selectedLesson,
    setSelectedLesson,
    deepLinkInitializationPending,
    setDeepLinkInitializationPending,
    pendingLessonSelectionRef,
    localLessonProgress,
    setLocalLessonProgress,
    autoPlayOnLessonChange,
    setAutoPlayOnLessonChange,
    autoplayEnabled,
    setAutoplayEnabled,
    courseTitle,
    coursePersistenceKey,
    discussionPersistenceKey,
  } = useLessonSelectionState({
    courseSlug,
    deepLinkLessonUuid,
    lessonId,
    isApiRoute,
    courseOverview,
    isCourseOverviewError,
  });
  const {
    lessonDrawer,
    setLessonDrawer,
    mobileLandscapeFullscreen,
    setMobileLandscapeFullscreen,
    fullscreenLessonPanelOpen,
    setFullscreenLessonPanelOpen,
    fullscreenVideoWidthPercent,
    setFullscreenVideoWidthPercent,
    fullscreenVideoWidthPreviewPercent,
    setFullscreenVideoWidthPreviewPercent,
    fullscreenCurriculumFocusRequest,
    setFullscreenCurriculumFocusRequest,
    lessonDrawerForcedFloating,
    setLessonDrawerForcedFloating,
    lessonDrawerSnapPoint,
    setLessonDrawerSnapPoint,
    lessonDrawerCollapsedSnapPoint,
    setLessonDrawerCollapsedSnapPoint,
    lessonDrawerViewportBounds,
    setLessonDrawerViewportBounds,
    floatingLessonDrawerWidth,
    setFloatingLessonDrawerWidth,
    floatingLessonDrawerResizing,
    setFloatingLessonDrawerResizing,
    courseContentDrawerViewport,
    desktopLearningMinimizeViewport,
    phoneLessonDrawer,
    lessonDrawerSnapPoints,
    curriculumFocusRequest,
    setCurriculumFocusRequest,
    curriculumWidth,
    setCurriculumWidth,
    curriculumCollapsed,
    setCurriculumCollapsed,
    curriculumResizing,
    setCurriculumResizing,
    curriculumResizePreviewWidth,
    setCurriculumResizePreviewWidth,
  } = useLearningShellState({
    mobileBottomNavigation,
    setAutoplayEnabled,
  });

  const {
    theaterMode,
    setTheaterMode,
    chaptersPanelHost,
    setChaptersPanelHost,
    mainRef,
    splitPaneRef,
    playerWrapRef,
    workspaceRef,
    lessonContentRef,
    updatePlayerMinimizeGesture,
    lessonTriggerRef,
    curriculumScrollportRef,
    fullscreenCurriculumScrollportRef,
    lessonDrawerSurfaceRef,
    lessonDrawerScrollportRef,
    previousFocusRef,
    lessonDrawerSkipFinalFocusRef,
    curriculumResizeRef,
    curriculumResizeSyncTimerRef,
    curriculumDragWidthAppliedRef,
    floatingLessonDrawerResizeRef,
    curriculumResizeMoveRef,
    curriculumResizeFinishRef,
    curriculumScreenSwipeRef,
    curriculumScreenSwipeStartRef,
    claimCurriculumPointerGesture,
    beginCurriculumResizeRef,
    curriculumScreenSwipeMoveRef,
    curriculumScreenSwipeFinishRef,
    curriculumScreenSwipeConsumedUntilRef,
  } = useWorkspaceRefs({
    onMinimizeGestureChange,
  });
  const {
    isCourseContentDrawerLayout,
    adaptedCurriculum,
    curriculumSections,
    curriculumLessonsById,
    firstCurriculumLessonId,
    currentLesson,
    playbackBootstrapError: requestError,
    setPlaybackBootstrapError,
    courseAccessRefused,
    courseQuizAssignments,
    setActiveLessonView,
    hasLessonQuiz,
    hasLessonNotes,
    curriculumLessonResources,
    curriculumQuizLessonNumbers,
    getLessonUuid,
    currentLessonUuid,
    currentQuizAssignment,
    isDedicatedQuizLesson,
    showingQuiz,
    showingNotes,
  } = useCurriculumModel({
    initialLessonView,
    quizAssignment,
    quizAssignments,
    isAuthenticated,
    courseOverview,
    selectedLesson,
  });
  const heldLessonUuid = awaitedLessonUuid ?? linkedLessonUuid;
  const lookingUpLesson = Boolean(
    heldLessonUuid && heldLessonUuid !== currentLessonUuid,
  );
  // An opened quiz starts a try by itself: only the wanted lesson's may open.
  const quizLessonUuid = awaitedLessonUuid ?? targetLessonUuid;
  const quizWaitsForLesson = Boolean(
    quizLessonUuid && quizLessonUuid !== currentLessonUuid,
  );
  // An error does not say which lesson it is about.
  const playbackBootstrapError = heldLessonUuid ? null : requestError;
  const {
    protectedPlayback,
    playbackRequestKey,
    playbackBootstrap,
    setPlaybackBootstrap,
    playbackBootstrapAttempt,
    playbackRequestKeyRef,
    refreshPlaybackToken,
    retryPlaybackBootstrap,
  } = usePlaybackBootstrapState({
    awaitedLessonUuid: heldLessonUuid,
    courseSlug,
    isAuthenticated,
    selectedLesson,
    setPlaybackBootstrapError,
  });

  const {
    courseUnavailable,
    retryCourseOverview,
    selectedLessonQuizAttached,
    stageLesson,
    isLessonDescriptionPending,
    lessonDescriptionState,
    retryLessonDescription,
  } = useLessonDescriptionState({
    isApiRoute,
    courseOverview,
    courseOverviewError,
    isCourseOverviewError,
    isCourseOverviewFetching,
    refetchCourseOverview,
    selectedLesson,
    adaptedCurriculum,
    firstCurriculumLessonId,
    courseQuizAssignments,
    hasLessonQuiz,
    retryPlaybackBootstrap,
  });
  const {
    lessonContentAccess,
    lockedLessonNumbers,
    lessonContentAccessReason,
    lessonParticipationState,
    canParticipateInLessonDiscussion,
    emiLock,
  } = useLessonAccess({
    isAuthenticated,
    isAuthResolutionPending,
    courseAccessQuery,
    courseOverview,
    selectedLesson,
    adaptedCurriculum,
  });
  const emiStatus = emiPayment.error ?? emiPayment.notice;
  const emiPrompt = useMemo(
    () => emiLock && { ...emiLock, status: emiStatus },
    [emiLock, emiStatus],
  );
  const {
    lessonStagePlan,
    playbackAccessError,
    lessonTextPending,
    playbackBootstrapPending,
    audioSource,
    retryAudioSource,
    audioSourcePending,
  } = useLessonStagePlan({
    awaitedLessonUuid: heldLessonUuid,
    courseSlug,
    onUnlockCourse: unlockCourse,
    onOpenLogin,
    isAuthenticated,
    resolvedAuthUser,
    isAuthResolutionPending,
    courseAccessQuery,
    courseOverview,
    selectedLesson,
    adaptedCurriculum,
    playbackBootstrapError,
    setPlaybackBootstrapError,
    showingQuiz,
    protectedPlayback,
    playbackRequestKey,
    playbackBootstrap,
    setPlaybackBootstrap,
    playbackBootstrapAttempt,
    playbackRequestKeyRef,
    retryPlaybackBootstrap,
    courseUnavailable,
    retryCourseOverview,
    selectedLessonQuizAttached,
    stageLesson,
    lessonDescriptionState,
    retryLessonDescription,
    emiLock: emiPrompt,
  });
  // `?view=notes` on a lesson the learner cannot open keeps the player,
  // which shows the lesson's lock, rather than the notes stage. Known from
  // the course's access, from the video's refusal, or from the notes' own.
  const [notesRefusedLesson, setNotesRefusedLesson] = useState<number | null>(
    null,
  );
  // A refusal holds for this learner on this visit to the lesson: after
  // signing in, or on coming back to the lesson, the notes are asked again.
  const notesRefusalScope = `${userId ?? ""}:${isAuthenticated ? 1 : 0}:${selectedLesson}`;
  const [notesRefusalScopeSeen, setNotesRefusalScopeSeen] =
    useState(notesRefusalScope);
  if (notesRefusalScopeSeen !== notesRefusalScope) {
    setNotesRefusalScopeSeen(notesRefusalScope);
    setNotesRefusedLesson(null);
  }
  const refuseNotesForSelectedLesson = useCallback(
    () => setNotesRefusedLesson(selectedLesson),
    [selectedLesson],
  );
  const selectedLessonLocked =
    lockedLessonNumbers.has(selectedLesson) ||
    playbackAccessError?.kind === "login" ||
    playbackAccessError?.kind === "access";
  const notesStageShown =
    showingNotes &&
    !selectedLessonLocked &&
    notesRefusedLesson !== selectedLesson;
  // The quiz or the notes in the video's place: the player is hidden and
  // nothing plays behind them.
  const stageCoversPlayer = showingQuiz || notesStageShown;
  useStageCoversPlayer({
    stageCoversPlayer,
    autoPlayOnLessonChange,
    playerWrapRef,
  });
  const {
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
  } = useLessonProgressState({
    awaitedLessonUuid: heldLessonUuid,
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
  });
  // The course's progress in the lesson list waits for the learner's own
  // (a visitor has none to wait for): until then it shimmers, rather than
  // saying 0% and then changing. A learner this tab remembers has theirs
  // from the browser's copy at once, when it holds one.
  const progressPending =
    (isAuthResolutionPending && !rememberedAccount) ||
    ((isAuthenticated || rememberedAccount !== null) && !progressKnown);

  const {
    stickyPlayer,
    playerHeight,
    setPlayerHeight,
    appliedPlayerHeight,
    readingGrowable,
    appliedReadingGrowth,
    shortPlayer,
    seekTimeOnly,
    onHeaderPointerMove,
    onHeaderPointerLeave,
    titleSwipeHandlers,
  } = useLessonPlayerSizing({
    theaterMode,
    playerWrapRef,
    showingQuiz: stageCoversPlayer,
    stageLesson,
  });
  const {
    selectedLessonRecord,
    selectedLessonDescription,
    selectedLessonReading,
    courseId,
    backendLessonId,
    isLearningDeepLinkReady,
    isLearningDeepLinkError,
    isLearningBootstrapLoading,
    curriculumShortcutLabel,
  } = useLearningDeepLinkState({
    deepLinkLessonUuid,
    deepLinkRouteSettled,
    isDiscussionDeepLink,
    lessonId,
    courseOverview,
    isCourseOverviewError,
    isCourseOverviewFetching,
    isInteractionCapabilitiesLoading,
    shortcutPlatform,
    selectedLesson,
    deepLinkInitializationPending,
    setDeepLinkInitializationPending,
    stageLesson,
  });

  const {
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
  } = useLessonNavigation({
    awaitedLessonUuid,
    heldLessonUuid,
    targetLessonUuid,
    lessonId,
    courseSlug,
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
  });

  const lessonSheet = useSheet();
  const lessonListRef = useRef<CurriculumHandle>(null);
  const {
    placeLessonSheet,
    toggleTheaterMode,
    openLessonDrawer,
    openLessonDrawerInPlace,
    closeLessonDrawer,
    toggleLessonDrawerFromPlayer,
    handleMobileLandscapeFullscreenChange,
    closeFullscreenLessonPanel,
    openFloatingLessonDrawer,
    lessonDrawerHeroControlProps,
    handleLessonDrawerTouchStartCapture,
  } = useLessonDrawerControls({
    lessonSheet,
    lessonListRef,
    lessonDrawer,
    setLessonDrawer,
    mobileLandscapeFullscreen,
    setMobileLandscapeFullscreen,
    fullscreenLessonPanelOpen,
    setFullscreenLessonPanelOpen,
    setFullscreenVideoWidthPreviewPercent,
    setFullscreenCurriculumFocusRequest,
    lessonDrawerForcedFloating,
    setLessonDrawerForcedFloating,
    lessonDrawerSnapPoint,
    setLessonDrawerSnapPoint,
    lessonDrawerCollapsedSnapPoint,
    setLessonDrawerCollapsedSnapPoint,
    setLessonDrawerViewportBounds,
    floatingLessonDrawerWidth,
    phoneLessonDrawer,
    setCurriculumFocusRequest,
    curriculumCollapsed,
    setCurriculumCollapsed,
    setTheaterMode,
    theaterMode,
    playerWrapRef,
    lessonDrawerScrollportRef,
    previousFocusRef,
    lessonDrawerSkipFinalFocusRef,
    isCourseContentDrawerLayout,
    getLessonDrawerCollapsedSnapPoint,
    getLessonDrawerViewportBounds,
  });

  const { startCurriculumScreenSwipe, suppressCurriculumSwipeClick } =
    useCurriculumScreenSwipe({
      lessonDrawer,
      phoneLessonDrawer,
      curriculumWidth,
      curriculumCollapsed,
      setCurriculumCollapsed,
      setCurriculumResizing,
      setCurriculumResizePreviewWidth,
      playerWrapRef,
      workspaceRef,
      curriculumResizeRef,
      curriculumScreenSwipeRef,
      curriculumScreenSwipeStartRef,
      claimCurriculumPointerGesture,
      beginCurriculumResizeRef,
      curriculumScreenSwipeMoveRef,
      curriculumScreenSwipeFinishRef,
      curriculumScreenSwipeConsumedUntilRef,
      isCourseContentDrawerLayout,
      openLessonDrawer,
      closeLessonDrawer,
      fullscreenLessonsBeside: mobileLandscapeFullscreen,
      toggleLessonDrawerFromPlayer,
    });

  const {
    commitCurriculumWidth,
    startFloatingLessonDrawerResize,
    handleFloatingLessonDrawerResizeKeyDown,
  } = useFloatingLessonDrawerResize({
    lessonDrawerViewportBounds,
    setLessonDrawerViewportBounds,
    floatingLessonDrawerWidth,
    setFloatingLessonDrawerWidth,
    floatingLessonDrawerResizing,
    setFloatingLessonDrawerResizing,
    phoneLessonDrawer,
    setCurriculumWidth,
    floatingLessonDrawerResizeRef,
    getLessonDrawerViewportBounds,
    closeLessonDrawer,
  });

  const {
    startCurriculumResize,
    moveCurriculumResize,
    endCurriculumResize,
    handleCurriculumResizeKeyDown,
    toggleCurriculumFromResizeRail,
    curriculumToggleGesture,
  } = useCurriculumResize({
    courseSlug,
    selectedLesson,
    currentLessonUuid,
    lookingUpLesson,
    lessonDrawer,
    courseContentDrawerViewport,
    curriculumWidth,
    setCurriculumWidth,
    curriculumCollapsed,
    setCurriculumCollapsed,
    setCurriculumFocusRequest,
    curriculumResizing,
    setCurriculumResizing,
    setCurriculumResizePreviewWidth,
    workspaceRef,
    curriculumResizeRef,
    curriculumResizeSyncTimerRef,
    curriculumDragWidthAppliedRef,
    curriculumResizeMoveRef,
    curriculumResizeFinishRef,
    beginCurriculumResizeRef,
    curriculumScreenSwipeConsumedUntilRef,
    isCourseContentDrawerLayout,
    openLessonDrawer,
    closeLessonDrawer,
    openFloatingLessonDrawer,
    commitCurriculumWidth,
  });

  const {
    curriculumAccessibleWidth,
    playerCourseLessonsSidePanel,
    playerCourseLessonsSecondPressHold,
    floatingLessonDrawerViewportWidth,
    floatingLessonDrawerSlidingClosed,
    playerCourseLessonsOpen,
    fullscreenVideoLayoutWidthPercent,
    fullscreenCoursePanel,
  } = usePlayerCourseLessons({
    courseNavigationActionLabel,
    courseSlug,
    onOpenCourseOverview,
    selectedLesson,
    courseTitle,
    coursePersistenceKey,
    lessonDrawer,
    mobileLandscapeFullscreen,
    fullscreenLessonPanelOpen,
    fullscreenVideoWidthPercent,
    setFullscreenVideoWidthPercent,
    fullscreenVideoWidthPreviewPercent,
    setFullscreenVideoWidthPreviewPercent,
    fullscreenCurriculumFocusRequest,
    lessonDrawerViewportBounds,
    floatingLessonDrawerWidth,
    floatingLessonDrawerResizing,
    courseContentDrawerViewport,
    curriculumWidth,
    curriculumCollapsed,
    curriculumResizePreviewWidth,
    fullscreenCurriculumScrollportRef,
    curriculumSections,
    curriculumLessonsById,
    curriculumLessonResources,
    curriculumQuizLessonNumbers,
    showingQuiz,
    lockedLessonNumbers,
    liveLessonProgress,
    courseThumbnail,
    courseThumbnailSrcSet,
    selectLesson,
    handleOpenLessonQuiz,
    curriculumShortcutLabel,
    closeFullscreenLessonPanel,
    curriculumToggleGesture,
  });
  // The end of a lesson with a quiz offers it (see `onAttemptQuiz`).
  const selectedLessonHasQuiz = hasLessonQuiz(selectedLesson);
  const openSelectedLessonQuiz = useMemo(
    () =>
      selectedLessonHasQuiz
        ? () => handleOpenLessonQuiz(selectedLesson)
        : undefined,
    [handleOpenLessonQuiz, selectedLesson, selectedLessonHasQuiz],
  );
  // The player reports the real duration once its media loads; before that
  // the catalog's duration still lets inline timestamps be checked.
  const [playerDurationSeconds, setPlayerDurationSeconds] = useState<
    number | null
  >(null);
  useEffect(() => {
    setPlayerDurationSeconds(null);
  }, [courseSlug, selectedLesson]);
  const videoDurationSeconds =
    playerDurationSeconds ?? selectedLessonRecord?.durationSeconds ?? null;

  const { seekCurrentLessonToTimestamp, lessonPlayerProps } =
    useLessonPlayerProps({
      audioSource,
      retryAudioSource,
      audioSourcePending,
      courseSlug,
      onMinimizePlayer,
      onMiniPlayerRestoreReady,
      selectedLesson,
      autoPlayOnLessonChange,
      autoplayEnabled,
      courseTitle,
      coursePersistenceKey,
      lessonDrawer,
      courseContentDrawerViewport,
      phoneLessonDrawer,
      curriculumCollapsed,
      theaterMode,
      chaptersPanelHost,
      updatePlayerMinimizeGesture,
      currentLesson,
      playbackBootstrapError,
      showingQuiz: stageCoversPlayer,
      protectedPlayback,
      playbackBootstrap,
      refreshPlaybackToken,
      retryPlaybackBootstrap,
      playbackAccessError,
      lessonTextPending,
      playbackBootstrapPending,
      lessonStage: lessonStagePlan.stage,
      lessonSequence,
      courseComplete,
      currentLessonIndex,
      previousLessonId,
      nextLessonId,
      courseThumbnail,
      coverArtUrl: getCourseCoverArtUrl(courseOverview?.course),
      nextLessonInfo,
      previousLessonTitle:
        previousLessonId === undefined
          ? undefined
          : curriculumLessonsById.get(previousLessonId)?.[1],
      shortPlayer,
      seekTimeOnly,
      selectedLessonRecord,
      selectedLessonDescription,
      onLessonDurationChange: setPlayerDurationSeconds,
      curriculumShortcutLabel,
      updateAutoplayEnabled,
      goToPreviousLesson,
      goToNextLesson,
      updateSelectedLessonProgress,
      handleLessonEnded,
      openSelectedLessonQuiz,
      toggleTheaterMode,
      toggleLessonDrawerFromPlayer,
      handleMobileLandscapeFullscreenChange,
      playerCourseLessonsSidePanel,
      playerCourseLessonsSecondPressHold,
      playerCourseLessonsOpen,
      fullscreenLessonPanelOpen,
      fullscreenVideoLayoutWidthPercent,
      fullscreenCoursePanel,
    });

  const lessonEditHref = useLessonEditPath({
    user: resolvedAuthUser,
    course: courseOverview?.course,
    lessonId: backendLessonId,
  });
  // "Edit lesson" in each lesson card's More menu: the lesson's Edit lesson
  // page on Content, in the same tab. The same gate as the header's "Edit".
  const lessonEditHrefOf = useLessonEditHrefOf({
    user: resolvedAuthUser,
    course: courseOverview?.course,
  });
  const editLessonOf = useMemo(() => {
    if (!onOpenEditor || !lessonEditHrefOf) return undefined;
    return (lessonNumber: number) => {
      const lessonUuid = getLessonUuid(lessonNumber);
      if (!lessonUuid) return null;
      return {
        onOpen: () => onOpenEditor(lessonEditHrefOf(lessonUuid, "content")),
      };
    };
  }, [getLessonUuid, lessonEditHrefOf, onOpenEditor]);

  const hideCurriculum = useCallback(
    () => setCurriculumCollapsed(true),
    [setCurriculumCollapsed],
  );

  // Opened inside the app, the page draws the video first and the parts
  // below and beside it a frame later.
  const lowerPartsShown = useShownAfterFirstPaint();
  // Not a tablet or a narrow window, which a turn or a drag makes wide: its
  // list keeps the sections opened in it.
  const columnNeverShown =
    courseContentDrawerViewport &&
    Math.max(window.screen.width, window.screen.height) <
      LEARNING_SPLIT_MIN_WIDTH;

  // Coding practice: an icon on each lesson that has some, like the quiz's.
  const lessonTitleOf = useCallback(
    (lessonNumber: number) =>
      curriculumLessonsById.get(lessonNumber)?.[1] ?? courseTitle,
    [curriculumLessonsById, courseTitle],
  );
  const lessonPractice = useLessonPractice({
    courseId,
    courseSlug,
    lessons: curriculumLessonsById,
    lessonUuidOf: getLessonUuid,
    lessonTitleOf,
    currentLesson: selectedLesson,
  });
  const lessonNotes = useMemo<LessonNotesMarks>(
    () => ({
      hasNotes: hasLessonNotes,
      activeLesson: notesStageShown ? selectedLesson : null,
      onOpen: handleOpenLessonNotes,
    }),
    [handleOpenLessonNotes, hasLessonNotes, notesStageShown, selectedLesson],
  );

  const { lessonHeader } = useLessonHeader({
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
    lessonEditHref: onOpenEditor ? lessonEditHref : null,
    notesOpen: notesStageShown,
    onOpenLessonEditor: onOpenEditor,
  });

  return (
    <div
      ref={workspaceRef}
      className={`learning-workspace ${theaterMode ? "is-theater" : ""} ${curriculumResizing ? "is-curriculum-resizing" : ""} ${floatingLessonDrawerResizing ? "is-floating-curriculum-resizing select-none" : ""}`}
      onPointerDownCapture={(event) =>
        startCurriculumScreenSwipe({
          pointerId: event.pointerId,
          pointerType: event.pointerType,
          isPrimary: event.isPrimary,
          clientX: event.clientX,
          clientY: event.clientY,
          timeStamp: event.timeStamp,
          target: event.target,
          handle: event.currentTarget,
        })
      }
      onClickCapture={suppressCurriculumSwipeClick}
    >
      <main
        ref={mainRef}
        data-learning-motion-surface=""
        data-learning-split-lesson=""
        data-split-frame-sized=""
        data-learning-quiz-active={stageCoversPlayer ? "true" : undefined}
        className={`learning-workspace__main ${curriculumCollapsed ? "is-curriculum-collapsed" : ""}`}
      >
        {/* On a phone the page itself stays put and this column is what
            scrolls: the video, title, description and comments go up
            together. (The window does not move, which the minimize and
            expand motions rely on.) Its content is never squeezed to fit. */}
        <section className="learning-workspace__lesson-column max-[640px]:overflow-x-hidden max-[640px]:overflow-y-auto max-[640px]:[&>.learning-workspace\_\_lesson-content-clip]:flex-[1_0_auto]!">
          <LessonPlayerSlot
            playerWrapRef={playerWrapRef}
            stickyPlayer={stickyPlayer}
            showingQuiz={showingQuiz}
            showingNotes={notesStageShown}
            lessonTitle={currentLesson[1]}
            onNotesAccessRefused={refuseNotesForSelectedLesson}
            currentQuizAssignment={
              quizWaitsForLesson ? null : currentQuizAssignment
            }
            currentLessonUuid={currentLessonUuid}
            selectedLesson={selectedLesson}
            courseId={courseId}
            courseSlug={courseSlug}
            resumeLessonVideoPlayback={resumeLessonVideoPlayback}
            updateSelectedLessonProgress={updateSelectedLessonProgress}
            nextLessonId={nextLessonId}
            onSelectLesson={onSelectLesson}
            quizAssignmentLoading={quizAssignmentLoading || quizWaitsForLesson}
            quizAssignmentsAnswered={quizAssignments !== null}
            quizAssignmentsFailed={quizAssignmentsFailed}
            onRetryQuizAssignments={onRetryQuizAssignments}
            courseQuizAssignments={courseQuizAssignments}
            isDedicatedQuizLesson={isDedicatedQuizLesson}
            hasLessonQuiz={hasLessonQuiz}
            registerPersistentPlayer={registerPersistentPlayer}
            appliedReadingGrowth={appliedReadingGrowth}
            appliedPlayerHeight={appliedPlayerHeight}
            shortPlayer={shortPlayer}
            seekTimeOnly={seekTimeOnly}
            persistentPlayerMounted={persistentPlayerMounted}
            lessonPlayerProps={lessonPlayerProps}
            playerHeight={playerHeight}
            setPlayerHeight={setPlayerHeight}
            readingGrowable={readingGrowable}
          />

          {/* Under the video or quiz, whose top bar has its own words. */}
          {embedded ? null : (
            <OfflineLine
              className="m-2"
              updatedAt={courseAccessQuery.dataUpdatedAt}
            />
          )}
          {embedded ? null : (
            <LessonContentPanel
              lessonContentRef={lessonContentRef}
              desktopLearningMinimizeViewport={desktopLearningMinimizeViewport}
              courseUnavailable={courseUnavailable}
              lessonHeader={lessonHeader}
              isLearningBootstrapLoading={isLearningBootstrapLoading}
              isLearningDeepLinkReady={isLearningDeepLinkReady}
              discussionPersistenceKey={discussionPersistenceKey}
              courseSlug={courseSlug}
              courseId={courseId}
              courseCreatorId={courseOverview?.course?.creatorId}
              backendLessonId={backendLessonId}
              noteDeepLinkId={noteDeepLinkId}
              mobileBottomNavigation={mobileBottomNavigation}
              selectedLessonReading={selectedLessonReading}
              selectedLessonDescription={selectedLessonDescription}
              videoDurationSeconds={videoDurationSeconds}
              isApiRoute={isApiRoute}
              isCourseOverviewLoading={isCourseOverviewLoading}
              isLessonDescriptionPending={isLessonDescriptionPending}
              interactionCapabilities={interactionCapabilities}
              lessonContentAccess={lessonContentAccess}
              lessonContentAccessReason={lessonContentAccessReason}
              canParticipateInLessonDiscussion={
                canParticipateInLessonDiscussion
              }
              lessonParticipationState={lessonParticipationState}
              isAuthenticated={isAuthenticated}
              onOpenCourseOverview={onOpenCourseOverview}
              onOpenLogin={onOpenLogin}
              seekCurrentLessonToTimestamp={seekCurrentLessonToTimestamp}
              isLearningDeepLinkError={isLearningDeepLinkError}
              refetchCourseOverview={refetchCourseOverview}
            />
          )}
        </section>

        {/* On desktop this is the second card of the page. Theater mode hides
            the course content, so the lesson card takes the full width. */}
        <CurriculumColumn
          lessonPractice={lessonPractice.marks}
          lessonNotes={lessonNotes}
          editLessonOf={editLessonOf}
          splitPaneRef={splitPaneRef}
          theaterMode={theaterMode}
          curriculumCollapsed={curriculumCollapsed}
          curriculumShortcutLabel={curriculumShortcutLabel}
          curriculumAccessibleWidth={curriculumAccessibleWidth}
          curriculumResizing={curriculumResizing}
          curriculumResizePreviewWidth={curriculumResizePreviewWidth}
          curriculumWidth={curriculumWidth}
          handleCurriculumResizeKeyDown={handleCurriculumResizeKeyDown}
          toggleCurriculumFromResizeRail={toggleCurriculumFromResizeRail}
          hideCurriculum={hideCurriculum}
          startCurriculumResize={startCurriculumResize}
          moveCurriculumResize={moveCurriculumResize}
          endCurriculumResize={endCurriculumResize}
          curriculumSections={curriculumSections}
          curriculumLessonsById={curriculumLessonsById}
          curriculumScrollportRef={curriculumScrollportRef}
          selectedLesson={selectedLesson}
          lessonProgress={lessonProgress}
          progressPending={progressPending}
          selectLesson={selectLesson}
          lockedLessonNumbers={lockedLessonNumbers}
          onOpenCourseOverview={onOpenCourseOverview}
          courseNavigationActionLabel={courseNavigationActionLabel}
          courseTitle={courseTitle}
          courseThumbnail={courseThumbnail}
          courseThumbnailSrcSet={courseThumbnailSrcSet}
          curriculumFocusRequest={curriculumFocusRequest}
          coursePersistenceKey={coursePersistenceKey}
          curriculumLessonResources={curriculumLessonResources}
          courseSlug={courseSlug}
          curriculumQuizLessonNumbers={curriculumQuizLessonNumbers}
          showingQuiz={showingQuiz}
          handleOpenLessonQuiz={handleOpenLessonQuiz}
          isApiRoute={isApiRoute}
          isCourseOverviewLoading={isCourseOverviewLoading}
          courseUnavailable={courseUnavailable}
          setChaptersPanelHost={setChaptersPanelHost}
          // On a phone the lessons are in a sheet and the column is never
          // shown (learning.css): a second list in it, kept up to date, was
          // never seen. Built with the page, it goes as the page starts.
          listShown={lowerPartsShown && !columnNeverShown}
        />
      </main>

      {embedded ? null : <PrerenderedMobileCommentComposer />}

      <FloatingScrollbar
        // The list it scrolls comes and goes with the column.
        key={columnNeverShown ? "no-column" : "column"}
        scrollportRef={curriculumScrollportRef}
        ariaControls="learning-course-curriculum-scrollport"
        ariaLabel="Course curriculum scroll position"
        className="floating-scrollbar--curriculum"
        disabled={curriculumCollapsed || theaterMode || lessonDrawer}
      />

      <Sheet
        sheet={lessonSheet}
        key={phoneLessonDrawer ? "phone-course-lessons" : "side-course-lessons"}
        open={lessonDrawer}
        onOpenChange={(open) => {
          if (!open) closeLessonDrawer();
        }}
        onOpenChangeComplete={(open) => {
          // The bounds stay: a closed sheet put back in its default box
          // would be measured again on the next opening.
          if (!open && phoneLessonDrawer) {
            setLessonDrawerSnapPoint(lessonDrawerCollapsedSnapPoint);
          }
        }}
        snapPoints={phoneLessonDrawer ? lessonDrawerSnapPoints : undefined}
        snapPoint={phoneLessonDrawer ? lessonDrawerSnapPoint : undefined}
        onSnapPointChange={
          phoneLessonDrawer ? setLessonDrawerSnapPoint : undefined
        }
        showSwipeHandle={phoneLessonDrawer}
        swipeDirection={phoneLessonDrawer ? "down" : "right"}
        swipeHandleClassName="pointer-events-none absolute inset-x-0 top-0 z-30 pt-[3px] after:pointer-events-auto group-data-[swipe-axis=y]/drawer-popup:h-7 group-data-[swipe-direction=down]/drawer-popup:items-start after:bg-white/75 [:root[data-theme=light]_&]:after:bg-[color-mix(in_srgb,var(--text)_55%,transparent)]"
      >
        <CourseLessonsDrawerContent
          lessonPractice={lessonPractice.marks}
          lessonNotes={lessonNotes}
          editLessonOf={editLessonOf}
          lessonDrawerSurfaceRef={lessonDrawerSurfaceRef}
          lessonDrawerSkipFinalFocusRef={lessonDrawerSkipFinalFocusRef}
          previousFocusRef={previousFocusRef}
          lessonTriggerRef={lessonTriggerRef}
          phoneLessonDrawer={phoneLessonDrawer}
          courseContentDrawerViewport={courseContentDrawerViewport}
          lessonListRef={lessonListRef}
          placeLessonSheet={placeLessonSheet}
          lessonDrawerCollapsedSnapPoint={lessonDrawerCollapsedSnapPoint}
          lessonDrawerViewportBounds={lessonDrawerViewportBounds}
          floatingLessonDrawerWidth={floatingLessonDrawerWidth}
          floatingLessonDrawerResizing={floatingLessonDrawerResizing}
          floatingLessonDrawerViewportWidth={floatingLessonDrawerViewportWidth}
          floatingLessonDrawerSlidingClosed={floatingLessonDrawerSlidingClosed}
          handleFloatingLessonDrawerResizeKeyDown={
            handleFloatingLessonDrawerResizeKeyDown
          }
          startFloatingLessonDrawerResize={startFloatingLessonDrawerResize}
          handleLessonDrawerTouchStartCapture={
            handleLessonDrawerTouchStartCapture
          }
          curriculumSections={curriculumSections}
          curriculumLessonsById={curriculumLessonsById}
          lessonDrawerScrollportRef={lessonDrawerScrollportRef}
          selectedLesson={selectedLesson}
          lessonProgress={lessonProgress}
          progressPending={progressPending}
          lockedLessonNumbers={lockedLessonNumbers}
          selectLesson={selectLesson}
          onOpenCourseOverview={onOpenCourseOverview}
          courseNavigationActionLabel={courseNavigationActionLabel}
          courseTitle={courseTitle}
          courseThumbnail={courseThumbnail}
          courseThumbnailSrcSet={courseThumbnailSrcSet}
          coursePersistenceKey={coursePersistenceKey}
          curriculumLessonResources={curriculumLessonResources}
          courseSlug={courseSlug}
          curriculumQuizLessonNumbers={curriculumQuizLessonNumbers}
          showingQuiz={showingQuiz}
          handleOpenLessonQuiz={handleOpenLessonQuiz}
          isApiRoute={isApiRoute}
          isCourseOverviewLoading={isCourseOverviewLoading}
          courseUnavailable={courseUnavailable}
          closeLessonDrawer={closeLessonDrawer}
          setLessonDrawerSnapPoint={setLessonDrawerSnapPoint}
          lessonDrawerHeroControlProps={lessonDrawerHeroControlProps}
        />
      </Sheet>
      <FloatingScrollbar
        scrollportRef={lessonDrawerScrollportRef}
        rightEdgeRef={lessonDrawerSurfaceRef}
        ariaControls="lesson-drawer-curriculum-scrollport"
        ariaLabel="Course curriculum scroll position"
        className="floating-scrollbar--curriculum floating-scrollbar--drawer"
        disabled={!lessonDrawer}
      />
      <EmiPhoneCheck payment={emiPayment} />
      {upgradeOpen && courseOverview ? (
        <Suspense fallback={null}>
          <UpgradeCourseDialog
            courseId={courseOverview.course?.id ?? ""}
            courseTitle={courseOverview.course?.title ?? "this course"}
            onClose={() => setUpgradeOpen(false)}
            onUnlocked={() => {
              setUpgradeOpen(false);
              retryPlaybackBootstrap();
            }}
          />
        </Suspense>
      ) : null}
      {lessonPractice.view}
    </div>
  );
}
