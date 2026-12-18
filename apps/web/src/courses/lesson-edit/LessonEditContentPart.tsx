import { createPortal } from "react-dom";
import type { ToastType } from "../../ToastNotification";
import type { CourseLesson, LessonContentKind } from "@veolms/contracts";
import { clearVideoPlaybackBootstrapCache } from "../../learning/videoPlaybackBootstrap";
import { getApiError } from "../../lib/api-error";
import { useSetLessonContent } from "../../services/courses/courses.mutations";
import { coursesService } from "../../services/courses/courses.service";
import { useLessonThumbnail } from "../course-editor/hooks/useLessonThumbnail";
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
  onChange: (patch: Partial<LessonPageFields>) => void;
  isSaving: boolean;
  canEditDetails: boolean;
  canEditContent: boolean;
  canPublish: boolean;
  /** lesson.video.update: files may be uploaded and attached. */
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
 * The Content part on the page: the shared content part, with its files
 * saved as soon as they are uploaded (as on the card). The kind, Published
 * and Free preview sit in the "Content settings" panel and wait for Save
 * lesson.
 */
export function LessonEditContentPart({
  courseId,
  courseSlug,
  courseTitle,
  lesson,
  playbackLessonNumber,
  fields,
  saved,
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
  const setContent = useSetLessonContent();
  const lessonThumbnail = useLessonThumbnail(courseId);
  const thumbnailMediaId = lessonThumbnail.thumbnailIdOf(lesson);
  const customThumbnailUrl = thumbnailMediaId
    ? lessonPictureUrl({ thumbnailMediaId })
    : null;
  const kind = lessonContentKindOf(fields.contentType);
  // The course data is asked again after each change; until then the
  // workspace shows what the server last said.
  const mediaLesson = {
    contentMediaId: saved.contentMediaId,
    contentType: kind,
    durationSeconds: lesson.durationSeconds,
    contents: lesson.contents,
    initialState: saved,
  };

  const attach = async (mediaId: string): Promise<boolean> => {
    try {
      await setContent.mutateAsync({
        courseId,
        lessonId: lesson.id,
        contentType: kind,
        payload: { mediaId },
      });
      // The kind learners see changed its file: its playback starts over.
      if (kind === saved.contentType) clearVideoPlaybackBootstrapCache();
      return true;
    } catch (error) {
      onNotice(
        getApiError(error).message ||
          `The ${kind} could not be attached to this lesson.`,
        "error",
      );
      return false;
    }
  };

  const pdfId = findLessonContent(lesson, "document")?.mediaId;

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
      mediaInfo={getLessonMediaInfo(mediaLesson)}
      filledContentTypes={getFilledContentTypes({
        contents: lesson.contents,
        readingBody: fields.readingBody,
      })}
      savedContentType={saved.contentType}
      isSaving={isSaving}
      canEditDetails={canEditDetails}
      canEditContent={canEditContent}
      canPublish={canPublish}
      onMediaAttached={uploadsMedia ? attach : undefined}
      onUploadMedia={
        uploadsMedia
          ? async (file) => {
              try {
                const mediaId = await uploadLessonContentFile(
                  lessonUploadKind(fields.contentType),
                  file,
                );
                if (await attach(mediaId)) {
                  onNotice("File uploaded and attached.", "success");
                }
              } catch (error) {
                onNotice(
                  error instanceof Error
                    ? error.message
                    : "Media upload failed.",
                  "error",
                );
              }
            }
          : undefined
      }
      onRemoveMedia={
        uploadsMedia
          ? async () => {
              try {
                await setContent.mutateAsync({
                  courseId,
                  lessonId: lesson.id,
                  contentType: kind,
                  // A document's text is edited here; only its file goes.
                  payload: kind === "document" ? { mediaId: null } : null,
                });
                clearVideoPlaybackBootstrapCache();
              } catch (error) {
                onNotice(
                  getApiError(error).message ||
                    "The file could not be removed from this lesson.",
                  "error",
                );
              }
            }
          : undefined
      }
      youtubeImport={
        importsFromYoutube ? getYoutubeImportTarget(courseId, lesson.id) : null
      }
      onUploadThumbnail={
        changesThumbnails
          ? (file) => lessonThumbnail.upload(lesson.id, file)
          : undefined
      }
      onRemoveThumbnail={
        changesThumbnails ? () => lessonThumbnail.remove(lesson.id) : undefined
      }
      customThumbnailUrl={customThumbnailUrl}
      isThumbnailBusy={lessonThumbnail.busyLessonId === lesson.id}
      thumbnailError={lessonThumbnail.errorOf(lesson.id)}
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
          />
        ) : undefined
      }
      renderSettings={(settings) =>
        settingsContainer ? createPortal(settings, settingsContainer) : null
      }
      loadFileLink={(contentType) =>
        coursesService
          .getLessonContentLink(courseId, lesson.id, contentType)
          .then((link) => link.url)
      }
    />
  );
}
