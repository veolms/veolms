import type { RefObject, Dispatch, SetStateAction } from "react";
import type { LessonEditorDraft } from "../../curriculum";
import type {
  RefetchOptions,
  QueryObserverResult,
  UseMutationResult,
} from "@tanstack/react-query";
import type {
  CreateCourseSectionRequest,
  CreateCourseLessonRequest,
  LessonContentKind,
  LessonContentsResponse,
  UpdateCourseLessonRequest,
} from "@veolms/contracts";
import { useSetLessonContent } from "../../../services/courses/courses.mutations";
import {
  LESSON_CHANGED_MESSAGE,
  useLessonSave,
} from "../../lesson-edit/useLessonSave";
import { buildLessonChanges } from "../../lesson-edit/buildLessonChanges";
import {
  LESSON_FIELD_KEPT,
  type LessonPageFields,
} from "../../lesson-edit/useLessonEditDraft";
import { clearVideoPlaybackBootstrapCache } from "../../../learning/videoPlaybackBootstrap";
import {
  type CurriculumLessonItem,
  type CurriculumSectionItem,
  getLessonInitialState,
  isLessonDirty,
} from "../curriculumItems";
import type {
  PersistLessonOptions,
  PersistLessonResult,
} from "../editorLocalTypes";
import type { ApiError } from "../../../lib/api-error";
import type { CourseToast } from "../courseToast";
import { cancelKeptUpload } from "../../../store/lessonVideoUploadKeeper";
import { LESSON_FIELD_PATHS, useRestoreHold } from "./useKeptCourseForms";

export interface UseLessonHandlersArgs {
  onLessonCreated: (sectionId: string, lessonId: string) => void;
  /** A lesson's file was attached or removed, or its video finished. */
  onMediaChanged?: () => void;
  currentCourseId: string | null;
  currentCourseIdRef: RefObject<string | null>;
  refetchEditor: (options?: RefetchOptions) => Promise<
    QueryObserverResult<
      {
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
                              | "processing"
                              | "failed"
                              | "uploaded"
                              | "ready";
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
      },
      ApiError
    >
  >;
  refetchPreview: (options?: RefetchOptions) => Promise<
    QueryObserverResult<
      {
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
                              | "processing"
                              | "failed"
                              | "uploaded"
                              | "ready";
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
      },
      ApiError
    >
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
  createSectionMutation: UseMutationResult<
    { id: string; title: string },
    ApiError,
    { courseId: string; payload: CreateCourseSectionRequest },
    unknown
  >;
  createLessonMutation: UseMutationResult<
    { id: string },
    ApiError,
    { courseId: string; sectionId: string; payload: CreateCourseLessonRequest },
    unknown
  >;
  updateLessonMutation: UseMutationResult<
    { success: boolean },
    ApiError,
    { courseId: string; lessonId: string; payload: UpdateCourseLessonRequest },
    unknown
  >;
  deleteLessonMutation: UseMutationResult<
    { success: boolean },
    ApiError,
    { courseId: string; lessonId: string },
    unknown
  >;
  creatingLessonSectionId: string | null;
  setCreatingLessonSectionId: Dispatch<SetStateAction<string | null>>;
  setSavingLessonId: Dispatch<SetStateAction<string | null>>;
  setDeletingLessonId: Dispatch<SetStateAction<string | null>>;
  sections: CurriculumSectionItem[];
  setSections: Dispatch<SetStateAction<CurriculumSectionItem[]>>;
  sectionsRef: RefObject<CurriculumSectionItem[]>;
  lessonTitleDraftsRef: RefObject<Map<string, string>>;
  inFlightLessonSavesRef: RefObject<Map<string, Promise<boolean>>>;
  isSavingAllDirtyLessonsRef: RefObject<boolean>;
  clearCurriculumItemStatus: (itemId: string) => void;
  markCurriculumItemSaved: (itemId: string) => void;
  markCurriculumItemFailed: (itemId: string) => void;
  setToastMessage: Dispatch<SetStateAction<CourseToast | null>>;
  setDeleteModalState: Dispatch<
    SetStateAction<{
      isOpen: boolean;
      title: string;
      message: string;
      onConfirm: () => void;
    }>
  >;
}

