import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useSearchParams } from "react-router";
import type { Course, CourseLesson, Permission } from "@veolms/contracts";
import { LessonPracticePanelLazy } from "../../coding-practice/authoring/LessonPracticePanelLazy";
import "../../components/lesson-editor/lesson-editor.css";
import { StatusWord } from "../../components/lesson-editor/chips";
import { PartFrame } from "../../components/lesson-editor/PartFrame";
import { PartHeader } from "../../components/lesson-editor/PartHeader";
import {
  LESSON_EDIT_STORAGE,
  useStoredLayoutState,
  type RailState,
} from "../../components/lesson-editor/useStoredLayoutState";
import { useBeforeUnloadWarning } from "../../hooks/useBeforeUnloadWarning";
import { getCoursePlayerPath } from "../../learning/coursePlayerNavigation";
import {
  NotesEditorLazy,
  OpenPracticeProvider,
} from "../../lesson-notes/editor/NotesEditorLazy";
import { useCapabilities } from "../../services/authorization";
import {
  useCreateLessonResource,
  useDeleteLessonResource,
} from "../../services/courses";
import {
  confirmLeavingLessonNotes,
  hasUnsavedLessonNotes,
  subscribeToUnsavedLessonNotes,
} from "../../store/unsavedLessonNotes";
import {
  ToastNotification,
  type ToastNotice,
  type ToastType,
} from "../../ToastNotification";
import { toLessonResourceItem } from "../lesson-resources/LessonResourceManager";
import { LessonEditContentPart } from "./LessonEditContentPart";
import { LessonEditNotices } from "./LessonEditNotices";
import {
  LessonEditPartMenu,
  LessonEditSideList,
  type LessonEditSideListItem,
} from "./LessonEditSideList";
import { LessonEditTopBar } from "./LessonEditTopBar";
import {
  isLessonEditPart,
  LESSON_EDIT_PARTS,
  type LessonEditPart,
} from "./lessonEditParts";
import { LessonDescriptionPart } from "./parts/LessonDescriptionPart";
import { LessonResourcesPart } from "./parts/LessonResourcesPart";
import { useLessonEditFields } from "./useLessonEditFields";
import { useLessonPartBadges } from "./useLessonPartBadges";

// The quiz builder is large: fetched when the Quiz part first opens.
const QuizAuthoringPanel = lazy(() =>
  import("../../quizzes/QuizAuthoringPanel").then((module) => ({
    default: module.QuizAuthoringPanel,
  })),
);

const PART_FALLBACK = (
  <div
    className="h-64 rounded-xl bg-[color-mix(in_srgb,var(--text)_4%,transparent)]"
    aria-hidden="true"
  />
);

// Forms in the work area: about 960 px at most, on the left.
const FORM_WIDTH = "w-full max-w-[960px]";

const RAIL_STATES: readonly RailState[] = ["open", "icons"];

export interface LessonEditWorkspaceProps {
  course: Course;
  lesson: CourseLesson;
  courseWideNumber: number;
  curriculumHref: string;
  onRefetch: () => void;
}

/**
 * The Edit lesson page once the lesson is loaded: the top bar, the rail of
 * parts (open, or shrunk to icons and remembered), and the chosen part
 * filling the rest, framed with its header. A part stays mounted once
 * opened, so moving between parts never loses what is being written.
 */
