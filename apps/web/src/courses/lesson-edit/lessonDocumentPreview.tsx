import { lazy, Suspense } from "react";
import { coursesService } from "../../services/courses/courses.service";
import { mediaService } from "../../services/media";

const LessonPdfReading = lazy(() =>
  import("../../learning/player/LessonPdfReading").then((module) => ({
    default: module.LessonPdfReading,
  })),
);

/**
 * Reads the PDF a lesson's Doc holds through its editor's address (or direct
 * media delivery when an uploaded file has not been saved to the lesson yet).
 */
export function loadLessonDocumentPreview(
  courseId: string,
  lessonId: string,
  pendingMediaId?: string,
) {
  return async () => {
    const link = pendingMediaId
      ? await mediaService.getMediaDelivery(pendingMediaId)
      : await coursesService.getLessonContentLink(
          courseId,
          lessonId,
          "document",
        );
    const response = await fetch(link.url, { cache: "no-store" });
    if (!response.ok) throw new Error("The document could not be read.");
    return response.arrayBuffer();
  };
}

/** The lesson's attached PDF, drawn as learners read it. */
export function LessonDocumentPreview({
  courseId,
  lessonId,
  fileKey,
  isPending = false,
}: {
  courseId: string;
  lessonId: string;
  /** The PDF's media id: a new file reads again. */
  fileKey: string;
  /** True while the uploaded PDF waits for Save. */
  isPending?: boolean;
}) {
  return (
    <Suspense fallback={null}>
      <LessonPdfReading
        courseId={courseId}
        lessonId={lessonId}
        fileKey={fileKey}
        renderText={(text) => <p className="m-0 whitespace-pre-wrap">{text}</p>}
        loadFile={loadLessonDocumentPreview(
          courseId,
          lessonId,
          isPending ? fileKey : undefined,
        )}
      />
    </Suspense>
  );
}
