import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import type { VideoPlaybackBootstrap } from "@veolms/contracts/video-playback";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";
import { Link, useLocation } from "react-router";

import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import {
  getCourseCoverArtUrl,
  showOriginalThumbnail,
} from "../../courses/courseMedia";
import { createLessonVideo } from "../../learning/courseContent";
import { adaptCourseOverviewToCurriculum } from "../../learning/courseCurriculumAdapter";
import { getCoursePlayerPath } from "../../learning/coursePlayerNavigation";
import {
  flushDetachedLearningProgress,
  recordDetachedLearningProgress,
  syncDetachedLearningProgress,
  syncDetachedWatchTime,
  type DetachedProgressTarget,
} from "../../learning/detachedLearningProgress";
import { preloadLessonPlayback } from "../../learning/earlyHlsPreload";
import { warmOpenedLesson } from "../../learning/player/cdnWarm";
import { closeLearningMiniPlayerSession } from "../../learning/player/learningMiniPlayerStore";
import type { LearningMiniPlayerRequest } from "../../learning/player/learningMiniPlayerTypes";
import { subscribeToClaimRequests } from "../../learning/playbackClaim";
import { subscribeProgressIdle } from "../../learning/progressSyncSchedule";
import { useLearningCourse } from "../../learning/useLearningCourse";
import {
  getVideoPlaybackBootstrap,
  refreshVideoPlaybackToken,
  VideoPlaybackBootstrapError,
} from "../../learning/videoPlaybackBootstrap";
import { useCourseAccess } from "../../services/courses";
import { useExtensionPageMiniPlayerClose } from "../../shell/extensionPageOutlet";
import { useAuthStore } from "../../store/auth.store";
import { useLessonFacts } from "./useLessonFacts";

// The lesson page's player, fetched (with its styles) when a video is asked for.
const LessonVideoPlayer = lazy(async () => {
  const [player] = await Promise.all([
    import("../../learning/player/LessonVideoPlayer"),
    import("../../learning/learning-feature.css"),
  ]);
  return { default: player.LessonVideoPlayer };
});

const noop = () => undefined;

const numberOf = (
  curriculum: ReturnType<typeof adaptCourseOverviewToCurriculum> | undefined,
  lessonId: string,
) =>
  [...(curriculum?.lessonsByNumber ?? [])].find(
    ([, lesson]) => lesson.id === lessonId,
  )?.[0];

export interface LessonVideoProps {
  courseSlug: string;
  lessonId: string;
  title: string;
  /** A part of the video, in seconds; watching it keeps no progress. */
  clip?: { from: number; to: number } | null;
  autoPlay?: boolean;
  /** Opens the video before or after this one; left out at the ends. */
  onPrevious?: () => void;
  onNext?: () => void;
  /** What the screen at the end of the video offers with `onNext`. */
  upNext?: { lessonId: string; title: string };
  /** Holds the chapters beside the video; null: over its right edge. */
  chaptersPanelHost?: HTMLElement | null;
  /**
   * The video goes on in the small player: made small, or its page was left.
   * Without it, it stops with its page.
   */
  onMinimize?: (request: LearningMiniPlayerRequest) => void;
  /** Made small with the page still up. */
  onMinimized?: () => void;
}

/** One lesson's video, outside the course page. */
export function LessonVideo(props: LessonVideoProps) {
  const { courseSlug, lessonId, clip } = props;
  // The next video goes on in the same player, so full screen stays.
  return (
    <LessonVideoFrame
      key={clip ? `${lessonId}:${clip.from}:${clip.to}` : courseSlug}
      {...props}
    />
  );
}

