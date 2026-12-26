import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { ImageIcon as ImageGlyph } from "@phosphor-icons/react/Image";
import { useCallback, useEffect, useRef, useState } from "react";
import { coursesService } from "../../services/courses/courses.service";

/** The button a refused viewer is given, as a locked video gives it. */
export type RefusedPrompts = Record<
  401 | 403,
  { actionLabel: string; onAction?: () => void }
> & {
  /** Changes with what the viewer may open: signing in, buying the course. */
  viewerAccess: string;
};

/**
 * The address of the lesson's file: asked for when the lesson opens (it
 * works for a short while, and only for viewers who may open the lesson),
 * and again with `retry` once it has expired. `refused` is the server
 * saying the viewer must sign in or get the course: trying again is no use.
 */
function useLessonMediaLink(
  courseId: string,
  lessonId: string,
  enabled: boolean,
  viewerAccess: string | undefined,
) {
  const [url, setUrl] = useState<string | null>(null);
  const [failure, setFailure] = useState<{
    message: string;
    refused: boolean;
    status?: 401 | 403;
    /** What the viewer could open when they were refused. */
    askedAs?: string;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const viewerAccessRef = useRef(viewerAccess);
  viewerAccessRef.current = viewerAccess;

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    setFailure(null);
    const askedAs = viewerAccessRef.current;
    coursesService
      .getLessonMediaLink(courseId, lessonId)
      .then((link) => {
        if (active) setUrl(link.url);
      })
      .catch((error: unknown) => {
        if (!active) return;
        const status = (error as { status?: number } | null)?.status;
        setUrl(null);
        setFailure(
          status === 401
            ? {
                message: "Sign in to open this lesson.",
                refused: true,
                status,
                askedAs,
              }
            : status === 403
              ? {
                  message: "Get the course to open this lesson.",
                  refused: true,
                  status,
                  askedAs,
                }
              : {
                  message: "This lesson's file could not be loaded.",
                  refused: false,
                },
        );
      });
    return () => {
      active = false;
    };
  }, [courseId, lessonId, attempt, enabled]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  // A refusal is asked again once they may open more than they could then.
  useEffect(() => {
    if (failure?.refused && failure.askedAs !== viewerAccess) retry();
  }, [failure, viewerAccess, retry]);
  return { url, failure, retry };
}
/**
 * An image lesson, filling the player's stage as a video's picture does;
 * the stage's own controls row (previous and next, lessons, full screen)
 * stays along its bottom, over it. (An audio lesson plays in the video
 * player itself: see `audioOnly` there.)
 */
export function LessonMediaStage({
  courseId,
  lessonId,
  lessonTitle,
  picture = false,
  refusedPrompts,
}: {
  /** Only an image is drawn here; an audio lesson plays in the player. */
  kind: "audio" | "image";
  courseId: string;
  lessonId: string;
  lessonTitle?: string;
  courseTitle?: string;
  /** A still for the mini player: nothing is fetched. */
  picture?: boolean;
  refusedPrompts?: RefusedPrompts;
}) {
  return (
    // Another lesson's picture starts afresh: no image of the last one, no
    // failure it had.
    <LessonImageStage
      key={`${courseId}/${lessonId}`}
      courseId={courseId}
      lessonId={lessonId}
      lessonTitle={lessonTitle}
      picture={picture}
      refusedPrompts={refusedPrompts}
    />
  );
}

function LessonImageStage({
  courseId,
  lessonId,
  lessonTitle,
  picture,
  refusedPrompts,
}: {
  courseId: string;
  lessonId: string;
  lessonTitle?: string;
  picture: boolean;
  refusedPrompts?: RefusedPrompts;
}) {
  const link = useLessonMediaLink(
    courseId,
    lessonId,
    !picture,
    refusedPrompts?.viewerAccess,
  );
  const [loaded, setLoaded] = useState(false);
  // A new address is asked once for a picture that would not load (its
  // address expired); one that still fails is said to.
  const [retried, setRetried] = useState(false);
  const [broken, setBroken] = useState(false);
  useEffect(() => setLoaded(false), [link.url]);

  const failure =
    link.failure ??
    (broken
      ? { message: "This image could not be loaded.", refused: false }
      : null);
  const prompt =
    failure?.refused && failure.status
      ? refusedPrompts?.[failure.status]
      : undefined;

  return (
    <div className="absolute inset-0 flex items-center justify-center bg-black">
      {link.url && !broken ? (
        <img
          src={link.url}
          alt={lessonTitle ? `Lesson image: ${lessonTitle}` : "Lesson image"}
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(true)}
          onError={() => {
            if (retried) {
              setBroken(true);
              return;
            }
            setRetried(true);
            link.retry();
          }}
          className={`h-full w-full object-contain transition-opacity duration-300 ${
            loaded ? "opacity-100" : "opacity-0"
          }`}
        />
      ) : null}
      {!loaded || failure ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/70">
          {failure ? (
            <>
              <ImageGlyph size={36} weight="fill" aria-hidden="true" />
              <p className="m-0 text-sm" role="status">
                {failure.message}
              </p>
              {prompt?.onAction ? (
                <button
                  type="button"
                  onClick={prompt.onAction}
                  className="inline-flex min-h-10 cursor-pointer items-center rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black transition-colors hover:bg-white/85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  {prompt.actionLabel}
                </button>
              ) : null}
              {failure.refused ? null : (
                <button
                  type="button"
                  onClick={() => {
                    setBroken(false);
                    setRetried(false);
                    link.retry();
                  }}
                  className="rounded-full bg-white/12 px-4 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-white/20 cursor-pointer"
                >
                  Try again
                </button>
              )}
            </>
          ) : picture ? (
            <ImageGlyph size={36} weight="fill" aria-hidden="true" />
          ) : (
            <CircleNotch
              size={30}
              className="animate-spin"
              aria-label="Loading image"
            />
          )}
        </div>
      ) : null}
    </div>
  );
}
