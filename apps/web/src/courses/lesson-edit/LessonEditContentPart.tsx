import { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ToastType } from "../../ToastNotification";
import type { CourseLesson, LessonContentKind } from "@veolms/contracts";
import { useChangeGroup } from "../../editing/save";
import { getApiError } from "../../lib/api-error";
import { coursesService } from "../../services/courses/courses.service";
import { mediaService } from "../../services/media";
import { waitForCourseThumbnailCdnUrl } from "../courseMedia";
import { getThumbnailUploadErrorMessage } from "../course-editor/basicsState";
import { lessonThumbnailFileProblem } from "../course-editor/hooks/useLessonThumbnail";
import { lessonPictureUrl } from "../lessonPicture";
import {
  findLessonContent,
  getFilledContentTypes,
  getLessonMediaInfo,
} from "../course-editor/curriculumItems";
import {
  lessonUploadKind,
  uploadLessonContentFile,
} from "../course-editor/uploadLessonContent";
import { getYoutubeImportTarget } from "../lesson-video-upload/youtube-import-target";
import { LessonDocumentPreview } from "./lessonDocumentPreview";
import { LessonContentPart } from "./parts/LessonContentPart";
import type { LessonPageFields } from "./useLessonEditDraft";

const UPLOAD_WORDS: Record<LessonContentKind | "thumbnail", string> = {
  video: "Video",
  audio: "Audio file",
  image: "Image file",
  document: "Document file",
  thumbnail: "Thumbnail",
};

/**
 * The kind the Content part edits for a lesson's content type: a lesson
 * that was a quiz (or anything else) opens on Video.
 */
export function lessonContentKindOf(contentType: string): LessonContentKind {
  return contentType === "document" ||
    contentType === "audio" ||
    contentType === "image"
    ? contentType
    : "video";
}

export interface LessonEditContentPartProps {
  courseId: string;
  courseSlug: string;
  courseTitle: string;
  lesson: CourseLesson;
  /** The lesson's number in the whole course, for the player. */
  playbackLessonNumber?: number;
  fields: LessonPageFields;
  /** The kind and file learners are shown now. */
  saved: {
    title: string;
    description: string;
    contentType: CourseLesson["contentType"];
    contentMediaId: string | null;
    isPublished: boolean;
    isPreview: boolean;
    readingBody: string;
  };
  thumbnailMediaId: string | null;
  onThumbnailChange: (mediaId: string | null) => void;
  contentMediaByKind: Readonly<Record<LessonContentKind, string | null>>;
  savedContentMediaByKind: Readonly<Record<LessonContentKind, string | null>>;
  onKindMediaChange: (kind: LessonContentKind, mediaId: string | null) => void;
  onChange: (patch: Partial<LessonPageFields>) => void;
  isSaving: boolean;
  canEditDetails: boolean;
  canEditContent: boolean;
  canPublish: boolean;
  /** lesson.video.update: files may be uploaded. */
  uploadsMedia: boolean;
  importsFromYoutube: boolean;
  /** lesson.thumbnail.update: a custom lesson picture may be set or removed. */
  changesThumbnails: boolean;
  /** A video finished processing: the course data is asked again. */
  onProcessingComplete: () => void;
  /** A message for the author; a file the type does not take is a warning. */
  onNotice: (message: string, type?: ToastType) => void;
  /**
   * Where the content type, Visibility and Free preview are drawn: the
   * "Content settings" panel (null until it is on the page).
   */
  settingsContainer: HTMLElement | null;
}

/**
 * The Content part on the page: uploads send the file only, holding thumbnail
 * and per-kind attachment changes (`lesson.thumbnail`, `lesson.content:<kind>`)
 * until the page's Save sends them.
 */
