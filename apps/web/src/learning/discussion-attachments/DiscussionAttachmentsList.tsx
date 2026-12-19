import { DownloadSimpleIcon as DownloadSimple } from "@phosphor-icons/react/DownloadSimple";
import { FileCodeIcon as FileCode } from "@phosphor-icons/react/FileCode";
import { FilePdfIcon as FilePdf } from "@phosphor-icons/react/FilePdf";
import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { PlayIcon as Play } from "@phosphor-icons/react/Play";
import { VideoCameraIcon as VideoCamera } from "@phosphor-icons/react/VideoCamera";
import { useRef, useState } from "react";
import { ThumbnailPlaceholderBackground } from "../../components/ui/ThumbnailPlaceholderBackground";
import { FileVideoPlayer } from "../../components/video";
import { AttachmentViewerDialog } from "./AttachmentViewerDialog";
import {
  type DiscussionAttachmentItem,
  formatFileSize,
  getAttachmentCategory,
  getAttachmentAspectRatioStyle,
  getAttachmentVisualUrl,
} from "./types";

interface DiscussionAttachmentsListProps {
  attachments?: readonly DiscussionAttachmentItem[];
  className?: string;
}

export function DiscussionAttachmentsList({
  attachments,
  className = "",
}: DiscussionAttachmentsListProps) {
  const [viewerAttachment, setViewerAttachment] =
    useState<DiscussionAttachmentItem | null>(null);
  const [activatedVideoIds, setActivatedVideoIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [loadedImageIds, setLoadedImageIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [failedVideoIds, setFailedVideoIds] = useState<Set<string>>(
    () => new Set(),
  );
  const viewerTriggerRef = useRef<HTMLButtonElement | null>(null);

  if (!attachments || attachments.length === 0) return null;

  const handleViewerClose = () => {
    setViewerAttachment(null);
    viewerTriggerRef.current?.focus();
  };

  return (
    <>
      <div
        data-testid="discussion-attachments-list"
        className={`mt-3 flex flex-col gap-2.5 ${className}`}
      >
        <div className="flex flex-col items-start gap-2.5">
          {attachments.map((attachment) => {
            const category = getAttachmentCategory(
              attachment.mimeType,
              attachment.kind,
            );
            const visualUrl = getAttachmentVisualUrl(attachment);
            const attachmentId = attachment.clientId ?? attachment.id;
            const geometryStyle = getAttachmentAspectRatioStyle(attachment);

            if (category === "image") {
              const isImageLoaded = loadedImageIds.has(attachmentId);
              return (
                <div
                  key={attachment.clientId ?? attachment.id}
                  data-testid="discussion-attachment-item"
                  data-attachment-type="image"
                  className="group relative flex max-w-full flex-col overflow-hidden rounded-xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--surface)_80%,transparent)] shadow-xs transition-shadow hover:shadow-md"
                  style={{ width: geometryStyle.width }}
                >
                  <button
                    type="button"
                    disabled={!visualUrl}
                    onClick={(event) => {
                      viewerTriggerRef.current = event.currentTarget;
                      setViewerAttachment(attachment);
                    }}
                    className="relative flex max-h-80 w-full cursor-zoom-in items-center justify-center overflow-hidden bg-black/5 disabled:cursor-default dark:bg-white/5"
                    style={{ aspectRatio: geometryStyle.aspectRatio }}
                    aria-label={`View image ${attachment.fileName}`}
                  >
                    {!isImageLoaded && (
                      <span
                        aria-hidden="true"
                        data-testid="discussion-image-placeholder"
                        className="pointer-events-none absolute inset-0 animate-pulse bg-black/5 dark:bg-white/5"
                      />
                    )}
                    {visualUrl ? (
                      <img
                        src={visualUrl}
                        alt={attachment.fileName}
                        loading="lazy"
                        className={`relative block h-full w-full object-cover transition-opacity duration-150 ${
                          isImageLoaded ? "opacity-100" : "opacity-0"
                        }`}
                        decoding="async"
                        onLoad={() =>
                          setLoadedImageIds((current) => {
                            if (current.has(attachmentId)) return current;
                            return new Set(current).add(attachmentId);
                          })
                        }
                      />
                    ) : null}
                    <AttachmentUploadTreatment attachment={attachment} />
                  </button>
                  <AttachmentMetadata attachment={attachment} />
                </div>
              );
            }

            if (category === "video") {
              const isLocalVideo = Boolean(attachment.localPreviewUrl);
              const isActivated =
                isLocalVideo || activatedVideoIds.has(attachmentId);
              const hasFailed = failedVideoIds.has(attachmentId);

              return (
                <div
                  key={attachment.clientId ?? attachment.id}
                  data-testid="discussion-attachment-item"
                  data-attachment-type="video"
                  className="relative flex w-full max-w-md flex-col overflow-hidden rounded-xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--surface)_80%,transparent)] shadow-xs"
                  style={{
                    width: geometryStyle.width,
                  }}
                >
                  <div
                    className="relative flex max-h-80 w-full items-center justify-center bg-black"
                    style={{ aspectRatio: geometryStyle.aspectRatio }}
                  >
                    {isActivated && visualUrl && !hasFailed ? (
                      <ActivatedVideo
                        src={visualUrl}
                        fileName={attachment.fileName}
                        mimeType={attachment.mimeType}
                        downloadable={
                          !isLocalVideo &&
                          attachment.uploadState !== "uploading"
                        }
                        attemptPlayback={!isLocalVideo}
                        onError={() =>
                          setFailedVideoIds((current) =>
                            new Set(current).add(attachmentId),
                          )
                        }
                      />
                    ) : (
                      <>
                        <ThumbnailPlaceholderBackground />
                        <button
                          type="button"
                          className="relative z-10 flex w-full flex-col items-center justify-center gap-2.5 px-4 text-(--text) focus-visible:outline-2 focus-visible:outline-offset-[-4px] focus-visible:outline-(--accent)"
                          aria-label={`${hasFailed ? "Retry" : "Play"} video ${attachment.fileName}`}
                          onClick={() => {
                            setFailedVideoIds((current) => {
                              const next = new Set(current);
                              next.delete(attachmentId);
                              return next;
                            });
                            setActivatedVideoIds((current) =>
                              new Set(current).add(attachmentId),
                            );
                          }}
                          onKeyDown={(event) => {
                            if (event.key !== "Enter" && event.key !== " ")
                              return;
                            event.preventDefault();
                            setFailedVideoIds((current) => {
                              const next = new Set(current);
                              next.delete(attachmentId);
                              return next;
                            });
                            setActivatedVideoIds((current) =>
                              new Set(current).add(attachmentId),
                            );
                          }}
                        >
                          {hasFailed ? (
                            <>
                              <VideoCamera size={28} weight="duotone" />
                              <span className="text-sm">
                                Unable to load video. Retry
                              </span>
                            </>
                          ) : (
                            <>
                              <span className="grid size-14 place-items-center rounded-full border border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--surface)_65%,transparent)] shadow-sm backdrop-blur-xs">
                                <Play size={28} weight="fill" />
                              </span>
                              <span className="text-sm font-semibold">
                                Play video
                              </span>
                            </>
                          )}
                        </button>
                      </>
                    )}
                    <AttachmentUploadTreatment attachment={attachment} />
                  </div>
                  <AttachmentMetadata attachment={attachment} />
                </div>
              );
            }

            return (
              <GenericAttachmentCard
                key={attachment.clientId ?? attachment.id}
                attachment={attachment}
              />
            );
          })}
        </div>
      </div>

      <AttachmentViewerDialog
        attachment={viewerAttachment}
        onClose={handleViewerClose}
      />
    </>
  );
}

/**
 * A video played in the app's player once it is asked for (a file still on
 * this device starts paused). The browser reads it in ranges as it plays.
 */
function ActivatedVideo({
  src,
  fileName,
  mimeType,
  downloadable,
  attemptPlayback,
  onError,
}: {
  src: string;
  fileName: string;
  mimeType: string;
  downloadable: boolean;
  attemptPlayback: boolean;
  onError: () => void;
}) {
  return (
    <FileVideoPlayer
      src={src}
      mimeType={mimeType}
      title={fileName}
      autoPlay={attemptPlayback}
      downloadUrl={downloadable ? src : null}
      onError={onError}
      fillFrame
    />
  );
}

function AttachmentMetadata({
  attachment,
}: {
  attachment: DiscussionAttachmentItem;
}) {
  const visualUrl = getAttachmentVisualUrl(attachment);
  return (
    <div className="flex items-center justify-between gap-2 p-2.5 text-xs">
      <div className="min-w-0 flex-1">
        <p
          className="truncate font-medium text-(--text)"
          title={attachment.fileName}
        >
          {attachment.fileName}
        </p>
        <p className="mt-0.5 text-(--muted)">
          {formatFileSize(attachment.fileSize)}
        </p>
      </div>
      {visualUrl && attachment.uploadState !== "uploading" && (
        <a
          href={visualUrl}
          download={attachment.fileName}
          aria-label={`Download ${attachment.fileName}`}
          title="Download file"
          className="grid size-7 shrink-0 place-items-center rounded-lg text-(--muted) transition-colors hover:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          <DownloadSimple size={16} weight="bold" />
        </a>
      )}
    </div>
  );
}

function GenericAttachmentCard({
  attachment,
}: {
  attachment: DiscussionAttachmentItem;
}) {
  const category = getAttachmentCategory(attachment.mimeType, attachment.kind);
  const visualUrl = getAttachmentVisualUrl(attachment);
  const isPdf =
    attachment.mimeType === "application/pdf" ||
    attachment.fileName.toLowerCase().endsWith(".pdf");

  return (
    <div
      data-testid="discussion-attachment-item"
      data-attachment-type={category}
      className="relative flex w-fit max-w-full items-center gap-3 overflow-hidden rounded-xl border border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--surface)_80%,transparent)] px-3.5 py-2.5 shadow-xs transition-colors hover:bg-[color-mix(in_srgb,var(--surface)_95%,transparent)]"
    >
      <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-[color-mix(in_srgb,var(--text)_6%,transparent)] text-(--text)">
        {isPdf ? (
          <FilePdf size={22} className="text-red-500" />
        ) : category === "code" ? (
          <FileCode size={22} className="text-emerald-500" />
        ) : (
          <FileText size={22} className="text-sky-500" />
        )}
      </div>
      <div className="min-w-0 max-w-[200px] sm:max-w-xs">
        <p
          className="truncate text-sm font-medium text-(--text)"
          title={attachment.fileName}
        >
          {attachment.fileName}
        </p>
        <p className="mt-0.5 text-xs text-(--muted)">
          {formatFileSize(attachment.fileSize)}
        </p>
      </div>
      {visualUrl && attachment.uploadState !== "uploading" && (
        <a
          href={visualUrl}
          download={attachment.fileName}
          aria-label={`Download ${attachment.fileName}`}
          title={`Download ${attachment.fileName}`}
          className="relative z-10 ml-1 grid size-8 shrink-0 place-items-center rounded-lg text-(--muted) transition-colors hover:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:text-(--text) focus-visible:outline-2 focus-visible:outline-(--accent)"
        >
          <DownloadSimple size={17} weight="bold" />
        </a>
      )}
      <AttachmentUploadTreatment attachment={attachment} />
    </div>
  );
}

function AttachmentUploadTreatment({
  attachment,
}: {
  attachment: DiscussionAttachmentItem;
}) {
  if (attachment.uploadState !== "uploading") return null;
  const progress = attachment.uploadProgress;
  const remainingWidth =
    typeof progress === "number"
      ? `${Math.max(0, 1 - progress) * 100}%`
      : "100%";

  return (
    <>
      <span
        aria-hidden="true"
        data-testid="attachment-upload-treatment"
        className="pointer-events-none absolute inset-y-0 right-0 bg-black/32 transition-[width] duration-200 dark:bg-black/45"
        style={{ width: remainingWidth }}
      />
      <span className="sr-only">Uploading attachment</span>
    </>
  );
}
