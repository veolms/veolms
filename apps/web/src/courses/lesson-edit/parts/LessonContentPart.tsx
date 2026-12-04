import { EyeIcon as Eye } from "@phosphor-icons/react/Eye";
import { LockKeyIcon as LockKey } from "@phosphor-icons/react/LockKey";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ThemedSelect } from "../../../ThemedSelect";
import { ElevatedCard } from "../../../components/ElevatedCard";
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
  /** The editor offers no "quiz" kind: a quiz lives in the Quiz tab. */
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
  onProcessingComplete?: () => void | Promise<void>;
  /** Where "Import from YouTube" imports to; null hides the option. */
  youtubeImport?: YoutubeImportTarget | null;
  onUploadThumbnail?: (file: File) => void | Promise<void>;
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
}

/**
 * A lesson's content: the media workspace (player, upload, reading editor,
 * document preview, thumbnail) beside the content type, Visibility and Free
 * Preview cards. Shared by the curriculum's lesson card and the Edit lesson
 * page.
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
  onProcessingComplete,
  youtubeImport = null,
  onUploadThumbnail,
  onRemoveMedia,
  onNotice,
  readingBody,
  onReadingChange,
  documentPreview,
  loadFileLink,
}: LessonContentPartProps) {
  const { title, contentType, isPublished, isPreview } = draft;
  const [previewFile, setPreviewFile] = useState<File | null>(null);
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
    if (!processingThumbnailMediaId) return mediaInfo ?? null;
    const thumbnailUrl = mediaService.getVideoThumbnailUrl(
      processingThumbnailMediaId,
    );
    return mediaInfo ? { ...mediaInfo, thumbnailUrl } : { thumbnailUrl };
  }, [mediaInfo, processingThumbnailMediaId]);

  const isPage = layout === "page";

  return (
    <div
      className={
        isPage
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
          previewFile={previewFile}
          // Without a way to attach what is uploaded, nothing is offered.
          disabled={
            isSaving ||
            !canEditContent ||
            (contentType === "video" ? !onMediaAttached : !onUploadMedia)
          }
          onUploadFile={(file) => {
            if (contentType === "video") {
              videoUploadRef.current?.open(file);
              return;
            }
            void onUploadMedia?.(file);
          }}
          videoUploadSection={
            onMediaAttached ? (
              <LessonVideoUpload
                ref={videoUploadRef}
                inline
                hideTrigger
                attachWhileProcessing
                mediaAssetId={mediaInfo?.id}
                disabled={isSaving}
                onPreviewFile={setPreviewFile}
                onMediaAttached={onMediaAttached}
                youtubeImport={youtubeImport}
                onThumbnailAvailable={setProcessingThumbnailMediaId}
                onProcessingComplete={() => {
                  setPlaybackRevision((revision) => revision + 1);
                  void onProcessingComplete?.();
                }}
              />
            ) : null
          }
          onUploadThumbnail={onUploadThumbnail}
          playbackSuspended={playbackSuspended}
          onRemoveMedia={canEditContent ? onRemoveMedia : undefined}
          onInvalidFile={onNotice}
          readingEditor={
            onReadingChange ? (
              <LessonReadingEditor
                id={readingEditorId}
                value={readingBody ?? ""}
                onChange={onReadingChange}
                disabled={isSaving || !canEditContent}
                onError={onNotice}
                pendingFile={pendingReadingFile}
                onPendingFileHandled={() => setPendingReadingFile(null)}
              />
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

      {/* RIGHT COLUMN: Content Type, Visibility, Preview, Resources (5 of 12 cols) */}
      <div
        className={
          isPage
            ? "flex min-w-0 flex-col gap-4 xl:sticky xl:top-0"
            : "lg:col-span-5 flex flex-col gap-4 min-w-0"
        }
      >
        {/* Card 1: Content Type */}
        <ElevatedCard as="div" className="flex flex-col p-4 sm:p-4.5">
          <LessonContentTypeSelector
            value={contentType}
            onChange={(type) => onDraftChange({ contentType: type })}
            disabled={isSaving || !canEditContent}
            filledTypes={filledContentTypes}
          />
          {savedContentType &&
          savedContentType !== "quiz" &&
          savedContentType !== contentType ? (
            <p
              role="status"
              className="m-0 mt-3 rounded-[10px] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)] px-3 py-2 text-[0.74rem] text-(--text)"
            >
              Students see the {CONTENT_TYPE_NAMES[savedContentType]} until you
              save. Content you upload here is kept either way.
            </p>
          ) : null}
        </ElevatedCard>

        {/* Card 2: Visibility Setting */}
        <ElevatedCard
          as="div"
          className="flex items-center justify-between p-4 sm:p-4.5"
        >
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-(--text)">
              <Eye size={18} weight="bold" />
            </div>
            <span className="text-[0.85rem] sm:text-[0.88rem] font-bold text-(--text)">
              Visibility
            </span>
          </div>

          <div className="w-36 sm:w-40">
            <ThemedSelect
              value={isPublished ? "published" : "draft"}
              onValueChange={(val) =>
                onDraftChange({ isPublished: val === "published" })
              }
              options={[
                ["published", "Published"],
                ["draft", "Draft (Hidden)"],
              ]}
              disabled={isSaving || !canPublish}
              ariaLabel="Lesson visibility"
              triggerClassName="!h-9 !w-full !rounded-[9px] !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !px-3 !text-[0.80rem] !text-(--text) !bg-[color-mix(in_srgb,var(--canvas)_50%,var(--surface))] font-semibold"
            />
          </div>
        </ElevatedCard>

        {/* Card 3: Free Preview Toggle */}
        <ElevatedCard
          as="div"
          className="flex items-center justify-between p-4 sm:p-4.5"
        >
          <div className="flex items-start gap-3 pr-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[color-mix(in_srgb,var(--text)_8%,transparent)] text-(--text)">
              <LockKey size={18} weight="bold" />
            </div>
            <div>
              <span className="block text-[0.85rem] sm:text-[0.88rem] font-bold text-(--text)">
                Free Preview
              </span>
              <p className="m-0 mt-0.5 text-[0.72rem] sm:text-[0.74rem] text-(--muted) leading-relaxed">
                Allow prospective students to view this lesson before enrolling
                or purchasing.
              </p>
            </div>
          </div>

          <SettingsToggle
            checked={isPreview}
            onChange={(checked) => onDraftChange({ isPreview: checked })}
            label="Toggle free preview"
            disabled={!canEditDetails}
          />
        </ElevatedCard>
      </div>
    </div>
  );
}