export function LessonEditContentPart({
  courseId,
  courseSlug,
  courseTitle,
  lesson,
  playbackLessonNumber,
  fields,
  saved,
  thumbnailMediaId,
  onThumbnailChange,
  contentMediaByKind,
  savedContentMediaByKind,
  onKindMediaChange,
  onChange,
  isSaving,
  canEditDetails,
  canEditContent,
  canPublish,
  uploadsMedia,
  importsFromYoutube,
  changesThumbnails,
  onProcessingComplete,
  onNotice,
  settingsContainer,
}: LessonEditContentPartProps) {
  const [isThumbnailBusy, setIsThumbnailBusy] = useState(false);
  const [thumbnailError, setThumbnailError] = useState<string | null>(null);
  // Files on their way up, and a video still processing that is not the
  // lesson's yet (a replacement): nothing to save, but not saved either.
  const [uploadingKinds, setUploadingKinds] = useState<
    ReadonlySet<LessonContentKind>
  >(() => new Set());
  const [videoWork, setVideoWork] = useState<"uploading" | "processing" | null>(
    null,
  );
  // Two files of one kind can be on their way at once: the kind is still
  // uploading until the last of them is done.
  const uploadCountsRef = useRef(new Map<LessonContentKind, number>());
  const markUploading = useCallback((kind: LessonContentKind, on: boolean) => {
    const counts = uploadCountsRef.current;
    const count = Math.max(0, (counts.get(kind) ?? 0) + (on ? 1 : -1));
    counts.set(kind, count);
    const busy = count > 0;
    setUploadingKinds((previous) => {
      if (previous.has(kind) === busy) return previous;
      const next = new Set(previous);
      if (busy) next.add(kind);
      else next.delete(kind);
      return next;
    });
  }, []);
  const uploadedMetaRef = useRef(
    new Map<string, { name: string; sizeBytes: number; mimeType?: string }>(),
  );

  const customThumbnailUrl = thumbnailMediaId
    ? lessonPictureUrl({ thumbnailMediaId })
    : null;
  const kind = lessonContentKindOf(fields.contentType);
  const currentKindMediaId = contentMediaByKind[kind];
  const savedKindMediaId = savedContentMediaByKind[kind];
  const kindChanged = currentKindMediaId !== savedKindMediaId;

  const baseMediaInfo = getLessonMediaInfo({
    contentMediaId: saved.contentMediaId,
    contentType: kind,
    durationSeconds: lesson.durationSeconds,
    contents: lesson.contents,
    initialState: saved,
  });

  const mediaInfo = (() => {
    if (!currentKindMediaId) return null;
    if (!kindChanged && baseMediaInfo?.id === currentKindMediaId) {
      return baseMediaInfo;
    }
    const meta = uploadedMetaRef.current.get(currentKindMediaId);
    const savedContent = findLessonContent(lesson, kind);
    const matchesSaved = savedContent?.mediaId === currentKindMediaId;
    return {
      id: currentKindMediaId,
      name:
        meta?.name ??
        (matchesSaved ? savedContent?.media?.originalFilename : undefined),
      sizeBytes:
        meta?.sizeBytes ??
        (matchesSaved ? savedContent?.media?.sizeBytes : undefined),
      mimeType:
        meta?.mimeType ??
        (matchesSaved ? savedContent?.media?.mimeType : undefined),
      durationSeconds: matchesSaved
        ? (savedContent?.media?.durationSeconds ?? lesson.durationSeconds)
        : undefined,
      thumbnailUrl:
        kind === "video"
          ? mediaService.getVideoThumbnailUrl(currentKindMediaId, 1280)
          : undefined,
    };
  })();

  const effectiveContents = (
    ["video", "audio", "image", "document"] as const
  ).flatMap((entryKind) => {
    const existing = findLessonContent(lesson, entryKind);
    const mediaId = contentMediaByKind[entryKind];
    if (!mediaId && !(entryKind === "document" && existing?.body?.trim())) {
      return [];
    }
    if (existing) {
      return [{ ...existing, mediaId }];
    }
    return [
      {
        contentType: entryKind,
        mediaId,
        body: null,
        media: null,
      },
    ];
  });

  const pdfId = contentMediaByKind.document;
  const pdfPending =
    contentMediaByKind.document !== savedContentMediaByKind.document;

  const uploadThumbnail = async (file: File) => {
    if (isThumbnailBusy) return;
    setIsThumbnailBusy(true);
    setThumbnailError(null);
    try {
      const problem = lessonThumbnailFileProblem(file);
      if (problem) throw new Error(problem);
      const presigned = await mediaService.presignMediaUpload({
        filename: file.name,
        contentType: file.type,
        fileSize: file.size,
        type: "image",
        visibility: "public",
      });
      await mediaService.uploadFileToPresignedUrl(presigned.uploadUrl, file);
      await mediaService.confirmUpload(presigned.mediaAssetId);
      await waitForCourseThumbnailCdnUrl(presigned.mediaAssetId);
      onThumbnailChange(presigned.mediaAssetId);
    } catch (caught) {
      setThumbnailError(getThumbnailUploadErrorMessage(caught));
    } finally {
      setIsThumbnailBusy(false);
    }
  };

  const running: { path: string; line: string }[] = [];
  if (videoWork) {
    running.push({
      path: "lesson.upload:video",
      line: `Video still ${videoWork}`,
    });
  }
  for (const uploading of uploadingKinds) {
    running.push({
      path: `lesson.upload:${uploading}`,
      line: `${UPLOAD_WORDS[uploading]} still uploading`,
    });
  }
  if (isThumbnailBusy) {
    running.push({
      path: "lesson.upload:thumbnail",
      line: `${UPLOAD_WORDS.thumbnail} still uploading`,
    });
  }
  // A running upload counts as unsaved: the header doesn't say "Saved",
  // Save names it, and leaving asks (leaving stops it).
  useChangeGroup({
    id: "lesson-uploads",
    label: "Uploads",
    part: "content",
    order: 11,
    unsaved: running.map((upload) => upload.path),
    problem:
      running.length === 0
        ? null
        : running.length === 1
          ? (running[0]?.line ?? null)
          : "Uploads still running",
    save: async () => ({ ok: true }),
  });

  return (
    <LessonContentPart
      layout="page"
      lessonId={lesson.id}
      courseId={courseId}
      draft={{
        title: fields.title,
        // The Content part has no quiz kind: a quiz lesson opens on Video.
        contentType: kind,
        isPublished: fields.isPublished,
        isPreview: fields.isPreview,
      }}
      onDraftChange={onChange}
      readingEditorId={`lesson-reading-${lesson.id}`}
      playbackLessonNumber={playbackLessonNumber}
      courseSlug={courseSlug}
      courseTitle={courseTitle}
      mediaInfo={mediaInfo}
      filledContentTypes={getFilledContentTypes({
        contents: effectiveContents,
        readingBody: fields.readingBody,
      })}
      savedContentType={saved.contentType}
      isSaving={isSaving}
      canEditDetails={canEditDetails}
      canEditContent={canEditContent}
      canPublish={canPublish}
      onMediaReady={
        uploadsMedia
          ? (mediaId) => onKindMediaChange("video", mediaId)
          : undefined
      }
      onVideoWorkChange={setVideoWork}
      pendingVideoMediaId={
        contentMediaByKind.video !== savedContentMediaByKind.video
          ? contentMediaByKind.video
          : null
      }
      onUploadMedia={
        uploadsMedia
          ? async (file) => {
              const targetKind = lessonUploadKind(fields.contentType);
              markUploading(targetKind, true);
              try {
                const mediaId = await uploadLessonContentFile(targetKind, file);
                uploadedMetaRef.current.set(mediaId, {
                  name: file.name,
                  sizeBytes: file.size,
                  mimeType: file.type || undefined,
                });
                onKindMediaChange(targetKind, mediaId);
              } catch (error) {
                onNotice(
                  getApiError(error).message || "Media upload failed.",
                  "error",
                );
              } finally {
                markUploading(targetKind, false);
              }
            }
          : undefined
      }
      onRemoveMedia={
        uploadsMedia ? () => onKindMediaChange(kind, null) : undefined
      }
      youtubeImport={
        importsFromYoutube ? getYoutubeImportTarget(courseId, lesson.id) : null
      }
      onUploadThumbnail={changesThumbnails ? uploadThumbnail : undefined}
      onRemoveThumbnail={
        changesThumbnails ? () => onThumbnailChange(null) : undefined
      }
      customThumbnailUrl={customThumbnailUrl}
      isThumbnailBusy={isThumbnailBusy}
      thumbnailError={thumbnailError}
      onProcessingComplete={onProcessingComplete}
      onNotice={(message) => onNotice(message, "warning")}
      readingBody={fields.readingBody}
      onReadingChange={(readingBody) => onChange({ readingBody })}
      documentPreview={
        pdfId ? (
          <LessonDocumentPreview
            courseId={courseId}
            lessonId={lesson.id}
            fileKey={pdfId}
            isPending={pdfPending}
          />
        ) : undefined
      }
      renderSettings={(settings) =>
        settingsContainer ? createPortal(settings, settingsContainer) : null
      }
      loadFileLink={(requestedKind) => {
        const requestedMediaId = contentMediaByKind[requestedKind];
        const savedId = savedContentMediaByKind[requestedKind];
        if (requestedMediaId && requestedMediaId !== savedId) {
          return mediaService
            .getMediaDelivery(requestedMediaId)
            .then((res) => res.url);
        }
        return coursesService
          .getLessonContentLink(courseId, lesson.id, requestedKind)
          .then((link) => link.url);
      }}
    />
  );
}