export function LessonEditWorkspace({
  course,
  lesson,
  courseWideNumber,
  curriculumHref,
  onRefetch,
}: LessonEditWorkspaceProps) {
  // The same keys the curriculum checks for each part of a lesson.
  const capabilities = useCapabilities();
  const may = (permission: Permission) =>
    capabilities.canOnCourse(permission, course);
  const editsSections = may("course.curriculum.update");
  const editsLessonDetails = may("lesson.details.update");
  const editsLessonContent = may("lesson.content.update");
  const publishesLessons = may("lesson.publish");
  const uploadsLessonMedia = editsLessonContent && may("lesson.video.update");
  const importsFromYoutube =
    uploadsLessonMedia && may("lesson.video.import_youtube");
  const opensQuizzes = capabilities.can("quiz.read");
  const opensPractice = capabilities.can("coding.read");
  const managesPractice = capabilities.canOnCourse("coding.manage", course);

  const lessonFields = useLessonEditFields(course.id, lesson);
  const { fields, saved, update, dirtyParts } = lessonFields;
  const notesUnsaved = useSyncExternalStore(
    subscribeToUnsavedLessonNotes,
    () => hasUnsavedLessonNotes([lesson.id]),
    () => false,
  );
  const [notice, setNotice] = useState<ToastNotice | null>(null);
  const showNotice = (message: string, type: ToastType = "info") =>
    setNotice({ message, type });

  // Closing or reloading the tab asks first while lesson fields are not
  // saved (the notes editor asks for its own). Not after "Reload" on a
  // refused save: the fields are kept in this browser and offered back.
  const [reloading, setReloading] = useState(false);
  useBeforeUnloadWarning(lessonFields.dirty && !reloading);
  useEffect(() => {
    if (reloading) window.location.reload();
  }, [reloading]);

  const [rail, setRail] = useStoredLayoutState(
    LESSON_EDIT_STORAGE.rail,
    RAIL_STATES,
    "open",
  );

  const { badges, facts } = useLessonPartBadges({
    courseId: course.id,
    lesson,
    contentType: fields.contentType,
    readingBody: fields.readingBody,
    description: fields.description,
    opensQuizzes,
    opensPractice,
  });
  const available = LESSON_EDIT_PARTS.filter(
    (part) =>
      (part.id !== "notes" || editsLessonContent) &&
      (part.id !== "quiz" || opensQuizzes) &&
      (part.id !== "practice" || opensPractice),
  );
  const parts: LessonEditSideListItem[] = available.map((part) => ({
    ...part,
    badge: badges[part.id],
    unsaved:
      (part.id === "content" && dirtyParts.content) ||
      (part.id === "description" && dirtyParts.description) ||
      (part.id === "notes" && notesUnsaved),
  }));

  // The chosen part is in the address (?part=), so a reload or a shared
  // link opens it. By default: the notes when the lesson has some.
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get("part");
  const isAvailable = (part: LessonEditPart) =>
    available.some((item) => item.id === part);
  const active: LessonEditPart =
    isLessonEditPart(requested) && isAvailable(requested)
      ? requested
      : lesson.hasNotes && isAvailable("notes")
        ? "notes"
        : "content";
  const selectPart = useCallback(
    (part: LessonEditPart) =>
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

  const [opened, setOpened] = useState<ReadonlySet<LessonEditPart>>(
    () => new Set([active]),
  );
  if (!opened.has(active)) setOpened(new Set([...opened, active]));

  const createResource = useCreateLessonResource();
  const deleteResource = useDeleteLessonResource();
  const busy = lessonFields.isSaving;

  const partViews: Record<LessonEditPart, () => ReactNode> = {
    content: () => (
      <LessonEditContentPart
        courseId={course.id}
        courseSlug={course.slug}
        courseTitle={course.title}
        lesson={lesson}
        playbackLessonNumber={courseWideNumber}
        fields={fields}
        saved={saved}
        onChange={update}
        isSaving={busy}
        canEditDetails={editsLessonDetails}
        canEditContent={editsLessonContent}
        canPublish={publishesLessons}
        uploadsMedia={uploadsLessonMedia}
        importsFromYoutube={importsFromYoutube}
        onProcessingComplete={onRefetch}
        onNotice={showNotice}
      />
    ),
    description: () => (
      <div className={FORM_WIDTH}>
        <LessonDescriptionPart
          layout="page"
          lessonId={lesson.id}
          disabled={!editsLessonDetails || busy}
          draft={{ description: fields.description }}
          onDraftChange={update}
        />
      </div>
    ),
    resources: () => (
      <LessonResourcesPart
        layout="page"
        courseId={course.id}
        lessonId={lesson.id}
        resources={(lesson.resources ?? []).map((resource) =>
          toLessonResourceItem(resource),
        )}
        disabled={
          !editsSections || createResource.isPending || deleteResource.isPending
        }
        onCreateResource={(payload) =>
          createResource.mutateAsync({
            courseId: course.id,
            lessonId: lesson.id,
            payload,
          })
        }
        // The course data is asked again after each; the list follows it.
        onResourceAdded={() => {}}
        onDeleteResource={async (resourceId) => {
          await deleteResource.mutateAsync({ courseId: course.id, resourceId });
        }}
        onResourceRemoved={() => {}}
      />
    ),
    notes: () => (
      <OpenPracticeProvider
        value={isAvailable("practice") ? () => selectPart("practice") : null}
      >
        <NotesEditorLazy
          courseId={course.id}
          lessonId={lesson.id}
          layout="page"
          lessonTitle={saved.title}
          canManagePractice={opensPractice && managesPractice}
        />
      </OpenPracticeProvider>
    ),
    quiz: () => (
      <div className={FORM_WIDTH}>
        <Suspense fallback={PART_FALLBACK}>
          <QuizAuthoringPanel
            courseId={course.id}
            lessonId={lesson.id}
            lessonTitle={saved.title}
            onQuizDeleted={() => {}}
            lessonPreviewElsewhere="Free preview is set in the Content part, and saved with Save lesson."
          />
        </Suspense>
      </div>
    ),
    practice: () => (
      <LessonPracticePanelLazy
        courseId={course.id}
        lessonId={lesson.id}
        lessonTitle={saved.title}
        canManage={managesPractice}
        layout="page"
      />
    ),
  };

  const sideList = {
    parts,
    active,
    onSelect: selectPart,
  };

  return (
    <>
      <LessonEditTopBar
        curriculumHref={curriculumHref}
        // The notes may be in a part not on screen, where their own "leave
        // without saving?" question would not be seen: asked here instead.
        confirmLeave={() =>
          confirmLeavingLessonNotes([lesson.id]) &&
          (!lessonFields.dirty ||
            window.confirm(
              "The lesson's changes are not saved. They stay in this browser and come back when you open the lesson here again. Leave?",
            ))
        }
        title={fields.title}
        savedTitle={saved.title}
        canEditTitle={editsLessonDetails}
        onTitleChange={(title) => update({ title })}
        titleUnsaved={dirtyParts.title}
        isPublished={saved.isPublished}
        previewHref={getCoursePlayerPath(course.slug, courseWideNumber)}
        dirty={lessonFields.dirty}
        isSaving={busy}
        onSave={() =>
          void lessonFields.save().then((ok) => {
            if (ok) showNotice("Lesson saved.", "success");
          })
        }
        partMenu={<LessonEditPartMenu {...sideList} />}
      />
      <LessonEditNotices
        problem={lessonFields.problem}
        onDismissProblem={lessonFields.dismissProblem}
        onReload={() => setReloading(true)}
        outdatedDraft={lessonFields.outdatedDraft}
        onRestoreDraft={lessonFields.restoreDraft}
        onDiscardDraft={lessonFields.discardDraft}
      />
      <div className="lesson-editor-rail-grid min-h-0 flex-1" data-rail={rail}>
        <LessonEditSideList {...sideList} mode={rail} onModeChange={setRail} />
        <div className="min-h-0 min-w-0">
          {parts
            .filter((part) => opened.has(part.id))
            .map((part) => (
              <section
                key={part.id}
                hidden={part.id !== active}
                aria-label={part.label}
                className="h-full"
              >
                <PartFrame
                  header={
                    <PartHeader
                      part={part.id}
                      title={part.label}
                      facts={
                        <>
                          {facts[part.id] ? (
                            <span>{facts[part.id]}</span>
                          ) : null}
                          {part.unsaved ? (
                            <StatusWord tone="changes">
                              Unsaved changes
                            </StatusWord>
                          ) : null}
                        </>
                      }
                    />
                  }
                >
                  <div className="flex min-h-full flex-col gap-4 px-4 py-5 sm:px-6 lg:px-8">
                    {partViews[part.id]()}
                  </div>
                </PartFrame>
              </section>
            ))}
        </div>
      </div>
      {notice ? (
        <ToastNotification message={notice} onDismiss={() => setNotice(null)} />
      ) : null}
    </>
  );
}
