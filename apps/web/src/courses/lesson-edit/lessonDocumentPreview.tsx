import { lazy, Suspense } from "react";
import { coursesService } from "../../services/courses/courses.service";

const LessonPdfReading = lazy(() =>
  import("../../learning/player/LessonPdfReading").then((module) => ({
    default: module.LessonPdfReading,
  })),
);

/**
 * Reads the PDF a lesson's Doc holds through its editor's address (it need
 * not be what learners are shown yet), for the studio's preview.
 */
export function loadLessonDocumentPreview(courseId: string, lessonId: string) {
  return async () => {
    const link = await coursesService.getLessonContentLink(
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
}: {
  courseId: string;
  lessonId: string;
  /** The PDF's media id: a new file reads again. */
  fileKey: string;
}) {
  return (
    <Suspense fallback={null}>
      <LessonPdfReading
        courseId={courseId}
        lessonId={lessonId}
        fileKey={fileKey}
        renderText={(text) => <p className="m-0 whitespace-pre-wrap">{text}</p>}
        loadFile={loadLessonDocumentPreview(courseId, lessonId)}
      />
    </Suspense>
  );
}
