import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Link, useParams } from "react-router";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import type { CourseSection } from "@veolms/contracts";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { getApiError } from "../../lib/api-error";
import { useDocumentTitle } from "../../routing/useDocumentTitle";
import { useCourseEditor } from "../../services/courses";
import { useHydrated } from "../viewerCourseState";
import { getCourseEditorPath } from "../courseEditorRouting";
import { LessonEditWorkspace } from "./LessonEditWorkspace";

function Message({
  children,
  backHref,
}: {
  children: string;
  backHref: string;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="max-w-md text-sm text-(--text-secondary)">{children}</p>
      <Link
        to={backHref}
        className="inline-flex h-10 items-center gap-2 rounded-lg bg-(--surface-strong) px-4 text-sm font-semibold text-(--text-secondary) no-underline hover:bg-(--hover) hover:text-(--text)"
      >
        <ArrowLeft size={16} weight="bold" aria-hidden="true" />
        Back to the course
      </Link>
    </div>
  );
}

/** The lesson, its section, and its number across the whole course. */
function findLesson(
  sections: readonly CourseSection[] | undefined,
  lessonId: string,
) {
  // The playback API numbers lessons across the whole course.
  let number = 0;
  for (const section of sections ?? []) {
    for (const lesson of section.lessons ?? []) {
      number += 1;
      if (lesson.id === lessonId) {
        return { section, lesson, courseWideNumber: number };
      }
    }
  }
  return null;
}

/**
 * /courses/<id>/edit/lessons/<lessonId>: one lesson on its own full page,
 * opened in a new tab from the curriculum. The course's editor data is the
 * same the curriculum loads; the lesson is found in it.
 */
export function LessonEditPage() {
  const { courseId = "", lessonId = "" } = useParams();
  const editor = useCourseEditor(courseId || null);
  const hydrated = useHydrated();

  const located = findLesson(editor.data?.sections, lessonId);

  useDocumentTitle(
    located ? `${located.lesson.title} · Edit lesson` : "Edit lesson",
  );

  // The page under this one must not scroll with it.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const curriculumHref = getCourseEditorPath({
    mode: "edit",
    courseId,
    step: "curriculum",
    sectionId: located?.section.id,
    lessonId: located ? lessonId : null,
  });

  let body;
  if (editor.isPending) {
    body = (
      <div
        className="flex flex-1 items-center justify-center text-(--muted)"
        role="status"
        aria-label="Opening the lesson"
      >
        <LoadingSpinnerIcon size={26} />
      </div>
    );
  } else if (editor.isError || !editor.data) {
    const error = getApiError(editor.error);
    body = (
      <Message backHref="/courses">
        {error.status === 403
          ? "You may not edit this course."
          : error.status === 404
            ? "This course does not exist any more."
            : error.message || "The lesson could not be opened."}
      </Message>
    );
  } else if (!located) {
    body = (
      <Message backHref={curriculumHref}>
        This lesson is not in the course any more.
      </Message>
    );
  } else {
    body = (
      <LessonEditWorkspace
        key={lessonId}
        course={editor.data.course}
        section={located.section}
        lesson={located.lesson}
        courseWideNumber={located.courseWideNumber}
        curriculumHref={curriculumHref}
        onRefetch={() => void editor.refetch()}
      />
    );
  }

  if (!hydrated) return null;
  // Above the shell (z-45/46) and under every dialog (z-50 and up), so the
  // quiz builder's and the notes' dialogs still open over the page.
  return createPortal(
    <div className="fixed inset-0 z-48 flex flex-col bg-(--canvas) pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] max-[640px]:pb-[calc(58px_+_var(--app-viewport-safe-area-bottom,0px))]">
      {body}
    </div>,
    document.body,
  );
}

export default LessonEditPage;
