import type { Icon } from "@phosphor-icons/react";
import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { GiftIcon as Gift } from "@phosphor-icons/react/Gift";
import { ShapesIcon as Shapes } from "@phosphor-icons/react/Shapes";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DescribedSelect } from "../../../components/lesson-editor/DescribedSelect";
import { LESSON_EDITOR_HAIRLINE } from "../../../components/lesson-editor/partIdentity";
import { mediaService } from "../../../services/media";
import { SettingsToggle } from "../../../settings/SettingsControls";
import {
  LessonContentTypeSelector,
  type StudioLessonContentType,
} from "../../curriculum/LessonContentTypeSelector";
import {
  LessonMediaWorkspace,
  type AttachedMediaInfo,
} from "../../curriculum/LessonMediaWorkspace";
import { LessonReadingEditor } from "../../curriculum/LessonReadingEditor";
import {
  LessonVideoUpload,
  type LessonVideoUploadHandle,
} from "../../lesson-video-upload/LessonVideoUpload";
import type { YoutubeImportTarget } from "../../lesson-video-upload/youtube-import-target";
import type { LessonDraftState } from "../buildLessonChanges";

const CONTENT_TYPE_NAMES: Record<StudioLessonContentType, string> = {
  video: "video",
  audio: "audio",
  image: "image",
  document: "document",
};

/** The lesson fields the Content part draws and changes. */
export type LessonContentDraft = Required<
  Pick<LessonDraftState, "title" | "isPublished" | "isPreview">
> & {
  /** The editor offers no "quiz" kind: a quiz lives in the Quiz part. */
  contentType: StudioLessonContentType;
};

export interface LessonContentPartProps {
  /** "card": the curriculum's lesson card. "page": the Edit lesson page. */
  layout: "card" | "page";
  draft: LessonContentDraft;
  onDraftChange: (patch: Partial<LessonContentDraft>) => void;
  /** The reading editor's element id. */
  readingEditorId: string;
  /** The lesson's number in the whole course, for the player. */
  playbackLessonNumber?: number;
  courseSlug?: string;
  courseTitle?: string;
  mediaInfo?: AttachedMediaInfo | null;
  isSaving?: boolean;
  playbackSuspended?: boolean;
  /** Free Preview: lesson.details.update. */
  canEditDetails?: boolean;
  /** Content type and media: lesson.content.update. */
  canEditContent?: boolean;
  /** Visibility: lesson.publish. */
  canPublish?: boolean;
  /** The types that already hold content. */
  filledContentTypes?: ReadonlySet<StudioLessonContentType>;
  /** The type learners are shown now (saved); the editor may be on another. */
  savedContentType?: StudioLessonContentType | "quiz";
  onUploadMedia?: (file: File) => void | Promise<void>;
  onMediaAttached?: (
    mediaAssetId: string,
  ) => void | boolean | Promise<void | boolean>;
  /** Called with uploaded video's asset id when parent defers attach until Save. */
  onMediaReady?: (mediaAssetId: string) => void;
  /** See `LessonVideoUpload`'s `onWorkChange`. */
  onVideoWorkChange?: (work: "uploading" | "processing" | null) => void;
  /**
   * The video handed over by `onMediaReady` and not saved yet. While it is
   * the one shown, the file chosen for it plays here: the lesson's player
   * plays only the saved video.
   */
  pendingVideoMediaId?: string | null;
  onProcessingComplete?: () => void | Promise<void>;
  /** Where "Import from YouTube" imports to; null hides the option. */
  youtubeImport?: YoutubeImportTarget | null;
  /** The video uploader holds a picked, uploading or unattached video. */
  onVideoUploadActiveChange?: (active: boolean) => void;
  /** The lesson's id: its video upload keeps running when this closes. */
  lessonId?: string;
  /** The lesson's course, sent with its video upload (forensic watermark). */
  courseId?: string | null;
  onUploadThumbnail?: (file: File) => void | Promise<void>;
  /** Removes the lesson's own picture (the video's frame shows again). */
  onRemoveThumbnail?: () => void | Promise<void>;
  /** The lesson's own picture, which learners see instead of the frame. */
  customThumbnailUrl?: string | null;
  isThumbnailBusy?: boolean;
  thumbnailError?: string | null;
  /** Detaches the file of the type being edited. */
  onRemoveMedia?: () => unknown;
  /** A message for the creator (a file the type does not take, say). */
  onNotice?: (message: string) => void;
  /** The document's text, written in the editor. */
  readingBody?: string;
  /** Without it, no reading editor is offered. */
  onReadingChange?: (value: string) => void;
  /** The attached PDF drawn as learners read it. */
  documentPreview?: ReactNode;
  /** The address of a type's file, for its preview. */
  loadFileLink?: (contentType: StudioLessonContentType) => Promise<string>;
  /**
   * Page layout: where the content type, Visibility and Free preview go
   * (the page's "Content settings" panel) instead of a column beside the
   * media. Returns what to draw in their place (a portal, say).
   */
  renderSettings?: (settings: ReactNode) => ReactNode;
  /**
   * Card layout: the lesson's resources, drawn under Free preview in the
   * settings column.
   */
  resources?: ReactNode;
}

