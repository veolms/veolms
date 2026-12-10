import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import type { LazyExoticComponent } from "react";
import type { VideoSource } from "@veolms/video-player";
import { FileVideoPlayer } from "../../components/video";
import { ImageIcon } from "@phosphor-icons/react/Image";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { XIcon as X } from "@phosphor-icons/react/X";
import type { LessonVideoUploadHandle } from "../lesson-video-upload/LessonVideoUpload";
import {
  PictureRow,
  PictureRowButton,
  PictureRowMenu,
} from "../course-edit/basics/PictureRow";
import type { DelayedRemoval } from "../course-edit/useDelayedRemoval";

export interface CourseThumbnailRowProps {
  /** Locked while the course is not saved yet, or basics are saving. */
  disabled: boolean;
  thumbnail: string | null;
  isThumbnailBusy: boolean;
  /** The upload's percent while the file is sent; null otherwise. */
  uploadPercent: number | null;
  /** Present while an upload runs: stops it, the old thumbnail stays. */
  onCancelUpload?: () => void;
  thumbnailUploadError: string | null;
  triggerThumbnailUpload: () => void;
  /** Uploads and saves an image as the thumbnail (a dropped file). */
  uploadThumbnailFile: (file: File) => Promise<void>;
  /** After a failed upload whose file is still held: sends it again. */
  onRetryUpload?: () => void;
}

/**
 * The thumbnail's row of "Pictures and trailer": required, so it is only
 * ever replaced, never removed (no ⋮ menu). An image dropped on the row
 * becomes the thumbnail.
 */
export function CourseThumbnailRow({
  disabled,
  thumbnail,
  isThumbnailBusy,
  uploadPercent,
  onCancelUpload,
  thumbnailUploadError,
  triggerThumbnailUpload,
  uploadThumbnailFile,
  onRetryUpload,
}: CourseThumbnailRowProps) {
  const locked = disabled || isThumbnailBusy;
  return (
    <PictureRow
      name="Thumbnail"
      required
      detail={
        thumbnail
          ? "On the course card and the course page."
          : "Drop a picture here, or choose a file. 1280 × 720 (16:9), up to 10 MB."
      }
      preview={
        thumbnail ? (
          <img
            src={thumbnail}
            alt="Course Thumbnail"
            className="block h-full w-full object-cover"
          />
        ) : null
      }
      empty={ImageIcon}
      upload={
        isThumbnailBusy
          ? { percent: uploadPercent, onCancel: onCancelUpload }
          : null
      }
      error={thumbnailUploadError}
      onRetry={onRetryUpload}
      onChooseAnother={triggerThumbnailUpload}
      disabled={disabled}
      onDropFile={(file) => void uploadThumbnailFile(file)}
      dropLabel="Drop an image for the thumbnail"
      actions={
        <PictureRowButton
          label={thumbnail ? "Replace" : "Add thumbnail"}
          onClick={triggerThumbnailUpload}
          disabled={locked}
        />
      }
    />
  );
}

export interface CourseTrailerRowProps {
  courseId: string | null;
  /** Locked while the course is not saved yet, or basics are saving. */
  disabled: boolean;
  /** The thumbnail, as the trailer's poster. */
  thumbnail: string | null;
  trailerMediaId: string | null | undefined;
  LessonVideoUpload: LazyExoticComponent<
    typeof import("../lesson-video-upload/LessonVideoUpload").LessonVideoUpload
  >;
  handleTrailerMediaAttached: (mediaAssetId: string) => Promise<boolean>;
  onTrailerProcessed: () => void;
  handleRemoveTrailer: () => Promise<void>;
  /** Removes the trailer behind the Undo message (useDelayedRemoval). */
  removeLater: DelayedRemoval["remove"];
}

/**
 * The trailer's row of "Pictures and trailer": "Add trailer" or "Replace"
 * opens the video uploader in its own pop-up (with its percent and cancel),
 * the ⋮ menu removes the trailer, and "Play trailer" plays it under the
 * row. A video dropped on the row is uploaded as the trailer.
 */
