import { SidebarSimpleIcon } from "@phosphor-icons/react/SidebarSimple";
import { SlidersIcon } from "@phosphor-icons/react/Sliders";
import type { Icon } from "@phosphor-icons/react";
import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useLocation, useSearchParams } from "react-router";
import type { Course, CourseLesson, Permission } from "@veolms/contracts";
import { LessonPracticePanelLazy } from "../../coding-practice/authoring/LessonPracticePanelLazy";
import { LabSaveGroups } from "../../coding-practice/authoring/labSaveGroups";
import "../../components/lesson-editor/lesson-editor.css";
import { InnerListReopenButton } from "../../components/lesson-editor/InnerListItem";
import { PartFrame } from "../../components/lesson-editor/PartFrame";
import { PartHeader } from "../../components/lesson-editor/PartHeader";
import {
  PART_PURPOSES,
  partTile,
} from "../../components/lesson-editor/partIdentity";
import { SidePanel } from "../../components/lesson-editor/SidePanel";
import { useEditorPhone } from "../../components/lesson-editor/useEditorPhone";
import {
  LESSON_EDIT_STORAGE,
  RAIL_STATES,
  useStoredLayoutState,
  type ListState,
  type PanelState,
  type RailState,
} from "../../components/lesson-editor/useStoredLayoutState";
import { pendingPartsOf, useEditorDrafts } from "../../editing/drafts";
import { usePageHistory } from "../../editing/history";
import {
  PageLeaveGuard,
  PageSaveControls,
  type PendingDelete,
  usePageSave,
} from "../../editing/save";
import { getCoursePlayerPath } from "../../learning/coursePlayerNavigation";
import { getApiError } from "../../lib/api-error";
import {
  NotesEditorLazy,
  OpenPracticeProvider,
} from "../../lesson-notes/editor/NotesEditorLazy";
import type { NotesPageChrome } from "../../lesson-notes/editor/NotesPageFrame";
import { useCapabilities } from "../../services/authorization";
import { useCourseCodingExercises } from "../../services/coding-practice";
import { useLessonNoteDraft } from "../../services/lesson-notes";
import {
  coursesService,
  useCreateLessonResource,
  useDeleteLessonResource,
  useRestoreLessonResource,
} from "../../services/courses";
import {
  hasUnsavedLessonNotes,
  subscribeToUnsavedLessonNotes,
} from "../../store/unsavedLessonNotes";
import { useUploadsSending } from "../../store/lessonVideoUploadKeeper";
import {
  ToastNotification,
  type ToastNotice,
  type ToastType,
} from "../../ToastNotification";
import { toLessonResourceItem } from "../lesson-resources/LessonResourceManager";
import { findLessonContent } from "../course-editor/curriculumItems";
import {
  LessonEditContentPart,
  lessonContentKindOf,
} from "./LessonEditContentPart";
import { LessonEditNotices } from "./LessonEditNotices";
import {
  LessonEditPartMenu,
  LessonEditSideList,
  type LessonEditSideListItem,
} from "./LessonEditSideList";
import { LessonEditTopBar, PublishedWord } from "./LessonEditTopBar";
import { useEditorBack } from "../editorReturn";
import { LessonPartFacts } from "./lessonPartFacts";
import {
  isLessonEditPart,
  LESSON_EDIT_PARTS,
  type LessonEditPart,
} from "./lessonEditParts";
import { LessonDescriptionPart } from "./parts/LessonDescriptionPart";
import { LessonQuizPart } from "./parts/LessonQuizPart";
import { useSavedNoteLinks } from "./useSavedNoteLinks";
import { LessonResourcesPart } from "./parts/LessonResourcesPart";
import { useLessonEditFields } from "./useLessonEditFields";
import { useLessonPartBadges } from "./useLessonPartBadges";

const PANEL_STATES: readonly PanelState[] = ["open", "closed"];

/** Which part holds kept work, from its path. */
const KEPT_PART_PREFIXES: Readonly<Record<string, LessonEditPart>> = {
  "lesson.description": "description",
  "lesson.readingBody": "content",
  "lesson.thumbnail": "content",
  "lesson.content:": "content",
  "notes.": "notes",
  "quiz:": "quiz",
  "lab:": "practice",
};
const LIST_STATES: readonly ListState[] = ["open", "strip", "closed"];