export interface UseLessonHandlersResult {
  handleAddLesson: (sectionId: string) => Promise<void>;
  handleDeleteLesson: (sectionId: string, lessonId: string) => void;
  handleUpdateLesson: (
    sectionId: string,
    lessonId: string,
    updates: Partial<CurriculumLessonItem>,
  ) => void;
  handleCancelLessonDraft: (
    sectionId: string,
    lessonId: string,
    draft: LessonEditorDraft,
  ) => void;
  persistLesson: (
    sectionId: string,
    lessonId: string,
    options?: PersistLessonOptions,
  ) => Promise<PersistLessonResult>;
  handleLessonFieldBlur: (sectionId: string, lessonId: string) => Promise<void>;
  handleStartEditLessonTitle: (sectionId: string, lessonId: string) => void;
  handleCancelEditLessonTitle: (sectionId: string, lessonId: string) => void;
  handleLessonTitleBlur: (sectionId: string, lessonId: string) => Promise<void>;
  handleCancelLessonDescriptionEdit: (
    sectionId: string,
    lessonId: string,
  ) => void;
  handleLessonDiscreteChange: (
    sectionId: string,
    lessonId: string,
    updates: Partial<CurriculumLessonItem>,
  ) => Promise<boolean>;
  handleLessonMediaAttached: (
    sectionId: string,
    lessonId: string,
    mediaAssetId: string,
  ) => Promise<boolean>;
  /** Removes what the kind being edited holds (its file stays in the library). */
  handleLessonContentRemoved: (
    sectionId: string,
    lessonId: string,
  ) => Promise<boolean>;
  handleLessonProcessingComplete: () => Promise<void>;
  saveAllDirtyLessons: (explicitCourseId?: string | null) => Promise<boolean>;
  handleToggleLessonExpand: (
    sectionId: string,
    lessonId: string,
    nextExpanded?: boolean,
  ) => Promise<boolean>;
}

