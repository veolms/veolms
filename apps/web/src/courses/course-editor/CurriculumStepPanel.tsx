import {
  Fragment,
  Suspense,
  lazy,
  useState,
  type LazyExoticComponent,
  type Dispatch,
  type SetStateAction,
  type RefObject,
} from "react";
import type { LessonResourceItem } from "../lesson-resources/LessonResourceManager";
import { LessonDescriptionPart } from "../lesson-edit/parts/LessonDescriptionPart";
import { LessonResourcesPart } from "../lesson-edit/parts/LessonResourcesPart";
import { EditLessonLink } from "../lesson-edit/EditLessonLink";
import { lessonContentKindOf } from "../lesson-edit/LessonEditContentPart";
import {
  LessonContentTypeIcon,
  LessonStudioEditor,
  type LessonEditorDraft,
} from "../curriculum";
import { VirtualizedLessonList } from "../curriculum/VirtualizedLessonList";
import { CaretDownIcon as CaretDown } from "@phosphor-icons/react/CaretDown";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { DotsSixVerticalIcon as DotsSixVertical } from "@phosphor-icons/react/DotsSixVertical";
import { EyeSlashIcon as EyeSlash } from "@phosphor-icons/react/EyeSlash";
import { FloppyDiskIcon as FloppyDisk } from "@phosphor-icons/react/FloppyDisk";
import { FileTextIcon as FileText } from "@phosphor-icons/react/FileText";
import { PencilSimpleIcon as PencilSimple } from "@phosphor-icons/react/PencilSimple";
import { PlusIcon as Plus } from "@phosphor-icons/react/Plus";
import { TrashIcon as Trash } from "@phosphor-icons/react/Trash";
import { UploadSimpleIcon as UploadSimple } from "@phosphor-icons/react/UploadSimple";
import { VideoIcon as Video } from "@phosphor-icons/react/Video";
import { XIcon as X } from "@phosphor-icons/react/X";
import { BookOpenIcon as BookOpen } from "@phosphor-icons/react/BookOpen";
import { Button } from "../../components/Button";
import { STATUS_DOTS } from "../../components/lesson-editor/chips";
import { NumberTile } from "../../components/lesson-editor/NumberTile";
import { AddSectionButton } from "../course-edit/AddSectionButton";
import {
  NO_ISSUE_MARKS,
  type CurriculumIssueMarks,
} from "../course-edit/curriculumIssues";
import {
  DashedAddRow,
  SWITCH_PHONE_TOUCH,
} from "../course-edit/CourseEditSection";

import { ThemedSelect } from "../../ThemedSelect";
import { SettingsToggle } from "../../settings/SettingsControls";
import type { UseMutationResult } from "@tanstack/react-query";
import type {
  CourseEditorDataResponse,
  CreateLessonResourceRequest,
  LessonResource,
  ReorderSectionsRequest,
  CreateCourseSectionRequest,
  ReorderLessonsRequest,
  CreateCourseLessonRequest,
  Permission,
} from "@veolms/contracts";
import { mediaService, uploadVideoResumable } from "../../services/media";
import {
  LessonDescriptionPreview,
  LessonDropIndicator,
  MemoizedLessonCard,
} from "./MemoizedLessonCard";
import {
  type CurriculumLessonItem,
  getLessonMediaInfo,
  getFilledContentTypes,
  findLessonContent,
  getCourseWideLessonNumber,
  type CurriculumSectionItem,
  type DraggedLessonState,
  type LessonDropTarget,
} from "./curriculumItems";
import { FieldSaveFailedMark } from "./statusIndicators";
import type { ApiError } from "../../lib/api-error";
import {
  lessonSaveToast,
  type PersistLessonOptions,
  type PersistLessonResult,
} from "./editorLocalTypes";
import {
  lessonUploadKind,
  uploadLessonContentFile,
} from "./uploadLessonContent";
import { coursesService } from "../../services/courses/courses.service";

import { loadLessonDocumentPreview } from "../lesson-edit/lessonDocumentPreview";

// Only for staff with AI on; its code is fetched when it shows.
const CourseQuestionAiCard = lazy(() => import("./ai/CourseQuestionAiCard"));

const LessonPdfReading = lazy(() =>
  import("../../learning/player/LessonPdfReading").then((module) => ({
    default: module.LessonPdfReading,
  })),
);
import { getYoutubeImportTarget } from "../lesson-video-upload/youtube-import-target";
import { useCapabilities } from "../../services/authorization";
import { useLessonThumbnail } from "./hooks/useLessonThumbnail";
import { lessonPictureUrl } from "../lessonPicture";
import { useAuthStore } from "../../store/auth.store";
import {
  hasActiveLessonVideoUpload,
  setLessonVideoUploadActive,
} from "../../store/lessonVideoUploads";
import type { LessonEditorFieldsPatch } from "../curriculum/LessonStudioEditor";
import type { CourseToast } from "./courseToast";
import { useKeptValue } from "../../editing/drafts";
import { sectionTitlePath } from "./KeptCurriculum";
import { askFirst } from "../../shell/askFirst";

/**
 * The open lesson card's Save and Cancel: the Edit lesson page's "Save
 * lesson" size (34 px, 0.84rem), 44 px on a phone. The `!`s win over the
 * shared button's own height, padding and size.
 */
const CARD_ACTION_SIZE =
  "h-8.5! px-3! text-[calc(0.84rem*var(--le-scale,1))]! max-sm:h-11! max-sm:px-4!";

/** An icon button of a section's row (rename, delete, open or close). */
const SECTION_ICON_BUTTON =
  "inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border-none bg-transparent p-0 text-(--le-text-3) transition-colors duration-150 hover:bg-(--hover) hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:pointer-events-none disabled:opacity-40 motion-reduce:transition-none max-sm:h-11 max-sm:w-11";

/**
 * The lesson card's unsaved title, visibility and Free Preview go into the
 * curriculum, so the lesson counts as changed. An empty title is not
 * copied: the row keeps its last title.
 */
/**
 * A section's title while it is typed: kept on this computer until it is
 * saved (on blur or Enter) and offered back if the page closes first.
 */
