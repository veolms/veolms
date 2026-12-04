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
import { useSearchParams } from "react-router";
import type { Course, CourseLesson, Permission } from "@veolms/contracts";
import { countWords, walkNoteBlocks } from "@veolms/lesson-notes";
import { LessonPracticePanelLazy } from "../../coding-practice/authoring/LessonPracticePanelLazy";
import "../../components/lesson-editor/lesson-editor.css";
import { StatusWord } from "../../components/lesson-editor/chips";
import { InnerListReopenButton } from "../../components/lesson-editor/InnerListItem";
import { PartFrame } from "../../components/lesson-editor/PartFrame";
import { PartHeader } from "../../components/lesson-editor/PartHeader";
import { SidePanel } from "../../components/lesson-editor/SidePanel";
import {
  LESSON_EDIT_STORAGE,
  useStoredLayoutState,
  type ListState,
  type PanelState,
  type RailState,
} from "../../components/lesson-editor/useStoredLayoutState";
import { useBeforeUnloadWarning } from "../../hooks/useBeforeUnloadWarning";
import { getCoursePlayerPath } from "../../learning/coursePlayerNavigation";
import {
  NotesEditorLazy,
  OpenPracticeProvider,
} from "../../lesson-notes/editor/NotesEditorLazy";
import type { NotesPageChrome } from "../../lesson-notes/editor/NotesPageFrame";
import { useCapabilities } from "../../services/authorization";
import { useCourseCodingExercises } from "../../services/coding-practice";
import { useLessonNoteDraft } from "../../services/lesson-notes";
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
import { formatFileSize } from "../lesson-resources/lessonResourceItem";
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
import { LessonEditTopBar } from "./LessonEditTopBar";
import {
  isLessonEditPart,
  LESSON_EDIT_PARTS,
  type LessonEditPart,
} from "./lessonEditParts";
import { LessonDescriptionPart } from "./parts/LessonDescriptionPart";
import { LessonQuizPart } from "./parts/LessonQuizPart";
import { LessonResourcesPart } from "./parts/LessonResourcesPart";
import { useLessonEditFields } from "./useLessonEditFields";
import { useLessonPartBadges } from "./useLessonPartBadges";

// Forms in the work area: about 960 px at most, on the left.
const FORM_WIDTH = "w-full max-w-[960px]";

const RAIL_STATES: readonly RailState[] = ["open", "icons"];
const PANEL_STATES: readonly PanelState[] = ["open", "closed"];
const LIST_STATES: readonly ListState[] = ["open", "strip", "closed"];

