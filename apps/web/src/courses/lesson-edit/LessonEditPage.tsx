import { useCallback, type ReactNode } from "react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { MotionConfig } from "motion/react";
import { LoadError } from "../../components/LoadError";
import { LessonEditorDepthContext } from "../../components/lesson-editor/LessonEditorDepthContext";
import { Link, useParams, useSearchParams } from "react-router";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import type { CourseSection } from "@veolms/contracts";
import { LoadingSpinnerIcon } from "../../components/LoadingSpinner";
import { getApiError } from "../../lib/api-error";
import { useDocumentTitle } from "../../routing/useDocumentTitle";
import { useCourseEditor } from "../../services/courses";
import { useHydrated } from "../viewerCourseState";
import { getCourseEditorPath } from "../courseEditorRouting";
import { EditorDraftsProvider } from "../../editing/drafts";
import { PageSaveProvider } from "../../editing/save";
import { LessonEditWorkspace } from "./LessonEditWorkspace";
import { FullScreenLayer } from "../../components/layers/FullScreenLayer";
import { UploadTrayDock } from "../lesson-video-upload/UploadTray";
import { moveLegacyLessonPageDraft } from "./useLessonEditDraft";
import { moveLegacyCardDrafts } from "../course-editor/lessonEditorDraft";
import { useLockPageScroll } from "../../components/layers/pageScrollLock";

function Message({
  children,
  backHref,
  backLabel,
}: {
  children: ReactNode;
  backHref: string;
  backLabel: string;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="max-w-md text-sm text-(--text-secondary)">{children}</div>
      <Link
        to={backHref}
        className="inline-flex h-10 items-center gap-2 rounded-lg bg-(--surface-strong) px-4 text-sm font-semibold text-(--text-secondary) no-underline hover:bg-(--hover) hover:text-(--text)"
      >
        <ArrowLeft size={16} weight="bold" aria-hidden="true" />
        {backLabel}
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
  const [, setSearchParams] = useSearchParams();
  const goToPart = useCallback(
    (part: string) =>
      setSearchParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          next.set("part", part);
          return next;
        },
        { replace: true, preventScrollReset: true },
      ),
    [setSearchParams],
  );
  const editor = useCourseEditor(courseId || null);
  const hydrated = useHydrated();

  const located = findLesson(editor.data?.sections, lessonId);

  useDocumentTitle(
    located ? `${located.lesson.title} · Edit lesson` : "Edit lesson",
  );

  // The page under this one must not scroll with it.
  // Counted with the pop-ups over it: a lock on the body as well as theirs
  // on the root broke sticky headers.
  useLockPageScroll();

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
  } else if (!editor.data) {
    const error = getApiError(editor.error);
    body = (
      <Message backHref="/courses" backLabel="Back to Courses">
        {error.status === 403 ? (
          "You may not edit this course."
        ) : error.status === 404 ? (
          "This course does not exist any more."
        ) : (
          <LoadError
            subject="this lesson"
            message="What you saved is safe. Check your connection and try again."
            error={error}
            onRetry={() => void editor.refetch()}
          />
        )}
      </Message>
    );
  } else if (!located) {
    body = (
      <Message backHref={curriculumHref} backLabel="Back to Edit course">
        This lesson is not in the course any more.
      </Message>
    );
  } else {
    // A failed refresh keeps the lesson open: the editors and what is
    // typed in them stay.
    body = (
      <>
        {editor.isError ? (
          <div
            role="status"
            className="flex shrink-0 items-center gap-3 border-b border-(--border) bg-(--surface) px-4 py-2 text-sm text-(--text-secondary)"
          >
            <p className="m-0 flex-1">
              The lesson could not be refreshed. Your changes are still here.
            </p>
            <button
              type="button"
              onClick={() => void editor.refetch()}
              className="h-8 cursor-pointer rounded-md bg-(--surface-strong) px-3 text-sm font-semibold text-(--text) transition-colors hover:bg-(--hover) motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
            >
              Try again
            </button>
          </div>
        ) : null}
        <EditorDraftsProvider
          key={lessonId}
          page="lesson"
          courseId={courseId}
          lessonId={lessonId}
          legacy={(userId) =>
            // Both old browser drafts: this page's and the curriculum card's.
            [
              ...moveLegacyLessonPageDraft(userId, courseId, lessonId),
              ...moveLegacyCardDrafts(userId, courseId, lessonId),
            ]
          }
        >
          <PageSaveProvider page="lesson" goToPart={goToPart}>
            <LessonEditWorkspace
              course={editor.data.course}
              lesson={located.lesson}
              courseWideNumber={located.courseWideNumber}
              curriculumHref={curriculumHref}
              onRefetch={() => void editor.refetch()}
            />
          </PageSaveProvider>
        </EditorDraftsProvider>
      </>
    );
  }

  if (!hydrated) return null;
  // Above the shell (z-45/46) and under every dialog (z-50 and up), so the
  // quiz builder's and the notes' dialogs still open over the page.
  // lesson-editor-depth: the page's work, card and field colours.
  return createPortal(
    <MotionConfig reducedMotion="user">
      <LessonEditorDepthContext.Provider value={true}>
        <FullScreenLayer className="lesson-editor-depth le-scale z-48 bg-(--canvas) pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] max-[640px]:pb-[calc(58px_+_var(--app-viewport-safe-area-bottom,0px))]">
          {body}
          {/* The page's one leave question (PageLeaveGuard) covers uploads too. */}
          <UploadTrayDock leaveQuestion={false} />
        </FullScreenLayer>
      </LessonEditorDepthContext.Provider>
    </MotionConfig>,
    document.body,
  );
}

export default LessonEditPage;
