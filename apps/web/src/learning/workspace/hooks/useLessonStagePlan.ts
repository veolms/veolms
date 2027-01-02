import { loadFailureMessage } from "../../loadFailureMessage";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
  type RefObject,
} from "react";
import type { LessonVideoPlayerProps } from "../../player";
import type { AdaptedCurriculum } from "../../courseCurriculumAdapter";
import {
  getCachedVideoPlaybackBootstrap,
  getRefusedVideoPlaybackBootstrap,
  getVideoPlaybackBootstrap,
  type VideoPlaybackBootstrapError,
} from "../../videoPlaybackBootstrap";
import {
  noVideoNoticeFor,
  noVideoStageFor,
  planLessonStage,
  viewerMayRecordProgress,
  type LessonDescriptionState,
  type LessonStagePlan,
} from "../../lessonWithoutVideo";
import {
  mayPlayOnceOnline,
  toVideoPlaybackBootstrapError,
  videoPlaybackFailureNotice,
} from "../../videoPlaybackFailure";
import type { AuthUser } from "../../../store/auth.store";
import type {
  useCourseAccess,
  useCourseOverview,
} from "../../../services/courses";
import type { VideoPlaybackBootstrap } from "@veolms/contracts";
import type { CourseLesson } from "@veolms/contracts";
import type { OctopusKind } from "../../../components/OctopusIllustration";
import {
  readVideoProcessing,
  type VideoProcessing,
} from "../../player/VideoProcessingNotice";
import { useProcessingVideoCheck } from "./useProcessingVideoCheck";
import { reportPlaybackIncident } from "../../player/playbackIncidents";
import {
  cannotStreamLesson,
  noMediaSourceIncidentCode,
  noMediaSourceNotice,
} from "../../player/mediaSourceSupport";
import { coursesService } from "../../../services/courses/courses.service";
import { isPlaceholderLesson } from "../../staticLessonPage";

/**
 * Bootstrap failures that are not a fault: the learner must sign in or get
 * the course, the lesson has no video, or its download may not play offline.
 * Everything else that stops a video from being prepared is reported as a
 * `page_error` incident.
 */
const EXPECTED_BOOTSTRAP_REFUSALS = new Set([
  "UNAUTHORIZED",
  "MFA_REQUIRED",
  "MEDIA_NOT_FOUND",
  "OFFLINE_LESSON_UNAVAILABLE",
]);

export interface UseLessonStagePlanArgs {
  awaitedLessonUuid: string | null;
  courseSlug: string | undefined;
  onUnlockCourse: () => void;
  onOpenLogin: () => void;
  isAuthenticated: boolean;
  resolvedAuthUser: AuthUser | null;
  isAuthResolutionPending: boolean;
  courseAccessQuery: ReturnType<typeof useCourseAccess>;
  courseOverview: ReturnType<typeof useCourseOverview>["data"];
  selectedLesson: number;
  adaptedCurriculum: AdaptedCurriculum | null;
  playbackBootstrapError: VideoPlaybackBootstrapError | null;
  setPlaybackBootstrapError: Dispatch<
    SetStateAction<VideoPlaybackBootstrapError | null>
  >;
  showingQuiz: boolean;
  protectedPlayback: boolean;
  playbackRequestKey: string;
  playbackBootstrap: VideoPlaybackBootstrap | null;
  setPlaybackBootstrap: Dispatch<SetStateAction<VideoPlaybackBootstrap | null>>;
  playbackBootstrapAttempt: number;
  playbackRequestKeyRef: RefObject<string | null>;
  retryPlaybackBootstrap: () => void;
  courseUnavailable: "failed" | "not-found" | "no-lessons" | null;
  retryCourseOverview: () => void;
  selectedLessonQuizAttached: boolean | undefined;
  stageLesson: CourseLesson | undefined;
  lessonDescriptionState: LessonDescriptionState;
  retryLessonDescription: () => void;
  /** Paying by EMI: set when the open lesson waits for one. */
  emiLock?: { part: number; next: number; status?: string | null } | null;
}