function LessonVideoFrame({
  courseSlug,
  lessonId,
  title,
  clip,
  autoPlay = false,
  onPrevious,
  onNext,
  upNext,
  chaptersPanelHost = null,
  onMinimize,
  onMinimized,
}: LessonVideoProps) {
  // Another video waits for its own play button, unless the player's Next or
  // Previous led to it.
  const { key: visit } = useLocation();
  const [asked, setAsked] = useState({ lessonId, visit, play: autoPlay });
  const [goesOn, setGoesOn] = useState(false);
  if (asked.lessonId !== lessonId) {
    setAsked({ lessonId, visit, play: autoPlay || goesOn });
    setGoesOn(false);
  } else if (asked.visit !== visit) {
    // The same video opened again before its page had closed.
    setAsked({ lessonId, visit, play: autoPlay || asked.play });
  }
  const started = asked.lessonId === lessonId && asked.play;
  const goOn = (go?: () => void) =>
    go &&
    (() => {
      setGoesOn(true);
      go();
    });
  const closeSmallPlayer =
    useExtensionPageMiniPlayerClose() ?? closeLearningMiniPlayerSession;
  // One video at a time: this one takes the small player's place, also when
  // that plays this same video. It keeps where it was as it closes.
  useEffect(() => {
    if (started) closeSmallPlayer();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when a video starts only
  }, [started, lessonId]);
  // Left through the menu, a link or Back, it plays on small, as a lesson of
  // the course page does.
  const makeSmall = useRef<((atOnce?: boolean) => void) | null>(null);
  const setMakeSmall = useCallback((trigger: typeof makeSmall.current) => {
    makeSmall.current = trigger;
  }, []);
  const leaving = useRef(false);
  useLayoutEffect(
    () => () => {
      leaving.current = true;
      makeSmall.current?.(true);
      leaving.current = false;
    },
    [],
  );
  const course = useLearningCourse(courseSlug);
  const curriculum = useMemo(
    () => course.data && adaptCourseOverviewToCurriculum(course.data),
    [course.data],
  );
  const lessonNumber = useMemo(
    () => numberOf(curriculum, lessonId),
    [curriculum, lessonId],
  );
  const allFacts = useLessonFacts(courseSlug);
  const facts = allFacts.get(lessonId);
  const thumbnail = facts?.thumbnailUrl ?? undefined;

  const [given, setAnswer] = useState<{
    lessonNumber: number;
    bootstrap?: VideoPlaybackBootstrap;
    status?: number;
  }>();
  const answer = given?.lessonNumber === lessonNumber ? given : undefined;
  useEffect(() => {
    if (!started || lessonNumber === undefined) return undefined;
    let cancelled = false;
    const show = (asked: Promise<VideoPlaybackBootstrap>) => {
      asked.then(
        (bootstrap) => {
          if (!cancelled) setAnswer({ lessonNumber, bootstrap });
        },
        (error: unknown) => {
          if (cancelled) return;
          const told = error instanceof VideoPlaybackBootstrapError;
          setAnswer({ lessonNumber, status: told ? error.status : 0 });
          // Too slow, not refused: it still opens when the answer comes.
          if (told && error.late) show(error.late);
        },
      );
    };
    show(getVideoPlaybackBootstrap({ courseSlug, lessonNumber }));
    return () => {
      cancelled = true;
    };
  }, [courseSlug, lessonNumber, started]);

  const playingLessonId = answer?.bootstrap?.lessonId;
  const refreshPlaybackToken = useCallback(
    () =>
      refreshVideoPlaybackToken({
        courseSlug,
        lessonNumber: lessonNumber!,
        lessonId: playingLessonId,
      }),
    [courseSlug, lessonNumber, playingLessonId],
  );
  const media = useMemo(
    () =>
      createLessonVideo(title, {
        durationSeconds: facts?.durationSeconds,
        thumbnailSrc: thumbnail,
      }),
    [facts?.durationSeconds, thumbnail, title],
  );

  const target = useProgressTarget(
    started && !clip && course.isComplete ? course.data : undefined,
    curriculum,
  );
  const recordProgress = useCallback(
    (percent: number) => {
      if (target && lessonNumber !== undefined) {
        recordDetachedLearningProgress(target, lessonNumber, percent);
      }
    },
    [lessonNumber, target],
  );

  // As on the lesson page: the start of what plays, and of what plays next,
  // is asked for ahead.
  const nextNumber = upNext && numberOf(curriculum, upNext.lessonId);
  const bootstrap = answer?.bootstrap;
  useEffect(() => {
    if (bootstrap && !clip) void warmOpenedLesson(bootstrap);
  }, [bootstrap, clip]);
  const preloaded = useRef<number | undefined>(undefined);
  const preloadNext = () => {
    if (nextNumber === undefined || preloaded.current === nextNumber) return;
    preloaded.current = nextNumber;
    void preloadLessonPlayback(courseSlug, nextNumber, { unlock: true });
  };

  // The clip is put at its start once, and stops at its end once.
  const clipStarted = useRef(false);
  const clipEnded = useRef(false);
  const startClip = (event: SyntheticEvent) => {
    if (!clip || clipStarted.current) return;
    clipStarted.current = true;
    (event.target as HTMLVideoElement).currentTime = clip.from;
  };
  const stopClip = (event: SyntheticEvent) => {
    const video = event.target as HTMLVideoElement;
    if (!clip || !clipStarted.current || clipEnded.current) return;
    if (video.currentTime < clip.to) return;
    video.pause();
    clipEnded.current = true;
  };

  // Not in the course's lessons, once all of them are in.
  const missing = course.isComplete && lessonNumber === undefined;
  const status = answer?.status;
  const failure =
    status === 401
      ? "Sign in to watch this video."
      : status === 403
        ? "You do not have access to this video yet."
        : status === 404
          ? "This lesson does not have a video yet."
          : status !== undefined || (started && (missing || course.isError))
            ? "This video cannot be played right now."
            : null;

  return (
    <div
      className="relative aspect-video w-full overflow-hidden bg-black"
      onCanPlayCapture={startClip}
      onTimeUpdateCapture={stopClip}
    >
      {failure ? (
        <div
          role="alert"
          className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-sm text-white"
        >
          <p className="m-0">{failure}</p>
          <Link
            className="inline-flex min-h-11 items-center font-semibold text-white underline"
            to={
              lessonNumber === undefined
                ? `/courses/${encodeURIComponent(courseSlug)}/overview`
                : getCoursePlayerPath(courseSlug, lessonNumber)
            }
          >
            Open it in the course
          </Link>
        </div>
      ) : !started ? (
        <button
          type="button"
          className="group absolute inset-0 grid size-full cursor-pointer place-items-center border-0 bg-transparent p-0 focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-(--accent)"
          aria-label={`Play ${title}`}
          onClick={() => setAsked({ lessonId, visit, play: true })}
        >
          <Thumbnail src={thumbnail} />
          <span className="relative grid size-17.5 place-items-center rounded-full bg-[rgb(11_13_17/0.82)] text-white group-hover:bg-[#0b0d11]">
            <Play size={30} weight="fill" className="ml-1" aria-hidden="true" />
          </span>
        </button>
      ) : lessonNumber !== undefined && (bootstrap || given) ? (
        <Suspense fallback={<Loading title={title} />}>
          <LessonVideoPlayer
            media={media}
            lessonTitle={title}
            lessonId={lessonId}
            description={
              clip
                ? null
                : curriculum?.lessonsByNumber.get(lessonNumber)?.description
            }
            courseTitle={course.data?.course.title}
            coverArtUrl={getCourseCoverArtUrl(course.data?.course)}
            lessonIndex={lessonNumber}
            totalLessons={curriculum?.lessonsByNumber.size}
            // The course page's key, so both resume at the same place; a
            // clip has its own and leaves that place alone.
            resumePersistenceKey={
              clip
                ? `clip-${lessonId}`
                : `${encodeURIComponent(courseSlug)}-lesson-${lessonNumber}`
            }
            playbackBootstrap={bootstrap}
            playbackBootstrapPending={!bootstrap}
            protectedPlayback
            refreshPlaybackToken={refreshPlaybackToken}
            watchTimeCourseKey={target?.courseKey}
            onProgressChange={recordProgress}
            autoPlayOnMediaChange
            showAutoplayControl={false}
            // The day's questions come after its video, so nothing starts by
            // itself.
            autoplayEnabled={false}
            showCompletionOverlay={!clip}
            courseComplete={false}
            showLessonNavigation={!clip}
            canGoNext={Boolean(onNext)}
            canGoPrevious={Boolean(onPrevious)}
            onGoNext={goOn(onNext)}
            onGoPrevious={goOn(onPrevious)}
            nextLessonInfo={
              upNext && nextNumber !== undefined
                ? {
                    id: nextNumber,
                    title: upNext.title,
                    thumbnailSrc:
                      allFacts.get(upNext.lessonId)?.thumbnailUrl ?? undefined,
                    lectureNumber: nextNumber,
                    totalLessons: curriculum?.lessonsByNumber.size,
                  }
                : undefined
            }
            chaptersPanelHost={chaptersPanelHost}
            onNearLessonEnd={preloadNext}
            onMinimize={
              onMinimize &&
              ((request) => {
                makeSmall.current = null;
                onMinimize({
                  ...request,
                  courseSlug,
                  selectedLesson: lessonNumber,
                  // This player is gone by the time the small one is there:
                  // asked then, it would say normal speed and stopped.
                  getLivePlaybackSnapshot: undefined,
                  preparePlaybackHandoff: undefined,
                });
                if (leaving.current) return;
                // The small one plays on, also when this page stays open.
                setAsked({ lessonId, visit, play: false });
                onMinimized?.();
              })
            }
            onMinimizeTriggerReady={setMakeSmall}
            keepsMiniPlayerPlace
            theaterMode={false}
            onTheaterToggle={noop}
          />
        </Suspense>
      ) : (
        <Loading title={title} />
      )}
    </div>
  );
}

