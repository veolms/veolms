import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import type { VideoPlaybackBootstrap } from "@veolms/contracts/video-playback";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type SyntheticEvent,
} from "react";
import { Link } from "react-router";

import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { showOriginalThumbnail } from "../../courses/courseMedia";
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
import { subscribeToClaimRequests } from "../../learning/playbackClaim";
import { subscribeProgressIdle } from "../../learning/progressSyncSchedule";
import { useLearningCourse } from "../../learning/useLearningCourse";
import {
  getVideoPlaybackBootstrap,
  refreshVideoPlaybackToken,
  VideoPlaybackBootstrapError,
} from "../../learning/videoPlaybackBootstrap";
import { cn } from "../../lib/utils";
import { useCourseAccess } from "../../services/courses";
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

export interface LessonVideoProps {
  courseSlug: string;
  lessonId: string;
  title: string;
  /** A part of the video, in seconds; watching it keeps no progress. */
  clip?: { from: number; to: number } | null;
  autoPlay?: boolean;
  className?: string;
  /** The video ended, or the clip reached its end. */
  onEnded?: () => void;
}

/** One lesson's video, outside the course page. */
export function LessonVideo(props: LessonVideoProps) {
  const { courseSlug, lessonId, clip } = props;
  // Another video starts over: its own play button, position and errors.
  return (
    <LessonVideoFrame
      key={`${courseSlug}:${lessonId}:${clip?.from}:${clip?.to}`}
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
  className,
  onEnded,
}: LessonVideoProps) {
  const [started, setStarted] = useState(autoPlay);
  const course = useLearningCourse(courseSlug);
  const curriculum = useMemo(
    () => course.data && adaptCourseOverviewToCurriculum(course.data),
    [course.data],
  );
  const lessonNumber = useMemo(
    () =>
      [...(curriculum?.lessonsByNumber ?? [])].find(
        ([, lesson]) => lesson.id === lessonId,
      )?.[0],
    [curriculum, lessonId],
  );
  const facts = useLessonFacts(courseSlug).get(lessonId);
  const thumbnail = facts?.thumbnailUrl ?? undefined;

  const [answer, setAnswer] = useState<{
    bootstrap?: VideoPlaybackBootstrap;
    status?: number;
  }>();
  useEffect(() => {
    if (!started || lessonNumber === undefined) return undefined;
    let cancelled = false;
    getVideoPlaybackBootstrap({ courseSlug, lessonNumber }).then(
      (bootstrap) => {
        if (!cancelled) setAnswer({ bootstrap });
      },
      (error: unknown) => {
        if (cancelled) return;
        setAnswer({
          status:
            error instanceof VideoPlaybackBootstrapError ? error.status : 0,
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [courseSlug, lessonNumber, started]);

  const refreshPlaybackToken = useCallback(
    () =>
      refreshVideoPlaybackToken({ courseSlug, lessonNumber: lessonNumber! }),
    [courseSlug, lessonNumber],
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

  // The clip is put at its start once, and stops at its end once.
  const clipStarted = useRef(false);
  const clipEnded = useRef(false);
  const end = () => {
    if (clip) {
      if (clipEnded.current) return;
      clipEnded.current = true;
    }
    onEnded?.();
  };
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
    end();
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
      className={cn(
        "relative aspect-video w-full overflow-hidden bg-black",
        clip ? "rounded-xl" : "rounded-[14px]",
        className,
      )}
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
          onClick={() => setStarted(true)}
        >
          <Thumbnail src={thumbnail} />
          <span
            className={cn(
              "relative grid place-items-center rounded-full bg-[rgb(11_13_17/0.82)] text-white group-hover:bg-[#0b0d11]",
              clip ? "size-15.5" : "size-17.5",
            )}
          >
            <Play size={30} weight="fill" className="ml-1" aria-hidden="true" />
          </span>
        </button>
      ) : answer?.bootstrap && lessonNumber !== undefined ? (
        <Suspense fallback={<Loading title={title} />}>
          <LessonVideoPlayer
            media={media}
            lessonTitle={title}
            lessonId={lessonId}
            lessonIndex={lessonNumber}
            // The course page's key, so both resume at the same place; a
            // clip has its own and leaves that place alone.
            resumePersistenceKey={
              clip
                ? `clip-${lessonId}`
                : `${encodeURIComponent(courseSlug)}-lesson-${lessonNumber}`
            }
            playbackBootstrap={answer.bootstrap}
            refreshPlaybackToken={refreshPlaybackToken}
            watchTimeCourseKey={target?.courseKey}
            onProgressChange={recordProgress}
            onLessonEnded={end}
            autoPlayOnMediaChange
            showAutoplayControl={false}
            showCompletionOverlay={false}
            showLessonNavigation={false}
            circularSettingsControl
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