export interface UseLessonStagePlanResult {
  lessonStagePlan: LessonStagePlan;
  playbackAccessError:
    | {
        kind: "login" | "access" | "retry" | "notice";
        message: string;
        actionLabel: string;
        onAction?: () => void;
        title?: string;
        link?: { label: string; href: string };
        illustration?: OctopusKind;
        /** A video still being prepared: drawn as turning gears and a time left. */
        processing?: VideoProcessing;
        article?: string;
      }
    | null
    | undefined;
  lessonTextPending: boolean;
  playbackBootstrapPending: boolean;
  /** An audio lesson's file address is on its way (the player's loader). */
  audioSourcePending: boolean;
  /** An audio lesson's file, once its address is known. */
  audioSource: LessonAudioSource | null;
  /** Asks for a new address (the last one expired, or failed). */
  retryAudioSource: () => void;
}

export function useLessonStagePlan({
  awaitedLessonUuid,
  courseSlug,
  onUnlockCourse,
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
  emiLock,
}: UseLessonStagePlanArgs): UseLessonStagePlanResult {
  const lessonStagePlan = useMemo(() => {
    const course = courseOverview?.course;
    // The server's answer: whether every lesson opens to the viewer.
    const courseAccess = courseAccessQuery.data;
    // Part of a course is held too: its sections play and record progress.
    const holdsCourse = courseAccess
      ? courseAccess.access === "full" ||
        Boolean(courseAccess.openSectionIds?.length)
      : undefined;
    return planLessonStage({
      lesson: adaptedCurriculum?.lessonsByNumber.get(selectedLesson),
      showingQuiz,
      hasQuiz: selectedLessonQuizAttached,
      descriptionState: lessonDescriptionState,
      viewerMayRecordProgress:
        Boolean(course) &&
        !isAuthResolutionPending &&
        viewerMayRecordProgress({
          isAuthenticated,
          managesCourse: courseAccess?.viewer === "manager",
          holdsCourse,
          pricingType: courseOverview?.pricing?.pricingType,
          canSelfEnroll: courseOverview?.canSelfEnroll,
        }),
    });
  }, [
    adaptedCurriculum,
    courseOverview,
    courseAccessQuery.data,
    isAuthResolutionPending,
    isAuthenticated,
    lessonDescriptionState,
    selectedLesson,
    selectedLessonQuizAttached,
    showingQuiz,
  ]);
  // A lesson that waits for an EMI asks for nothing to play.
  const requestsLessonPlayback = !emiLock && lessonStagePlan.requestsPlayback;
  const requestsLessonAudio = !emiLock && lessonStagePlan.requestsAudio;
  const audioLink = useLessonAudioLink(
    requestsLessonAudio ? courseOverview?.course?.id : undefined,
    requestsLessonAudio &&
      (!awaitedLessonUuid || stageLesson?.id === awaitedLessonUuid)
      ? stageLesson?.id
      : undefined,
  );

  useEffect(() => {
    setPlaybackBootstrapError(null);
    if (!courseSlug) {
      setPlaybackBootstrap(null);
      setPlaybackBootstrapError(null);
      playbackRequestKeyRef.current = null;
      return;
    }

    if (!requestsLessonPlayback) {
      // Nothing to play: the request could only come back "not found".
      setPlaybackBootstrap(null);
      playbackRequestKeyRef.current = null;
      return;
    }

    if (playbackRequestKeyRef.current === playbackRequestKey) return;
    playbackRequestKeyRef.current = playbackRequestKey;

    const cached = getCachedVideoPlaybackBootstrap({
      courseSlug,
      lessonNumber: selectedLesson,
    });
    if (cached) {
      setPlaybackBootstrap(cached);
      setPlaybackBootstrapError(null);
      return;
    }

    // An answer the preload or an earlier run of this effect was just given.
    // Taken here rather than from the promise below, so the refusal never
    // leaves the page for a moment in between.
    const refused = getRefusedVideoPlaybackBootstrap({
      courseSlug,
      lessonNumber: selectedLesson,
    });
    if (refused) {
      setPlaybackBootstrap(null);
      setPlaybackBootstrapError(refused);
      return () => {
        playbackRequestKeyRef.current = null;
      };
    }

    setPlaybackBootstrap(null);
    setPlaybackBootstrapError(null);
    let active = true;
    let settled = false;
    const show = (request: Promise<VideoPlaybackBootstrap>) => {
      request.then(
        (bootstrap) => {
          if (!active) return;
          settled = true;
          setPlaybackBootstrapError(null);
          setPlaybackBootstrap(bootstrap);
        },
        (reason: unknown) => {
          if (!active) return;
          settled = true;
          const error = toVideoPlaybackBootstrapError(reason);
          setPlaybackBootstrap(null);
          setPlaybackBootstrapError(error);
          // Said to be taking too long: still shown if it comes after all.
          if (error.late) show(error.late);
        },
      );
    };
    show(
      getVideoPlaybackBootstrap({ courseSlug, lessonNumber: selectedLesson }),
    );

    return () => {
      active = false;
      // This effect also re-runs for the same lesson, for example when the
      // sign-in state resolves while the request is still out. The answer to
      // this request is now ignored, so forget the key: otherwise the re-run
      // sees the lesson as already requested and the player waits forever.
      if (!settled && playbackRequestKeyRef.current === playbackRequestKey) {
        playbackRequestKeyRef.current = null;
      }
    };
  }, [
    courseSlug,
    isAuthenticated,
    playbackRequestKey,
    playbackBootstrapAttempt,
    requestsLessonPlayback,
    selectedLesson,
    playbackRequestKeyRef,
    setPlaybackBootstrap,
    setPlaybackBootstrapError,
  ]);
  useProcessingVideoCheck({
    active:
      requestsLessonPlayback &&
      playbackBootstrapError?.code === "MEDIA_NOT_READY",
    courseSlug,
    selectedLesson,
    setPlaybackBootstrap,
    setPlaybackBootstrapError,
  });
  const cannotStream = Boolean(
    playbackBootstrap && cannotStreamLesson(playbackBootstrap.manifestUrl),
  );
  // A video refused for want of a network is asked for again as soon as
  // there is one. A lesson that is playing has no failure, and is left alone.
  const failedOffline = mayPlayOnceOnline(playbackBootstrapError);
  useEffect(() => {
    if (!failedOffline) return;
    window.addEventListener("online", retryPlaybackBootstrap);
    return () => window.removeEventListener("online", retryPlaybackBootstrap);
  }, [failedOffline, retryPlaybackBootstrap]);

  // A lock is not explained until it is known whose it is: a learner paying
  // by EMI is never told to get the course they are part way through. The
  // loader stands until the access answer, and the lesson list it is read
  // against, say which EMI opens the lesson.
  const emiPlan = courseAccessQuery.data?.emiPlan;
  const lockUnexplained =
    isAuthenticated &&
    !emiLock &&
    (courseAccessQuery.isPending ||
      courseAccessQuery.isFetching ||
      Boolean(emiPlan && emiPlan.paid < emiPlan.parts.length));
  // A lesson in the list with no lock on it is open: its text stays, also
  // with EMIs left to pay and while the access is asked for again.
  const textUnexplained =
    lockUnexplained &&
    (courseAccessQuery.isPending ||
      !adaptedCurriculum?.lessonsByNumber.has(selectedLesson));
  const refusedUnexplained =
    lockUnexplained &&
    (playbackBootstrapError?.status === 403 ||
      audioLink.failure?.status === 403);

  const playbackAccessError = useMemo<
    LessonVideoPlayerProps["playbackAccessError"]
  >(() => {
    if (emiLock) {
      return {
        kind: "access",
        title: `Opens with EMI ${emiLock.part}`,
        message: emiLock.status ?? `Opens with EMI ${emiLock.part}`,
        actionLabel: `Pay EMI ${emiLock.next}`,
        onAction: onUnlockCourse,
      };
    }
    if (courseUnavailable === "no-lessons") {
      return {
        kind: "retry",
        title: "No lessons yet",
        message: "This course doesn't have any lessons to watch yet.",
        actionLabel: "Try again",
        link: { label: "Browse courses", href: "/courses" },
      };
    }
    const courseNotFound: LessonVideoPlayerProps["playbackAccessError"] =
      courseUnavailable === "not-found"
        ? {
            kind: "retry",
            illustration: "not-found",
            title: "Course not found",
            message:
              "It may have been unpublished, or the address may be wrong.",
            actionLabel: "Try again",
            onAction: retryCourseOverview,
            link: { label: "Browse courses", href: "/courses" },
          }
        : courseUnavailable === "failed"
          ? {
              kind: "retry",
              illustration: "went-wrong",
              title: "Something went wrong",
              message: `We couldn't load this course. ${loadFailureMessage()}`,
              actionLabel: "Try again",
              onAction: retryCourseOverview,
            }
          : null;

    // A lesson the course lists with no video says so, whatever a request
    // made before the course had loaded came back with. Not before its
    // description is known, though: the description may be all its content.
    // A locked lesson asks the same of the viewer whether it is a video or
    // a reading: the server refuses either until they sign in or get the
    // course.
    const loginPrompt = {
      kind: "login",
      message: "Log in to dive in",
      actionLabel: "Log in",
      onAction: onOpenLogin,
    } as const;
    if (refusedUnexplained) return null;
    // A learner holding part of the course is told this lesson is in the
    // rest of it.
    const holdsPart = Boolean(courseAccessQuery.data?.openSectionIds?.length);
    const accessPrompt = {
      kind: "access",
      message: holdsPart
        ? "This lesson isn't part of your plan. Get the full course to unlock it and the rest."
        : "Join the course to unlock this lesson and all the rest.",
      actionLabel: holdsPart ? "Get the full course" : "Unlock the course",
      onAction: onUnlockCourse,
    } as const;

    // An audio lesson plays in the player from its file; asked for it, the
    // server says, as for a video, that the viewer must sign in or get the
    // course.
    if (!courseNotFound && requestsLessonAudio) {
      if (!audioLink.failure) return null;
      if (audioLink.failure.status === 401) return loginPrompt;
      if (audioLink.failure.status === 403) return accessPrompt;
      return {
        kind: "retry",
        title: "Couldn't load this audio",
        message: loadFailureMessage(audioLink.failure.status),
        actionLabel: "Try again",
        onAction: audioLink.retry,
      };
    }

    if (!courseNotFound && !requestsLessonPlayback) {
      const stage = noVideoStageFor(
        stageLesson,
        lessonDescriptionState,
        courseOverview?.course?.id,
      );
      // The loader stands in meanwhile; see `lessonTextPending`.
      if (stage.kind === "pending") return null;
      if (
        (lockUnexplained && stage.kind === "locked") ||
        (textUnexplained && "article" in stage)
      ) {
        return null;
      }
      if (stage.kind === "locked") {
        return stage.reason === "login" ? loginPrompt : accessPrompt;
      }
      if (stage.kind === "retry") {
        return { ...stage, onAction: retryLessonDescription };
      }
      // A picture lesson's text may be public while its file is not.
      return "article" in stage
        ? {
            ...stage,
            refusedPrompts: {
              401: loginPrompt,
              403: accessPrompt,
              viewerAccess: [
                isAuthenticated,
                courseAccessQuery.data?.access === "full",
                courseAccessQuery.data?.openSectionIds,
              ].join(),
            },
          }
        : stage;
    }

    // The video is ready, but this browser has no way to stream it (an
    // iPhone before iOS 17.1): said plainly, before the player is given it
    // and fails with its generic error.
    if (!courseNotFound && requestsLessonPlayback && cannotStream) {
      return noMediaSourceNotice();
    }

    if (!playbackBootstrapError) return courseNotFound;

    // Asked to log in, a visitor is still asked to: a course that is not
    // public may load once they have.
    if (
      playbackBootstrapError.status === 401 ||
      playbackBootstrapError.code === "UNAUTHORIZED" ||
      playbackBootstrapError.code === "MFA_REQUIRED"
    ) {
      return loginPrompt;
    }

    if (courseNotFound) return courseNotFound;

    if (playbackBootstrapError.status === 403) return accessPrompt;

    // A video that is still being processed, and a lesson with no video,
    // used to get the same "couldn't prepare" message as a real failure. The
    // first is worth trying again later; the second can never play, so it
    // offers no retry.
    if (playbackBootstrapError.code === "MEDIA_NOT_READY") {
      return {
        kind: "retry",
        title: "Getting this video ready",
        message: "This video is still being prepared.",
        processing: readVideoProcessing(playbackBootstrapError.details) ?? {
          percent: 0,
          secondsLeft: null,
        },
        actionLabel: "Check again",
        onAction: retryPlaybackBootstrap,
      };
    }

    // The same statement as when the course itself says the lesson has no
    // video: it is asked for only while the course is still loading. Until
    // the course says what the lesson is, the loader stays: a reading lesson
    // has no video either, and showed "No video" for the seconds its course
    // took to arrive (production, 20 Nov), or for good when it never did.
    if (playbackBootstrapError.code === "MEDIA_NOT_FOUND") {
      if (!stageLesson || isPlaceholderLesson(stageLesson)) return null;
      return noVideoNoticeFor(stageLesson, courseOverview?.course?.id);
    }

    return {
      ...videoPlaybackFailureNotice(playbackBootstrapError),
      onAction: retryPlaybackBootstrap,
    };
  }, [
    cannotStream,
    courseAccessQuery.data?.access,
    courseAccessQuery.data?.openSectionIds,
    isAuthenticated,
    courseOverview?.course?.id,
    courseUnavailable,
    emiLock,
    lessonDescriptionState,
    lockUnexplained,
    textUnexplained,
    refusedUnexplained,
    onUnlockCourse,
    onOpenLogin,
    playbackBootstrapError,
    requestsLessonPlayback,
    retryCourseOverview,
    retryLessonDescription,
    retryPlaybackBootstrap,
    stageLesson,
    requestsLessonAudio,
    audioLink.failure,
    audioLink.retry,
  ]);
  // A lesson with no video whose description is still on its way shows the
  // player's loader. Kept apart from `playbackBootstrapPending`, which is
  // for a video request.
  const lessonTextPending =
    !courseUnavailable &&
    ((!requestsLessonPlayback &&
      !requestsLessonAudio &&
      lessonDescriptionState === "loading") ||
      // Told the lesson has no video before the course said what it is
      // (see the MEDIA_NOT_FOUND answer above).
      ((!stageLesson || isPlaceholderLesson(stageLesson)) &&
        playbackBootstrapError?.code === "MEDIA_NOT_FOUND"));
  // The player's loader while an audio lesson's file address is on its way.
  const audioLinkPending =
    !courseUnavailable &&
    requestsLessonAudio &&
    !audioLink.source &&
    !audioLink.failure;
  const playbackBootstrapPending = Boolean(
    refusedUnexplained ||
    (protectedPlayback &&
      requestsLessonPlayback &&
      !playbackBootstrap &&
      !playbackBootstrapError),
  );
  // A video that could not be prepared is an incident too: the learner
  // sees "Something went wrong" (or "This is taking a while") where the
  // player would be, and the playback summary never starts. Told by what
  // went wrong, so asking again for a video still being prepared does not
  // count it once more each time.
  const failureCode = playbackBootstrapError?.code;
  const failureStatus = playbackBootstrapError?.status ?? 0;
  useEffect(() => {
    if (!failureCode || !courseSlug) return;
    if (EXPECTED_BOOTSTRAP_REFUSALS.has(failureCode)) return;
    if (failureStatus === 401 || failureStatus === 403) return;
    reportPlaybackIncident(
      "page_error",
      {
        playbackId: crypto.randomUUID(),
        courseKey: courseSlug,
        lessonNumber: selectedLesson,
        mediaKey: `${courseSlug}-lesson-${selectedLesson}`,
        started: false,
        positionSeconds: null,
        durationSeconds: null,
        qualityHeight: null,
        bufferAheadSeconds: null,
      },
      {
        code: failureCode,
        httpStatus: failureStatus > 0 ? failureStatus : null,
      },
    );
  }, [courseSlug, failureCode, failureStatus, selectedLesson]);
  // A lesson this browser cannot stream is counted too, with the iOS
  // version in its code, so the learners on old iPhones can be told apart.
  const cannotStreamShown = cannotStream && requestsLessonPlayback;
  useEffect(() => {
    if (!cannotStreamShown || !courseSlug) return;
    reportPlaybackIncident(
      "page_error",
      {
        playbackId: crypto.randomUUID(),
        courseKey: courseSlug,
        lessonNumber: selectedLesson,
        mediaKey: `${courseSlug}-lesson-${selectedLesson}`,
        started: false,
        positionSeconds: null,
        durationSeconds: null,
        qualityHeight: null,
        bufferAheadSeconds: null,
      },
      { code: noMediaSourceIncidentCode() },
    );
  }, [cannotStreamShown, courseSlug, selectedLesson]);

  return {
    lessonStagePlan,
    playbackAccessError,
    lessonTextPending,
    audioSourcePending: audioLinkPending,
    playbackBootstrapPending,
    audioSource: requestsLessonAudio ? audioLink.source : null,
    retryAudioSource: audioLink.retry,
  };
}