export function CourseTrailerRow({
  courseId,
  disabled,
  thumbnail,
  trailerMediaId,
  LessonVideoUpload,
  handleTrailerMediaAttached,
  onTrailerProcessed,
  handleRemoveTrailer,
  removeLater,
}: CourseTrailerRowProps) {
  const [playing, setPlaying] = useState(false);
  const [removingTrailer, setRemovingTrailer] = useState(false);
  // While its removal waits behind the Undo message the trailer is hidden.
  const [removalWaiting, setRemovalWaiting] = useState(false);
  // The row and its main button, for focus after a removal and after Undo.
  const rowRef = useRef<HTMLDivElement | null>(null);
  const mainButtonRef = useRef<HTMLButtonElement | null>(null);
  const [dropError, setDropError] = useState<string | null>(null);
  const trailerUploadRef = useRef<LessonVideoUploadHandle | null>(null);
  // A trailer picked in this session plays from the file at once, before
  // the saved copy has been processed.
  const [localTrailerUrl, setLocalTrailerUrl] = useState<string | null>(null);

  useEffect(
    () => () => {
      if (localTrailerUrl) URL.revokeObjectURL(localTrailerUrl);
    },
    [localTrailerUrl],
  );

  // The uploader reports its file again whenever this callback changes, and
  // reports none once the upload is attached or given up: so the callback
  // is stable, a repeat is ignored, and a file that was attached keeps
  // playing from disk while the saved copy is processed.
  const previewFileRef = useRef<File | null>(null);
  const keepLocalTrailerRef = useRef(false);
  const previewTrailerFile = useCallback((file: File | null) => {
    if (file === previewFileRef.current) return;
    previewFileRef.current = file;
    if (file) {
      keepLocalTrailerRef.current = false;
      setRemovalWaiting(false);
      setPlaying(false);
      setLocalTrailerUrl(URL.createObjectURL(file));
    } else if (!keepLocalTrailerRef.current) {
      setPlaying(false);
      setLocalTrailerUrl(null);
    }
  }, []);
  const attachTrailer = async (mediaAssetId: string) => {
    const attached = await handleTrailerMediaAttached(mediaAssetId);
    if (attached) keepLocalTrailerRef.current = true;
    return attached;
  };

  const localTrailerUrlRef = useRef(localTrailerUrl);
  localTrailerUrlRef.current = localTrailerUrl;

  const hasTrailer =
    Boolean(trailerMediaId || localTrailerUrl) && !removalWaiting;
  const trailerLocked = disabled || !courseId || removingTrailer;

  // The trailer goes from the row at once; the removal is sent when its
  // Undo message ends (useDelayedRemoval).
  const removeTrailer = () => {
    setPlaying(false);
    setDropError(null);
    setRemovalWaiting(true);
    // The ⋮ menu goes with the trailer: focus goes to "Add trailer".
    requestAnimationFrame(() => mainButtonRef.current?.focus());
    const removedLocalUrl = localTrailerUrl;
    removeLater({
      key: "trailer",
      label: "Trailer",
      send: async () => {
        setRemovingTrailer(true);
        try {
          await handleRemoveTrailer();
          // A trailer picked since then keeps playing from its file.
          if (localTrailerUrlRef.current === removedLocalUrl) {
            keepLocalTrailerRef.current = false;
            setLocalTrailerUrl(null);
          }
        } catch (caught: unknown) {
          setDropError(
            caught instanceof Error
              ? caught.message
              : "The trailer could not be removed. Please try again.",
          );
          throw caught;
        } finally {
          setRemovalWaiting(false);
          setRemovingTrailer(false);
        }
      },
      restore: () => setRemovalWaiting(false),
      focusAfterUndo: () =>
        rowRef.current
          ?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')
          ?.focus(),
    });
  };

  const dropFile = (file: File) => {
    if (trailerLocked) return;
    if (!file.type.toLowerCase().startsWith("video/")) {
      setDropError("Drop a video for the trailer.");
      return;
    }
    setDropError(null);
    trailerUploadRef.current?.open(file);
  };

  return (
    <>
      <div ref={rowRef} className="contents">
        <PictureRow
          name="Trailer"
          detail={
            hasTrailer
              ? "Learners can play it before they join."
              : "Drop a short video here, or choose a file. Learners can play it before they join."
          }
          preview={
            hasTrailer ? (
              <div className="relative h-full w-full">
                {thumbnail ? (
                  <img
                    src={thumbnail}
                    alt=""
                    className="block h-full w-full object-cover"
                  />
                ) : null}
                <button
                  type="button"
                  className="absolute inset-0 m-auto inline-flex size-10 cursor-pointer items-center justify-center rounded-full border-none bg-(--button-primary) text-(--on-button-primary) transition-colors duration-150 hover:bg-(--button-primary-hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) motion-reduce:transition-none"
                  onClick={() => setPlaying(true)}
                  aria-label="Play trailer"
                  title="Play trailer"
                >
                  <Play size={18} weight="fill" aria-hidden="true" />
                </button>
              </div>
            ) : null
          }
          empty={VideoCamera}
          error={dropError}
          onChooseAnother={() => {
            setDropError(null);
            trailerUploadRef.current?.open();
          }}
          disabled={trailerLocked}
          onDropFile={dropFile}
          dropLabel="Drop a video for the trailer"
          actions={
            <>
              <PictureRowButton
                label={hasTrailer ? "Replace" : "Add trailer"}
                buttonRef={mainButtonRef}
                onClick={() => trailerUploadRef.current?.open()}
                disabled={trailerLocked}
              />
              {trailerMediaId && hasTrailer ? (
                <PictureRowMenu
                  name="Trailer"
                  disabled={trailerLocked}
                  items={[
                    {
                      label: "Remove trailer",
                      icon: Trash,
                      onSelect: removeTrailer,
                    },
                  ]}
                />
              ) : null}
            </>
          }
          below={
            playing && hasTrailer ? (
              <div className="relative mt-3 aspect-video overflow-hidden rounded-lg bg-black">
                <TrailerVideo
                  courseId={courseId}
                  localUrl={localTrailerUrl}
                  poster={thumbnail}
                />
                <button
                  type="button"
                  className="absolute top-2 left-2 z-20 inline-flex size-8 cursor-pointer items-center justify-center rounded-full border-none bg-(--surface-strong) text-(--text) transition-colors duration-150 hover:bg-(--hover) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) max-sm:size-11"
                  onClick={() => setPlaying(false)}
                  aria-label="Close trailer"
                  title="Close trailer"
                >
                  <X size={15} weight="bold" aria-hidden="true" />
                </button>
              </div>
            ) : null
          }
        />
      </div>

      {/* The trailer's uploader works in its own pop-up, opened from the
          row or by a dropped video; it has no button of its own here. */}
      <Suspense fallback={null}>
        <LessonVideoUpload
          ref={trailerUploadRef}
          hideTrigger
          disabled={trailerLocked}
          mediaAssetId={trailerMediaId}
          visibility="public"
          videoNoun="trailer"
          onPreviewFile={previewTrailerFile}
          onMediaAttached={attachTrailer}
          onProcessingComplete={onTrailerProcessed}
        />
      </Suspense>
    </>
  );
}