/** The Visibility choices, each with the line that explains it. */
const PAGE_VISIBILITY_OPTIONS = [
  {
    value: "published",
    label: "Published",
    description: "Learners can open this lesson.",
    tone: "live",
  },
  {
    value: "draft",
    label: "Draft",
    description: "Only staff can see it.",
    tone: "draft",
  },
] as const;

/**
 * One group of the Content settings, under a hairline: in the page's
 * panel ("panel") or in the column beside the card's media ("column").
 * Its title has a small icon in a tile colour (`iconClassName`), as the
 * mock-up draws it.
 *
 * Its one column is `minmax(0, 1fr)`, never `auto`: an auto column grows
 * to its widest unbreakable line (a long resource name), and pushed the
 * card's Resources past the column and off the part.
 */
function SettingsSection({
  title,
  icon: TitleIcon,
  iconClassName,
  place = "panel",
  children,
}: {
  title?: string;
  icon?: Icon;
  iconClassName?: string;
  place?: "panel" | "column";
  children: ReactNode;
}) {
  return (
    <section
      className={`grid grid-cols-[minmax(0,1fr)] gap-2.75 border-t ${LESSON_EDITOR_HAIRLINE} ${
        place === "panel" ? "px-4 py-3.5" : "py-3.5 first:border-t-0 first:pt-0"
      }`}
    >
      {title ? (
        <h3 className="m-0 flex items-center gap-2.5 text-[calc(0.8125rem*var(--le-scale,1))] font-bold text-(--text)">
          {TitleIcon ? (
            <TitleIcon
              size={16}
              aria-hidden="true"
              className={`shrink-0 ${iconClassName ?? ""}`}
            />
          ) : null}
          {title}
        </h3>
      ) : null}
      {children}
    </section>
  );
}

/**
 * A lesson's content: the media workspace (player, upload, reading editor,
 * document preview, thumbnail) beside the content type, Visibility and Free
 * preview settings. Shared by the curriculum's lesson card, where the
 * lesson's resources follow the settings, and the Edit lesson page, where
 * the settings go to `renderSettings` (its panel).
 */