/** An audio lesson's file, as the player plays it. */
export interface LessonAudioSource {
  /** Changes when a new address is given: the player loads it afresh. */
  key: string;
  url: string;
  mimeType: string;
  /**
   * Whether the file may be read across origins (storage's CORS allows
   * it), so the player can load it so and draw its live waveform. When
   * not, it is loaded as any file is and the waveform only moves.
   */
  analysable: boolean;
}

/** iPhone and iPad Safari stop audio sent through Web Audio when locked. */
function webAudioKeepsPlayingWhenLocked(): boolean {
  if (typeof navigator === "undefined") return false;
  const appleTouch =
    /iP(hone|ad|od)/u.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  return !appleTouch;
}

/**
 * Asks storage for one byte of the file across origins: whether it may be
 * read so (and analysed). Never long: a slow answer is taken as no.
 */
/**
 * Storage hosts that have let a file be read across origins. Kept for the
 * page's life: once a player element is routed through Web Audio it must
 * keep loading files so (one loaded otherwise plays in silence), so a
 * later check that is merely slow must not turn it back.
 */
const corsReadableHosts = new Set<string>();

async function canReadAcrossOrigins(url: string): Promise<boolean> {
  if (!webAudioKeepsPlayingWhenLocked() || typeof fetch !== "function") {
    return false;
  }
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    return false;
  }
  if (corsReadableHosts.has(host)) return true;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch(url, {
      headers: { Range: "bytes=0-0" },
      mode: "cors",
      cache: "no-store",
      signal: controller.signal,
    });
    if (response.ok) corsReadableHosts.add(host);
    return response.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * An audio lesson's file address: asked for when the lesson opens, and
 * again on `retry` (it works for a short while, so an expired one is
 * replaced). `failure.status` is the server's answer when it refused:
 * 401 to sign in, 403 to get the course.
 */
function useLessonAudioLink(
  courseId: string | undefined,
  lessonId: string | undefined,
) {
  const [source, setSource] = useState<LessonAudioSource | null>(null);
  const [failure, setFailure] = useState<{ status: number } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setSource(null);
    setFailure(null);
    if (!courseId || !lessonId) return undefined;
    let active = true;
    coursesService
      .getLessonMediaLink(courseId, lessonId)
      .then(async (link) => {
        const analysable = await canReadAcrossOrigins(link.url);
        if (!active) return;
        setSource({
          key: `${lessonId}:${attempt}`,
          url: link.url,
          mimeType: link.mimeType,
          analysable,
        });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setFailure({
          status: (error as { status?: number } | null)?.status ?? 0,
        });
      });
    return () => {
      active = false;
    };
  }, [courseId, lessonId, attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  return { source, failure, retry };
}