/**
 * The trailer, playing in the picture's place: the file picked in this
 * session when there is one, the saved trailer's stream otherwise.
 */
function TrailerVideo({
  courseId,
  localUrl,
  poster,
}: {
  courseId: string | null;
  localUrl: string | null;
  poster: string | null;
}) {
  // The saved trailer's stream, fetched when it is to play.
  const [source, setSource] = useState<VideoSource | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (localUrl || !courseId) return undefined;
    let cancelled = false;
    void import("./courseTrailerVideoEngine")
      .then(({ loadCourseTrailerSource }) => loadCourseTrailerSource(courseId))
      .then((loaded) => {
        if (!cancelled) setSource(loaded);
      })
      .catch((caught: unknown) => {
        if (cancelled) return;
        const failure = caught as
          { status?: number; response?: { status?: number } } | undefined;
        const status = failure?.status ?? failure?.response?.status;
        setError(
          status === 409
            ? "The trailer is still being prepared. Try again in a moment."
            : "The trailer could not be played.",
        );
      });
    return () => {
      cancelled = true;
    };
  }, [courseId, localUrl]);

  return (
    <div className="absolute inset-0 bg-black">
      {localUrl || source ? (
        <FileVideoPlayer
          src={localUrl ?? source?.src ?? ""}
          source={localUrl ? undefined : (source ?? undefined)}
          poster={poster ?? undefined}
          title="Course trailer"
          autoPlay
        />
      ) : null}
      {error ? (
        <p
          className="absolute inset-x-3 bottom-3 m-0 rounded-md bg-black/70 px-3 py-2 text-center text-[0.78rem] text-white"
          role="alert"
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