export function useLessonHandlers({
  onLessonCreated,
  onMediaChanged,
  currentCourseId,
  currentCourseIdRef,
  refetchEditor,
  refetchPreview,
  createCourseMutation,
  createSectionMutation,
  createLessonMutation,
  deleteLessonMutation,
  creatingLessonSectionId,
  setCreatingLessonSectionId,
  setSavingLessonId,
  setDeletingLessonId,
  sections,
  setSections,
  sectionsRef,
  lessonTitleDraftsRef,
  inFlightLessonSavesRef,
  isSavingAllDirtyLessonsRef,
  clearCurriculumItemStatus,
  markCurriculumItemSaved,
  markCurriculumItemFailed,
  setToastMessage,
  setDeleteModalState,
}: UseLessonHandlersArgs): UseLessonHandlersResult {
  const isRestoreHeld = useRestoreHold();
  const setLessonContentMutation = useSetLessonContent();
  const { save: saveLesson } = useLessonSave(currentCourseId);

  /** The lesson as it is now, which a handler awaiting a request may outlive. */
  const findLatestLesson = (sectionId: string, lessonId: string) =>
    (sectionsRef.current || sections)
      .find((section) => section.id === sectionId)
      ?.lessons.find((item) => item.id === lessonId);

  /**
   * Takes in the server's account of every kind's content after a change:
   * the kinds' files, and the media learners are shown (saved, so the
   * lesson's initial state has it too).
   */
  const applyLessonContents = (
    sectionId: string,
    lessonId: string,
    response: LessonContentsResponse,
  ) => {
    const latest = findLatestLesson(sectionId, lessonId);
    const savedMediaChanged =
      (latest?.initialState?.contentMediaId ?? null) !==
      response.contentMediaId;
    handleUpdateLesson(sectionId, lessonId, {
      contents: response.contents,
      ...(savedMediaChanged
        ? {
            contentMediaId: response.contentMediaId,
            ...(latest?.initialState
              ? {
                  initialState: {
                    ...latest.initialState,
                    contentMediaId: response.contentMediaId,
                  },
                }
              : {}),
          }
        : {}),
    });
  };

  // Lesson actions
  const handleAddLesson = async (sectionId: string) => {
    if (
      creatingLessonSectionId ||
      createLessonMutation.isPending ||
      createCourseMutation.isPending ||
      createSectionMutation.isPending
    ) {
      return;
    }

    const sec = sections.find((s) => s.id === sectionId);
    if (!sec || sec.isPendingCreation) return;

    const tempLessonId = `temp-les-${Date.now()}`;
    const newLessonTitle = `New Lesson ${sec.lessons.length + 1}`;
    const optimisticLesson: CurriculumLessonItem = {
      id: tempLessonId,
      title: newLessonTitle,
      description: "",
      contentType: "video" as const,
      contentTypeSelected: true,
      isExpanded: true,
      isPublished: true,
      isPreview: false,
      contentMediaId: null,
      isPendingCreation: true,
      initialState: {
        title: newLessonTitle,
        description: "",
        contentType: "video",
        isPublished: true,
        isPreview: false,
      },
      resources: [],
    };

    // Show temporary lesson immediately
    setSections((prev) =>
      prev.map((s) => {
        if (s.id !== sectionId) return s;
        return {
          ...s,
          lessons: [
            ...s.lessons.map((l) => ({ ...l, isExpanded: false })),
            optimisticLesson,
          ],
        };
      }),
    );
    setCreatingLessonSectionId(sectionId);
    let targetCourseId = currentCourseId;

    if (!targetCourseId) {
      setSections((prev) =>
        prev.map((s) =>
          s.id === sectionId
            ? {
                ...s,
                lessons: s.lessons.filter((l) => l.id !== tempLessonId),
              }
            : s,
        ),
      );
      setToastMessage({
        message: "Please enter a course title on the Basics tab first.",
        type: "error",
      });
      setCreatingLessonSectionId(null);
      return;
    }

    let targetSectionId = sectionId;
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        targetSectionId,
      )
    ) {
      try {
        const createdSection = await createSectionMutation.mutateAsync({
          courseId: targetCourseId,
          payload: { title: sec.title },
        });
        targetSectionId = createdSection.id;
        setSections((prev) =>
          prev.map((s) =>
            s.id === sectionId ? { ...s, id: targetSectionId } : s,
          ),
        );
      } catch (err: unknown) {
        // Rollback temporary lesson
        setSections((prev) =>
          prev.map((s) =>
            s.id === sectionId
              ? {
                  ...s,
                  lessons: s.lessons.filter((l) => l.id !== tempLessonId),
                }
              : s,
          ),
        );
        const errorMsg =
          (err as { message?: string })?.message ||
          "Failed to create section on server.";
        setToastMessage({ message: errorMsg, type: "error" });
        setCreatingLessonSectionId(null);
        return;
      }
    }

    try {
      const createdLesson = await createLessonMutation.mutateAsync({
        courseId: targetCourseId,
        sectionId: targetSectionId,
        payload: {
          title: newLessonTitle,
          contentType: "video",
          description: "",
        },
      });

      // Replace temporary ID with real backend UUID
      setSections((prev) =>
        prev.map((s) => {
          if (s.id !== targetSectionId && s.id !== sectionId) return s;
          const hasServerLesson = s.lessons.some(
            (l) => l.id === createdLesson.id,
          );
          if (hasServerLesson) {
            return {
              ...s,
              id: targetSectionId,
              lessons: s.lessons
                .filter((l) => l.id !== tempLessonId)
                .map((l) =>
                  l.id === createdLesson.id
                    ? { ...l, isPendingCreation: false }
                    : l,
                ),
            };
          }
          return {
            ...s,
            id: targetSectionId,
            lessons: s.lessons.map((l) =>
              l.id === tempLessonId
                ? {
                    ...l,
                    id: createdLesson.id,
                    isPendingCreation: false,
                    initialState: l.initialState || {
                      title: l.title,
                      description: l.description || "",
                      contentType: l.contentType,
                      contentMediaId: l.contentMediaId ?? null,
                      isPublished:
                        l.isPublished !== undefined ? l.isPublished : true,
                      isPreview:
                        l.isPreview !== undefined ? l.isPreview : false,
                    },
                  }
                : l,
            ),
          };
        }),
      );
      onLessonCreated(targetSectionId, createdLesson.id);
    } catch (err: unknown) {
      // Rollback temporary lesson on failure
      setSections((prev) =>
        prev.map((s) => {
          if (s.id !== targetSectionId && s.id !== sectionId) return s;
          return {
            ...s,
            lessons: s.lessons.filter((l) => l.id !== tempLessonId),
          };
        }),
      );
      const errorMsg =
        (err as { message?: string })?.message || "Failed to create lesson.";
      setToastMessage({ message: errorMsg, type: "error" });
    } finally {
      setCreatingLessonSectionId(null);
    }
  };

  const handleDeleteLesson = (
    sectionId: string,
    lessonId: string,
    onDeleted?: () => void,
  ) => {
    const sec = sections.find((s) => s.id === sectionId);
    const les = sec?.lessons.find((l) => l.id === lessonId);
    if (!les) return;

    setDeleteModalState({
      isOpen: true,
      title: `Delete "${les.title}"?`,
      message: `Are you sure you want to delete lesson "${les.title}"? This action cannot be undone.`,
      onConfirm: async () => {
        if (
          currentCourseId &&
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
            lessonId,
          )
        ) {
          setDeletingLessonId(lessonId);
          try {
            await deleteLessonMutation.mutateAsync({
              courseId: currentCourseId,
              lessonId,
            });
            // A video still on its way to this lesson has nowhere to go.
            cancelKeptUpload(lessonId);
            setSections((prev) =>
              prev.map((s) => {
                if (s.id !== sectionId) return s;
                return {
                  ...s,
                  lessons: s.lessons.filter((l) => l.id !== lessonId),
                };
              }),
            );
            onDeleted?.();
            setToastMessage({
              message: `Lesson "${les.title}" deleted.`,
              type: "success",
            });
          } catch (err: unknown) {
            const errorMsg =
              (err as { message?: string })?.message ||
              "Failed to delete lesson.";
            setToastMessage({ message: errorMsg, type: "error" });
          } finally {
            setDeletingLessonId(null);
          }
        } else {
          setSections((prev) =>
            prev.map((s) => {
              if (s.id !== sectionId) return s;
              return {
                ...s,
                lessons: s.lessons.filter((l) => l.id !== lessonId),
              };
            }),
          );
          onDeleted?.();
        }
      },
    });
  };

  const handleUpdateLesson = (
    sectionId: string,
    lessonId: string,
    updates: Partial<CurriculumLessonItem>,
  ) => {
    clearCurriculumItemStatus(lessonId);
    const currentSections = sectionsRef.current || sections;
    const nextSections = currentSections.map((sec) => {
      if (sec.id !== sectionId) return sec;
      return {
        ...sec,
        lessons: sec.lessons.map((l) =>
          l.id === lessonId ? { ...l, ...updates } : l,
        ),
      };
    });
    sectionsRef.current = nextSections;
    setSections(nextSections);
  };

  const handleCancelLessonDraft = (
    sectionId: string,
    lessonId: string,
    draft: LessonEditorDraft,
  ) => {
    const currentSections = sectionsRef.current || sections;
    const currentLesson = currentSections
      .find((section) => section.id === sectionId)
      ?.lessons.find((lesson) => lesson.id === lessonId);
    if (!currentLesson) return;

    handleUpdateLesson(sectionId, lessonId, {
      title: draft.title,
      contentType: draft.contentType,
      contentMediaId: currentLesson.contentMediaId ?? null,
      isPublished: draft.isPublished,
      isPreview: draft.isPreview,
    });
  };

  /**
   * The lesson as a save may send it: a field put back from kept work and
   * not answered yet (Keep or Discard) stays as the server has it, so Save,
   * step changes and the like send the rest of the lesson and leave that
   * field on screen, still waiting for its answer.
   */
  const withoutHeldFields = (lesson: CurriculumLessonItem) => {
    const held = (
      Object.keys(LESSON_FIELD_KEPT) as (keyof LessonPageFields)[]
    ).filter((name) => isRestoreHeld(lesson.id, LESSON_FIELD_KEPT[name].path));
    if (held.length === 0) return lesson;
    const saved = getLessonInitialState(lesson);
    const sendable: CurriculumLessonItem = { ...lesson };
    for (const name of held) Object.assign(sendable, { [name]: saved[name] });
    // The kind's file goes with the kind.
    if (held.includes("contentType"))
      sendable.contentMediaId = saved.contentMediaId;
    return sendable;
  };

  const persistLesson = async (
    sectionId: string,
    lessonId: string,
    options?: PersistLessonOptions,
  ): Promise<PersistLessonResult> => {
    // If a save is already in-flight for this lesson, await it, then persist any subsequent edits
    const existingSave = inFlightLessonSavesRef.current.get(lessonId);
    if (existingSave) {
      await existingSave;
      return persistLesson(sectionId, lessonId, options);
    }

    const savePromise = (async (): Promise<PersistLessonResult> => {
      // 1. Find the freshest lesson draft
      const currentSections = sectionsRef.current || sections;
      const sec = currentSections.find((s) => s.id === sectionId);
      const found = sec?.lessons.find((l) => l.id === lessonId);
      if (!found || found.isPendingCreation) return false;
      const les = withoutHeldFields(found);
      // Held fields were left out: the save must not claim they were saved.
      const sentAll: PersistLessonResult = les === found ? true : "partly-held";

      // 2. Check whether it is dirty
      if (!isLessonDirty(les)) {
        return les === found ? true : "held";
      }

      // 3. Validate existing lesson title rules
      const trimmedTitle = les.title.trim();
      if (!trimmedTitle) {
        setToastMessage({
          message: "Lesson title cannot be empty.",
          type: "error",
        });
        return false;
      }

      // 4. Snapshot the exact payload being persisted
      const built = buildLessonChanges(les, getLessonInitialState(les));
      const { fields, readingChanged, movesLegacyReading, isEmpty } = built;
      const persistedSnapshot = built.snapshot;

      const targetCourseId = options?.explicitCourseId || currentCourseId;

      if (
        targetCourseId &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          lessonId,
        )
      ) {
        setSavingLessonId(lessonId);
        try {
          // The lesson, then the document's text (a switch to Doc first,
          // then its text), as one save that carries the details version.
          let savedContents = les.contents;
          let savedDetailsVersion = les.detailsVersion;
          if (!isEmpty) {
            const result = await saveLesson(
              { lessonId, ...fields },
              {
                detailsVersion: les.detailsVersion,
                courseId: targetCourseId,
              },
            );
            if (!result.ok) {
              // A first step may have saved: keep its version so a retry is
              // not refused as a change made elsewhere. The lesson's saved
              // state is untouched.
              const failedVersion = result.detailsVersion;
              if (failedVersion !== undefined) {
                setSections((prev) => {
                  const next = prev.map((s) =>
                    s.id !== sectionId
                      ? s
                      : {
                          ...s,
                          lessons: s.lessons.map((l) =>
                            l.id === lessonId
                              ? { ...l, detailsVersion: failedVersion }
                              : l,
                          ),
                        },
                  );
                  sectionsRef.current = next;
                  return next;
                });
              }
              // The unsaved fields stay in the lesson for another try.
              setToastMessage({
                message:
                  "changedElsewhere" in result
                    ? LESSON_CHANGED_MESSAGE
                    : result.error.message || "Failed to update lesson.",
                type: "error",
              });
              markCurriculumItemFailed(lessonId);
              return false;
            }
            savedDetailsVersion = result.detailsVersion ?? savedDetailsVersion;
            if (result.contents) savedContents = result.contents;
          }

          setSections((prev) => {
            const next = prev.map((s) => {
              if (s.id !== sectionId) return s;
              return {
                ...s,
                lessons: s.lessons.map((l) => {
                  if (l.id !== lessonId) return l;
                  return {
                    ...l,
                    isExpanded: options?.collapseOnSuccess
                      ? false
                      : l.isExpanded,
                    // A video attached while this save ran is newer than what
                    // was sent: keep it, do not put the old one back.
                    contentMediaId:
                      l.contentMediaId === found.contentMediaId
                        ? persistedSnapshot.contentMediaId
                        : l.contentMediaId,
                    contents:
                      l.contents === found.contents
                        ? savedContents
                        : l.contents,
                    detailsVersion: savedDetailsVersion,
                    // The server emptied the description. Clear it only while
                    // it still reads what was sent: one put back from kept
                    // work (held, not answered yet) stays for Keep or Discard,
                    // and one restored by Discard during the save is cleared.
                    ...(movesLegacyReading && les.description === l.description
                      ? { description: "" }
                      : {}),
                    initialState: {
                      ...persistedSnapshot,
                    },
                  };
                }),
              };
            });
            sectionsRef.current = next;
            return next;
          });

          markCurriculumItemSaved(lessonId);
          return sentAll;
        } catch (err: unknown) {
          const errorMsg =
            (err as { message?: string })?.message ||
            "Failed to update lesson.";
          setToastMessage({ message: errorMsg, type: "error" });
          markCurriculumItemFailed(lessonId);
          return false;
        } finally {
          setSavingLessonId(null);
        }
      } else {
        setSections((prev) => {
          const next = prev.map((s) => {
            if (s.id !== sectionId) return s;
            return {
              ...s,
              lessons: s.lessons.map((l) => {
                if (l.id !== lessonId) return l;
                return {
                  ...l,
                  isExpanded: options?.collapseOnSuccess ? false : l.isExpanded,
                  initialState: {
                    ...persistedSnapshot,
                  },
                };
              }),
            };
          });
          sectionsRef.current = next;
          return next;
        });
        return sentAll;
      }
    })();

    inFlightLessonSavesRef.current.set(lessonId, savePromise.then(Boolean));
    savePromise.finally(() => {
      inFlightLessonSavesRef.current.delete(lessonId);
    });

    return savePromise;
  };

  const handleSaveLesson = async (
    sectionId: string,
    lessonId: string,
  ): Promise<boolean> => {
    return Boolean(
      await persistLesson(sectionId, lessonId, {
        collapseOnSuccess: true,
        showCleanToast: true,
      }),
    );
  };

  const handleLessonFieldBlur = async (sectionId: string, lessonId: string) => {
    const currentSections = sectionsRef.current || sections;
    const sec = currentSections.find((s) => s.id === sectionId);
    const les = sec?.lessons.find((l) => l.id === lessonId);
    if (!les || les.isPendingCreation) return;
    if (!isLessonDirty(les)) return;
    // A field put back from kept work and not answered yet: a blur does not
    // send it, as Discard would come too late.
    if (isRestoreHeld(lessonId, LESSON_FIELD_PATHS)) return;

    await persistLesson(sectionId, lessonId, {
      collapseOnSuccess: false,
    });
  };

  const handleStartEditLessonTitle = (sectionId: string, lessonId: string) => {
    const currentSections = sectionsRef.current || sections;
    const lesson = currentSections
      .find((section) => section.id === sectionId)
      ?.lessons.find((item) => item.id === lessonId);
    if (!lesson || lesson.isPendingCreation) return;

    lessonTitleDraftsRef.current.set(lessonId, lesson.title);
    clearCurriculumItemStatus(lessonId);
    setSections((prev) =>
      prev.map((section) =>
        section.id !== sectionId
          ? section
          : {
              ...section,
              lessons: section.lessons.map((item) =>
                item.id === lessonId ? { ...item, isEditingTitle: true } : item,
              ),
            },
      ),
    );
  };

  const handleCancelEditLessonTitle = (sectionId: string, lessonId: string) => {
    const originalTitle = lessonTitleDraftsRef.current.get(lessonId);
    lessonTitleDraftsRef.current.delete(lessonId);
    setSections((prev) => {
      const next = prev.map((section) =>
        section.id !== sectionId
          ? section
          : {
              ...section,
              lessons: section.lessons.map((lesson) =>
                lesson.id === lessonId
                  ? {
                      ...lesson,
                      ...(originalTitle !== undefined
                        ? { title: originalTitle }
                        : {}),
                      isEditingTitle: false,
                    }
                  : lesson,
              ),
            },
      );
      sectionsRef.current = next;
      return next;
    });
  };

  const handleLessonTitleBlur = async (sectionId: string, lessonId: string) => {
    lessonTitleDraftsRef.current.delete(lessonId);
    await handleLessonFieldBlur(sectionId, lessonId);
    setSections((prev) =>
      prev.map((section) =>
        section.id !== sectionId
          ? section
          : {
              ...section,
              lessons: section.lessons.map((lesson) =>
                lesson.id === lessonId
                  ? { ...lesson, isEditingTitle: false }
                  : lesson,
              ),
            },
      ),
    );
  };

  const handleCancelLessonDescriptionEdit = (
    sectionId: string,
    lessonId: string,
  ) => {
    const currentSections = sectionsRef.current || sections;
    const lesson = currentSections
      .find((section) => section.id === sectionId)
      ?.lessons.find((item) => item.id === lessonId);
    if (!lesson) return;

    handleUpdateLesson(sectionId, lessonId, {
      description: lesson.initialState?.description || "",
    });
  };

  const handleLessonDiscreteChange = async (
    sectionId: string,
    lessonId: string,
    updates: Partial<CurriculumLessonItem>,
  ): Promise<boolean> => {
    const isContentTypeChange = Boolean(updates.contentType);
    handleUpdateLesson(sectionId, lessonId, updates);
    const currentSections = sectionsRef.current || sections;
    const sec = currentSections.find((s) => s.id === sectionId);
    const les = sec?.lessons.find((l) => l.id === lessonId);
    if (!les || les.isPendingCreation) return false;
    if (!isLessonDirty(les)) {
      if (isContentTypeChange) {
        handleUpdateLesson(sectionId, lessonId, {
          contentTypeSelected: true,
          pendingContentType: undefined,
        });
      }
      return true;
    }

    const persisted = await persistLesson(sectionId, lessonId, {
      collapseOnSuccess: false,
    });
    if (persisted && isContentTypeChange) {
      handleUpdateLesson(sectionId, lessonId, {
        contentTypeSelected: true,
        pendingContentType: undefined,
      });
    }
    return Boolean(persisted);
  };

  const handleLessonMediaAttached = async (
    givenSectionId: string,
    lessonId: string,
    mediaAssetId: string,
  ): Promise<boolean> => {
    // A save of this lesson that is still running would write its older
    // video over the new one (or make the attach fail as "changed at the
    // same time"). Attach after it.
    await inFlightLessonSavesRef.current.get(lessonId)?.catch(() => false);
    const currentSections = sectionsRef.current || sections;
    // The lesson may have been moved to another section while it uploaded.
    const owner =
      currentSections.find(
        (section) =>
          section.id === givenSectionId &&
          section.lessons.some((item) => item.id === lessonId),
      ) ??
      currentSections.find((section) =>
        section.lessons.some((item) => item.id === lessonId),
      );
    if (!owner) return false;
    const sectionId = owner.id;
    const lesson = owner.lessons.find((item) => item.id === lessonId);
    if (!lesson) return false;

    const courseId = currentCourseIdRef.current || currentCourseId;
    const isPersistedLesson =
      !lesson.isPendingCreation &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        lessonId,
      );
    if (!courseId || !isPersistedLesson) {
      // Unsaved lessons carry the media ID in their creation payload.
      handleUpdateLesson(sectionId, lessonId, { contentMediaId: mediaAssetId });
      return true;
    }

    // The file is the content of the kind being edited, which need not be
    // the kind saved: it is attached to that kind, and learners see it only
    // once that kind is the lesson's. Persisted before the editor shows it:
    // the media workspace asks for playback as soon as it sees the new id.
    const kind: LessonContentKind =
      lesson.contentType === "quiz" ? "video" : lesson.contentType;
    try {
      const response = await setLessonContentMutation.mutateAsync({
        courseId,
        lessonId,
        contentType: kind,
        payload: { mediaId: mediaAssetId },
      });
      handleUpdateLesson(sectionId, lessonId, { contents: response.contents });
      // The server checks any attached file, whichever kind it is on.
      onMediaChanged?.();
      if (kind !== (lesson.initialState?.contentType ?? lesson.contentType)) {
        // Not the saved kind: nothing learners see changed.
        return true;
      }
    } catch (err: unknown) {
      setToastMessage({
        message:
          (err as { message?: string })?.message ||
          `The ${kind === "document" ? "document" : kind} could not be attached to this lesson.`,
        type: "error",
      });
      return false;
    }

    clearVideoPlaybackBootstrapCache();
    const latestLesson = (sectionsRef.current || sections)
      .find((section) => section.id === sectionId)
      ?.lessons.find((item) => item.id === lessonId);
    handleUpdateLesson(sectionId, lessonId, {
      contentMediaId: mediaAssetId,
      ...(latestLesson?.initialState
        ? {
            initialState: {
              ...latestLesson.initialState,
              contentMediaId: mediaAssetId,
            },
          }
        : {}),
    });
    return true;
  };

  const handleLessonContentRemoved = async (
    sectionId: string,
    lessonId: string,
  ): Promise<boolean> => {
    const lesson = findLatestLesson(sectionId, lessonId);
    const courseId = currentCourseIdRef.current || currentCourseId;
    if (!lesson || lesson.contentType === "quiz") return false;
    const kind: LessonContentKind = lesson.contentType;
    if (!courseId || lesson.isPendingCreation) {
      handleUpdateLesson(sectionId, lessonId, { contentMediaId: null });
      return true;
    }
    try {
      const response = await setLessonContentMutation.mutateAsync({
        courseId,
        lessonId,
        contentType: kind,
        // A document's text is edited in the editor; only its file goes.
        payload: kind === "document" ? { mediaId: null } : null,
      });
      applyLessonContents(sectionId, lessonId, response);
      clearVideoPlaybackBootstrapCache();
      onMediaChanged?.();
      return true;
    } catch (err: unknown) {
      setToastMessage({
        message:
          (err as { message?: string })?.message ||
          "The file could not be removed from this lesson.",
        type: "error",
      });
      return false;
    }
  };

  const handleLessonProcessingComplete = async (): Promise<void> => {
    if (!currentCourseIdRef.current) return;

    // The media stream is the source of truth for the terminal state. Once it
    // reports completion, refresh the derived editor/preview data so
    // duration and readiness are reflected everywhere without polling.
    await Promise.allSettled([refetchEditor(), refetchPreview()]);
    // A video that is ready no longer fails the publish check.
    onMediaChanged?.();
  };

  const saveAllDirtyLessons = async (
    explicitCourseId?: string | null,
  ): Promise<boolean> => {
    if (isSavingAllDirtyLessonsRef.current) return false;
    isSavingAllDirtyLessonsRef.current = true;
    try {
      const currentSections = sectionsRef.current || sections;
      const dirtyLessons: Array<{ sectionId: string; lessonId: string }> = [];
      for (const sec of currentSections) {
        for (const les of sec.lessons) {
          if (isLessonDirty(les) && !les.isPendingCreation) {
            dirtyLessons.push({ sectionId: sec.id, lessonId: les.id });
          }
        }
      }

      if (dirtyLessons.length === 0) {
        return true;
      }

      const results = await Promise.all(
        dirtyLessons.map(({ sectionId, lessonId }) =>
          persistLesson(sectionId, lessonId, {
            collapseOnSuccess: false,
            explicitCourseId,
          }),
        ),
      );

      return results.every(Boolean);
    } finally {
      isSavingAllDirtyLessonsRef.current = false;
    }
  };

  const handleToggleLessonExpand = async (
    sectionId: string,
    lessonId: string,
    nextExpanded = true,
  ): Promise<boolean> => {
    const currentSections = sectionsRef.current || sections;
    const sec = currentSections.find((s) => s.id === sectionId);
    const les = sec?.lessons.find((l) => l.id === lessonId);
    if (!les) return false;

    if (!nextExpanded && isLessonDirty(les)) {
      return await handleSaveLesson(sectionId, lessonId);
    }

    return true;
  };
  return {
    handleAddLesson,
    handleDeleteLesson,
    handleUpdateLesson,
    handleCancelLessonDraft,
    persistLesson,
    handleLessonFieldBlur,
    handleStartEditLessonTitle,
    handleCancelEditLessonTitle,
    handleLessonTitleBlur,
    handleCancelLessonDescriptionEdit,
    handleLessonDiscreteChange,
    handleLessonMediaAttached,
    handleLessonContentRemoved,
    handleLessonProcessingComplete,
    saveAllDirtyLessons,
    handleToggleLessonExpand,
  };
}