function Thumbnail({ src }: { src?: string }) {
  if (!src) return null;
  return (
    <img
      src={src}
      alt=""
      className="absolute inset-0 size-full object-cover"
      onError={(event) => {
        if (!showOriginalThumbnail(event.currentTarget))
          event.currentTarget.hidden = true;
      }}
    />
  );
}

function Loading({ title }: { title: string }) {
  return (
    <div
      className="absolute inset-0 grid place-items-center text-white"
      aria-busy="true"
      aria-label={`Loading video: ${title}`}
    >
      <LoadingSpinnerIcon size={30} />
    </div>
  );
}

/**
 * Where watching is recorded, for a learner the server keeps progress for
 * (the course page's rule, useLessonProgressState), and the sending of it
 * while this video is open (as the mini player does).
 */
function useProgressTarget(
  overview: ReturnType<typeof useLearningCourse>["data"],
  curriculum: ReturnType<typeof adaptCourseOverviewToCurriculum> | undefined,
): DetachedProgressTarget | undefined {
  const userId = useAuthStore((state) => state.user?.id);
  const courseKey = overview?.course.slug;
  const access = useCourseAccess(courseKey, {
    enabled: Boolean(userId),
    fromTabCopy: true,
  }).data;
  const kept =
    access !== undefined &&
    (access.keepsProgress ??
      (access.enrolled ||
        (access.pricing.pricingType === "free" && access.canSelfEnroll)));
  const target = useMemo(
    () =>
      userId && courseKey && curriculum && kept
        ? {
            userId,
            courseKey,
            lessonIdsByNumber: new Map(
              [...curriculum.lessonsByNumber].map(
                ([number, lesson]) => [number, lesson.id] as const,
              ),
            ),
          }
        : undefined,
    [courseKey, curriculum, kept, userId],
  );

  useEffect(() => {
    if (!target) return undefined;
    const interval = window.setInterval(
      () => syncDetachedWatchTime(target),
      15_000,
    );
    const offIdle = subscribeProgressIdle(() =>
      flushDetachedLearningProgress(target),
    );
    const offClaims = subscribeToClaimRequests(
      target.courseKey,
      () => void syncDetachedLearningProgress(target, true),
    );
    return () => {
      window.clearInterval(interval);
      offIdle();
      offClaims();
      flushDetachedLearningProgress(target);
    };
  }, [target]);

  return target;
}