export function LessonContentPart({
  layout,
  draft,
  onDraftChange,
  readingEditorId,
  playbackLessonNumber,
  courseSlug,
  courseTitle,
  mediaInfo,
  isSaving = false,
  playbackSuspended = false,
  canEditDetails = true,
  canEditContent = true,
  canPublish = true,
  filledContentTypes,
  savedContentType,
  onUploadMedia,
  onMediaAttached,
  onMediaReady,
  onVideoWorkChange,
  pendingVideoMediaId = null,
  onProcessingComplete,
  youtubeImport = null,
  onVideoUploadActiveChange,
  lessonId,
  courseId,
  onUploadThumbnail,
  onRemoveThumbnail,
  customThumbnailUrl,
  isThumbnailBusy,
  thumbnailError,
  onRemoveMedia,
  onNotice,
  readingBody,
  onReadingChange,
  documentPreview,
  loadFileLink,
  renderSettings,
  resources,
}: LessonContentPartProps) {
  const { title, contentType, isPublished, isPreview } = draft;
  const [previewFile, setPreviewFile] = useState<File | null>(null);
  // Set while the lesson's video is processed: its preview shows the gears.
  const [videoProcessing, setVideoProcessing] = useState<{
    secondsLeft: number | null;
  } | null>(null);
  const previewFileRef = useRef(previewFile);
  previewFileRef.current = previewFile;
  // The file each handed-over video was made from, by its id: Undo can go
  // back to an earlier one after a later one was handed over.
  const [readyVideoFiles, setReadyVideoFiles] = useState<
    ReadonlyMap<string, File>
  >(() => new Map());
  const handOverVideo = useMemo(
    () =>
      onMediaReady
        ? (mediaAssetId: string) => {
            const file = previewFileRef.current;
            if (file)
              setReadyVideoFiles((previous) =>
                new Map(previous).set(mediaAssetId, file),
              );
            onMediaReady(mediaAssetId);
          }
        : undefined,
    [onMediaReady],
  );
  // Videos whose processing finished while this part was open.
  const [processedVideoIds, setProcessedVideoIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const readyVideoFile =
    pendingVideoMediaId && mediaInfo?.id === pendingVideoMediaId
      ? readyVideoFiles.get(pendingVideoMediaId)
      : undefined;
  const keptVideoFile =
    !previewFile && contentType === "video" && readyVideoFile
      ? readyVideoFile
      : null;
  // A text file dropped on the document's upload area, for the reading.
  const [pendingReadingFile, setPendingReadingFile] = useState<File | null>(
    null,
  );
  // Bumped when processing finishes so the workspace requests playback again.
  const [playbackRevision, setPlaybackRevision] = useState(0);
  // Asset whose generated thumbnail is available while it is still processing.
  const [processingThumbnailMediaId, setProcessingThumbnailMediaId] = useState<
    string | null
  >(null);
  const videoUploadRef = useRef<LessonVideoUploadHandle>(null);

  const attachedMediaId = mediaInfo?.id;
  useEffect(() => {
    setProcessingThumbnailMediaId(null);
  }, [attachedMediaId]);

  const workspaceMediaInfo = useMemo<AttachedMediaInfo | null>(() => {
    // The lesson's own picture first, then the frame of a video still
    // processing, then the frame of the one attached.
    const thumbnailUrl =
      customThumbnailUrl ??
      (processingThumbnailMediaId
        ? mediaService.getVideoThumbnailUrl(processingThumbnailMediaId, 1280)
        : null);
    if (!thumbnailUrl) return mediaInfo ?? null;
    return mediaInfo ? { ...mediaInfo, thumbnailUrl } : { thumbnailUrl };
  }, [customThumbnailUrl, mediaInfo, processingThumbnailMediaId]);

  const isPage = layout === "page";
  // The page's settings in its panel: the media alone fills the work.
  const settingsElsewhere = isPage && Boolean(renderSettings);
  const savedTypeNote =
    savedContentType &&
    savedContentType !== "quiz" &&
    savedContentType !== contentType
      ? `Students see the ${CONTENT_TYPE_NAMES[savedContentType]} until you save. Content you upload here is kept either way.`
      : null;

  // Content type, Visibility and Free preview: in the page's panel, or in
  // the column beside the media.
  const settingsGroups = (place: "panel" | "column") => (
    <>
      <SettingsSection
        title="Content type"
        icon={Shapes}
        iconClassName="text-(--part-content)"
        place={place}
      >
        <div data-edit-path={isPage ? "lesson.contentType" : undefined}>
          <LessonContentTypeSelector
            variant="compact"
            value={contentType}
            onChange={(type) => onDraftChange({ contentType: type })}
            disabled={isSaving || !canEditContent}
            filledTypes={filledContentTypes}
          />
        </div>
        <p className="m-0 text-[calc(0.78125rem*var(--le-scale,1))] leading-normal text-(--le-text-4)">
          Add as many types as you like. Learners see the one selected.
        </p>
        {savedTypeNote ? (
          <p
            role="status"
            className="m-0 text-xs font-semibold text-(--text-secondary)"
          >
            {savedTypeNote}
          </p>
        ) : null}
      </SettingsSection>
      <SettingsSection
        title="Visibility"
        icon={Eye}
        iconClassName="text-(--part-practice)"
        place={place}
      >
        <div data-edit-path={isPage ? "lesson.isPublished" : undefined}>
          <DescribedSelect
            ariaLabel="Lesson visibility"
            value={isPublished ? "published" : "draft"}
            onValueChange={(val) =>
              onDraftChange({ isPublished: val === "published" })
            }
            options={PAGE_VISIBILITY_OPTIONS}
            disabled={isSaving || !canPublish}
            onPanel={place === "panel"}
          />
        </div>
        <p className="m-0 text-[calc(0.78125rem*var(--le-scale,1))] leading-normal text-(--le-text-4)">
          Learners see the lesson only while it is published.
        </p>
      </SettingsSection>
      <SettingsSection place={place}>
        <div
          data-edit-path={isPage ? "lesson.isPreview" : undefined}
          className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5"
        >
          <Gift size={16} aria-hidden="true" className="text-(--tile-amber)" />
          <span className="text-[calc(0.8125rem*var(--le-scale,1))] font-bold text-(--text)">
            Free preview
          </span>
          <SettingsToggle
            checked={isPreview}
            onChange={(checked) => onDraftChange({ isPreview: checked })}
            label="Toggle free preview"
            disabled={!canEditDetails}
          />
          <span className="col-start-2 col-end-4 text-[calc(0.78125rem*var(--le-scale,1))] leading-normal text-(--le-text-4)">
            People can watch it before they join the course.
          </span>
        </div>
      </SettingsSection>
    </>
  );

  return (
    <div
      className={
        settingsElsewhere
          ? "grid max-w-240 grid-cols-1 items-start gap-6"
          : isPage
            ? // The page's work area sits beside the parts list: two columns
              // only once the media still gets most of a wide screen.
              "grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]"
            : "grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
      }
    >
      {/* LEFT COLUMN: Media Workspace & Settings (7 of 12 cols on desktop) */}
      <div
        className={
          isPage
            ? "flex min-w-0 flex-col gap-4"
            : "lg:col-span-7 flex flex-col gap-4 min-w-0"
        }
      >
        <LessonMediaWorkspace
          contentType={contentType}
          lessonNumber={playbackLessonNumber}
          lessonTitle={title}
          courseSlug={courseSlug}
          courseTitle={courseTitle}
          mediaInfo={workspaceMediaInfo}
          playbackRevision={playbackRevision}
          videoProcessing={videoProcessing}
          previewFile={previewFile ?? keptVideoFile}
          previewFileReady={Boolean(
            keptVideoFile &&
            pendingVideoMediaId &&
            processedVideoIds.has(pendingVideoMediaId),
          )}
          // Without a way to attach what is uploaded, nothing is offered.
          disabled={
            isSaving ||
            !canEditContent ||
            (contentType === "video"
              ? !onMediaAttached && !onMediaReady
              : !onUploadMedia)
          }
          onUploadFile={(file) => {
            if (contentType === "video") {
              videoUploadRef.current?.open(file);
              return;
            }
            void onUploadMedia?.(file);
          }}
          videoUploadSection={
            onMediaAttached || onMediaReady ? (
              <LessonVideoUpload
                ref={videoUploadRef}
                inline
                hideTrigger
                attachWhileProcessing
                mediaAssetId={mediaInfo?.id}
                disabled={isSaving}
                onPreviewFile={setPreviewFile}
                onProcessingChange={setVideoProcessing}
                onMediaAttached={onMediaAttached}
                onMediaReady={handOverVideo}
                onWorkChange={onVideoWorkChange}
                youtubeImport={youtubeImport}
                onActiveChange={onVideoUploadActiveChange}
                uploadKey={lessonId}
                courseId={courseId}
                uploadTitle={title}
                onThumbnailAvailable={setProcessingThumbnailMediaId}
                onProcessingComplete={(mediaAssetId) => {
                  setProcessedVideoIds((previous) =>
                    new Set(previous).add(mediaAssetId),
                  );
                  setPlaybackRevision((revision) => revision + 1);
                  void onProcessingComplete?.();
                }}
              />
            ) : null
          }
          onUploadThumbnail={onUploadThumbnail}
          onRemoveThumbnail={onRemoveThumbnail}
          hasCustomThumbnail={Boolean(customThumbnailUrl)}
          isThumbnailBusy={isThumbnailBusy}
          thumbnailError={thumbnailError}
          playbackSuspended={playbackSuspended}
          onRemoveMedia={canEditContent ? onRemoveMedia : undefined}
          onInvalidFile={onNotice}
          readingEditor={
            onReadingChange ? (
              <div data-edit-path={isPage ? "lesson.readingBody" : undefined}>
                <LessonReadingEditor
                  id={readingEditorId}
                  value={readingBody ?? ""}
                  onChange={onReadingChange}
                  disabled={isSaving || !canEditContent}
                  onError={onNotice}
                  pendingFile={pendingReadingFile}
                  onPendingFileHandled={() => setPendingReadingFile(null)}
                />
              </div>
            ) : undefined
          }
          onReadingFile={onReadingChange ? setPendingReadingFile : undefined}
          loadFileLink={loadFileLink}
          hasReadingText={Boolean(readingBody?.trim())}
          documentPreview={
            contentType === "document" ? documentPreview : undefined
          }
          videoPreviewUnavailableText={
            contentType === "video" &&
            savedContentType !== undefined &&
            savedContentType !== "video"
              ? "Save the lesson as Video to play this video here."
              : null
          }
        />
      </div>

      {settingsElsewhere ? (
        renderSettings?.(
          <div className="flex flex-col pb-4">{settingsGroups("panel")}</div>,
        )
      ) : (
        <div
          className={
            isPage
              ? "flex min-w-0 flex-col xl:sticky xl:top-0"
              : "lg:col-span-5 flex min-w-0 flex-col"
          }
        >
          {settingsGroups("column")}
          {resources ? (
            <SettingsSection place="column">{resources}</SettingsSection>
          ) : null}
        </div>
      )}
    </div>
  );
}