/** Narrower work than this, a part's panel starts closed. */
const PANEL_ROOM_PX = 960;

/**
 * The work area's width as the page opens: the window less the rail (232px,
 * 64px on icons, none below 1024px where it is a menu).
 */
function workWidthOnLoad(rail: RailState): number {
  if (typeof window === "undefined") return Infinity;
  const width = window.innerWidth;
  if (width < 1024) return width;
  return width - (rail === "icons" ? 64 : 232);
}

/** The panel icon, turned to face the right (where the panels are). */
const SidebarRightIcon: Icon = forwardRef((props, ref) => (
  <SidebarSimpleIcon ref={ref} mirrored {...props} />
));
SidebarRightIcon.displayName = "SidebarRightIcon";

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
  const uploadsSending = useUploadsSending();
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
  const changesLessonThumbnails = may("lesson.thumbnail.update");
  const opensQuizzes = capabilities.can("quiz.read");
  const opensPractice = capabilities.can("coding.read");
  const managesPractice = capabilities.canOnCourse("coding.manage", course);

  // On a phone each part's settings open in a sheet from the bottom, from a
  // button beside the parts menu (the part header is hidden there).
  const phone = useEditorPhone();
  const [quizSheetOpen, setQuizSheetOpen] = useState(false);

  const lessonFields = useLessonEditFields(course.id, lesson);
  const { fields, saved, update, dirtyParts } = lessonFields;
  // The kind chosen on screen, as the Content part edits it.
  const contentKind = lessonContentKindOf(fields.contentType);
  // Its length: the file of that kind's own, or the lesson's (which is the
  // saved kind's file) while that kind is the saved one. None for an image
  // or a document.
  const contentSeconds =
    contentKind === "video" || contentKind === "audio"
      ? findLessonContent(lesson, contentKind)?.media?.durationSeconds ||
        (contentKind === saved.contentType ? lesson.durationSeconds : 0) ||
        0
      : 0;
  const notesUnsaved = useSyncExternalStore(
    subscribeToUnsavedLessonNotes,
    () => hasUnsavedLessonNotes([lesson.id]),
    () => false,
  );
  const [notice, setNotice] = useState<ToastNotice | null>(null);
  const showNotice = (message: string, type: ToastType = "info") =>
    setNotice({ message, type });

  const [rail, setRail] = useStoredLayoutState(
    LESSON_EDIT_STORAGE.rail,
    RAIL_STATES,
    "open",
  );
  // "This note" and "Content settings": remembered, but closed when the
  // page opens with too little room for them (until they are toggled).
  const [panelNarrow] = useState(() => workWidthOnLoad(rail) < PANEL_ROOM_PX);
  const [notesPanel, setNotesPanel] = useStoredLayoutState(
    LESSON_EDIT_STORAGE.panel("notes"),
    PANEL_STATES,
    "open",
    panelNarrow ? { forceOnLoad: "closed" } : undefined,
  );
  const notesPanelId = useId();
  const [contentPanel, setContentPanel] = useStoredLayoutState(
    LESSON_EDIT_STORAGE.panel("content"),
    PANEL_STATES,
    "open",
    panelNarrow ? { forceOnLoad: "closed" } : undefined,
  );
  const contentPanelId = useId();
  // Where the Content part draws its settings: inside the panel.
  const [contentSettingsHost, setContentSettingsHost] =
    useState<HTMLElement | null>(null);
  // Practice's lab list: open, a strip, or closed; the header's "Lab list"
  // opens it again.
  const [practiceList, setPracticeList] = useStoredLayoutState(
    LESSON_EDIT_STORAGE.list("practice"),
    LIST_STATES,
    "open",
    // On a phone the list leaves no room for the lab beside it.
    phone ? { forceOnLoad: "closed" } : undefined,
  );
  const practiceListId = useId();

  // The saved draft's ideas, quizzes and labs, from what the notes editor
  // loaded (asks the API for nothing).
  const notesDraft = useLessonNoteDraft(course.id, lesson.id, {
    enabled: false,
  });
  // Its quizzes and labs: each once, minus those deleted since, from the
  // same answer the Quiz part and the rail count with.
  const noteLinks = useSavedNoteLinks(course.id, lesson.id, false);
  const noteCounts = {
    idea: (notesDraft.data?.doc.blocks ?? []).filter(
      (block) => block.type === "idea",
    ).length,
    quiz: noteLinks.liveQuizIds.length,
    lab: noteLinks.liveAssignmentIds.length,
  };

  // The lesson's labs, from the list the Practice part loads (one request).
  const exercises = useCourseCodingExercises(course.id, {
    enabled: opensPractice,
  });
  // A lab waiting to be deleted no longer counts.
  const { queuedDeletes } = usePageSave();
  const labs =
    exercises.data?.filter(
      (exercise) =>
        exercise.lectures.some((lecture) => lecture.lessonId === lesson.id) &&
        !queuedDeletes.has(`lab:${exercise.id}`),
    ) ?? [];
  const liveLabs = labs.filter(
    (exercise) => exercise.latestPublishedVersion !== null,
  ).length;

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
  // Parts whose work kept from before is not on screen yet: opened (out
  // of sight) so it is put back, and marked unsaved.
  const drafts = useEditorDrafts();
  const keptParts = drafts
    ? pendingPartsOf(drafts.pending, KEPT_PART_PREFIXES)
    : new Set<LessonEditPart>();
  const parts: LessonEditSideListItem[] = available.map((part) => ({
    ...part,
    badge: badges[part.id],
    unsaved:
      (part.id === "content" && dirtyParts.content) ||
      (part.id === "description" && dirtyParts.description) ||
      (part.id === "notes" && notesUnsaved) ||
      keptParts.has(part.id),
  }));

  // The chosen part is in the address (?part=), so a reload or a shared
  // link opens it. By default: the notes when the lesson has some.
  const [searchParams, setSearchParams] = useSearchParams();
  // The entry's state holds the page Back returns to (editorReturn.ts):
  // changing part replaces the entry, so the state goes along.
  const locationState = useLocation().state as unknown;
  // Back: the page this editor was opened from, else Edit course.
  const back = useEditorBack({
    href: curriculumHref,
    label: "Edit course",
    name: "Back to Edit course",
  });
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
        { replace: true, preventScrollReset: true, state: locationState },
      ),
    [setSearchParams, locationState],
  );

  const [opened, setOpened] = useState<ReadonlySet<LessonEditPart>>(
    () => new Set([active]),
  );
  const toOpen = [active, ...keptParts].filter(
    (part) => !opened.has(part) && isAvailable(part),
  );
  if (toOpen.length) setOpened(new Set([...opened, ...toOpen]));
  // Opened straight on the notes: the cursor goes into the note.
  // Only once: not again when the notes are reloaded.
  const [openedOnNotes, setOpenedOnNotes] = useState(
    () => requested === "notes",
  );

  const createResource = useCreateLessonResource();
  const deleteResource = useDeleteLessonResource();
  const restoreResource = useRestoreLessonResource();
  const { askDelete, queueDelete, cancelDelete } = usePageSave();
  const { pushAdd, pushPendingDelete } = usePageHistory();
  const [queuedDeletedResourceIds, setQueuedDeletedResourceIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  const queuedDeletedResourcesRef = useRef<Set<string>>(new Set());
  const busy = lessonFields.isSaving;
  // A deleted resource the course data no longer has needs no hiding.
  const resourceIds = (lesson.resources ?? []).map((r) => r.id).join("|");
  useEffect(() => {
    const present = new Set(resourceIds.split("|"));
    const hidden = queuedDeletedResourcesRef.current;
    const gone = [...hidden].filter((id) => !present.has(id));
    if (gone.length === 0) return;
    for (const id of gone) hidden.delete(id);
    setQueuedDeletedResourceIds(new Set(hidden));
  }, [resourceIds]);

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
        thumbnailMediaId={lessonFields.thumbnailMediaId}
        onThumbnailChange={lessonFields.setThumbnailMediaId}
        contentMediaByKind={lessonFields.contentMediaByKind}
        savedContentMediaByKind={lessonFields.savedContentMediaByKind}
        onKindMediaChange={lessonFields.setKindMediaId}
        onChange={update}
        isSaving={busy}
        canEditDetails={editsLessonDetails}
        canEditContent={editsLessonContent}
        canPublish={publishesLessons}
        uploadsMedia={uploadsLessonMedia}
        importsFromYoutube={importsFromYoutube}
        changesThumbnails={changesLessonThumbnails}
        onProcessingComplete={onRefetch}
        onNotice={showNotice}
        settingsContainer={contentSettingsHost}
      />
    ),
    description: () => (
      // The box fills the part: full width, down to the bottom.
      <div className="flex w-full flex-1 flex-col">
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
        resources={(lesson.resources ?? [])
          .filter((resource) => !queuedDeletedResourceIds.has(resource.id))
          .map((resource) => toLessonResourceItem(resource))}
        disabled={!editsSections || createResource.isPending}
        onCreateResource={async (payload) => {
          const created = await createResource.mutateAsync({
            courseId: course.id,
            lessonId: lesson.id,
            payload,
          });
          const label = `Resource '${created.title || "Untitled resource"}'`;
          pushAdd({
            label,
            part: "resources",
            action: {
              kind: "lessonResource.delete",
              ids: { courseId: course.id, resourceId: created.id },
            },
            remove: async () => {
              try {
                await deleteResource.mutateAsync({
                  courseId: course.id,
                  resourceId: created.id,
                });
                return { ok: true };
              } catch (error) {
                return { ok: false, reason: getApiError(error).message };
              }
            },
            restore: async () => {
              try {
                await restoreResource.mutateAsync({
                  courseId: course.id,
                  resourceId: created.id,
                });
                return { ok: true };
              } catch (error) {
                return { ok: false, reason: getApiError(error).message };
              }
            },
          });
          return created;
        }}
        // The course data is asked again after each; the list follows it.
        onResourceAdded={() => {}}
        onDeleteResource={async (resourceId) => {
          const target = (lesson.resources ?? []).find(
            (r) => r.id === resourceId,
          );
          const title = target?.title || "Untitled resource";
          const yes = await askDelete({ kind: "resource", name: title });
          if (!yes) return;
          const deleteKey = `resource:${resourceId}`;
          const deleteLabel = `Resource '${title}'`;
          const stageHide = () => {
            queuedDeletedResourcesRef.current.add(resourceId);
            setQueuedDeletedResourceIds(
              new Set(queuedDeletedResourcesRef.current),
            );
            const pending: PendingDelete = {
              key: deleteKey,
              label: deleteLabel,
              part: "resources",
              send: async () => {
                try {
                  // It stays hidden until the course data no longer has
                  // it, so it does not show again for a moment.
                  await deleteResource.mutateAsync({
                    courseId: course.id,
                    resourceId,
                  });
                  return { ok: true };
                } catch (error) {
                  return { ok: false, reason: getApiError(error).message };
                }
              },
              bringBack: () => {
                queuedDeletedResourcesRef.current.delete(resourceId);
                setQueuedDeletedResourceIds(
                  new Set(queuedDeletedResourcesRef.current),
                );
              },
              restoreSaved: async () => {
                try {
                  await restoreResource.mutateAsync({
                    courseId: course.id,
                    resourceId,
                  });
                  queuedDeletedResourcesRef.current.delete(resourceId);
                  setQueuedDeletedResourceIds(
                    new Set(queuedDeletedResourcesRef.current),
                  );
                  return { ok: true };
                } catch (error) {
                  return { ok: false, reason: getApiError(error).message };
                }
              },
              serverAction: () => ({
                kind: "lessonResource.delete",
                ids: { courseId: course.id, resourceId },
              }),
            };
            queueDelete(pending);
          };
          stageHide();
          pushPendingDelete({
            deleteKey,
            label: deleteLabel,
            part: "resources",
            cancel: () => cancelDelete(deleteKey),
            requeue: () => stageHide(),
          });
        }}
        onResourceRemoved={() => {}}
      />
    ),
    // The notes part is on the list only with its header (notesChrome).
    notes: () =>
      notesChrome ? (
        <OpenPracticeProvider
          value={isAvailable("practice") ? () => selectPart("practice") : null}
        >
          <NotesEditorLazy
            courseId={course.id}
            lessonId={lesson.id}
            pageChrome={notesChrome}
            autoFocus={openedOnNotes}
            onAutoFocused={() => setOpenedOnNotes(false)}
            shown={active === "notes"}
            lessonTitle={saved.title}
            canManagePractice={opensPractice && managesPractice}
          />
        </OpenPracticeProvider>
      ) : null,
    quiz: () => (
      <LessonQuizPart
        courseId={course.id}
        courseSlug={course.slug}
        lessonId={lesson.id}
        lessonNumber={courseWideNumber}
        lessonTitle={saved.title}
        shown={active === "quiz"}
        phoneSheet={{
          open: quizSheetOpen && active === "quiz",
          onOpenChange: setQuizSheetOpen,
        }}
      />
    ),
    practice: () => (
      <LessonPracticePanelLazy
        courseId={course.id}
        lessonId={lesson.id}
        lessonTitle={saved.title}
        canManage={managesPractice}
        header={practicePart ? headerOf(practicePart) : null}
        listId={practiceListId}
        listState={practiceList}
        onListStateChange={setPracticeList}
      />
    ),
  };

  // Closing "This note" first lets a focused settings field apply what was
  // typed (it does so as it loses focus), before the panel goes inert.
  const setNotesPanelOpen = (open: boolean) => {
    const focused = document.activeElement;
    if (
      !open &&
      focused instanceof HTMLElement &&
      document.getElementById(notesPanelId)?.contains(focused)
    )
      focused.blur();
    setNotesPanel(open ? "open" : "closed");
  };
  // The same for "Content settings" (the visibility select, say).
  const setContentPanelOpen = (open: boolean) => {
    const focused = document.activeElement;
    if (
      !open &&
      focused instanceof HTMLElement &&
      document.getElementById(contentPanelId)?.contains(focused)
    )
      focused.blur();
    setContentPanel(open ? "open" : "closed");
  };
  // On a phone the part header is hidden: the visible button for the panel
  // is the settings button in the top bar.
  const focusToggle = (panel: string) =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        `[aria-controls="${CSS.escape(panel)}"]`,
      ),
    )
      .find((el) => el.getClientRects().length > 0)
      ?.focus();
  const contentHeaderRef = useRef<HTMLDivElement | null>(null);
  const focusContentPanelToggle = () => focusToggle(contentPanelId);
  const notesHeaderRef = useRef<HTMLDivElement | null>(null);
  const focusNotesPanelToggle = () => focusToggle(notesPanelId);

  // On a phone the header is hidden (the parts menu row names the part and
  // holds its settings button); the labs keep theirs, with the lab list.
  const headerOf = (part: LessonEditSideListItem, ownActions?: ReactNode) => (
    <div
      className={part.id === "practice" ? "contents" : "contents max-sm:hidden"}
    >
      <PartHeader
        tile={partTile(part.id)}
        title={part.label}
        purpose={PART_PURPOSES[part.id]}
        facts={
          <LessonPartFacts
            part={part.id}
            unsaved={Boolean(part.unsaved)}
            noteCounts={noteCounts}
            contentKind={contentKind}
            contentSeconds={contentSeconds}
            isPublished={saved.isPublished}
            description={fields.description}
            resources={lesson.resources}
            labs={{ total: labs.length, live: liveLabs }}
            fact={facts[part.id]}
          />
        }
        actions={
          ownActions ??
          (part.id === "practice" && practiceList === "closed" ? (
            <InnerListReopenButton
              listId={practiceListId}
              onOpen={() => setPracticeList("open")}
            >
              Lab list
            </InnerListReopenButton>
          ) : undefined)
        }
        {...(part.id === "notes"
          ? {
              panelToggle: {
                panelId: notesPanelId,
                open: notesPanel === "open",
                onToggle: () => setNotesPanelOpen(notesPanel !== "open"),
                label: "Note panel",
                icon: SidebarRightIcon,
              },
            }
          : part.id === "content"
            ? {
                panelToggle: {
                  panelId: contentPanelId,
                  open: contentPanel === "open",
                  onToggle: () => setContentPanelOpen(contentPanel !== "open"),
                  label: "Content settings",
                  icon: SlidersIcon,
                },
              }
            : {})}
      />
    </div>
  );
  const practicePart = parts.find((part) => part.id === "practice");
  const notesPart = parts.find((part) => part.id === "notes");
  const notesChrome: NotesPageChrome | undefined = notesPart
    ? {
        header: (noteActions) => (
          <div ref={notesHeaderRef} className="contents">
            {headerOf(notesPart, noteActions)}
          </div>
        ),
        panelId: notesPanelId,
        panelOpen: notesPanel === "open" && (!phone || active === "notes"),
        onPanelOpenChange: setNotesPanelOpen,
        focusPanelToggle: focusNotesPanelToggle,
      }
    : undefined;

  const sideList = {
    parts,
    active,
    onSelect: selectPart,
  };

  return (
    // Every lab with changes stays in Save, open or not.
    <LabSaveGroups>
      <LessonEditTopBar
        back={back}
        title={fields.title}
        savedTitle={saved.title}
        canEditTitle={editsLessonDetails}
        onTitleChange={(title) => update({ title })}
        onEmptyTitle={() => showNotice("A name can't be empty.", "error")}
        titleUnsaved={dirtyParts.title}
        isPublished={saved.isPublished}
        previewHref={getCoursePlayerPath(course.slug, courseWideNumber)}
        partMenu={
          <LessonEditPartMenu
            {...sideList}
            trailing={
              <span className="sm:hidden">
                <PublishedWord isPublished={saved.isPublished} />
              </span>
            }
          />
        }
        partSettings={
          active === "content"
            ? {
                label: "Content settings",
                open: contentPanel === "open",
                panelId: contentPanelId,
                onToggle: () => setContentPanelOpen(contentPanel !== "open"),
              }
            : active === "notes"
              ? {
                  label: "Note settings",
                  open: notesPanel === "open",
                  panelId: notesPanelId,
                  onToggle: () => setNotesPanelOpen(notesPanel !== "open"),
                }
              : active === "quiz"
                ? {
                    label: "Quiz settings",
                    open: quizSheetOpen,
                    onToggle: () => setQuizSheetOpen((open) => !open),
                  }
                : null
        }
      />
      <LessonEditNotices
        problem={lessonFields.problem}
        onDismissProblem={lessonFields.dismissProblem}
      />
      <PageLeaveGuard samePage={(a, b) => a === b} uploading={uploadsSending} />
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
                {part.id === "notes" ||
                part.id === "quiz" ||
                part.id === "practice" ? (
                  // The notes, the quizzes and the labs draw their own
                  // frame: "This note", the quiz and lab lists and "Quiz
                  // settings" are theirs.
                  partViews[part.id]()
                ) : (
                  <PartFrame
                    header={
                      part.id === "content" ? (
                        <div ref={contentHeaderRef} className="contents">
                          {headerOf(part)}
                        </div>
                      ) : (
                        headerOf(part)
                      )
                    }
                    panel={
                      part.id === "content"
                        ? {
                            open: contentPanel === "open" && !phone,
                            width: 340,
                            node: (
                              <SidePanel
                                id={contentPanelId}
                                title="Content settings"
                                tile={{ colour: "sky", icon: SlidersIcon }}
                                closeLabel="Close settings"
                                onClose={() => {
                                  setContentPanelOpen(false);
                                  focusContentPanelToggle();
                                }}
                                open={
                                  contentPanel === "open" &&
                                  (!phone || active === "content")
                                }
                                sheetOnPhone
                              >
                                <div ref={setContentSettingsHost} />
                              </SidePanel>
                            ),
                          }
                        : undefined
                    }
                  >
                    <div className="flex min-h-full flex-col gap-4 px-4 py-5 sm:px-6 lg:px-8">
                      {partViews[part.id]()}
                    </div>
                  </PartFrame>
                )}
              </section>
            ))}
        </div>
      </div>
      {notice ? (
        <ToastNotification message={notice} onDismiss={() => setNotice(null)} />
      ) : null}
    </LabSaveGroups>
  );
}