/** The content types' names, as the Content settings' choices read. */
const CONTENT_TYPE_LABELS = {
  video: "Video",
  audio: "Audio",
  image: "Image",
  document: "Doc",
} as const;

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

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** A length as a player shows it: "10:00", "1:02:03". */
function clockOf(seconds: number): string {
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, "0");
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}`
    : `${minutes}:${rest}`;
}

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
  );
  const practiceListId = useId();

  // The saved draft's ideas, quizzes and labs, from what the notes editor
  // loaded (asks the API for nothing).
  const notesDraft = useLessonNoteDraft(course.id, lesson.id, {
    enabled: false,
  });
  const noteCounts = { idea: 0, quiz: 0, lab: 0 };
  for (const block of notesDraft.data?.doc.blocks ?? []) {
    if (block.type === "idea") noteCounts.idea += 1;
  }
  walkNoteBlocks(notesDraft.data?.doc.blocks ?? [], (block) => {
    if (block.type === "quiz" || block.type === "lab")
      noteCounts[block.type] += 1;
  });

  // The lesson's labs, from the list the Practice part loads (one request).
  const exercises = useCourseCodingExercises(course.id, {
    enabled: opensPractice,
  });
  const labs =
    exercises.data?.filter((exercise) =>
      exercise.lectures.some((lecture) => lecture.lessonId === lesson.id),
    ) ?? [];
  const liveLabs = labs.filter(
    (exercise) => exercise.latestPublishedVersion !== null,
  ).length;

  const resourceBytes = (lesson.resources ?? []).reduce<number | null>(
    (total, resource) =>
      resource.mediaAsset
        ? (total ?? 0) + resource.mediaAsset.sizeBytes
        : total,
    null,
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
  // Opened straight on the notes: the cursor goes into the note.
  // Only once: not again when the notes are reloaded.
  const [openedOnNotes, setOpenedOnNotes] = useState(
    () => requested === "notes",
  );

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
        settingsContainer={contentSettingsHost}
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
          pageChrome={notesChrome}
          autoFocus={openedOnNotes}
          onAutoFocused={() => setOpenedOnNotes(false)}
          lessonTitle={saved.title}
          canManagePractice={opensPractice && managesPractice}
        />
      </OpenPracticeProvider>
    ),
    quiz: () => (
      <LessonQuizPart
        courseId={course.id}
        courseSlug={course.slug}
        lessonId={lesson.id}
        lessonNumber={courseWideNumber}
        lessonTitle={saved.title}
        onOpenNotes={() => selectPart("notes")}
      />
    ),
    practice: () => (
      <LessonPracticePanelLazy
        courseId={course.id}
        lessonId={lesson.id}
        lessonTitle={saved.title}
        canManage={managesPractice}
        layout="page"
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
    const active = document.activeElement;
    if (
      !open &&
      active instanceof HTMLElement &&
      document.getElementById(notesPanelId)?.contains(active)
    )
      active.blur();
    setNotesPanel(open ? "open" : "closed");
  };
  // The same for "Content settings" (the visibility select, say).
  const setContentPanelOpen = (open: boolean) => {
    const active = document.activeElement;
    if (
      !open &&
      active instanceof HTMLElement &&
      document.getElementById(contentPanelId)?.contains(active)
    )
      active.blur();
    setContentPanel(open ? "open" : "closed");
  };
  const focusContentPanelToggle = () =>
    document
      .querySelector<HTMLElement>(
        `[aria-controls="${CSS.escape(contentPanelId)}"]`,
      )
      ?.focus();
  const notesHeaderRef = useRef<HTMLDivElement | null>(null);
  const focusNotesPanelToggle = () =>
    notesHeaderRef.current
      ?.querySelector<HTMLElement>(
        `[aria-controls="${CSS.escape(notesPanelId)}"]`,
      )
      ?.focus();

  const headerOf = (part: LessonEditSideListItem) => (
    <PartHeader
      part={part.id}
      title={part.label}
      facts={
        <>
          {part.id === "notes" ? (
            <>
              {noteCounts.idea ? (
                <span>{count(noteCounts.idea, "idea", "ideas")}</span>
              ) : null}
              {noteCounts.quiz ? (
                <span>{count(noteCounts.quiz, "quiz", "quizzes")}</span>
              ) : null}
              {noteCounts.lab ? (
                <span>{count(noteCounts.lab, "lab", "labs")}</span>
              ) : null}
            </>
          ) : part.id === "content" ? (
            <>
              <span>{CONTENT_TYPE_LABELS[contentKind]}</span>
              {contentSeconds ? <span>{clockOf(contentSeconds)}</span> : null}
              {saved.isPublished ? (
                <StatusWord tone="live">Published</StatusWord>
              ) : (
                <StatusWord tone="draft">Draft</StatusWord>
              )}
            </>
          ) : part.id === "description" ? (
            <>
              <span>
                {count(countWords(fields.description), "word", "words")}
              </span>
              {part.unsaved ? null : <span>Saved</span>}
            </>
          ) : part.id === "resources" ? (
            <>
              <span>
                {count(lesson.resources?.length ?? 0, "file", "files")}
              </span>
              {resourceBytes !== null ? (
                <span>{formatFileSize(resourceBytes)}</span>
              ) : null}
            </>
          ) : part.id === "practice" ? (
            labs.length ? (
              <>
                <span>{count(labs.length, "lab", "labs")}</span>
                <span>{liveLabs} live</span>
                <span>{labs.length - liveLabs} draft</span>
              </>
            ) : null
          ) : facts[part.id] ? (
            <span>{facts[part.id]}</span>
          ) : null}
          {part.unsaved ? (
            <StatusWord tone="changes">Unsaved changes</StatusWord>
          ) : null}
        </>
      }
      actions={
        part.id === "practice" && practiceList === "closed" ? (
          <InnerListReopenButton
            listId={practiceListId}
            onOpen={() => setPracticeList("open")}
          >
            Lab list
          </InnerListReopenButton>
        ) : undefined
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
  );
  const practicePart = parts.find((part) => part.id === "practice");
  const notesPart = parts.find((part) => part.id === "notes");
  const notesChrome: NotesPageChrome | undefined = notesPart
    ? {
        header: (
          <div ref={notesHeaderRef} className="contents">
            {headerOf(notesPart)}
          </div>
        ),
        panelId: notesPanelId,
        panelOpen: notesPanel === "open",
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
                {part.id === "notes" ||
                part.id === "quiz" ||
                part.id === "practice" ? (
                  // The notes, the quizzes and the labs draw their own
                  // frame: "This note", the quiz and lab lists and "Quiz
                  // settings" are theirs.
                  partViews[part.id]()
                ) : (
                  <PartFrame
                    header={headerOf(part)}
                    panel={
                      part.id === "content"
                        ? {
                            open: contentPanel === "open",
                            width: 340,
                            node: (
                              <SidePanel
                                id={contentPanelId}
                                title="Content settings"
                                closeLabel="Close settings"
                                onClose={() => {
                                  setContentPanelOpen(false);
                                  focusContentPanelToggle();
                                }}
                                open={contentPanel === "open"}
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
    </>
  );
}