function SectionTitleInput({
  sectionId,
  number,
  savedTitle,
  disabled,
  onSave,
}: {
  sectionId: string;
  number: number;
  savedTitle: string;
  disabled: boolean;
  onSave: (title: string, onSaved: () => void) => void;
}) {
  const [title, setTitle] = useState(savedTitle);
  const { held, confirmSaved } = useKeptValue<string>({
    path: sectionTitlePath(sectionId),
    label: `Section ${number} title`,
    value: title,
    server: savedTitle,
    apply: setTitle,
  });
  return (
    <input
      type="text"
      className="border border-(--accent) rounded-md px-2 py-0.75 text-(--text) bg-[color-mix(in_srgb,var(--canvas)_60%,var(--surface))] text-[calc(0.9rem*var(--le-scale,1))] font-semibold outline-none disabled:opacity-60 disabled:cursor-not-allowed"
      value={title}
      autoFocus
      disabled={disabled}
      onChange={(e) => setTitle(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      // A title put back waits for Keep (or more typing) before it is sent.
      onBlur={(e) => {
        if (held) return;
        // What was typed (outer blanks and all) is what the saved title
        // answers: it is forgotten once the save went, before this unmounts.
        const typed = e.target.value;
        onSave(typed, () => confirmSaved(typed));
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

function liftLessonFields(
  patch: LessonEditorFieldsPatch,
): Partial<CurriculumLessonItem> {
  const updates: Partial<CurriculumLessonItem> = {};
  if (patch.title !== undefined && patch.title.trim()) {
    updates.title = patch.title;
  }
  if (patch.isPublished !== undefined) updates.isPublished = patch.isPublished;
  if (patch.isPreview !== undefined) updates.isPreview = patch.isPreview;
  return updates;
}

/** The server's reasons a section or lesson is not ready, in amber. */
function IssueMarkLines({
  messages,
  className = "",
}: {
  messages: readonly string[] | undefined;
  className?: string;
}) {
  if (!messages || messages.length === 0) return null;
  return (
    <ul
      className={`m-0 flex list-none flex-col gap-0.5 p-0 ${className}`}
      data-curriculum-issue
    >
      {messages.map((message, index) => (
        <li
          key={`${index}-${message}`}
          className="flex items-start gap-2 text-[0.8125rem] leading-snug text-(--le-text-2)"
        >
          <span
            aria-hidden="true"
            className={`mt-1.25 h-2 w-2 shrink-0 rounded-full ${STATUS_DOTS.changes}`}
          />
          {message}
        </li>
      ))}
    </ul>
  );
}

export interface CurriculumStepPanelProps {
  /** What the server's check found, by section and lesson. */
  issueMarks?: CurriculumIssueMarks;
  editingLessonTarget: { sectionId: string; lessonId: string } | null;
  sections: CurriculumSectionItem[];
  editorData:
    | {
        course: {
          id: string;
          slug: string;
          title: string;
          status: "draft" | "published" | "archived";
          creatorId: string | null;
          version: number;
          createdAt: string;
          updatedAt: string;
          shortDescription?: string | null | undefined;
          description?: string | null | undefined;
          difficulty?:
            "beginner" | "intermediate" | "advanced" | null | undefined;
          categoryId?: string | null | undefined;
          thumbnailMediaId?: string | null | undefined;
          thumbnailUrl?: string | null | undefined;
          thumbnailSrcSet?:
            { url: string; width: number; height: number }[] | undefined;
          trailerMediaId?: string | null | undefined;
          instructorAlias?: string | null | undefined;
          publishedAt?: string | null | undefined;
          totalSections?: number | undefined;
          totalLessons?: number | undefined;
          totalDurationSeconds?: number | undefined;
        };
        sections: {
          id: string;
          title: string;
          position: number;
          lessons?:
            | {
                id: string;
                title: string;
                contentType: "video" | "audio" | "image" | "document" | "quiz";
                position: number;
                isPreview: boolean;
                isPublished: boolean;
                description?: string | null | undefined;
                contentMediaId?: string | null | undefined;
                durationSeconds?: number | undefined;
                resources?:
                  | {
                      id: string;
                      mediaAssetId: string;
                      title: string;
                      mediaAsset?:
                        | {
                            originalFilename: string;
                            mimeType: string;
                            sizeBytes: number;
                            status:
                              | "uploading"
                              | "uploaded"
                              | "processing"
                              | "ready"
                              | "failed";
                          }
                        | undefined;
                    }[]
                  | undefined;
              }[]
            | undefined;
        }[];
        accessRules?:
          | {
              id: string;
              accessType: "everyone" | "restricted";
              durationType: "lifetime" | "fixed_duration" | "custom_expiration";
              durationDays?: number | null | undefined;
            }
          | null
          | undefined;
        pricing?:
          | {
              id: string;
              pricingType: "free" | "paid";
              price: number;
              currency: string;
              salePrice?: number | null | undefined;
              showDiscountBadge?: boolean | undefined;
            }
          | null
          | undefined;
        settings?:
          | {
              id: string;
              allowQa: boolean;
              allowComments: boolean;
              allowDownloads: boolean;
              allowNotes: boolean;
              certificateEnabled: boolean;
              showInstructorName: boolean;
              language: string;
              estimatedDuration?: number | null | undefined;
            }
          | null
          | undefined;
        includes?:
          | {
              id: string;
              text: string;
              position: number;
              detail?: string | null | undefined;
              icon?: string | null | undefined;
              color?: string | null | undefined;
              kind?: "custom" | "video" | "access" | undefined;
            }[]
          | undefined;
      }
    | undefined;
  courseTitle: string;
  savingLessonId: string | null;
  setEditingLessonTarget: Dispatch<
    SetStateAction<{ sectionId: string; lessonId: string } | null>
  >;
  handleCancelLessonDraft: (
    sectionId: string,
    lessonId: string,
    draft: LessonEditorDraft,
  ) => void;
  handleUpdateLesson: (
    sectionId: string,
    lessonId: string,
    updates: Partial<CurriculumLessonItem>,
  ) => void;
  persistLesson: (
    sectionId: string,
    lessonId: string,
    options?: PersistLessonOptions,
  ) => Promise<PersistLessonResult>;
  setToastMessage: Dispatch<SetStateAction<CourseToast | null>>;
  handleDeleteLesson: (
    sectionId: string,
    lessonId: string,
    onDeleted?: () => void,
  ) => void;
  currentCourseId: string | null;
  handleLessonMediaAttached: (
    sectionId: string,
    lessonId: string,
    mediaAssetId: string,
  ) => Promise<boolean>;
  handleLessonContentRemoved: (
    sectionId: string,
    lessonId: string,
  ) => Promise<boolean>;
  handleLessonProcessingComplete: () => Promise<void>;
  handleCreateLessonResource: (
    lessonId: string,
    payload: CreateLessonResourceRequest,
  ) => Promise<LessonResource>;
  handleLessonResourceAdded: (
    sectionId: string,
    lessonId: string,
    resource: LessonResourceItem,
  ) => void;
  handleDeleteLessonResource: (resourceId: string) => Promise<void>;
  handleLessonResourceRemoved: (
    sectionId: string,
    lessonId: string,
    resource: LessonResourceItem,
  ) => void;
  isReorderingSections: boolean;
  reorderSectionsMutation: UseMutationResult<
    { success: boolean },
    ApiError,
    { courseId: string; payload: ReorderSectionsRequest },
    { previousEditorData?: CourseEditorDataResponse }
  >;
  isCreatingSection: boolean;
  createSectionMutation: UseMutationResult<
    { id: string; title: string },
    ApiError,
    { courseId: string; payload: CreateCourseSectionRequest },
    unknown
  >;
  createCourseMutation: UseMutationResult<
    {
      id: string;
      slug: string;
      title: string;
      version: number;
      instructorAlias?: string | null | undefined;
    },
    ApiError,
    {
      title: string;
      shortDescription?: string | null | undefined;
      description?: string | null | undefined;
      categoryId?: string | null | undefined;
      difficulty?: "beginner" | "intermediate" | "advanced" | null | undefined;
      difficultyLevel?:
        "beginner" | "intermediate" | "advanced" | null | undefined;
      thumbnailMediaId?: string | null | undefined;
      trailerMediaId?: string | null | undefined;
      instructorAlias?: string | null | undefined;
    },
    unknown
  >;
  handleAddSection: () => Promise<void>;
  deletingSectionId: string | null;
  draggedSectionIndex: number | null;
  dragEnabledSectionId: string | null;
  updatingSectionId: string | null;
  handleSectionDragStart: (
    e: React.DragEvent,
    index: number,
    section: CurriculumSectionItem,
  ) => void;
  handleSectionDragOver: (e: React.DragEvent, index: number) => void;
  handleSectionDragEnd: () => Promise<void>;
  sectionHeaderElementsRef: RefObject<Map<string, HTMLDivElement>>;
  lessonElementsRef?: RefObject<Map<string, HTMLDivElement>>;
  handleToggleSectionExpand: (sectionId: string) => Promise<void>;
  setDragEnabledSectionId: Dispatch<SetStateAction<string | null>>;
  handleSaveSectionTitle: (
    sectionId: string,
    newTitle: string,
    onSaved?: () => void,
  ) => Promise<void>;
  handleStartEditSectionTitle: (sectionId: string) => void;
  reorderingLessonsSectionId: string | null;
  getCurriculumItemDisplayStatus: (
    itemId: string,
  ) => "saving" | "saved" | "failed" | null;
  handleDeleteSection: (sectionId: string) => void;
  getCurriculumLessonKey: (lesson: CurriculumLessonItem) => string;
  pinnedVirtualizedLessonIds: Set<string>;
  draggedLessonState: DraggedLessonState | null;
  lessonDropTarget: LessonDropTarget | null;
  dragEnabledLessonId: string | null;
  deletingLessonId: string | null;
  reorderLessonsMutation: UseMutationResult<
    { success: boolean },
    ApiError,
    { courseId: string; sectionId: string; payload: ReorderLessonsRequest },
    { previousEditorData?: CourseEditorDataResponse }
  >;
  createLessonResourceMutation: UseMutationResult<
    {
      id: string;
      mediaAssetId: string;
      title: string;
      mediaAsset?:
        | {
            originalFilename: string;
            mimeType: string;
            sizeBytes: number;
            status:
              "uploading" | "uploaded" | "processing" | "ready" | "failed";
          }
        | undefined;
    },
    ApiError,
    {
      courseId: string;
      lessonId: string;
      payload: CreateLessonResourceRequest;
    },
    unknown
  >;
  deleteLessonResourceMutation: UseMutationResult<
    { success: boolean },
    ApiError,
    { courseId: string; resourceId: string },
    unknown
  >;
  mountedLessonEditorIds: string[];
  requestedSectionId: string | null;
  requestedLessonId: string | null;
  rememberLessonEditor: (lessonId: string) => void;
  handleToggleLessonExpand: (
    sectionId: string,
    lessonId: string,
    nextExpanded?: boolean,
  ) => Promise<boolean>;
  navigateToCurriculumFocus: (
    sectionId?: string | null,
    lessonId?: string | null,
  ) => void;
  handleLessonDragStart: (
    e: React.DragEvent,
    sectionId: string,
    lessonIndex: number,
    lesson: CurriculumLessonItem,
  ) => void;
  handleLessonDragOver: (
    e: React.DragEvent,
    targetSectionId: string,
    targetLessonId: string,
  ) => void;
  handleLessonDragOverSection: (
    e: React.DragEvent,
    targetSectionId: string,
  ) => void;
  handleLessonDragEnd: () => Promise<void>;
  setDragEnabledLessonId: Dispatch<SetStateAction<string | null>>;
  handleLessonTitleBlur: (sectionId: string, lessonId: string) => Promise<void>;
  handleCancelEditLessonTitle: (sectionId: string, lessonId: string) => void;
  handleStartEditLessonTitle: (sectionId: string, lessonId: string) => void;
  handleCancelLessonDescriptionEdit: (
    sectionId: string,
    lessonId: string,
  ) => void;
  handleLessonFieldBlur: (sectionId: string, lessonId: string) => Promise<void>;
  handleLessonDiscreteChange: (
    sectionId: string,
    lessonId: string,
    updates: Partial<CurriculumLessonItem>,
  ) => Promise<boolean>;
  LessonVideoUpload: LazyExoticComponent<
    typeof import("../lesson-video-upload/LessonVideoUpload").LessonVideoUpload
  >;
  creatingLessonSectionId: string | null;
  createLessonMutation: UseMutationResult<
    { id: string },
    ApiError,
    { courseId: string; sectionId: string; payload: CreateCourseLessonRequest },
    unknown
  >;
  handleAddLesson: (sectionId: string) => Promise<void>;
}

export function CurriculumStepPanel({
  editingLessonTarget,
  sections,
  editorData,
  courseTitle,
  savingLessonId,
  setEditingLessonTarget,
  handleCancelLessonDraft,
  handleUpdateLesson,
  persistLesson,
  setToastMessage,
  handleDeleteLesson,
  currentCourseId,
  handleLessonMediaAttached,
  handleLessonContentRemoved,
  handleLessonProcessingComplete,
  handleCreateLessonResource,
  handleLessonResourceAdded,
  handleDeleteLessonResource,
  handleLessonResourceRemoved,
  isReorderingSections,
  reorderSectionsMutation,
  isCreatingSection,
  createSectionMutation,
  createCourseMutation,
  handleAddSection,
  deletingSectionId,
  draggedSectionIndex,
  dragEnabledSectionId,
  updatingSectionId,
  handleSectionDragStart,
  handleSectionDragOver,
  handleSectionDragEnd,
  sectionHeaderElementsRef,
  lessonElementsRef,
  handleToggleSectionExpand,
  setDragEnabledSectionId,
  handleSaveSectionTitle,
  handleStartEditSectionTitle,
  reorderingLessonsSectionId,
  getCurriculumItemDisplayStatus,
  handleDeleteSection,
  getCurriculumLessonKey,
  pinnedVirtualizedLessonIds,
  issueMarks = NO_ISSUE_MARKS,
  draggedLessonState,
  lessonDropTarget,
  dragEnabledLessonId,
  deletingLessonId,
  reorderLessonsMutation,
  createLessonResourceMutation,
  deleteLessonResourceMutation,
  mountedLessonEditorIds,
  requestedSectionId,
  requestedLessonId,
  rememberLessonEditor,
  handleToggleLessonExpand,
  navigateToCurriculumFocus,
  handleLessonDragStart,
  handleLessonDragOver,
  handleLessonDragOverSection,
  handleLessonDragEnd,
  setDragEnabledLessonId,
  handleLessonTitleBlur,
  handleCancelEditLessonTitle,
  handleStartEditLessonTitle,
  handleCancelLessonDescriptionEdit,
  handleLessonFieldBlur,
  handleLessonDiscreteChange,
  LessonVideoUpload,
  creatingLessonSectionId,
  createLessonMutation,
  handleAddLesson,
}: CurriculumStepPanelProps) {
  // Each action shows only to whoever may take it on this course (a new
  // course is the user's own); the API checks the same key on its route,
  // and on a lesson's PATCH one key per field it changes.
  const capabilities = useCapabilities();
  const currentUserId = useAuthStore((state) => state.user?.id);
  const editedCourse = editorData?.course ?? {
    creatorId: currentUserId ?? null,
  };
  const may = (permission: Permission) =>
    capabilities.canOnCourse(permission, editedCourse);
  // Sections and lesson resources.
  const editsSections = may("course.curriculum.update");
  const addsLessons = may("lesson.create");
  const editsLessonDetails = may("lesson.details.update");
  const editsLessonContent = may("lesson.content.update");
  const publishesLessons = may("lesson.publish");
  const reordersLessons = may("lesson.reorder");
  const deletesLessons = may("lesson.delete");
  // An uploaded or imported video is attached as the lesson's content.
  const uploadsLessonMedia = editsLessonContent && may("lesson.video.update");
  const importsFromYoutube =
    uploadsLessonMedia && may("lesson.video.import_youtube");
  const isSavedId = (value: string | null | undefined): value is string =>
    Boolean(value) &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value!,
    );
  // A lesson's own picture, saved on the lesson as soon as it is uploaded.
  const changesLessonThumbnails = may("lesson.thumbnail.update");
  const lessonThumbnail = useLessonThumbnail(
    isSavedId(currentCourseId) ? currentCourseId : null,
  );
  const lessonThumbnailProps = (lesson: CurriculumLessonItem) => {
    const thumbnailMediaId = lessonThumbnail.thumbnailIdOf(lesson);
    const editable =
      changesLessonThumbnails &&
      isSavedId(currentCourseId) &&
      isSavedId(lesson.id);
    return {
      customThumbnailUrl: thumbnailMediaId
        ? lessonPictureUrl({ thumbnailMediaId })
        : null,
      onUploadThumbnail: editable
        ? (file: File) => lessonThumbnail.upload(lesson.id, file)
        : undefined,
      onRemoveThumbnail: editable
        ? () => lessonThumbnail.remove(lesson.id)
        : undefined,
      isThumbnailBusy: lessonThumbnail.busyLessonId === lesson.id,
      thumbnailError: lessonThumbnail.errorOf(lesson.id),
    };
  };

  // A save or a delete that ends late closes its own lesson's editor only:
  // another one may have been opened meanwhile.
  const closeEditorOf = (lessonId: string) =>
    setEditingLessonTarget((target) =>
      target?.lessonId === lessonId ? null : target,
    );

  // prettier-ignore
  return (
    editingLessonTarget &&
    sections.some(
      (s) =>
        s.id === editingLessonTarget.sectionId &&
        s.lessons.some(
          (l) => l.id === editingLessonTarget.lessonId,
        ),
    ) ? (
      (() => {
        const activeSection = sections.find(
          (s) => s.id === editingLessonTarget.sectionId,
        )!;
        const activeLesson = activeSection.lessons.find(
          (l) => l.id === editingLessonTarget.lessonId,
        )!;
        const secIdx = sections.findIndex(
          (s) => s.id === activeSection.id,
        );
        const lesIdx = activeSection.lessons.findIndex(
          (l) => l.id === activeLesson.id,
        );

        return (
          <div className="course-wizard-curriculum-panel flex flex-col gap-4 w-full flex-1 min-h-0">
            <LessonStudioEditor
              lessonId={activeLesson.id}
              sectionNumber={secIdx + 1}
              sectionTitle={activeSection.title}
              lessonNumber={lesIdx + 1}
              playbackLessonNumber={getCourseWideLessonNumber(
                sections,
                activeLesson.id,
              )}
              lessonTitle={activeLesson.title}
              courseSlug={editorData?.course?.slug}
              courseTitle={courseTitle || undefined}
              contentType={lessonContentKindOf(activeLesson.contentType)}
              isPublished={activeLesson.isPublished !== false}
              isPreview={activeLesson.isPreview === true}
              mediaInfo={getLessonMediaInfo(activeLesson)}
              {...lessonThumbnailProps(activeLesson)}
              filledContentTypes={getFilledContentTypes(activeLesson)}
              savedContentType={activeLesson.initialState?.contentType ?? activeLesson.contentType}
              onRemoveMedia={uploadsLessonMedia ? () => handleLessonContentRemoved(activeSection.id, activeLesson.id) : undefined}
              onNotice={(message) =>
                setToastMessage({ message, type: "error" })
              }
              onFieldsChange={(patch) => handleUpdateLesson(activeSection.id, activeLesson.id, liftLessonFields(patch))}
              loadFileLink={currentCourseId ? (kind) => coursesService.getLessonContentLink(currentCourseId, activeLesson.id, kind).then((link) => link.url) : undefined}
              readingBody={activeLesson.readingBody ?? ""}
              onReadingChange={(readingBody) => handleUpdateLesson(activeSection.id, activeLesson.id, { readingBody })}
              documentPreview={(() => { const pdfId = currentCourseId ? findLessonContent(activeLesson, "document")?.mediaId : null; return currentCourseId && pdfId ? (<Suspense fallback={null}><LessonPdfReading courseId={currentCourseId} lessonId={activeLesson.id} fileKey={pdfId} renderText={(text) => <p className="m-0 whitespace-pre-wrap">{text}</p>} loadFile={loadLessonDocumentPreview(currentCourseId, activeLesson.id)} /></Suspense>) : undefined; })()}
              resources={activeLesson.resources.map((r) => ({
                id: r.id,
                name: r.name,
                type: r.type,
                size: r.size,
                mediaAssetId: r.mediaAssetId,
              }))}
              isSaving={savingLessonId === activeLesson.id}
              canEditDetails={editsLessonDetails}
              canEditContent={editsLessonContent}
              canPublish={publishesLessons}
              onBack={() => setEditingLessonTarget(null)}
              onCancel={(draft) => {
                // An unsaved description goes; resources saved at once stay.
                handleCancelLessonDescriptionEdit(
                  activeSection.id,
                  activeLesson.id,
                );
                handleCancelLessonDraft(
                  activeSection.id,
                  activeLesson.id,
                  draft,
                );
              }}
              onSave={async (payload) => {
                handleUpdateLesson(
                  activeSection.id,
                  activeLesson.id,
                  {
                    title: payload.title,
                    contentType: payload.contentType,
                    isPublished: payload.isPublished,
                    isPreview: payload.isPreview,
                  },
                );
                const saved = await persistLesson(
                  activeSection.id,
                  activeLesson.id,
                  { collapseOnSuccess: false },
                );
                if (saved) {
                  setToastMessage(lessonSaveToast(saved));
                  // Kept changes still waiting: the editor stays open.
                  if (saved === true) closeEditorOf(activeLesson.id);
                }
              }}
              onContentTypeChange={(contentType) => {
                handleUpdateLesson(
                  activeSection.id,
                  activeLesson.id,
                  {
                    contentType,
                  },
                );
              }}
              editLessonLink={
                <EditLessonLink
                  courseId={currentCourseId}
                  lessonId={activeLesson.id}
                  pending={activeLesson.isPendingCreation}
                />
              }
              onDeleteLesson={deletesLessons ? () => {
                handleDeleteLesson(
                  activeSection.id,
                  activeLesson.id,
                  () => closeEditorOf(activeLesson.id),
                );
              } : undefined}
              onPreviewLesson={() => {
                if (currentCourseId) {
                  window.open(
                    `/courses/${currentCourseId}`,
                    "_blank",
                  );
                }
              }}
              onMediaAttached={uploadsLessonMedia ? (mediaAssetId) =>
                handleLessonMediaAttached(
                  activeSection.id,
                  activeLesson.id,
                  mediaAssetId,
                ) : undefined
              }
              youtubeImport={importsFromYoutube ? getYoutubeImportTarget(
                currentCourseId,
                activeLesson.id,
                activeLesson.isPendingCreation,
              ) : null}
              onProcessingComplete={() =>
                handleLessonProcessingComplete()
              }
              onUploadMedia={uploadsLessonMedia ? async (file) => {
                try {
                  const mediaAssetId = await uploadLessonContentFile(
                    lessonUploadKind(activeLesson.contentType),
                    file,
                  );
                  const attached = await handleLessonMediaAttached(
                    activeSection.id,
                    activeLesson.id,
                    mediaAssetId,
                  );
                  // A failed attach has already shown its own error.
                  if (!attached) return;
                  setToastMessage({
                    message: "File uploaded and attached.",
                    type: "success",
                  });
                } catch (err: unknown) {
                  setToastMessage({
                    message:
                      err instanceof Error ? err.message : "Media upload failed.",
                    type: "error",
                  });
                }
              } : undefined}
              onAddResourceFile={editsSections ? async (file) => {
                try {
                  const presigned =
                    await mediaService.presignMediaUpload({
                      filename: file.name,
                      contentType:
                        file.type || "application/octet-stream",
                      fileSize: file.size,
                      type: "document",
                      visibility: "protected",
                    });
                  await mediaService.uploadFileToPresignedUrl(
                    presigned.uploadUrl,
                    file,
                  );
                  await mediaService.confirmUpload(
                    presigned.mediaAssetId,
                  );
                  const created = await handleCreateLessonResource(
                    activeLesson.id,
                    {
                      title: file.name,
                      mediaAssetId: presigned.mediaAssetId,
                    },
                  );
                  handleLessonResourceAdded(
                    activeSection.id,
                    activeLesson.id,
                    {
                      id: created.id,
                      name: created.title,
                      type: "document",
                      size: `${(file.size / (1024 * 1024)).toFixed(1)} MB`,
                      mediaAssetId: created.mediaAssetId,
                    },
                  );
                  setToastMessage({
                    message: "Resource attached successfully.",
                    type: "success",
                  });
                } catch (err: unknown) {
                  setToastMessage({
                    message:
                      err instanceof Error ? err.message : "Resource upload failed.",
                    type: "error",
                  });
                }
              } : undefined}
              onDeleteResource={editsSections ? (resId) => {
                const resItem = activeLesson.resources.find(
                  (r) => r.id === resId,
                );
                const remove = async () => {
                try {
                  await handleDeleteLessonResource(resId);
                  if (resItem) {
                    handleLessonResourceRemoved(
                      activeSection.id,
                      activeLesson.id,
                      resItem,
                    );
                  }
                  setToastMessage({
                    message: "Resource removed.",
                    type: "success",
                  });
                } catch (err: unknown) {
                  setToastMessage({
                    message:
                      err instanceof Error ? err.message : "Could not remove resource.",
                    type: "error",
                  });
                }
                };
                askFirst(
                  {
                    title: `Remove ${resItem?.name ?? "this file"}?`,
                    description: "Learners can no longer open it in this lesson.",
                    confirmLabel: "Remove file",
                  },
                  () => void remove(),
                );
              } : undefined}
              descriptionSection={
                <div className="flex flex-col gap-2">
                  <LessonDescriptionPart
                    layout="card"
                    lessonId={activeLesson.id}
                    disabled={
                      !editsLessonDetails ||
                      activeLesson.isPendingCreation ||
                      savingLessonId === activeLesson.id
                    }
                    draft={activeLesson}
                    onDraftChange={(patch) =>
                      handleUpdateLesson(
                        activeSection.id,
                        activeLesson.id,
                        patch,
                      )
                    }
                  />
                </div>
              }
            />
          </div>
        );
      })()
    ) : (
      <div className="course-wizard-curriculum-panel flex flex-col gap-4 w-full flex-1 min-h-0">
        {/* "Add section" sits in the part's header; the order's save
            shows here while it runs. */}
        {(isReorderingSections || reorderSectionsMutation.isPending) && (
          <p
            role="status"
            className="m-0 inline-flex items-center gap-1.5 text-[calc(0.8125rem*var(--le-scale,1))] text-(--le-text-2)"
          >
            <CircleNotch size={13} className="animate-spin text-(--accent-ink,var(--accent))" />
            <span>Saving section order...</span>
          </p>
        )}

        {currentCourseId &&
        sections.some((section) => section.lessons.length > 0) ? (
          <Suspense fallback={null}>
            <CourseQuestionAiCard
              courseId={currentCourseId}
              sections={sections.map((section) => ({
                id: section.id,
                title: section.title,
                // Quiz lessons are never given a quiz; the run skips them too.
                lessons: section.lessons
                  .filter((lesson) => lesson.contentType !== "quiz")
                  .map((lesson) => ({ id: lesson.id, title: lesson.title })),
              }))}
              onOpenLesson={(lessonId) => {
                const section = sections.find((item) =>
                  item.lessons.some((lesson) => lesson.id === lessonId),
                );
                if (section)
                  setEditingLessonTarget({ sectionId: section.id, lessonId });
              }}
            />
          </Suspense>
        ) : null}

        {/* Sections list or Empty State */}
        {sections.length === 0 ? (
          <div className="flex flex-col items-center justify-center flex-1 min-h-[420px] p-8 text-center">
            <div className="flex items-center justify-center w-12 h-12 rounded-xl bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-(--accent-ink,var(--accent)) mb-3.5">
              <BookOpen size={24} weight="bold" />
            </div>
            <h3 className="m-0 text-(--text) text-[calc(1.05rem*var(--le-scale,1))] font-bold">
              No sections added yet
            </h3>
            <p className="m-0 mt-1.5 max-w-[320px] text-(--muted) text-[calc(0.84rem*var(--le-scale,1))]">
              Add your first section to start building your course
              curriculum.
            </p>
            <div className="mt-4.5 w-full max-w-80">
              <AddSectionButton
                place="row"
                creatorId={editorData?.course?.creatorId}
                creating={
                  isCreatingSection ||
                  createSectionMutation.isPending ||
                  createCourseMutation.isPending
                }
                busy={isReorderingSections || reorderSectionsMutation.isPending}
                onAdd={() => void handleAddSection()}
              />
            </div>
          </div>
        ) : (
          sections.map((sec, secIndex) => (
            <div
              key={sec.id}
              className={`le-card rounded-xl border bg-(--surface) overflow-hidden transition-[border-color,box-shadow,opacity] duration-150 motion-reduce:transition-none ${
                deletingSectionId === sec.id
                  ? "opacity-45 pointer-events-none border-red-500/30"
                  : draggedSectionIndex === secIndex
                    ? "opacity-35 border-dashed border-(--accent)"
                    : lessonDropTarget?.sectionId === sec.id &&
                        lessonDropTarget.lessonId === null
                      ? "border-(--accent) shadow-[0_0_0_2px_color-mix(in_srgb,var(--accent)_35%,transparent)]"
                      : "border-transparent"
              }`}
              draggable={
                editsSections &&
                dragEnabledSectionId === sec.id &&
                !sec.isPendingCreation &&
                !updatingSectionId &&
                !deletingSectionId &&
                !isReorderingSections &&
                !reorderSectionsMutation.isPending
              }
              onDragStart={(e) =>
                handleSectionDragStart(e, secIndex, sec)
              }
              onDragOver={(e) => {
                // Each returns at once unless its own kind of drag is on.
                handleLessonDragOverSection(e, sec.id);
                handleSectionDragOver(e, secIndex);
              }}
              onDragEnd={handleSectionDragEnd}
            >
              {/* Section Header */}
              <div
                ref={(element) => {
                  if (element) {
                    sectionHeaderElementsRef.current.set(
                      sec.id,
                      element,
                    );
                  } else {
                    sectionHeaderElementsRef.current.delete(sec.id);
                  }
                }}
                id={`section-header-${sec.id}`}
                data-section-id={sec.id}
                className="flex min-h-16 items-center justify-between gap-3 px-3.5 py-3 select-none cursor-pointer transition-colors duration-150 hover:bg-(--hover) motion-reduce:transition-none max-[768px]:gap-2 max-[768px]:p-[10px_8px_10px_12px]"
                onClick={() => handleToggleSectionExpand(sec.id)}
                title="Click to toggle section"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3 max-[768px]:gap-2">
                  <span
                    hidden={!editsSections}
                    className={`flex items-center justify-center text-(--muted) transition-opacity duration-150 ${
                      sec.isPendingCreation ||
                      isReorderingSections ||
                      reorderSectionsMutation.isPending
                        ? "opacity-25 cursor-not-allowed pointer-events-none"
                        : "cursor-grab opacity-60 hover:opacity-100"
                    }`}
                    title={
                      sec.isPendingCreation
                        ? "Creating section..."
                        : isReorderingSections ||
                            reorderSectionsMutation.isPending
                          ? "Reordering in progress..."
                          : "Drag to reorder section"
                    }
                    onMouseEnter={() => {
                      if (
                        !sec.isPendingCreation &&
                        !isReorderingSections &&
                        !reorderSectionsMutation.isPending
                      ) {
                        setDragEnabledSectionId(sec.id);
                      }
                    }}
                    onMouseLeave={() => {
                      if (draggedSectionIndex === null)
                        setDragEnabledSectionId(null);
                    }}
                    onMouseDown={() => {
                      if (
                        !sec.isPendingCreation &&
                        !isReorderingSections &&
                        !reorderSectionsMutation.isPending
                      ) {
                        setDragEnabledSectionId(sec.id);
                      }
                    }}
                    onMouseUp={() => {
                      if (draggedSectionIndex === null)
                        setDragEnabledSectionId(null);
                    }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <DotsSixVertical size={18} />
                  </span>
                  {/* Filled with the accent while the section is open,
                      from the same state as its expand button. */}
                  <NumberTile
                    n={secIndex + 1}
                    accent={Boolean(sec.isExpanded)}
                  />
                  <div className="flex min-w-0 flex-1 flex-col">
                    {sec.isEditingTitle ? (
                      <div
                        className="flex items-center gap-2 max-[768px]:w-full"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <SectionTitleInput
                          sectionId={sec.id}
                          number={secIndex + 1}
                          savedTitle={sec.title}
                          disabled={Boolean(
                            sec.isPendingCreation ||
                              updatingSectionId === sec.id,
                          )}
                          onSave={(title, onSaved) =>
                            void handleSaveSectionTitle(sec.id, title, onSaved)
                          }
                        />
                      </div>
                    ) : (
                      <span
                        className={`min-w-0 break-words text-(--text) text-[calc(0.9375rem*var(--le-scale,1))] leading-snug font-bold ${
                          sec.isPendingCreation ||
                          updatingSectionId === sec.id ||
                          deletingSectionId === sec.id
                            ? "opacity-60 pointer-events-none"
                            : ""
                        }`}
                        title={
                          sec.isPendingCreation
                            ? "Creating section..."
                            : undefined
                        }
                      >
                        {sec.title}
                      </span>
                    )}
                    <span className="mt-0.5 text-[calc(0.8125rem*var(--le-scale,1))] font-normal text-(--le-text-3)">
                      {sec.lessons.length}{" "}
                      {sec.lessons.length === 1
                        ? "lesson"
                        : "lessons"}
                    </span>
                    <IssueMarkLines
                      messages={[
                        ...(issueMarks.bySection.get(sec.id) ?? []),
                        ...(issueMarks.lessonCountBySection.get(sec.id)
                          ? [
                              `${issueMarks.lessonCountBySection.get(sec.id)} ${
                                issueMarks.lessonCountBySection.get(
                                  sec.id,
                                ) === 1
                                  ? "lesson needs"
                                  : "lessons need"
                              } fixing.`,
                            ]
                          : []),
                      ]}
                      className="mt-1"
                    />
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1 max-[768px]:gap-0">
                  {sec.isPendingCreation ? (
                    <span className="inline-flex items-center gap-1 text-(--accent-ink,var(--accent)) text-[calc(0.74rem*var(--le-scale,1))] font-bold px-2 py-0.5 rounded-md bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] border border-[color-mix(in_srgb,var(--accent)_28%,transparent)]">
                      <CircleNotch
                        size={12}
                        className="animate-spin text-(--accent-ink,var(--accent))"
                      />
                      <span>Creating...</span>
                    </span>
                  ) : deletingSectionId === sec.id ? (
                    <span className="inline-flex items-center gap-1 text-red-400 text-[calc(0.74rem*var(--le-scale,1))] font-bold px-2 py-0.5 rounded-md bg-red-500/10 border border-red-500/28">
                      <CircleNotch
                        size={12}
                        className="animate-spin text-red-400"
                      />
                      <span>Deleting...</span>
                    </span>
                  ) : reorderingLessonsSectionId === sec.id ? (
                    <span className="inline-flex items-center gap-1 text-(--accent-ink,var(--accent)) text-[calc(0.74rem*var(--le-scale,1))] font-bold px-2 py-0.5 rounded-md bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] border border-[color-mix(in_srgb,var(--accent)_28%,transparent)]">
                      <CircleNotch
                        size={12}
                        className="animate-spin text-(--accent-ink,var(--accent))"
                      />
                      <span>Saving order...</span>
                    </span>
                  ) : (
                    <FieldSaveFailedMark
                      status={getCurriculumItemDisplayStatus(
                        sec.id,
                      )}
                      testId={`curriculum-status-section-${sec.id}`}
                    />
                  )}
                  <button
                    type="button"
                    hidden={!editsSections}
                    disabled={
                      sec.isPendingCreation ||
                      updatingSectionId === sec.id ||
                      deletingSectionId === sec.id
                    }
                    className={SECTION_ICON_BUTTON}
                    aria-label="Edit section title"
                    title="Edit section title"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleStartEditSectionTitle(sec.id);
                    }}
                  >
                    {updatingSectionId === sec.id ? (
                      <CircleNotch
                        size={14}
                        className="animate-spin text-(--accent-ink,var(--accent))"
                      />
                    ) : (
                      <PencilSimple size={15} />
                    )}
                  </button>
                  <button
                    type="button"
                    hidden={!editsSections}
                    disabled={
                      sec.isPendingCreation ||
                      deletingSectionId === sec.id ||
                      updatingSectionId === sec.id
                    }
                    className={`${SECTION_ICON_BUTTON} hover:text-(--danger)`}
                    aria-label="Delete section"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteSection(sec.id);
                    }}
                  >
                    {deletingSectionId === sec.id ? (
                      <CircleNotch
                        size={14}
                        className="animate-spin text-red-400"
                      />
                    ) : (
                      <Trash size={15} />
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={deletingSectionId === sec.id}
                    className={`${SECTION_ICON_BUTTON} [&>svg]:transition-transform [&>svg]:duration-200 motion-reduce:[&>svg]:transition-none ${
                      sec.isExpanded
                        ? "is-expanded [&>svg]:rotate-180"
                        : ""
                    }`}
                    aria-label={
                      sec.isExpanded
                        ? "Collapse section"
                        : "Expand section"
                    }
                    aria-expanded={Boolean(sec.isExpanded)}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleSectionExpand(sec.id);
                    }}
                  >
                    <CaretDown size={15} />
                  </button>
                </div>
              </div>

              {/* Section Body with CSS expand transition */}
              <div
                className={`grid transition-[grid-template-rows] duration-280 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                  sec.isExpanded
                    ? "is-open grid-rows-[1fr]"
                    : "grid-rows-[0fr]"
                }`}
              >
                <div
                  // A collapsed section may stay mounted to keep an upload.
                  inert={!sec.isExpanded}
                  className={`min-h-0 overflow-hidden border-t border-transparent transition-[padding,border-color] duration-280 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                    sec.isExpanded
                      ? "px-3 pt-3 pb-3 border-t-(--le-card-line)"
                      : "px-4 py-0"
                  }`}
                >
                  {(sec.isExpanded ||
                    hasActiveLessonVideoUpload(
                      sec.lessons.map((lesson) => lesson.id),
                    )) && (
                    <VirtualizedLessonList
                      items={sec.lessons}
                      getItemKey={getCurriculumLessonKey}
                      pinnedItemIds={pinnedVirtualizedLessonIds}
                      estimatedItemSize={168}
                      itemGap={10}
                      renderItem={(les, lesIndex) => {
                        const isDraggedLesson =
                          draggedLessonState?.sectionId ===
                            sec.id &&
                          draggedLessonState.lessonId === les.id;
                        const isDropBefore =
                          lessonDropTarget?.sectionId === sec.id &&
                          lessonDropTarget.lessonId === les.id &&
                          lessonDropTarget.position === "before" &&
                          !isDraggedLesson;
                        const isDropAfter =
                          lessonDropTarget?.sectionId === sec.id &&
                          lessonDropTarget.lessonId === les.id &&
                          lessonDropTarget.position === "after" &&
                          !isDraggedLesson;

                        return (
                          <Fragment key={les.id}>
                            {isDropBefore && (
                              <LessonDropIndicator />
                            )}
                            <MemoizedLessonCard
                              lesson={les}
                              sectionId={sec.id}
                              lessonIndex={lesIndex}
                              isDragged={isDraggedLesson}
                              isDragEnabled={
                                dragEnabledLessonId === les.id
                              }
                              isSaving={savingLessonId === les.id}
                              isDeleting={
                                deletingLessonId === les.id
                              }
                              isSectionReordering={Boolean(
                                reorderingLessonsSectionId,
                              )}
                              isReorderPending={
                                reorderLessonsMutation.isPending
                              }
                              isResourceBusy={
                                createLessonResourceMutation.isPending ||
                                deleteLessonResourceMutation.isPending
                              }
                              thumbnailState={[
                                lessonThumbnail.thumbnailIdOf(les) ?? "",
                                lessonThumbnail.busyLessonId === les.id
                                  ? "busy"
                                  : "",
                                lessonThumbnail.errorOf(les.id) ?? "",
                              ].join("|")}
                              isLessonEditorMounted={mountedLessonEditorIds.includes(
                                les.id,
                              )}
                              isUrlFocused={
                                Boolean(
                                  requestedLessonId === les.id &&
                                    (!requestedSectionId ||
                                      requestedSectionId === sec.id),
                                )
                              }
                              onLessonEditorOpen={
                                rememberLessonEditor
                              }
                              render={({
                                isExpanded,
                                setExpanded,
                                isEditorOpen,
                                setEditorOpen,
                                lessonEditorRef,
                                isLessonEditorMounted,
                                onLessonEditorOpen,
                              }) => {
                                const shouldKeepEditorMounted =
                                  isEditorOpen ||
                                  isLessonEditorMounted;
                                const toggleLesson = async () => {
                                  const nextExpanded = !isExpanded;
                                  if (nextExpanded) {
                                    setExpanded(true);
                                    setEditorOpen(true);
                                    onLessonEditorOpen(les.id);
                                  }
                                  const canToggle =
                                    await handleToggleLessonExpand(
                                      sec.id,
                                      les.id,
                                      nextExpanded,
                                    );
                                  if (!canToggle) {
                                    setExpanded(isExpanded);
                                    if (nextExpanded)
                                      setEditorOpen(false);
                                  } else if (!nextExpanded) {
                                    setExpanded(false);
                                    setEditorOpen(false);
                                  }
                                  if (canToggle) {
                                    navigateToCurriculumFocus(
                                      nextExpanded ? sec.id : null,
                                      nextExpanded ? les.id : null,
                                    );
                                  }
                                };

                                return (
                                  <div
                                    ref={(el) => {
                                      if (lessonElementsRef?.current) {
                                        if (el) {
                                          lessonElementsRef.current.set(
                                            les.id,
                                            el,
                                          );
                                        } else {
                                          lessonElementsRef.current.delete(
                                            les.id,
                                          );
                                        }
                                      }
                                    }}
                                    id={`lesson-card-${les.id}`}
                                    data-lesson-id={les.id}
                                    style={{ contain: "layout" }}
                                    className={`border rounded-[10px] bg-[color-mix(in_srgb,var(--canvas)_50%,var(--surface))] shadow-(--card-shadow) overflow-hidden transition-[border-color,box-shadow,opacity] duration-150 ${
                                      isDraggedLesson
                                        ? "opacity-35 border-dashed border-(--accent)"
                                        : "border-[color-mix(in_srgb,var(--text)_10%,transparent)]"
                                    }`}
                                    draggable={
                                      reordersLessons &&
                                      dragEnabledLessonId ===
                                        les.id &&
                                      !les.isPendingCreation &&
                                      !reorderingLessonsSectionId &&
                                      !reorderLessonsMutation.isPending
                                    }
                                    onDragStart={(e) => {
                                      e.stopPropagation();
                                      handleLessonDragStart(
                                        e,
                                        sec.id,
                                        lesIndex,
                                        les,
                                      );
                                    }}
                                    onDragOver={(e) => {
                                      e.stopPropagation();
                                      handleLessonDragOver(
                                        e,
                                        sec.id,
                                        les.id,
                                      );
                                    }}
                                    onDragEnd={(e) => {
                                      e.stopPropagation();
                                      void handleLessonDragEnd();
                                    }}
                                  >
                                    <>
                                      {/* Lesson Header */}
                                      <div
                                        className="flex items-center justify-between px-4 py-3 select-none cursor-pointer max-[768px]:flex-wrap max-[768px]:gap-2.5 max-[768px]:p-[10px_12px]"
                                        onClick={() =>
                                          void toggleLesson()
                                        }
                                      >
                                        <div className="flex min-w-0 flex-1 items-center gap-2.5 max-[768px]:w-full max-[768px]:gap-2">
                                          <span
                                            hidden={!reordersLessons}
                                            className={`flex items-center justify-center text-(--muted) transition-opacity duration-150 ${
                                              les.isPendingCreation ||
                                              reorderingLessonsSectionId ||
                                              reorderLessonsMutation.isPending
                                                ? "opacity-25 cursor-not-allowed pointer-events-none"
                                                : "cursor-grab opacity-60 hover:opacity-100"
                                            }`}
                                            title={
                                              les.isPendingCreation
                                                ? "Creating lesson..."
                                                : reorderingLessonsSectionId ||
                                                    reorderLessonsMutation.isPending
                                                  ? "Reordering in progress..."
                                                  : "Drag to reorder lesson"
                                            }
                                            onMouseEnter={() => {
                                              if (
                                                !les.isPendingCreation &&
                                                !reorderingLessonsSectionId &&
                                                !reorderLessonsMutation.isPending
                                              ) {
                                                setDragEnabledLessonId(
                                                  les.id,
                                                );
                                              }
                                            }}
                                            onMouseLeave={() => {
                                              if (
                                                !draggedLessonState
                                              )
                                                setDragEnabledLessonId(
                                                  null,
                                                );
                                            }}
                                            onMouseDown={() => {
                                              if (
                                                !les.isPendingCreation &&
                                                !reorderingLessonsSectionId &&
                                                !reorderLessonsMutation.isPending
                                              ) {
                                                setDragEnabledLessonId(
                                                  les.id,
                                                );
                                              }
                                            }}
                                            onMouseUp={() => {
                                              if (
                                                !draggedLessonState
                                              )
                                                setDragEnabledLessonId(
                                                  null,
                                                );
                                            }}
                                            onClick={(e) =>
                                              e.stopPropagation()
                                            }
                                          >
                                            <DotsSixVertical
                                              size={18}
                                            />
                                          </span>
                                          <LessonContentTypeIcon
                                            contentType={
                                              les.pendingContentType ||
                                              les.contentType
                                            }
                                          />
                                          {les.isEditingTitle ? (
                                            <div
                                              className="flex min-w-0 flex-1 items-center gap-2"
                                              onClick={(e) =>
                                                e.stopPropagation()
                                              }
                                            >
                                              <span className="shrink-0 text-(--text) text-[calc(0.88rem*var(--le-scale,1))] font-medium">
                                                {lesIndex + 1}.{" "}
                                              </span>
                                              <input
                                                id={`les-title-${les.id}`}
                                                type="text"
                                                data-fixed-radius
                                                maxLength={120}
                                                value={les.title}
                                                autoFocus
                                                style={{
                                                  fontFamily:
                                                    "inherit",
                                                  fontWeight: 500,
                                                  lineHeight: 1.5,
                                                  borderRadius:
                                                    "6px",
                                                }}
                                                disabled={
                                                  les.isPendingCreation ||
                                                  savingLessonId ===
                                                    les.id
                                                }
                                                onChange={(e) =>
                                                  handleUpdateLesson(
                                                    sec.id,
                                                    les.id,
                                                    {
                                                      title:
                                                        e.target
                                                          .value,
                                                    },
                                                  )
                                                }
                                                onBlur={() => {
                                                  void handleLessonTitleBlur(
                                                    sec.id,
                                                    les.id,
                                                  );
                                                }}
                                                onKeyDown={(e) => {
                                                  if (
                                                    e.key ===
                                                    "Enter"
                                                  ) {
                                                    e.preventDefault();
                                                    e.currentTarget.blur();
                                                  } else if (
                                                    e.key ===
                                                    "Escape"
                                                  ) {
                                                    e.preventDefault();
                                                    handleCancelEditLessonTitle(
                                                      sec.id,
                                                      les.id,
                                                    );
                                                  }
                                                }}
                                                placeholder="e.g. Introduction to React Hooks"
                                                className="h-7 min-w-0 flex-1 border border-[color-mix(in_srgb,var(--accent)_52%,transparent)] rounded-[6px] px-2 py-0.5 text-(--text) bg-[color-mix(in_srgb,var(--canvas)_60%,var(--surface))] text-[calc(0.88rem*var(--le-scale,1))] font-medium leading-[1.5] outline-none [font-family:inherit] focus:border-(--accent) disabled:opacity-60 disabled:cursor-not-allowed"
                                              />
                                              <button
                                                type="button"
                                                aria-label="Cancel lesson title edit"
                                                title="Cancel title edit"
                                                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] border border-[color-mix(in_srgb,var(--text)_12%,transparent)] text-(--muted) transition-colors hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] hover:text-(--text)"
                                                onMouseDown={(
                                                  e,
                                                ) => {
                                                  e.preventDefault();
                                                  e.stopPropagation();
                                                }}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  handleCancelEditLessonTitle(
                                                    sec.id,
                                                    les.id,
                                                  );
                                                }}
                                              >
                                                <X size={14} />
                                              </button>
                                            </div>
                                          ) : (
                                            <div className="group/title flex min-w-0 flex-1 items-center gap-1.5">
                                              <span className="min-w-0 flex-1 truncate whitespace-nowrap text-(--text) text-[calc(0.88rem*var(--le-scale,1))] font-medium cursor-pointer">
                                                {lesIndex + 1}.{" "}
                                                {les.title}
                                              </span>
                                              <button
                                                type="button"
                                                hidden={!editsLessonDetails}
                                                aria-label="Edit lesson title"
                                                title="Edit lesson title"
                                                disabled={
                                                  les.isPendingCreation
                                                }
                                                className="mr-1 inline-flex h-7 w-7 shrink-0 max-sm:h-11 max-sm:w-11 items-center justify-center rounded-[8px] border border-transparent bg-[color-mix(in_srgb,var(--text)_6%,transparent)] text-(--muted) opacity-0 max-sm:enabled:opacity-100 max-sm:disabled:opacity-30 transition-[opacity,color,background-color] duration-150 group-hover/title:opacity-100 group-focus-within/title:opacity-100 hover:bg-[color-mix(in_srgb,var(--text)_14%,transparent)] hover:text-(--text) focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-(--accent) disabled:cursor-not-allowed disabled:opacity-30"
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  handleStartEditLessonTitle(
                                                    sec.id,
                                                    les.id,
                                                  );
                                                }}
                                              >
                                                <PencilSimple
                                                  size={14}
                                                  weight="bold"
                                                />
                                              </button>
                                            </div>
                                          )}
                                        </div>
                                        <div className="flex items-center gap-2 max-[768px]:w-full max-sm:flex-wrap max-[768px]:justify-between max-[768px]:pt-2 max-[768px]:border-t max-[768px]:border-[color-mix(in_srgb,var(--text)_8%,transparent)]">
                                          {les.isPendingCreation ? (
                                            <span className="inline-flex items-center gap-1 text-(--accent-ink,var(--accent)) text-[calc(0.74rem*var(--le-scale,1))] font-bold px-2 py-0.5 rounded-md bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] border border-[color-mix(in_srgb,var(--accent)_28%,transparent)]">
                                              <CircleNotch
                                                size={12}
                                                className="animate-spin text-(--accent-ink,var(--accent))"
                                              />
                                              <span>
                                                Creating...
                                              </span>
                                            </span>
                                          ) : deletingLessonId ===
                                            les.id ? (
                                            <span className="inline-flex items-center gap-1 text-red-400 text-[calc(0.74rem*var(--le-scale,1))] font-bold px-2 py-0.5 rounded-md bg-red-500/10 border border-red-500/28">
                                              <CircleNotch
                                                size={12}
                                                className="animate-spin text-red-400"
                                              />
                                              <span>
                                                Deleting...
                                              </span>
                                            </span>
                                          ) : (
                                            <FieldSaveFailedMark
                                              status={getCurriculumItemDisplayStatus(
                                                les.id,
                                              )}
                                              testId={`curriculum-status-lesson-${les.id}`}
                                            />
                                          )}
                                          {les.isPublished ===
                                            false && (
                                            <span
                                              className="inline-flex items-center gap-1 text-(--warning) text-[calc(0.74rem*var(--le-scale,1))] font-bold px-2 py-0.5 rounded-md bg-[color-mix(in_srgb,#f59e0b_12%,transparent)] border border-[color-mix(in_srgb,#f59e0b_28%,transparent)]"
                                              title="Draft mode: This lesson is not published and is hidden from students."
                                            >
                                              <EyeSlash
                                                size={13}
                                                weight="bold"
                                              />{" "}
                                              Unpublished
                                            </span>
                                          )}
                                          <EditLessonLink
                                            courseId={currentCourseId}
                                            lessonId={les.id}
                                            pending={les.isPendingCreation}
                                          />
                                          {isEditorOpen && (
                                            // On a phone the two take a line of
                                            // their own under the others, half each.
                                            <div className="flex items-center gap-2 max-sm:order-last max-sm:grid max-sm:w-full max-sm:grid-cols-2">
                                              {/* The card's main action, drawn as the Edit
                                                  lesson page's "Save lesson": the same
                                                  floppy disk, colours and size. Its name
                                                  stays "Save". */}
                                              <Button
                                                variant="primary"
                                                elevation="flat"
                                                disabled={
                                                  savingLessonId ===
                                                    les.id ||
                                                  deletingLessonId ===
                                                    les.id
                                                }
                                                className={CARD_ACTION_SIZE}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  lessonEditorRef.current?.save();
                                                }}
                                              >
                                                <FloppyDisk
                                                  size={16}
                                                  weight="bold"
                                                  aria-hidden="true"
                                                />
                                                Save
                                              </Button>
                                              <Button
                                                variant="quiet"
                                                elevation="flat"
                                                disabled={
                                                  savingLessonId ===
                                                    les.id ||
                                                  deletingLessonId ===
                                                    les.id
                                                }
                                                className={CARD_ACTION_SIZE}
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  lessonEditorRef.current?.cancel();
                                                }}
                                              >
                                                Cancel
                                              </Button>
                                            </div>
                                          )}
                                          <button
                                            type="button"
                                            hidden={!deletesLessons}
                                            disabled={
                                              les.isPendingCreation ||
                                              deletingLessonId ===
                                                les.id
                                            }
                                            className="inline-flex w-7 h-7 max-sm:h-11 max-sm:w-11 items-center justify-center rounded-[8px] border border-[color-mix(in_srgb,var(--surface-strong)60%,transparent)] text-(--muted) hover:!text-[#ef4444] hover:!bg-red-500/10 hover:!border-red-500/30 transition-all duration-150 bg-transparent cursor-pointer p-0 disabled:opacity-40 disabled:cursor-not-allowed"
                                            aria-label="Delete lesson"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleDeleteLesson(
                                                sec.id,
                                                les.id,
                                              );
                                            }}
                                          >
                                            {deletingLessonId ===
                                            les.id ? (
                                              <CircleNotch
                                                size={14}
                                                className="animate-spin text-red-400"
                                              />
                                            ) : (
                                              <Trash size={15} />
                                            )}
                                          </button>
                                          <button
                                            type="button"
                                            className={`inline-flex w-7 h-7 max-sm:h-11 max-sm:w-11 items-center justify-center rounded-[8px] border border-[color-mix(in_srgb,var(--surface-strong)60%,transparent)] text-(--muted) hover:text-(--text) hover:bg-[color-mix(in_srgb,var(--surface)48%,transparent)] hover:border-[color-mix(in_srgb,var(--surface-strong)90%,transparent)] transition-all duration-150 bg-transparent cursor-pointer p-0 [&>svg]:transition-transform [&>svg]:duration-200 ${
                                              isExpanded
                                                ? "is-expanded [&>svg]:rotate-180"
                                                : ""
                                            }`}
                                            aria-label={
                                              isExpanded
                                                ? "Collapse lesson editor"
                                                : "Expand lesson editor"
                                            }
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              void toggleLesson();
                                            }}
                                          >
                                            <CaretDown size={15} />
                                          </button>
                                        </div>
                                      </div>

                                      <IssueMarkLines
                                        messages={issueMarks.byLesson.get(
                                          les.id,
                                        )}
                                        className="px-4 pb-3 max-[768px]:px-3"
                                      />

                                      {(isExpanded ||
                                        shouldKeepEditorMounted) && (
                                        <div
                                          aria-hidden={!isExpanded}
                                          className={
                                            isExpanded
                                              ? undefined
                                              : "hidden"
                                          }
                                        >
                                          {les.isPendingCreation ? (
                                            <div className="flex min-h-48 items-center justify-center border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] px-5 py-8">
                                              <div className="flex items-center gap-2 text-(--muted) text-[calc(0.86rem*var(--le-scale,1))] font-semibold">
                                                <CircleNotch
                                                  size={16}
                                                  className="animate-spin text-(--accent-ink,var(--accent))"
                                                />
                                                Creating lesson...
                                              </div>
                                            </div>
                                          ) : shouldKeepEditorMounted ? (
                                            <div className="border-t border-[color-mix(in_srgb,var(--text)_8%,transparent)] bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] px-5 py-5 max-[768px]:p-[14px_12px_16px]">
                                              <LessonStudioEditor
                                                ref={
                                                  lessonEditorRef
                                                }
                                                hideHeader
                                                sectionNumber={
                                                  sections.findIndex(
                                                    (item) =>
                                                      item.id ===
                                                      sec.id,
                                                  ) + 1
                                                }
                                                sectionTitle={
                                                  sec.title
                                                }
                                                lessonNumber={
                                                  lesIndex + 1
                                                }
                                                playbackLessonNumber={getCourseWideLessonNumber(
                                                  sections,
                                                  les.id,
                                                )}
                                                lessonTitle={
                                                  les.title
                                                }
                                                courseSlug={
                                                  editorData?.course
                                                    ?.slug
                                                }
                                                courseTitle={
                                                  courseTitle ||
                                                  undefined
                                                }
                                                contentType={lessonContentKindOf(
                                                  les.contentType,
                                                )}
                                                isPublished={
                                                  les.isPublished !==
                                                  false
                                                }
                                                isPreview={
                                                  les.isPreview ===
                                                  true
                                                }
                                                playbackSuspended={
                                                  !isExpanded
                                                }
                                                mediaInfo={getLessonMediaInfo(les)}
                                                {...lessonThumbnailProps(les)}
                                                filledContentTypes={getFilledContentTypes(les)}
                                                savedContentType={les.initialState?.contentType ?? les.contentType}
                                                onRemoveMedia={uploadsLessonMedia ? () => handleLessonContentRemoved(sec.id, les.id) : undefined}
                                                onNotice={(message) =>
                                                  setToastMessage({ message, type: "error" })
                                                }
                                                onFieldsChange={(patch) => handleUpdateLesson(sec.id, les.id, liftLessonFields(patch))}
                                                loadFileLink={currentCourseId ? (kind) => coursesService.getLessonContentLink(currentCourseId, les.id, kind).then((link) => link.url) : undefined}
                                                readingBody={les.readingBody ?? ""}
                                                onReadingChange={(readingBody) => handleUpdateLesson(sec.id, les.id, { readingBody })}
                                                documentPreview={(() => { const pdfId = currentCourseId ? findLessonContent(les, "document")?.mediaId : null; return currentCourseId && pdfId ? (<Suspense fallback={null}><LessonPdfReading courseId={currentCourseId} lessonId={les.id} fileKey={pdfId} renderText={(text) => <p className="m-0 whitespace-pre-wrap">{text}</p>} loadFile={loadLessonDocumentPreview(currentCourseId, les.id)} /></Suspense>) : undefined; })()}
                                                resources={les.resources.map(
                                                  (resource) => ({
                                                    id: resource.id,
                                                    name: resource.name,
                                                    type: resource.type,
                                                    size: resource.size,
                                                    mediaAssetId:
                                                      resource.mediaAssetId,
                                                  }),
                                                )}
                                                isSaving={
                                                  savingLessonId ===
                                                  les.id
                                                }
                                                canEditDetails={editsLessonDetails}
                                                canEditContent={editsLessonContent}
                                                canPublish={publishesLessons}
                                                onBack={() => {
                                                  setExpanded(
                                                    false,
                                                  );
                                                  setEditorOpen(
                                                    false,
                                                  );
                                                }}
                                                onCancel={(draft) => {
                                                  // An unsaved description goes; resources saved at once stay.
                                                  handleCancelLessonDescriptionEdit(
                                                    sec.id,
                                                    les.id,
                                                  );
                                                  handleCancelLessonDraft(
                                                    sec.id,
                                                    les.id,
                                                    draft,
                                                  );
                                                }}
                                                onSave={async (
                                                  payload,
                                                ) => {
                                                  handleUpdateLesson(
                                                    sec.id,
                                                    les.id,
                                                    {
                                                      title:
                                                        payload.title,
                                                      contentType:
                                                        payload.contentType,
                                                      isPublished:
                                                        payload.isPublished,
                                                      isPreview:
                                                        payload.isPreview,
                                                    },
                                                  );
                                                  const saved =
                                                    await persistLesson(
                                                      sec.id,
                                                      les.id,
                                                      {
                                                        collapseOnSuccess: false,
                                                      },
                                                    );
                                                  if (saved) {
                                                    setToastMessage(
                                                      lessonSaveToast(saved),
                                                    );
                                                    // The card stays open with its editor, so Save
                                                    // and Cancel stay too: closing the editor here
                                                    // left the editor showing without them.
                                                  }
                                                }}
                                                onContentTypeChange={(
                                                  contentType,
                                                ) => {
                                                  handleUpdateLesson(
                                                    sec.id,
                                                    les.id,
                                                    {
                                                      contentType,
                                                    },
                                                  );
                                                }}
                                                onMediaAttached={uploadsLessonMedia ? (
                                                  mediaAssetId,
                                                ) =>
                                                  handleLessonMediaAttached(
                                                    sec.id,
                                                    les.id,
                                                    mediaAssetId,
                                                  ) : undefined
                                                }
                                                youtubeImport={importsFromYoutube ? getYoutubeImportTarget(
                                                  currentCourseId,
                                                  les.id,
                                                  les.isPendingCreation,
                                                ) : null}
                                                lessonId={les.id}
                                                onVideoUploadActiveChange={(active) =>
                                                  setLessonVideoUploadActive(les.id, active)
                                                }
                                                onProcessingComplete={() =>
                                                  handleLessonProcessingComplete()
                                                }
                                                onUploadMedia={uploadsLessonMedia ? async (
                                                  file,
                                                ) => {
                                                  try {
                                                    const mediaAssetId = await uploadLessonContentFile(
                    lessonUploadKind(les.contentType),
                    file,
                  );
                                                    const attached =
                                                      await handleLessonMediaAttached(
                                                        sec.id,
                                                        les.id,
                                                        mediaAssetId,
                                                      );
                                                    // A failed attach has already shown its own error.
                                                    if (!attached)
                                                      return;
                                                    setToastMessage({
                                                      message: "File uploaded and attached.",
                                                      type: "success",
                                                    });
                                                  } catch (err: unknown) {
                                                    setToastMessage({ message: err instanceof
                                                        Error
                                                        ? err.message
                                                        : "Media upload failed.", type: "error" });
                                                  }
                                                } : undefined}
                                                descriptionSection={
                                                  <LessonDescriptionPart
                                                    layout="card"
                                                    lessonId={les.id}
                                                    disabled={
                                                      !editsLessonDetails ||
                                                      les.isPendingCreation ||
                                                      savingLessonId ===
                                                        les.id
                                                    }
                                                    draft={les}
                                                    onDraftChange={(
                                                      patch,
                                                    ) =>
                                                      handleUpdateLesson(
                                                        sec.id,
                                                        les.id,
                                                        patch,
                                                      )
                                                    }
                                                  />
                                                }
                                                resourcesSection={
                                                  <LessonResourcesPart
                                                    layout="card"
                                                    courseId={
                                                      currentCourseId
                                                    }
                                                    lessonId={
                                                      les.id
                                                    }
                                                    resources={
                                                      les.resources
                                                    }
                                                    disabled={
                                                      !editsSections ||
                                                      les.isPendingCreation ||
                                                      createLessonResourceMutation.isPending ||
                                                      deleteLessonResourceMutation.isPending
                                                    }
                                                    onCreateResource={(
                                                      payload,
                                                    ) =>
                                                      handleCreateLessonResource(
                                                        les.id,
                                                        payload,
                                                      )
                                                    }
                                                    onResourceAdded={(
                                                      resource,
                                                    ) =>
                                                      handleLessonResourceAdded(
                                                        sec.id,
                                                        les.id,
                                                        resource,
                                                      )
                                                    }
                                                    onDeleteResource={(
                                                      resourceId,
                                                    ) =>
                                                      handleDeleteLessonResource(
                                                        resourceId,
                                                      )
                                                    }
                                                    onResourceRemoved={(
                                                      resource,
                                                    ) =>
                                                      handleLessonResourceRemoved(
                                                        sec.id,
                                                        les.id,
                                                        resource,
                                                      )
                                                    }
                                                  />
                                                }
                                              />
                                            </div>
                                          ) : (
                                            <div
                                              className={`grid transition-[grid-template-rows] duration-280 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                                                isExpanded
                                                  ? "is-open grid-rows-[1fr]"
                                                  : "grid-rows-[0fr]"
                                              }`}
                                              draggable={false}
                                              onMouseDown={(e) =>
                                                e.stopPropagation()
                                              }
                                            >
                                              <div
                                                className={`min-h-0 overflow-hidden border-t border-transparent bg-[color-mix(in_srgb,var(--canvas)_75%,var(--surface))] transition-[padding,border-color] duration-280 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                                                  isExpanded
                                                    ? "px-5 pt-4 pb-5 border-t-[color-mix(in_srgb,var(--text)_8%,transparent)] max-[768px]:p-[14px_12px_16px]"
                                                    : "px-5 py-0 max-[768px]:p-0"
                                                }`}
                                              >
                                                <div className="grid grid-cols-1 gap-6 max-[768px]:gap-3.5">
                                                  {/* Lesson description stays below the lightweight lesson controls. */}
                                                  <div className="order-2 flex min-w-0 flex-col gap-4.5">
                                                    {isEditorOpen ? (
                                                      <div className="mb-3 flex flex-col gap-2">
                                                        <div className="flex items-center justify-between gap-3">
                                                          <label
                                                            id={`les-desc-label-${les.id}`}
                                                            className="text-(--text-secondary) text-[calc(0.84rem*var(--le-scale,1))] font-semibold"
                                                          >
                                                            Lesson
                                                            Description
                                                          </label>
                                                          <button
                                                            type="button"
                                                            className="inline-flex min-h-8 items-center rounded-[8px] border border-[color-mix(in_srgb,var(--text)_14%,transparent)] bg-transparent px-2.5 text-xs font-semibold text-(--muted) transition-colors hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)] hover:text-(--text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--accent)"
                                                            onMouseDown={(
                                                              e,
                                                            ) => {
                                                              e.preventDefault();
                                                              e.stopPropagation();
                                                            }}
                                                            onClick={(
                                                              e,
                                                            ) => {
                                                              e.stopPropagation();
                                                              handleCancelLessonDescriptionEdit(
                                                                sec.id,
                                                                les.id,
                                                              );
                                                              setEditorOpen(
                                                                false,
                                                              );
                                                            }}
                                                          >
                                                            Cancel
                                                          </button>
                                                        </div>
                                                        <div
                                                          className={
                                                            les.isPendingCreation
                                                              ? "opacity-60 pointer-events-none"
                                                              : ""
                                                          }
                                                          onBlur={(
                                                            e,
                                                          ) => {
                                                            if (
                                                              !e.currentTarget.contains(
                                                                e.relatedTarget as Node,
                                                              )
                                                            ) {
                                                              void handleLessonFieldBlur(
                                                                sec.id,
                                                                les.id,
                                                              );
                                                            }
                                                          }}
                                                        >
                                                          <LessonDescriptionPart
                                                            layout="card"
                                                            lessonId={les.id}
                                                            disabled={
                                                              les.isPendingCreation
                                                            }
                                                            draft={les}
                                                            onDraftChange={(
                                                              patch,
                                                            ) =>
                                                              handleUpdateLesson(
                                                                sec.id,
                                                                les.id,
                                                                patch,
                                                              )
                                                            }
                                                          />
                                                        </div>
                                                      </div>
                                                    ) : (
                                                      <LessonDescriptionPreview
                                                        description={
                                                          les.description
                                                        }
                                                        onEdit={() => {
                                                          setEditorOpen(
                                                            true,
                                                          );
                                                          onLessonEditorOpen(
                                                            les.id,
                                                          );
                                                        }}
                                                      />
                                                    )}
                                                  </div>

                                                  {/* Right column */}
                                                  <div className="order-1 flex min-w-0 flex-col gap-4.5">
                                                    {/* Content Type Selector */}
                                                    <div
                                                      inert={!editsLessonContent}
                                                      className="flex flex-col gap-2 mb-4"
                                                    >
                                                      <label className="text-(--text-secondary) text-[calc(0.84rem*var(--le-scale,1))] font-semibold">
                                                        Content Type
                                                        {""}
                                                        <span className="text-(--danger) ml-0.5">
                                                          *
                                                        </span>
                                                      </label>
                                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                                        <div
                                                          className={`relative flex items-center gap-2.5 border rounded-[10px] px-3 py-2.5 text-left transition-[border-color,background-color] duration-150 ease-out ${
                                                            les.isPendingCreation
                                                              ? "opacity-60 cursor-not-allowed"
                                                              : "cursor-pointer hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)]"
                                                          } ${
                                                            les.contentType ===
                                                            "video"
                                                              ? "is-selected border-(--accent) bg-[color-mix(in_srgb,var(--accent)_10%,var(--surface))]"
                                                              : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--surface)_80%,transparent)]"
                                                          }`}
                                                          onClick={() => {
                                                            if (
                                                              les.isPendingCreation
                                                            )
                                                              return;
                                                            void handleLessonDiscreteChange(
                                                              sec.id,
                                                              les.id,
                                                              {
                                                                contentType:
                                                                  "video",
                                                              },
                                                            );
                                                          }}
                                                        >
                                                          <div
                                                            className={`flex w-4 h-4 shrink-0 items-center justify-center rounded-full border-[1.5px] ${les.contentType === "video" ? "border-(--accent)" : "border-(--muted)"}`}
                                                          >
                                                            {les.contentType ===
                                                              "video" && (
                                                              <div className="w-1.5 h-1.5 rounded-full bg-(--accent)" />
                                                            )}
                                                          </div>
                                                          <div className="flex items-center justify-center text-(--accent-ink,var(--accent))">
                                                            <Video
                                                              size={
                                                                16
                                                              }
                                                              weight="fill"
                                                            />
                                                          </div>
                                                          <div className="flex flex-col min-w-0">
                                                            <span className="text-(--text) text-[calc(0.82rem*var(--le-scale,1))] font-bold leading-tight truncate">
                                                              Video
                                                            </span>
                                                            <span className="text-(--muted) text-[calc(0.70rem*var(--le-scale,1))] truncate">
                                                              Video
                                                              lesson
                                                            </span>
                                                          </div>
                                                        </div>

                                                        <div
                                                          className={`relative flex items-center gap-2.5 border rounded-[10px] px-3 py-2.5 text-left transition-[border-color,background-color] duration-150 ease-out ${
                                                            les.isPendingCreation
                                                              ? "opacity-60 cursor-not-allowed"
                                                              : "cursor-pointer hover:bg-[color-mix(in_srgb,var(--text)_6%,transparent)]"
                                                          } ${
                                                            les.contentType ===
                                                            "document"
                                                              ? "is-selected border-(--accent) bg-[color-mix(in_srgb,var(--accent)_10%,var(--surface))]"
                                                              : "border-[color-mix(in_srgb,var(--text)_12%,transparent)] bg-[color-mix(in_srgb,var(--surface)_80%,transparent)]"
                                                          }`}
                                                          onClick={() => {
                                                            if (
                                                              les.isPendingCreation
                                                            )
                                                              return;
                                                            void handleLessonDiscreteChange(
                                                              sec.id,
                                                              les.id,
                                                              {
                                                                contentType:
                                                                  "document",
                                                              },
                                                            );
                                                          }}
                                                        >
                                                          <div
                                                            className={`flex w-4 h-4 shrink-0 items-center justify-center rounded-full border-[1.5px] ${les.contentType === "document" ? "border-(--accent)" : "border-(--muted)"}`}
                                                          >
                                                            {les.contentType ===
                                                              "document" && (
                                                              <div className="w-1.5 h-1.5 rounded-full bg-(--accent)" />
                                                            )}
                                                          </div>
                                                          <div className="flex items-center justify-center text-(--accent-ink,var(--accent))">
                                                            <FileText
                                                              size={
                                                                16
                                                              }
                                                              weight="fill"
                                                            />
                                                          </div>
                                                          <div className="flex flex-col min-w-0">
                                                            <span className="text-(--text) text-[calc(0.82rem*var(--le-scale,1))] font-bold leading-tight truncate">
                                                              Document
                                                            </span>
                                                            <span className="text-(--muted) text-[calc(0.70rem*var(--le-scale,1))] truncate">
                                                              PDF /
                                                              Reading
                                                            </span>
                                                          </div>
                                                        </div>
                                                      </div>
                                                    </div>

                                                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                                      {/* Content Source Controls (Video or Document) */}
                                                      <div className="flex flex-col gap-2 mb-0">
                                                        <label className="text-(--text-secondary) text-[calc(0.84rem*var(--le-scale,1))] font-semibold">
                                                          {les.contentType ===
                                                          "video"
                                                            ? "Video Source"
                                                            : "Document / PDF Source"}
                                                          <span className="text-(--danger) ml-0.5">
                                                            *
                                                          </span>
                                                        </label>
                                                        {les.contentType ===
                                                        "video" ? (
                                                          <LessonVideoUpload
                                                            uploadKey={les.id}
                                                            uploadTitle={les.title}
                                                            attachWhileProcessing
                                                            mediaAssetId={
                                                              les.contentMediaId
                                                            }
                                                            disabled={
                                                              !uploadsLessonMedia ||
                                                              les.isPendingCreation
                                                            }
                                                            onMediaAttached={(
                                                              mediaAssetId,
                                                            ) =>
                                                              handleLessonMediaAttached(
                                                                sec.id,
                                                                les.id,
                                                                mediaAssetId,
                                                              )
                                                            }
                                                            youtubeImport={importsFromYoutube ? getYoutubeImportTarget(
                                                              currentCourseId,
                                                              les.id,
                                                              les.isPendingCreation,
                                                            ) : null}
                                                            onActiveChange={(active) =>
                                                              setLessonVideoUploadActive(les.id, active)
                                                            }
                                                            onProcessingComplete={() =>
                                                              handleLessonProcessingComplete()
                                                            }
                                                          />
                                                        ) : (
                                                          <div className="flex items-center gap-2 max-[768px]:w-full max-[768px]:flex max-[768px]:gap-2">
                                                            <button
                                                              type="button"
                                                              disabled={
                                                                les.isPendingCreation
                                                              }
                                                              style={{
                                                                fontSize:
                                                                  "0.80rem",
                                                                fontWeight: 700,
                                                                height:
                                                                  "34px",
                                                                borderRadius:
                                                                  "8px",
                                                                gap: "6px",
                                                                paddingLeft:
                                                                  "16px",
                                                                paddingRight:
                                                                  "16px",
                                                              }}
                                                              className="inline-flex items-center justify-center border-none text-(--on-accent,#ffffff) bg-(--accent) cursor-pointer shadow-[0_3px_10px_var(--accent-shadow)] transition-all duration-150 ease-out hover:bg-(--accent-hover,var(--accent)) hover:shadow-[0_4px_14px_var(--accent-shadow)] disabled:opacity-60 disabled:cursor-not-allowed max-[768px]:flex-1 max-[768px]:justify-center max-[768px]:whitespace-nowrap"
                                                            >
                                                              <UploadSimple
                                                                size={
                                                                  15
                                                                }
                                                              />
                                                              Upload
                                                            </button>
                                                            <button
                                                              type="button"
                                                              disabled={
                                                                les.isPendingCreation
                                                              }
                                                              style={{
                                                                fontSize:
                                                                  "0.80rem",
                                                                fontWeight: 500,
                                                                height:
                                                                  "34px",
                                                                borderRadius:
                                                                  "8px",
                                                                gap: "6px",
                                                                paddingLeft:
                                                                  "14px",
                                                                paddingRight:
                                                                  "14px",
                                                              }}
                                                              className="inline-flex items-center border border-[color-mix(in_srgb,var(--text)_14%,transparent)] text-(--text) bg-[color-mix(in_srgb,var(--text)_5%,transparent)] cursor-pointer transition-all duration-150 hover:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] disabled:opacity-60 disabled:cursor-not-allowed max-[768px]:flex-1 max-[768px]:justify-center max-[768px]:whitespace-nowrap"
                                                            >
                                                              <FileText
                                                                size={
                                                                  15
                                                                }
                                                                className="text-(--text-secondary)"
                                                              />
                                                              Select
                                                              from
                                                              Media
                                                            </button>
                                                          </div>
                                                        )}
                                                      </div>

                                                      {/* Lesson Publishing Status */}
                                                      <div className="flex flex-col gap-2 mb-0">
                                                        <label className="text-(--text-secondary) text-[calc(0.84rem*var(--le-scale,1))] font-semibold">
                                                          Publishing
                                                          Status
                                                        </label>
                                                        <ThemedSelect
                                                          value={
                                                            les.isPublished !==
                                                            false
                                                              ? "published"
                                                              : "draft"
                                                          }
                                                          onValueChange={(
                                                            value,
                                                          ) => {
                                                            if (
                                                              les.isPendingCreation
                                                            )
                                                              return;
                                                            void handleLessonDiscreteChange(
                                                              sec.id,
                                                              les.id,
                                                              {
                                                                isPublished:
                                                                  value ===
                                                                  "published",
                                                              },
                                                            );
                                                          }}
                                                          options={[
                                                            [
                                                              "published",
                                                              "Published",
                                                            ],
                                                            [
                                                              "draft",
                                                              "Draft",
                                                            ],
                                                          ]}
                                                          disabled={
                                                            !publishesLessons ||
                                                            les.isPendingCreation
                                                          }
                                                          ariaLabel="Publishing status"
                                                          triggerClassName="!h-9 !w-full !rounded-[8px] !border !border-[color-mix(in_srgb,var(--text)_12%,transparent)] !px-3 !text-[calc(0.84rem*var(--le-scale,1))] !text-(--text) !bg-[color-mix(in_srgb,var(--surface)_80%,transparent)] font-semibold disabled:!opacity-60"
                                                        />
                                                      </div>
                                                    </div>

                                                    {/* Free Preview Toggle */}
                                                    <div
                                                      className={`flex items-center justify-between border border-[color-mix(in_srgb,var(--text)_10%,transparent)] rounded-[8px] px-3 py-2 bg-[color-mix(in_srgb,var(--canvas)_40%,var(--surface))] mb-3 ${les.isPendingCreation ? "opacity-60 pointer-events-none" : ""}`}
                                                    >
                                                      <div className="pr-3">
                                                        <strong className="block mb-0.5 text-(--text) text-[calc(0.88rem*var(--le-scale,1))] font-[650]">
                                                          Free
                                                          Preview
                                                        </strong>
                                                        <p className="m-0 text-(--muted) text-[calc(0.78rem*var(--le-scale,1))]">
                                                          Allow
                                                          prospective
                                                          students
                                                          to view
                                                          this
                                                          lesson
                                                          before
                                                          enrolling
                                                          or
                                                          purchasing.
                                                        </p>
                                                      </div>
                                                      <SettingsToggle
                                                        checked={
                                                          les.isPreview ===
                                                          true
                                                        }
                                                        onChange={(
                                                          checked,
                                                        ) => {
                                                          if (
                                                            les.isPendingCreation
                                                          )
                                                            return;
                                                          void handleLessonDiscreteChange(
                                                            sec.id,
                                                            les.id,
                                                            {
                                                              isPreview:
                                                                checked,
                                                            },
                                                          );
                                                        }}
                                                        label="Toggle Free Preview"
                                                        className={
                                                          SWITCH_PHONE_TOUCH
                                                        }
                                                        disabled={
                                                          !editsLessonDetails
                                                        }
                                                      />
                                                    </div>

                                                    {/* Lesson Resources */}
                                                    <LessonResourcesPart
                                                      layout="card"
                                                      courseId={
                                                        currentCourseId
                                                      }
                                                      lessonId={
                                                        les.id
                                                      }
                                                      resources={
                                                        les.resources
                                                      }
                                                      disabled={
                                                        !editsSections ||
                                                        les.isPendingCreation ||
                                                        createLessonResourceMutation.isPending ||
                                                        deleteLessonResourceMutation.isPending
                                                      }
                                                      onCreateResource={(
                                                        payload,
                                                      ) =>
                                                        handleCreateLessonResource(
                                                          les.id,
                                                          payload,
                                                        )
                                                      }
                                                      onResourceAdded={(
                                                        resource,
                                                      ) =>
                                                        handleLessonResourceAdded(
                                                          sec.id,
                                                          les.id,
                                                          resource,
                                                        )
                                                      }
                                                      onDeleteResource={(
                                                        resourceId,
                                                      ) =>
                                                        handleDeleteLessonResource(
                                                          resourceId,
                                                        )
                                                      }
                                                      onResourceRemoved={(
                                                        resource,
                                                      ) =>
                                                        handleLessonResourceRemoved(
                                                          sec.id,
                                                          les.id,
                                                          resource,
                                                        )
                                                      }
                                                    />
                                                  </div>
                                                </div>

                                              </div>
                                            </div>
                                          )}
                                        </div>
                                      )}
                                    </>
                                  </div>
                                );
                              }}
                            />
                            {isDropAfter && <LessonDropIndicator />}
                          </Fragment>
                        );
                      }}
                    />
                  )}
                  {sec.isExpanded &&
                    lessonDropTarget?.sectionId === sec.id &&
                    lessonDropTarget.lessonId === null && (
                      <div className={sec.lessons.length > 0 ? "mt-2.5" : ""}>
                        <LessonDropIndicator />
                      </div>
                    )}

                  {/* Add Lesson Action */}
                  <div hidden={!addsLessons} className="mt-2.5">
                    <DashedAddRow
                      icon={Plus}
                      busy={
                        creatingLessonSectionId === sec.id ? (
                          <CircleNotch
                            size={14}
                            className="animate-spin text-(--accent-ink,var(--accent))"
                          />
                        ) : undefined
                      }
                      disabled={
                        sec.isPendingCreation ||
                        creatingLessonSectionId === sec.id ||
                        createLessonMutation.isPending
                      }
                      onClick={() => handleAddLesson(sec.id)}
                    >
                      {creatingLessonSectionId === sec.id
                        ? "Adding Lesson..."
                        : "Add Lesson"}
                    </DashedAddRow>
                  </div>
                </div>
              </div>
            </div>
          ))
        )}
        {sections.length > 0 ? (
          <AddSectionButton
            place="row"
            creatorId={editorData?.course?.creatorId}
            creating={
              isCreatingSection ||
              createSectionMutation.isPending ||
              createCourseMutation.isPending
            }
            busy={isReorderingSections || reorderSectionsMutation.isPending}
            onAdd={() => void handleAddSection()}
          />
        ) : null}
      </div>
    )
  );
}
