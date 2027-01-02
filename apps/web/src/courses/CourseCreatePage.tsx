import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  accessIncludeTitle,
  videoIncludeWords,
} from "./overview/coursePurchasePerks";
import {
  accessRulesValidity,
  isAccessRuleConfigEqual,
} from "./course-editor/accessRulesState";
import {
  isPricingEqual,
  pricingSaleNote,
  validatePricing,
} from "./course-editor/pricingState";
import "../styles/features/course-wizard.css";
import { createPortal } from "react-dom";
import { useParams } from "react-router";
import { CenteredLoadingSpinner } from "../components/LoadingSpinner";
import { CourseStaticPageRefreshNotice } from "./CourseStaticPageRefreshNotice";

const DiscussionMarkdown = lazy(() =>
  import("../learning/discussion-editor/DiscussionMarkdown").then((module) => ({
    default: module.DiscussionMarkdown,
  })),
);
const LessonVideoUpload = lazy(() =>
  import("./lesson-video-upload/LessonVideoUpload").then((module) => ({
    default: module.LessonVideoUpload,
  })),
);
import { ToastNotification } from "../ToastNotification";
import { ArrowLeftIcon as ArrowLeft } from "@phosphor-icons/react/ArrowLeft";
import { WarningCircleIcon as WarningCircle } from "@phosphor-icons/react/WarningCircle";
import type { NavigateTo } from "../routing/navigation";
import { ConfirmDeleteModal } from "../ConfirmDeleteModal";
import {
  coursesService,
  useCourseEditor,
  useCoursePreview,
  useCourseValidation,
  useCreateCourse,
  useUpdateCourseBasics,
} from "../services/courses";
import { CourseBannerUpload } from "./course-editor/CourseBannerUpload";
import { CourseCoverArtUpload } from "./course-editor/CourseCoverArtUpload";
import { CourseEditorStatusBarSpace } from "./course-editor/CourseEditorStatusBarSpace";
import type { CoursePictureSave } from "./course-editor/CoursePictureUpload";
import { isBasicsMetaEqual } from "./course-editor/basicsState";
import { useCourseThumbnailUpload } from "./course-edit/useCourseThumbnailUpload";
import { AddSectionButton } from "./course-edit/AddSectionButton";
import {
  BUYER_PRICE_PANEL,
  BuyerPricePanel,
} from "./course-edit/panels/BuyerPricePanel";
import {
  ACCESS_RULES_PANEL,
  AccessRulesPanel,
} from "./course-edit/panels/AccessRulesPanel";
import {
  INCLUDES_PANEL,
  IncludesPanel,
} from "./course-edit/panels/IncludesPanel";
import {
  COURSE_CARD_PANEL,
  COURSE_CARD_PICTURE_ATTRIBUTE,
  CourseCardPanel,
  scrollToCardPicture,
} from "./course-edit/panels/CourseCardPanel";
import {
  type CurriculumLessonItem,
  isLessonDirty,
} from "./course-editor/curriculumItems";
import {
  WIZARD_STEP_IDS,
  WIZARD_STEP_PERMISSIONS,
  type CourseWizardStepId,
} from "./course-editor/wizardSteps";
import {
  type AccessRulesControlKey,
  type BasicsFieldKey,
  type PricingControlKey,
} from "./course-editor/statusIndicators";
import { CourseWizardSkeleton } from "./course-editor/CourseWizardSkeleton";
import { PricingStepPanel } from "./course-editor/PricingStepPanel";
import { AccessRulesStepPanel } from "./course-editor/AccessRulesStepPanel";
import { PluginCourseEditorSections } from "./course-editor/PluginCourseEditorSections";
import { PublishStepPanel } from "./course-editor/PublishStepPanel";
import { ExtrasStepPanel } from "./course-editor/ExtrasStepPanel";
import { BasicsStepPanel } from "./course-editor/BasicsStepPanel";
import { CurriculumStepPanel } from "./course-editor/CurriculumStepPanel";
import { CourseEditFrame, CoursePartPane } from "./course-edit/CourseEditFrame";
import {
  CourseSaveRetry,
  CourseSaveState,
} from "./course-edit/CourseSaveState";
import {
  CourseSaveReporterContext,
  useCourseSaveReports,
  useCourseSaveState,
  type CourseSaveState as CourseSaveStateValue,
  type PartSave,
} from "./course-edit/useCourseSaveState";
import { NextPartButton } from "./course-edit/NextPartButton";
import { useStagedCourseChanges } from "./course-edit/useStagedCourseChanges";
import { StagedChangeBar } from "./course-edit/StagedChangeBar";
import { StagedChangesLeaveGuard } from "./course-edit/StagedChangesLeaveGuard";
import { UploadTray } from "./lesson-video-upload/UploadTray";
import { useUploadsSending } from "../store/lessonVideoUploadKeeper";
import {
  accessChangeMessage,
  pricingChangeMessage,
} from "./course-edit/stagedChangeMessages";
import { partFact } from "./course-edit/CoursePartFacts";
import { StatusWord } from "../components/lesson-editor/chips";
import { CurriculumIssuesButton } from "./course-edit/CurriculumIssuesButton";
import {
  curriculumIssuesOf,
  issueMarksOf,
  issuesHoverText,
} from "./course-edit/curriculumIssues";
import { useCurriculumReveal } from "./course-editor/hooks/useCurriculumReveal";
import { COURSE_PARTS } from "./course-edit/courseParts";
import type { RailItem } from "./lesson-edit/LessonEditSideList";
import { CoursePreviewModal } from "./course-editor/CoursePreviewModal";
import { CourseCategoriesModal } from "./course-editor/CourseCategoriesModal";
import { CourseNotificationsCard } from "./course-editor/CourseNotificationsCard";
import type { CourseToast } from "./course-editor/courseToast";
import { PublishNotifyDialog } from "./course-editor/PublishNotifyDialog";
import { useWizardNavigationState } from "./course-editor/hooks/useWizardNavigationState";
import { useBasicsDraftState } from "./course-editor/hooks/useBasicsDraftState";
import { useBasicsSaveStatus } from "./course-editor/hooks/useBasicsSaveStatus";
import { useCategoryState } from "./course-editor/hooks/useCategoryState";
import { useSavingState } from "./course-editor/hooks/useSavingState";
import { useCurriculumState } from "./course-editor/hooks/useCurriculumState";
import { useAccessRulesState } from "./course-editor/hooks/useAccessRulesState";
import { usePricingState } from "./course-editor/hooks/usePricingState";
import { usePublishStatus } from "./course-editor/hooks/usePublishStatus";
import { useExtrasState } from "./course-editor/hooks/useExtrasState";
import { useEditorHydration } from "./course-editor/hooks/useEditorHydration";
import { useExtrasHandlers } from "./course-editor/hooks/useExtrasHandlers";
import { useAccessRulesHandlers } from "./course-editor/hooks/useAccessRulesHandlers";
import { useSectionHandlers } from "./course-editor/hooks/useSectionHandlers";
import { useLessonHandlers } from "./course-editor/hooks/useLessonHandlers";
import { useLessonResourceAndDragHandlers } from "./course-editor/hooks/useLessonResourceAndDragHandlers";
import { usePricingHandlers } from "./course-editor/hooks/usePricingHandlers";
import { usePreviewAndChecklist } from "./course-editor/hooks/usePreviewAndChecklist";
import { useBasicsPersistence } from "./course-editor/hooks/useBasicsPersistence";
import { useStepSavesAndNavigation } from "./course-editor/hooks/useStepSavesAndNavigation";
import { includeRemovalKey } from "./course-editor/hooks/useExtrasHandlers";
import {
  useDelayedRemoval,
  type DelayedRemoval,
} from "./course-edit/useDelayedRemoval";
import { UndoToast } from "./course-edit/UndoToast";
import { AnimatePresence } from "motion/react";
import { useCapabilities } from "../services/authorization/authorization.queries";
import { useAuthStore } from "../store/auth.store";
import {
  EditorDraftsProvider,
  KeptWorkNotice,
  NEW_COURSE,
} from "../editing/drafts";
import { KeptCurriculum } from "./course-editor/KeptCurriculum";
import { KeptIncludes } from "./course-editor/KeptIncludes";
import { getLessonEditPath } from "./courseEditorRouting";
import { moveLegacyCardDrafts } from "./course-editor/lessonEditorDraft";
import {
  useFormsHydrated,
  useKeptCourseForms,
} from "./course-editor/hooks/useKeptCourseForms";

const getCurriculumLessonKey = (lesson: CurriculumLessonItem) => lesson.id;

/** Every field of a part whose failure mark "Try again" clears. */
const BASICS_FIELD_KEYS: readonly BasicsFieldKey[] = [
  "title",
  "shortDescription",
  "courseDescription",
  "instructorAlias",
  "showInstructorName",
];
const ACCESS_CONTROL_KEYS: readonly AccessRulesControlKey[] = [
  "accessType",
  "durationMode",
  "fixedDuration",
  "enableQA",
  "enableComments",
  "enableDownloads",
  "enableNotes",
];
const PRICING_CONTROL_KEYS: readonly PricingControlKey[] = [
  "pricingType",
  "currency",
  "sellingPrice",
  "originalPrice",
  "internationalSellingPrice",
  "internationalOriginalPrice",
  "pricingDetails",
];

export interface CourseCreatePageProps {
  courseId?: string;
  editCourseId?: string;
  onNavigatePage?: NavigateTo;
}

/**
 * The Edit course page (and the new-course page), with unsaved work kept
 * on this computer under the course it belongs to ("new" until the title
 * makes the course).
 */
export function CourseCreatePage(props: CourseCreatePageProps) {
  // An existing course from the first render: starting as "new" writes to the
  // drafts database, and on a slow disk reading kept work waits behind that.
  const { courseId: routeCourseId } = useParams<{ courseId?: string }>();
  const [keptCourseId, setKeptCourseId] = useState<string>(
    routeCourseId ?? NEW_COURSE,
  );
  return (
    <EditorDraftsProvider
      page="course"
      courseId={keptCourseId}
      legacy={(userId) =>
        keptCourseId === NEW_COURSE
          ? []
          : moveLegacyCardDrafts(userId, keptCourseId)
      }
    >
      <CourseEditorPage {...props} onCourseIdChange={setKeptCourseId} />
    </EditorDraftsProvider>
  );
}

function CourseEditorPage({
  courseId: propCourseId,
  editCourseId: propEditCourseId,
  onNavigatePage,
  onCourseIdChange,
}: CourseCreatePageProps & {
  onCourseIdChange: (courseId: string) => void;
}) {
  const {
    navigate,
    routeEditTab,
    searchParams,
    activeEditId,
    setCreatedCourseId,
    requestedSectionId,
    requestedLessonId,
    activeStep,
    setActiveStep,
    pendingWizardNavigationRef,
    ownRouteArrivalRef,
    mountedTabs,
    setMountedTabs,
    mountedLessonEditorIds,
    editingLessonTarget,
    setEditingLessonTarget,
    rememberLessonEditor,
    navigateToStepRef,
  } = useWizardNavigationState({
    propCourseId,
    propEditCourseId,
  });

  // A removed banner, trailer or includes line waits 8 s behind "Undo"
  // (spec §8.2). Changing part sends it at once.
  const delayedRemoval = useDelayedRemoval();
  const flushDelayedRemoval = delayedRemoval.flush;
  const pendingRemoval = delayedRemoval.pending;
  // Lines whose DELETE went through: a list read back later leaves them out.
  const deletedIncludeIdsRef = useRef(new Set<string>());
  const removalStepRef = useRef(activeStep);
  useEffect(() => {
    if (removalStepRef.current === activeStep) return;
    removalStepRef.current = activeStep;
    void flushDelayedRemoval();
  }, [activeStep, flushDelayedRemoval]);

  const {
    serverBasics,
    basicsDraft,
    setServerBasics,
    setBasicsDraft,
    isBasicsDirty,
    isBasicsDirtyRef,
    courseTitle,
    shortDescription,
    courseDescription,
    categoryId,
    difficultyLevel,
    language,
    instructorAlias,
    showInstructorName,
    serverBasicsRef,
    basicsDraftRef,
    setCourseTitle,
    setShortDescription,
    setCourseDescription,
    setCategoryId,
    setInstructorAlias,
    setShowInstructorName,
    currentCourseId,
    setCurrentCourseId,
    courseVersion,
    setCourseVersion,
    courseVersionRef,
    currentCourseIdRef,
    thumbnail,
    setThumbnail,
    thumbnailMediaId,
    setThumbnailMediaId,
    setThumbnailUploadStatus,
    thumbnailUploadError,
    setThumbnailUploadError,
    thumbnailInputRef,
    thumbnailMediaIdRef,
    thumbnailUploadStatusRef,
    thumbnailDirtyRef,
    thumbnailObjectUrlRef,
    thumbnailUploadAbortControllerRef,
    thumbnailRequestIdRef,
    thumbnailMountedRef,
    isThumbnailBusy,
    setVideoTrailer,
    videoTrailerInputRef,
  } = useBasicsDraftState({
    activeEditId,
  });

  const {
    pickThumbnailFile,
    thumbnailAdjustDialog,
    handleThumbnailFileSelect,
    thumbnailUploadPercent,
    cancelThumbnailUpload,
    retryThumbnailUpload,
    releaseFailedThumbnail,
    holdFailedThumbnail,
  } = useCourseThumbnailUpload({
    currentCourseId,
    currentCourseIdRef,
    thumbnail,
    setThumbnail,
    setThumbnailMediaId,
    setThumbnailUploadStatus,
    setThumbnailUploadError,
    isThumbnailBusy,
    thumbnailMediaIdRef,
    thumbnailDirtyRef,
    thumbnailObjectUrlRef,
    thumbnailUploadAbortControllerRef,
    thumbnailRequestIdRef,
    thumbnailMountedRef,
    flushBasicsPersistence: () => flushBasicsPersistence(),
    saveThumbnailMediaId: (courseId, mediaId) =>
      savePictureMediaId("thumbnailMediaId", { courseId, mediaId }),
  });

  // Pictures are saved one after another: two that finish uploading together
  // would send the same version, and the second would be refused.
  const pictureSavesRef = useRef<Promise<unknown>>(Promise.resolve());
  function afterOtherPictures<T>(save: () => Promise<T>): Promise<T> {
    const saving = pictureSavesRef.current.then(save);
    pictureSavesRef.current = saving.catch(() => undefined);
    return saving;
  }

  async function savePictureMediaId(
    field: "thumbnailMediaId" | "bannerMediaId" | "coverArtMediaId",
    { courseId, mediaId, removes }: CoursePictureSave,
  ): Promise<void> {
    // A removal still in its Undo wait goes first, so it cannot clear the
    // new picture after it is saved.
    if (mediaId !== null) await delayedRemoval.flush();
    await afterOtherPictures(async () => {
      // This page stays while another course is opened in it, so by now it
      // may hold that course's version. The picture's own course is asked
      // then. A removal always asks it: a picture it got in the meantime is
      // not taken away.
      const isOpen = () => currentCourseIdRef.current === courseId;
      let version = courseVersionRef.current;
      if (removes || !isOpen()) {
        const { course } = await coursesService.getCourseEditor(courseId);
        if (removes && course[field] !== removes) {
          if (isOpen()) await refetchEditor();
          return;
        }
        version = course.version;
      }
      const updated = await updateBasicsMutation.mutateAsync({
        id: courseId,
        payload: { [field]: mediaId, version },
      });
      if (!isOpen()) return;
      setCourseVersion(updated.version);
      courseVersionRef.current = updated.version;
    });
  }

  const triggerThumbnailUpload = () => {
    thumbnailInputRef.current?.click();
  };

  // The card's bin: the thumbnail goes from the card at once; the removal
  // is sent when its Undo message ends (useDelayedRemoval), as the
  // banner's. Publishing still needs a thumbnail (the server's check).
  const removeThumbnail = () => {
    if (isThumbnailBusy) return;
    const targetCourseId = currentCourseIdRef.current || currentCourseId;
    const previousThumbnail = thumbnail;
    const previousMediaId = thumbnailMediaIdRef.current;
    // Any upload or removal after this one is the active one.
    const requestId = ++thumbnailRequestIdRef.current;
    const isActive = () => thumbnailRequestIdRef.current === requestId;
    // A file held after a failed upload is let go: the creator chose no
    // thumbnail, so Try again must not send it. Undo holds it again.
    const heldFailedFile = releaseFailedThumbnail();
    // Held while the removal waits, so a read of the course does not put
    // the saved thumbnail back.
    thumbnailDirtyRef.current = true;
    thumbnailMediaIdRef.current = null;
    setThumbnail(null);
    setThumbnailMediaId(null);
    setThumbnailUploadError(null);
    setThumbnailUploadStatus("idle");
    requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(`[${COURSE_CARD_PICTURE_ATTRIBUTE}]`)
        ?.focus(),
    );

    const putBack = () => {
      if (!isActive()) return;
      if (heldFailedFile) holdFailedThumbnail(heldFailedFile);
      thumbnailMediaIdRef.current = previousMediaId;
      setThumbnailMediaId(previousMediaId);
      setThumbnail(previousThumbnail);
      thumbnailDirtyRef.current = false;
    };
    if (!targetCourseId || !previousMediaId) {
      thumbnailDirtyRef.current = false;
      return;
    }

    removeBasicsLater({
      key: "thumbnail",
      label: "Thumbnail",
      send: async () => {
        try {
          if (!(await flushBasicsPersistence())) {
            throw new Error(
              "Save the course details before removing the thumbnail.",
            );
          }
          const updated = await updateBasicsMutation.mutateAsync({
            id: targetCourseId,
            payload: {
              thumbnailMediaId: null,
              version: courseVersionRef.current,
            },
          });
          setCourseVersion(updated.version);
          courseVersionRef.current = updated.version;
          if (isActive()) {
            thumbnailDirtyRef.current = false;
            if (thumbnailObjectUrlRef.current) {
              URL.revokeObjectURL(thumbnailObjectUrlRef.current);
              thumbnailObjectUrlRef.current = null;
            }
          }
        } catch (caught: unknown) {
          if (isActive()) {
            setThumbnailUploadError(
              caught instanceof Error
                ? caught.message
                : "Thumbnail removal failed. Please try again.",
            );
            setThumbnailUploadStatus("error");
          }
          throw caught;
        }
      },
      restore: putBack,
      focusAfterUndo: () =>
        document
          .querySelector<HTMLElement>(`[${COURSE_CARD_PICTURE_ATTRIBUTE}]`)
          ?.focus(),
    });
  };

  const handleTrailerMediaAttached = async (
    mediaAssetId: string,
  ): Promise<boolean> => {
    if (!currentCourseId || !editorData?.course) return false;

    try {
      // A trailer removal still in its Undo wait goes first.
      await delayedRemoval.flush();
      // The version this page last saved: the thumbnail and banner move it
      // ahead of the editor data until that is read again.
      const updated = await updateBasicsMutation.mutateAsync({
        id: currentCourseId,
        payload: {
          trailerMediaId: mediaAssetId,
          version: courseVersionRef.current,
        },
      });
      setCourseVersion(updated.version);
      courseVersionRef.current = updated.version;
      await refetchEditor();
      return true;
    } catch {
      return false;
    }
  };

  const handleRemoveTrailer = async (): Promise<void> => {
    const targetCourseId = currentCourseIdRef.current || currentCourseId;
    if (!targetCourseId) return;
    if (!(await flushBasicsPersistence())) {
      throw new Error("Save the course details before removing the trailer.");
    }
    const updated = await updateBasicsMutation.mutateAsync({
      id: targetCourseId,
      payload: { trailerMediaId: null, version: courseVersionRef.current },
    });
    setCourseVersion(updated.version);
    courseVersionRef.current = updated.version;
    await refetchEditor();
  };

  const {
    savingBasicsControls,
    savingBasicsControlsRef,
    basicsVersionRef,
    inFlightBasicsControlsRef,
    inFlightBasicsPromiseRef,
    inFlightCourseCreationPromiseRef,
    titleCreationDebounceTimerRef,
    cancelTitleCreationDebounce,
    markBasicsControlSaving,
    isBasicsControlSaving,
    basicsFieldStatus,
    basicsSaveFailed,
    setBasicsSaveFailed,
    showBasicsSavedBriefly,
    triggerBasicsSavedBriefly,
    clearBasicsFieldStatus,
    markBasicsFieldSaved,
    markBasicsFieldFailed,
    clearBasicsFieldFailure,
    basicsConflictHoldRef,
    basicsConflictHeld,
    holdBasicsForConflict,
    releaseBasicsConflictHold,
  } = useBasicsSaveStatus({
    setVideoTrailer,
    videoTrailerInputRef,
  });

  // A banner or trailer removal sent after its Undo wait that fails puts
  // the item back (its row says why) and marks Basics failed, so the top
  // bar says "Save failed" until the next save, as a rolled-back switch.
  const removeBasicsLater: DelayedRemoval["remove"] = (item) =>
    delayedRemoval.remove({
      ...item,
      send: async () => {
        try {
          await item.send();
        } catch (caught: unknown) {
          setBasicsSaveFailed(true);
          throw caught;
        }
      },
    });

  const getBasicsFieldDisplayStatus = (
    fieldKey: BasicsFieldKey,
  ): "saving" | "saved" | "failed" | null => {
    if (
      savingBasicsControls.has(fieldKey) ||
      (inFlightBasicsControlsRef.current[fieldKey] ?? 0) > 0 ||
      (!currentCourseId &&
        fieldKey === "title" &&
        createCourseMutation.isPending)
    ) {
      return "saving";
    }
    return basicsFieldStatus[fieldKey] ?? null;
  };

  const {
    isAddCategoryModalOpen,
    setIsAddCategoryModalOpen,
    isPreviewModalOpen,
    setIsPreviewModalOpen,
    newCategoryName,
    setNewCategoryName,
    addCategoryError,
    setAddCategoryError,
    categoryToDelete,
    setCategoryToDelete,
    isEditing,
    isInitialCurriculumBootstrapInProgress,
    setIsInitialCurriculumBootstrapInProgress,
    isInitialCurriculumBootstrapInProgressRef,
    isDownstreamUnlocked,
    titleInputRef,
    showTitleTooltip,
    setShowTitleTooltip,
    serverCategories,
    isLoadingCategories,
  } = useCategoryState({
    routeEditTab,
    searchParams,
    activeEditId,
    activeStep,
    setActiveStep,
    pendingWizardNavigationRef,
    ownRouteArrivalRef,
    courseTitle,
    currentCourseId,
    currentCourseIdRef,
  });
  const {
    data: editorData,
    isLoading: isLoadingEditor,
    isFetching: isFetchingEditor,
    isError: isEditorError,
    error: editorError,
    refetch: refetchEditor,
  } = useCourseEditor(currentCourseId, { refetchOnWindowFocus: true });
  // Publish asks first whether to notify the learners (PublishNotifyDialog).
  const [isPublishDialogOpen, setIsPublishDialogOpen] = useState(false);
  const openPublishDialog = async () => setIsPublishDialogOpen(true);
  const isInitialLoadingCourse =
    isEditing && (isLoadingEditor || isFetchingEditor) && !editorData;
  // Steps open to whoever may change them on this course; a new course is
  // the user's own.
  const capabilities = useCapabilities();
  const currentUserId = useAuthStore((state) => state.user?.id);
  const editedCourse = isEditing
    ? editorData?.course
    : { creatorId: currentUserId ?? null };
  const isStepAllowed = (stepId: CourseWizardStepId) =>
    !capabilities.isFetched ||
    !editedCourse ||
    WIZARD_STEP_PERMISSIONS[stepId].some((permission) =>
      capabilities.canOnCourse(permission, editedCourse),
    );
  // The public page's rebuild status is read with course.details.update.
  const followsPageRefresh =
    capabilities.isFetched &&
    Boolean(editedCourse) &&
    capabilities.canOnCourse("course.details.update", editedCourse);
  const {
    data: previewData,
    isLoading: isPreviewLoading,
    isError: isPreviewError,
    refetch: refetchPreview,
  } = useCoursePreview(currentCourseId, {
    enabled: isPreviewModalOpen && Boolean(currentCourseId),
  });
  const {
    data: serverValidation,
    dataUpdatedAt: validationCheckedAt,
    refetch: refetchValidation,
    isFetching: isValidating,
  } = useCourseValidation(currentCourseId, {
    // Read when the course opens, for the marks in the list of parts.
    enabled: Boolean(currentCourseId),
  });
  const createCourseMutation = useCreateCourse();
  const updateBasicsMutation = useUpdateCourseBasics();
  const {
    createSectionMutation,
    updateSectionMutation,
    deleteSectionMutation,
    reorderSectionsMutation,
    createLessonMutation,
    createLessonResourceMutation,
    updateLessonMutation,
    deleteLessonMutation,
    deleteLessonResourceMutation,
    reorderLessonsMutation,
    isCreatingSection,
    setIsCreatingSection,
    creatingLessonSectionId,
    setCreatingLessonSectionId,
    savingLessonId,
    setSavingLessonId,
    deletingLessonId,
    setDeletingLessonId,
    reorderingLessonsSectionId,
    setReorderingLessonsSectionId,
    isReorderingSections,
    setIsReorderingSections,
    isReorderingIncludes,
    setIsReorderingIncludes,
    updatingSectionId,
    setUpdatingSectionId,
    deletingSectionId,
    setDeletingSectionId,
    createCategoryMutation,
    deleteCategoryMutation,
    upsertAccessRulesMutation,
    upsertSettingsMutation,
    upsertPricingMutation,
    createIncludeMutation,
    updateIncludeMutation,
    deleteIncludeMutation,
    reorderIncludesMutation,
    publishCourseMutation,
    unpublishCourseMutation,
    actionLoading,
    setActionLoading,
    saveActionInFlightRef,
    setIsSavingBasics,
    isSavingCurriculum,
    setIsSavingCurriculum,
    isSavingAccessRules,
    setIsSavingAccessRules,
    isSavingPricing,
    setIsSavingPricing,
    isSavingExtras,
    setIsSavingExtras,
    isSavingPublish,
    setIsSavingPublish,
    isBasicsSaving,
    isAccessRulesSaving,
    isExtrasSaving,
    isInitialCourseCreationPending,
    basicsOverallStatus,
    isAnyApiInProgress,
    handleCloseAddCategoryModal,
  } = useSavingState({
    categoryId,
    currentCourseId,
    isThumbnailBusy,
    savingBasicsControls,
    inFlightBasicsControlsRef,
    inFlightBasicsPromiseRef,
    basicsFieldStatus,
    basicsSaveFailed,
    showBasicsSavedBriefly,
    setIsAddCategoryModalOpen,
    setNewCategoryName,
    setAddCategoryError,
    isInitialCurriculumBootstrapInProgress,
    serverCategories,
    isPreviewLoading,
    isValidating,
    createCourseMutation,
  });

  const handleCreateCategory = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = newCategoryName.trim();
    if (!trimmed) {
      setAddCategoryError("Please enter a category name.");
      return;
    }

    const isDuplicate = serverCategories.some(
      (cat) => cat.name.toLowerCase() === trimmed.toLowerCase(),
    );
    if (isDuplicate) {
      setAddCategoryError("This category already exists.");
      return;
    }

    try {
      const created = await createCategoryMutation.mutateAsync({
        name: trimmed,
      });
      setCategoryId(created.id);
      setNewCategoryName("");
      setAddCategoryError("");
      setToastMessage({
        message: `Category "${created.name}" created successfully.`,
        type: "success",
      });
    } catch {
      setAddCategoryError("Failed to create category. Please try again.");
    }
  };

  const handleConfirmDeleteCategory = async () => {
    if (!categoryToDelete) return;
    const targetName = categoryToDelete.name;
    const targetId = categoryToDelete.id;
    try {
      await deleteCategoryMutation.mutateAsync(targetId);
      if (categoryId === targetId) {
        setCategoryId("");
      }
      setToastMessage({
        message: `Category "${targetName}" deleted successfully.`,
        type: "success",
      });
    } catch {
      setToastMessage({
        message: `Failed to delete category "${targetName}".`,
        type: "error",
      });
    } finally {
      setCategoryToDelete(null);
    }
  };

  const {
    currencyOptions,
    handleBackToCourses,
    handleBack,
    sections,
    setSections,
    sectionsRef,
    sectionHeaderElementsRef,
    lessonElementsRef,
    pendingAddedSectionScrollRef,
    sectionScrollDelayRef,
    lessonTitleDraftsRef,
    isCollapsingSectionRef,
    inFlightLessonSavesRef,
    isSavingAllDirtyLessonsRef,
    isCurriculumDirty,
    dragInitialSectionsStateRef,
    dragInitialLessonStateRef,
    setCurriculumSaveFailed,
    triggerCurriculumSavedBriefly,
    clearCurriculumItemStatus,
    markCurriculumItemSaved,
    markCurriculumItemFailed,
    getCurriculumItemDisplayStatus,
    curriculumOverallStatus,
    scrollLessonIntoView,
    scrollSectionHeaderIntoView,
  } = useCurriculumState({
    onNavigatePage,
    activeEditId,
    requestedSectionId,
    requestedLessonId,
    activeStep,
    isCreatingSection,
    creatingLessonSectionId,
    savingLessonId,
    deletingLessonId,
    reorderingLessonsSectionId,
    isReorderingSections,
    updatingSectionId,
    deletingSectionId,
    isSavingCurriculum,
  });

  const {
    setAccessRulesExists,
    serverAccessRules,
    setServerAccessRules,
    accessRulesDraft,
    setAccessRulesDraft,
    accessRulesDraftRef,
    isAccessRulesDirtyRef,
    needsAccessRulesSave,
    accessRules,
    setAccessRules,
    savingAccessControls,
    savingAccessControlsRef,
    accessControlVersionsRef,
    inFlightAccessControlsRef,
    fixedDurationDebounceTimerRef,
    inFlightDurationPromiseRef,
    markAccessControlSaving,
    isAccessControlSaving,
    setAccessRulesSaveFailed,
    triggerAccessRulesSavedBriefly,
    clearAccessControlStatus,
    markAccessControlSaved,
    markAccessControlFailed,
    getAccessControlDisplayStatus,
    accessRulesOverallStatus,
  } = useAccessRulesState({
    isSavingAccessRules,
  });

  const {
    serverPricing,
    setServerPricing,
    serverPricingRef,
    pricingDraft,
    setPricingDraft,
    pricingDraftRef,
    isPricingDirty,
    isPricingDirtyRef,
    pricing,
    pricingValidationError,
    setPricingValidationError,
    savingPricingControlsRef,
    pricingControlVersionsRef,
    pricingVersionRef,
    inFlightPricingControlsRef,
    pricingDebounceTimerRef,
    inFlightPricingPromiseRef,
    markPricingControlSaving,
    isPricingControlSaving,
    lastEditedPricingFieldRef,
    setPricingSaveFailed,
    triggerPricingSavedBriefly,
    clearPricingControlStatus,
    markPricingControlSaved,
    markPricingControlFailed,
    getPricingControlDisplayStatus,
    pricingOverallStatus,
    isPublished,
    setIsPublished,
    isUnpublishModalOpen,
    setIsUnpublishModalOpen,
  } = usePricingState({
    isSavingPricing,
  });

  // On a published course the price and the access length wait for their
  // own Save; nothing else sends them.
  const uploadsSending = useUploadsSending();
  const stagedChanges = useStagedCourseChanges({
    isPublished,
    pricing: { dirty: isPricingDirty, saved: serverPricingRef.current },
    access: {
      dirty: !isAccessRuleConfigEqual(accessRulesDraft, serverAccessRules),
      saved: serverAccessRules,
    },
  });

  const [toastMessage, setToastMessage] = useState<CourseToast | null>(null);

  const {
    publishValidationError,
    setPublishValidationError,
    setPublishSaveFailed,
    triggerPublishSavedBriefly,
    publishOverallStatus,
  } = usePublishStatus({
    isSavingPublish,
  });

  const {
    setServerExtras,
    serverIncludes,
    setServerIncludes,
    manualIncludesDraft,
    setManualIncludesDraft,
    manualIncludesDraftRef,
    dragInitialIncludesStateRef,
    deletingIncludeIdsRef,
    deletingIncludeIds,
    setDeletingIncludeIds,
    savingIncludeIdsRef,
    savingIncludeIds,
    setSavingIncludeIds,
    isSavingCertificate,
    setIsSavingCertificate,
    isSavingCertificateRef,
    extrasControlStatus,
    setExtrasSaveFailed,
    triggerExtrasSavedBriefly,
    clearExtrasControlStatus,
    markExtrasControlSaved,
    markExtrasControlFailed,
    getExtrasControlDisplayStatus,
    extrasOverallStatus,
    extras,
    setExtras,
    suggestedInclusions,
    isManualIncludesDirty,
    isExtrasDirty,
    isExtrasDirtyRef,
    isStepDirty,
    hasUnsavedChanges,
  } = useExtrasState({
    isBasicsDirty,
    isReorderingIncludes,
    createIncludeMutation,
    reorderIncludesMutation,
    isSavingExtras,
    sections,
    isCurriculumDirty,
    accessRulesDraft,
    needsAccessRulesSave,
    isPricingDirty,
  });

  useEditorHydration({
    setServerBasics,
    setBasicsDraft,
    isBasicsDirtyRef,
    serverBasicsRef,
    basicsDraftRef,
    setCourseVersion,
    courseVersionRef,
    currentCourseIdRef,
    setThumbnail,
    setThumbnailMediaId,
    thumbnailMediaIdRef,
    thumbnailUploadStatusRef,
    thumbnailDirtyRef,
    thumbnailObjectUrlRef,
    savingBasicsControlsRef,
    inFlightBasicsPromiseRef,
    serverCategories,
    editorData,
    setSections,
    setAccessRulesExists,
    setServerAccessRules,
    setAccessRulesDraft,
    accessRulesDraftRef,
    isAccessRulesDirtyRef,
    savingAccessControlsRef,
    isAccessControlSaving,
    setServerPricing,
    serverPricingRef,
    setPricingDraft,
    pricingDraftRef,
    isPricingDirtyRef,
    savingPricingControlsRef,
    setIsPublished,
    setServerExtras,
    setServerIncludes,
    setManualIncludesDraft,
    setExtras,
    isExtrasDirtyRef,
  });

  // Unsaved Basics text, price and access length are kept on this computer.
  useEffect(() => {
    onCourseIdChange(currentCourseId ?? NEW_COURSE);
  }, [currentCourseId, onCourseIdChange]);
  const formsHydrated = useFormsHydrated(
    isEditing,
    editorData,
    currentCourseId,
  );
  useKeptCourseForms({
    hydrated: formsHydrated,
    basicsDraft,
    serverBasics,
    applyBasics: (basics) => {
      basicsDraftRef.current = { ...basicsDraftRef.current, ...basics };
      setBasicsDraft((previous) => ({ ...previous, ...basics }));
    },
    pricingDraft,
    serverPricing,
    applyPricing: (pricing) => {
      pricingDraftRef.current = pricing;
      setPricingDraft(pricing);
      // A kept price put back on a published course waits for Save price,
      // as if it had been typed.
      if (!isPricingEqual(pricing, serverPricingRef.current)) {
        stagedChanges.gate.stagesEdit("pricing");
      }
    },
    accessRulesDraft,
    serverAccessRules,
    applyAccessRules: (accessRules) => {
      accessRulesDraftRef.current = accessRules;
      setAccessRulesDraft(accessRules);
      if (!isAccessRuleConfigEqual(accessRules, serverAccessRules)) {
        stagedChanges.gate.stagesEdit("access");
      }
    },
    saving: {
      basics: createCourseMutation.isPending || updateBasicsMutation.isPending,
      pricing: upsertPricingMutation.isPending,
      accessRules:
        upsertAccessRulesMutation.isPending || upsertSettingsMutation.isPending,
    },
  });

  const {
    dragEnabledInclusionId,
    setDragEnabledInclusionId,
    handleAddManualInclusion,
    handleUpdateManualInclusionText,
    handleUpdateManualInclusionDetail,
    handleSetInclusionStyle,
    handleManualInclusionBlur,
    handleDeleteManualInclusion,
    failedRestoreInclude,
    isRetryingRestoreInclude,
    handleRetryRestoreInclude,
    handleDismissFailedRestoreInclude,
    handleInclusionDragStart,
    handleInclusionDragOver,
    handleInclusionDragEnd,
    handleToggleCertificate,
    handleCertificateTemplateChange,
    handleToggleAutoEmailCertificate,
  } = useExtrasHandlers({
    currentCourseId,
    isReorderingIncludes,
    setIsReorderingIncludes,
    upsertSettingsMutation,
    createIncludeMutation,
    updateIncludeMutation,
    deleteIncludeMutation,
    reorderIncludesMutation,
    isExtrasSaving,
    setToastMessage,
    setServerExtras,
    serverIncludes,
    setServerIncludes,
    setManualIncludesDraft,
    manualIncludesDraftRef,
    dragInitialIncludesStateRef,
    deletingIncludeIdsRef,
    setDeletingIncludeIds,
    savingIncludeIdsRef,
    setSavingIncludeIds,
    removeLater: delayedRemoval.remove,
    sendRemovalNow: delayedRemoval.sendNow,
    settleRemovals: delayedRemoval.settle,
    isRemovalWaiting: delayedRemoval.isPending,
    deletedIncludeIdsRef,
    setIsSavingCertificate,
    isSavingCertificateRef,
    clearExtrasControlStatus,
    markExtrasControlSaved,
    markExtrasControlFailed,
    extras,
    setExtras,
  });

  const {
    handleDurationModeChange,
    flushFixedDurationPersistence,
    handleFixedDurationValueChange,
    handleFixedDurationUnitChange,
    handleToggleQA,
    handleToggleComments,
    handleToggleNotes,
    sendStagedAccess,
    restoreSavedAccess,
    cancelQueuedAccessSave,
  } = useAccessRulesHandlers({
    currentCourseId,
    currentCourseIdRef,
    inFlightBasicsPromiseRef,
    upsertAccessRulesMutation,
    upsertSettingsMutation,
    setAccessRulesExists,
    serverAccessRules,
    setServerAccessRules,
    accessRulesDraftRef,
    setAccessRules,
    accessControlVersionsRef,
    inFlightAccessControlsRef,
    fixedDurationDebounceTimerRef,
    inFlightDurationPromiseRef,
    markAccessControlSaving,
    clearAccessControlStatus,
    markAccessControlSaved,
    markAccessControlFailed,
    setToastMessage,
    staging: stagedChanges.gate,
  });

  const {
    draggedSectionIndex,
    dragEnabledSectionId,
    setDragEnabledSectionId,
    draggedLessonState,
    setDraggedLessonState,
    pinnedVirtualizedLessonIds,
    draggedLessonStateRef,
    lessonDropTarget,
    setLessonDropTarget,
    lessonDropTargetRef,
    dragEnabledLessonId,
    setDragEnabledLessonId,
    deleteModalState,
    setDeleteModalState,
    handleAddSection,
    handleStartEditSectionTitle,
    handleSaveSectionTitle,
    handleDeleteSection,
    handleSectionDragStart,
    handleSectionDragOver,
    handleSectionDragEnd,
  } = useSectionHandlers({
    mountedLessonEditorIds,
    currentCourseId,
    courseVersion,
    setCourseVersion,
    createCourseMutation,
    createSectionMutation,
    updateSectionMutation,
    deleteSectionMutation,
    reorderSectionsMutation,
    isCreatingSection,
    setIsCreatingSection,
    isReorderingSections,
    setIsReorderingSections,
    setUpdatingSectionId,
    updatingSectionId,
    deletingSectionId,
    setDeletingSectionId,
    sections,
    setSections,
    sectionsRef,
    pendingAddedSectionScrollRef,
    dragInitialSectionsStateRef,
    clearCurriculumItemStatus,
    markCurriculumItemSaved,
    markCurriculumItemFailed,
    setToastMessage,
  });

  const {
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
  } = useLessonHandlers({
    onLessonCreated: (sectionId, lessonId) =>
      navigateToCurriculumFocus(sectionId, lessonId),
    // The server's check reads the attached file: ask it again.
    onMediaChanged: () => void refetchValidation(),
    currentCourseId,
    currentCourseIdRef,
    refetchEditor,
    refetchPreview,
    createCourseMutation,
    createSectionMutation,
    createLessonMutation,
    updateLessonMutation,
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
  });

  const {
    navigateToCurriculumFocus,
    handleToggleSectionExpand,
    handleCreateLessonResource,
    handleLessonResourceAdded,
    handleDeleteLessonResource,
    handleLessonResourceRemoved,
    handleLessonDragStart,
    handleLessonDragOver,
    handleLessonDragOverSection,
    handleLessonDragEnd,
  } = useLessonResourceAndDragHandlers({
    navigate,
    activeEditId,
    currentCourseId,
    courseVersion,
    setCourseVersion,
    isEditing,
    createLessonResourceMutation,
    deleteLessonResourceMutation,
    reorderLessonsMutation,
    savingLessonId,
    deletingLessonId,
    reorderingLessonsSectionId,
    setReorderingLessonsSectionId,
    sections,
    setSections,
    sectionsRef,
    sectionScrollDelayRef,
    isCollapsingSectionRef,
    isSavingAllDirtyLessonsRef,
    dragInitialLessonStateRef,
    setToastMessage,
    setDraggedLessonState,
    draggedLessonStateRef,
    setLessonDropTarget,
    lessonDropTargetRef,
    setDragEnabledLessonId,
    persistLesson,
  });

  const {
    totalSections,
    totalLessons,
    computedDuration,
    ensureCourseDraftForPricing,
    flushPricingPersistence,
    handleSellingPriceChange,
    handleShowDiscountBadgeChange,
    handleLinkedOnlyChange,
    handleEmiPartsChange,
    handleOriginalPriceChange,
    handleInternationalPriceChange,
    handleInternationalAutoChange,
    handleCurrencyChange,
    sendStagedPricing,
    restoreSavedPricing,
    cancelQueuedPricingSave,
  } = usePricingHandlers({
    currentCourseId,
    currentCourseIdRef,
    inFlightBasicsPromiseRef,
    editorData,
    upsertPricingMutation,
    sections,
    setServerPricing,
    serverPricingRef,
    setPricingDraft,
    pricingDraftRef,
    pricingValidationError,
    setPricingValidationError,
    pricingControlVersionsRef,
    pricingVersionRef,
    inFlightPricingControlsRef,
    pricingDebounceTimerRef,
    inFlightPricingPromiseRef,
    markPricingControlSaving,
    lastEditedPricingFieldRef,
    clearPricingControlStatus,
    markPricingControlSaved,
    markPricingControlFailed,
    setToastMessage,
    manualIncludesDraft,
    staging: stagedChanges.gate,
  });
  stagedChanges.connect({
    pricing: {
      send: sendStagedPricing,
      restore: restoreSavedPricing,
      cancelQueuedSave: cancelQueuedPricingSave,
    },
    access: {
      send: sendStagedAccess,
      restore: restoreSavedAccess,
      cancelQueuedSave: cancelQueuedAccessSave,
    },
  });

  const { activePreviewData } = usePreviewAndChecklist({
    courseTitle,
    shortDescription,
    courseDescription,
    categoryId,
    difficultyLevel,
    language,
    instructorAlias,
    showInstructorName,
    currentCourseId,
    courseVersion,
    thumbnailMediaId,
    thumbnail,
    isPreviewModalOpen,
    editorData,
    previewData,
    sections,
    accessRulesDraft,
    pricingDraft,
    isPublished,
    manualIncludesDraft,
    extras,
  });

  const handlePreviewAction = async () => {
    if (
      isAnyApiInProgress ||
      isPreviewLoading ||
      actionLoading !== null ||
      isSavingAllDirtyLessonsRef.current ||
      isInitialCourseCreationPending
    )
      return;

    if (activeStep === "curriculum") {
      const currentSections = sectionsRef.current || sections;
      const hasDirty = currentSections.some((s) =>
        s.lessons.some((l) => isLessonDirty(l) && !l.isPendingCreation),
      );
      if (hasDirty) {
        setActionLoading("save");
        try {
          const success = await saveAllDirtyLessons();
        } catch {
          return;
        } finally {
          setActionLoading(null);
        }
      }
    }

    if (activeStep === "basics") {
      await flushBasicsPersistence();
    }

    setIsPreviewModalOpen(true);
  };

  const {
    executeSerializedBasicsMetaMutation,
    ensureCourseCreated,
    persistBasicsField,
    handleShowInstructorNameChange,
    sendableBasicsDraft,
    settleBasicsFailureMarks,
  } = useBasicsPersistence({
    onCourseCreated: setCreatedCourseId,
    setServerBasics,
    setBasicsDraft,
    serverBasicsRef,
    basicsDraftRef,
    setCourseTitle,
    setShortDescription,
    setCourseDescription,
    setInstructorAlias,
    setShowInstructorName,
    currentCourseId,
    setCurrentCourseId,
    setCourseVersion,
    courseVersionRef,
    currentCourseIdRef,
    basicsVersionRef,
    inFlightBasicsControlsRef,
    inFlightBasicsPromiseRef,
    inFlightCourseCreationPromiseRef,
    cancelTitleCreationDebounce,
    markBasicsControlSaving,
    clearBasicsFieldStatus,
    markBasicsFieldSaved,
    markBasicsFieldFailed,
    clearBasicsFieldFailure,
    basicsConflictHoldRef,
    holdBasicsForConflict,
    releaseBasicsConflictHold,
    onVersionConflict: () => void refetchEditor(),
    setIsInitialCurriculumBootstrapInProgress,
    isInitialCurriculumBootstrapInProgressRef,
    setShowTitleTooltip,
    createCourseMutation,
    updateBasicsMutation,
    createSectionMutation,
    createLessonMutation,
    upsertSettingsMutation,
    setSections,
    sectionsRef,
    setToastMessage,
  });

  const flushBasicsPersistence = async (): Promise<boolean> => {
    const currentDraft = basicsDraftRef.current;

    let targetCourseId = currentCourseIdRef.current || currentCourseId;
    if (!targetCourseId) {
      if (!currentDraft.title.trim()) {
        return false;
      }
      try {
        await persistBasicsField("title");
        return Boolean(currentCourseIdRef.current || currentCourseId);
      } catch {
        return false;
      }
    }

    // If a basics save is already in-flight (e.g. started by the description
    // field's blur handler), await it before re-evaluating dirtiness.  Without
    // this guard both blur and navigation call executeSerializedBasicsMetaMutation
    // with the same courseVersion, producing an optimistic-lock conflict:
    //   1. blur fires → inFlightBasicsPromiseRef set synchronously → run() reads
    //      courseVersionRef but the stale-response guard skips updating it when
    //      basicsVersionRef has already been bumped by the navigation path.
    //   2. navigation's run() then reads the un-updated courseVersionRef and
    //      sends a PUT with the old version → backend rejects with 409.
    // Awaiting here joins the in-flight save, lets it complete (which updates
    // courseVersionRef and serverBasicsRef), and then the isMetaDirty check
    // below correctly finds nothing left to save.
    if (inFlightBasicsPromiseRef.current) {
      try {
        await inFlightBasicsPromiseRef.current;
      } catch {
        // Ignored – isMetaDirty is re-evaluated below with fresh ref values.
      }
    }

    // A value held after a conflict counts as saved here: only "Try again"
    // sends it.
    const isMetaDirty = !isBasicsMetaEqual(
      sendableBasicsDraft(),
      serverBasicsRef.current,
    );
    if (isMetaDirty) {
      if (!sendableBasicsDraft().title.trim()) {
        setCourseTitle(serverBasicsRef.current.title);
        setToastMessage({
          message: "Course title cannot be empty.",
          type: "error",
        });
        return false;
      }
      const version = ++basicsVersionRef.current;
      markBasicsControlSaving("title", true);
      inFlightBasicsControlsRef.current.title =
        (inFlightBasicsControlsRef.current.title || 0) + 1;
      try {
        await executeSerializedBasicsMetaMutation("title", version);
        return true;
      } catch {
        return false;
      }
    } else if (
      inFlightCourseCreationPromiseRef.current ||
      inFlightBasicsPromiseRef.current
    ) {
      try {
        // Await whichever in-flight operation is active (creation takes priority).
        await (inFlightCourseCreationPromiseRef.current ??
          inFlightBasicsPromiseRef.current);
        return true;
      } catch {
        return false;
      }
    }
    return true;
  };

  const {
    navigateToStep,
    handleValidateCourseAction,
    handleFinalPublishCourse,
    handleConfirmUnpublishCourse,
    saveStep,
  } = useStepSavesAndNavigation({
    activeStep,
    setActiveStep,
    pendingWizardNavigationRef,
    setMountedTabs,
    navigateToStepRef,
    setServerBasics,
    setBasicsDraft,
    isBasicsDirty,
    serverBasicsRef,
    basicsDraftRef,
    currentCourseId,
    setCurrentCourseId,
    setCourseVersion,
    courseVersionRef,
    currentCourseIdRef,
    inFlightBasicsPromiseRef,
    cancelTitleCreationDebounce,
    setBasicsSaveFailed,
    triggerBasicsSavedBriefly,
    markBasicsFieldSaved,
    isDownstreamUnlocked,
    titleInputRef,
    setShowTitleTooltip,
    isValidating,
    refetchValidation,
    updateBasicsMutation,
    updateSectionMutation,
    upsertAccessRulesMutation,
    upsertPricingMutation,
    createIncludeMutation,
    updateIncludeMutation,
    deleteIncludeMutation,
    isIncludeRemovalHeld: (includeId) =>
      delayedRemoval.isPending(includeRemovalKey(includeId)) ||
      deletingIncludeIdsRef.current.has(includeId) ||
      deletedIncludeIdsRef.current.has(includeId),
    publishCourseMutation,
    unpublishCourseMutation,
    actionLoading,
    setActionLoading,
    saveActionInFlightRef,
    setIsSavingBasics,
    setIsSavingCurriculum,
    setIsSavingAccessRules,
    setIsSavingPricing,
    setIsSavingExtras,
    setIsSavingPublish,
    sections,
    setSections,
    isSavingAllDirtyLessonsRef,
    setCurriculumSaveFailed,
    triggerCurriculumSavedBriefly,
    markCurriculumItemSaved,
    setAccessRulesExists,
    serverAccessRules,
    setServerAccessRules,
    setAccessRulesDraft,
    accessRulesDraftRef,
    needsAccessRulesSave,
    setAccessRulesSaveFailed,
    triggerAccessRulesSavedBriefly,
    setServerPricing,
    serverPricingRef,
    setPricingDraft,
    pricingDraftRef,
    isPricingDirty,
    setPricingValidationError,
    setPricingSaveFailed,
    triggerPricingSavedBriefly,
    isPublished,
    setIsPublished,
    setIsUnpublishModalOpen,
    setToastMessage,
    setPublishValidationError,
    setPublishSaveFailed,
    triggerPublishSavedBriefly,
    serverIncludes,
    setServerIncludes,
    manualIncludesDraft,
    setManualIncludesDraft,
    setExtrasSaveFailed,
    triggerExtrasSavedBriefly,
    isManualIncludesDirty,
    isExtrasDirty,
    isStepDirty,
    flushFixedDurationPersistence,
    saveAllDirtyLessons,
    ensureCourseDraftForPricing,
    flushPricingPersistence,
    ensureCourseCreated,
    persistBasicsField,
    flushBasicsPersistence,
    staging: stagedChanges.gate,
  });

  // A step this person cannot change (Basics, where the editor opens, for a
  // role that only edits lessons) gives way to the first one they can.
  const permissionsKnown = capabilities.isFetched && Boolean(editedCourse);
  const firstAllowedStep = permissionsKnown
    ? WIZARD_STEP_IDS.find(isStepAllowed)
    : undefined;
  const activeStepAllowed = !permissionsKnown || isStepAllowed(activeStep);
  // Linked courses and partial access answer 403 without the price
  // permission: they are read only once it is known to be held.
  const readsSellRows = permissionsKnown && isStepAllowed("pricing");
  useEffect(() => {
    if (activeStepAllowed || !firstAllowedStep) return;
    void navigateToStep(firstAllowedStep);
    // navigateToStep is rebuilt each render; the step decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStepAllowed, firstAllowedStep]);

  // A thumbnail upload counts in Basics' save state: saving while it runs,
  // failed while its file waits for Try again.
  const basicsSaveStatus =
    isThumbnailBusy || basicsOverallStatus === "saving"
      ? "saving"
      : retryThumbnailUpload
        ? "failed"
        : basicsOverallStatus;
  // Each part's save state, as the old footer showed it.
  const stepSaveStatus: Record<
    CourseWizardStepId,
    "saving" | "saved" | "failed" | null
  > = {
    basics: basicsSaveStatus,
    curriculum: curriculumOverallStatus,
    "access-rules": accessRulesOverallStatus,
    pricing: pricingOverallStatus,
    extras: extrasOverallStatus,
    publish: publishOverallStatus,
  };
  // "Try again" for a part: only while it failed and the page still holds a
  // value the server does not have (a switch rolled back holds none). A
  // staged money change is never sent from here, only by its own Save. The
  // failure marks go first, so the top bar says "Saving…" meanwhile.
  const partSave = (
    step: CourseWizardStepId,
    holdsValue: boolean,
    clearFailed: () => void,
    setFailed: (failed: boolean) => void,
  ): PartSave => {
    const status = stepSaveStatus[step];
    if (status !== "failed" || !holdsValue) return { status };
    return {
      status,
      retry: async () => {
        clearFailed();
        try {
          await saveStep(step);
        } catch {
          setFailed(true);
        }
      },
    };
  };
  // Basics' "Try again" also sends a thumbnail held after a failed upload,
  // after the fields when they failed too.
  const withThumbnailRetry = (part: PartSave): PartSave => {
    const resendThumbnail = retryThumbnailUpload;
    if (!resendThumbnail) return part;
    return {
      status: part.status,
      retry: async () => {
        if (part.retry) await part.retry();
        await resendThumbnail();
      },
    };
  };
  const { reports: reportedSaves, reportSave } = useCourseSaveReports();
  // A price that cannot be saved shows as "Save failed" once typing pauses,
  // so the words do not flash while a price is typed through a wrong value
  // (looks only: nothing is sent either way).
  const priceInvalidNow =
    isPricingDirty &&
    !stagedChanges.pricing.staged &&
    !validatePricing(pricing).isValid;
  const [priceInvalidShown, setPriceInvalidShown] = useState(false);
  const typedPrice = JSON.stringify(pricing);
  useEffect(() => {
    if (!priceInvalidNow) {
      setPriceInvalidShown(false);
      return;
    }
    const timer = setTimeout(() => setPriceInvalidShown(true), 800);
    return () => clearTimeout(timer);
  }, [priceInvalidNow, typedPrice]);
  const courseSaveState = useCourseSaveState({
    // Nothing to say while the editor's loading placeholder shows.
    courseExists: Boolean(currentCourseId) && !isInitialLoadingCourse,
    parts: [
      withThumbnailRetry(
        partSave(
          "basics",
          isBasicsDirty,
          // "Try again" is the click that lets a value held after a conflict
          // go out over the other change.
          () => {
            releaseBasicsConflictHold();
            BASICS_FIELD_KEYS.forEach(clearBasicsFieldStatus);
          },
          setBasicsSaveFailed,
        ),
      ),
      { status: stepSaveStatus.curriculum },
      partSave(
        "access-rules",
        needsAccessRulesSave && !stagedChanges.access.staged,
        () => ACCESS_CONTROL_KEYS.forEach(clearAccessControlStatus),
        setAccessRulesSaveFailed,
      ),
      // A price that cannot be saved is not sent: the top bar says so
      // (its reason is under the field) until it is fixed and saves.
      priceInvalidNow
        ? { status: priceInvalidShown ? "failed" : null }
        : partSave(
            "pricing",
            isPricingDirty && !stagedChanges.pricing.staged,
            () => PRICING_CONTROL_KEYS.forEach(clearPricingControlStatus),
            setPricingSaveFailed,
          ),
      partSave(
        "extras",
        isManualIncludesDirty,
        () =>
          Object.keys(extrasControlStatus).forEach(clearExtrasControlStatus),
        setExtrasSaveFailed,
      ),
      { status: stepSaveStatus.publish },
    ],
    reports: reportedSaves,
    waiting: stagedChanges.count,
    waitingSaveFailed: Boolean(
      (stagedChanges.pricing.staged && stagedChanges.pricing.error) ||
      (stagedChanges.access.staged && stagedChanges.access.error),
    ),
  });
  // While a wrong price waits out its 800 ms, the top bar keeps what it
  // said before. It never says "All saved" then, as the price is not
  // saved: with nothing else before, it says "Save failed" at once.
  const shownSaveStateRef = useRef<CourseSaveStateValue | null>(null);
  const shownBefore = shownSaveStateRef.current;
  const topBarSaveState: CourseSaveStateValue =
    priceInvalidNow && !priceInvalidShown && courseSaveState.kind === "saved"
      ? shownBefore && shownBefore.kind !== "saved"
        ? shownBefore
        : { kind: "failed", waiting: courseSaveState.waiting }
      : courseSaveState;
  shownSaveStateRef.current = topBarSaveState;

  // A value held after a conflict that the server now has (the course read
  // again brought the same words, or they were typed back) is held no more.
  useEffect(() => {
    if (basicsConflictHeld) settleBasicsFailureMarks();
    // settleBasicsFailureMarks is rebuilt each render; the values decide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    basicsConflictHeld,
    serverBasics,
    courseTitle,
    shortDescription,
    courseDescription,
    instructorAlias,
    categoryId,
    difficultyLevel,
  ]);

  // The list's marks come from the server's check: read again once every
  // part's saving has settled.
  const anyStepSaving = Object.values(stepSaveStatus).some(
    (status) => status === "saving",
  );
  const savingSeenRef = useRef(false);
  useEffect(() => {
    if (anyStepSaving) {
      savingSeenRef.current = true;
      return;
    }
    if (!savingSeenRef.current) return;
    savingSeenRef.current = false;
    if (currentCourseId) void refetchValidation();
    // refetchValidation is stable; the settling decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyStepSaving, currentCourseId]);

  // Entering Publish reads the check again: a change that reports no save
  // state (a lesson edited in another tab, say) would leave it stale.
  const stepBeforeRef = useRef(activeStep);
  useEffect(() => {
    const before = stepBeforeRef.current;
    stepBeforeRef.current = activeStep;
    if (activeStep !== "publish" || before === "publish") return;
    if (currentCourseId) void refetchValidation();
    // refetchValidation is stable; entering the part decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStep]);

  // The Curriculum's problems from the server's check: each leads to its
  // section or lesson, and marks its row.
  const curriculumIssues = useMemo(
    () => curriculumIssuesOf(serverValidation),
    [serverValidation],
  );
  const curriculumIssueMarks = useMemo(
    () => issueMarksOf(curriculumIssues),
    [curriculumIssues],
  );
  const revealCurriculumItem = useCurriculumReveal({
    activeStep,
    sections,
    setSections,
    rememberLessonEditor,
    scrollLessonIntoView,
    scrollSectionHeaderIntoView,
    goToCurriculum: () => void navigateToStep("curriculum"),
  });

  // A publish blocked by a missing thumbnail: "Open Basics" shows why under
  // the course card and brings the card into view (its panel opened).
  const thumbnailProblem =
    serverValidation?.sections.basics.errors.find((error) =>
      /thumbnail/iu.test(error),
    ) ?? null;
  const [thumbnailBlockMessage, setThumbnailBlockMessage] = useState<
    string | null
  >(null);
  // Once a thumbnail is added the message has done its job.
  if (thumbnail && thumbnailBlockMessage) setThumbnailBlockMessage(null);
  const [cardRevealAsked, setCardRevealAsked] = useState(false);
  const [cardReveal, setCardReveal] = useState(0);
  const activeStepRef = useRef(activeStep);
  activeStepRef.current = activeStep;
  const openPartToFix = async (step: CourseWizardStepId) => {
    const revealCard = step === "basics" && thumbnailProblem && !thumbnail;
    if (revealCard) {
      setThumbnailBlockMessage(thumbnailProblem);
      setCardRevealAsked(true);
    }
    await navigateToStep(step);
    if (!revealCard) return;
    // A move that did not land on Basics (refused or cancelled) drops the
    // ask, so a later visit does not open the card. Read a frame later,
    // once the move has been drawn.
    requestAnimationFrame(() => {
      if (activeStepRef.current !== "basics") setCardRevealAsked(false);
    });
  };
  useEffect(() => {
    if (!cardRevealAsked || activeStep !== "basics") return;
    setCardRevealAsked(false);
    setCardReveal((count) => count + 1);
    // The card's panel opens on this render; its picture is scrolled to
    // once it is drawn.
    scrollToCardPicture();
  }, [cardRevealAsked, activeStep]);

  if (isEditorError && !editorData && isEditing) {
    return (
      <div className="relative flex w-full flex-1 flex-col min-h-[calc(100dvh-130px)] p-0 text-[--text] box-border max-[768px]:pb-0">
        <header className="relative shrink-0 mb-4 max-[768px]:mb-2 max-[768px]:w-full max-[768px]:max-w-full max-[768px]:min-w-0 max-[768px]:box-border">
          <div className="flex items-start justify-between gap-4 mb-3 max-[768px]:flex-col max-[768px]:gap-3 max-[768px]:mb-2">
            <div className="flex items-start gap-3 min-w-0">
              <button
                type="button"
                className="flex w-9 h-9 shrink-0 items-center justify-center border border-[color-mix(in_srgb,var(--text)_12%,transparent)] rounded-lg text-(--text-secondary) bg-[color-mix(in_srgb,var(--text)_4%,transparent)] cursor-pointer transition-[border-color,background-color,color] duration-150 ease-out hover:border-[color-mix(in_srgb,var(--text)_24%,transparent)] hover:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] hover:text-(--text)"
                onClick={handleBack}
                aria-label="Go back"
              >
                <ArrowLeft size={17} weight="bold" />
              </button>
              <div className="pt-0.5 min-w-0">
                <h1 className="m-0 text-(--text) text-[clamp(1.2rem,1.8vw,1.55rem)] font-bold tracking-[-0.015em] leading-[1.2]">
                  Edit course
                </h1>
                <p className="m-0 mt-1 text-(--muted) text-[0.84rem] max-w-155 leading-[1.4]">
                  Unable to load course data.
                </p>
              </div>
            </div>
          </div>
        </header>

        <div className="relative flex flex-1 flex-col items-center justify-center w-full min-h-[calc(100dvh-230px)] rounded-[14px] border border-red-500/20 bg-(--surface) p-8 text-center shadow-(--card-shadow) my-auto">
          <div className="relative mb-5 flex h-18 w-18 items-center justify-center rounded-full bg-red-500/10 text-red-400">
            <WarningCircle size={38} weight="bold" />
          </div>
          <h2 className="m-0 text-[1.28rem] font-bold tracking-[-0.015em] text-(--text)">
            Unable to load course details
          </h2>
          <p className="m-0 mt-2 max-w-md text-[0.88rem] leading-relaxed text-(--muted)">
            {editorError?.message ||
              "There was an error communicating with the server to fetch this course."}
          </p>
          <div className="mt-5 flex items-center gap-3">
            <button
              type="button"
              className="inline-flex h-9 items-center justify-center rounded-lg border border-[color-mix(in_srgb,var(--text)_14%,transparent)] bg-[color-mix(in_srgb,var(--text)_5%,transparent)] px-4 text-[0.82rem] font-semibold text-(--text) cursor-pointer transition-colors hover:bg-[color-mix(in_srgb,var(--text)_10%,transparent)] hover:text-(--text)"
              onClick={handleBackToCourses}
            >
              Back to Courses
            </button>
            <button
              type="button"
              className="inline-flex h-9 items-center justify-center rounded-lg border-none bg-(--accent) px-4 text-[0.82rem] font-semibold text-(--on-accent,#ffffff) shadow-[0_2px_8px_var(--accent-shadow,rgba(0,0,0,0.2))] cursor-pointer transition-all hover:bg-(--accent-hover,var(--accent)) hover:brightness-110 active:scale-[0.98]"
              onClick={() => void refetchEditor()}
            >
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  // What each part's one-line fact is made from (the list of parts and
  // the Publish checklist). A price or access change waiting for its Save
  // is not live yet: the facts show the saved values (its bar says what
  // waits).
  // A staged price, or a typed one that cannot be saved, leaves the facts
  // on the price that is saved.
  const factPricing = stagedChanges.pricing.staged
    ? stagedChanges.pricing.saved
    : validatePricing(pricing).isValid
      ? pricing
      : serverPricingRef.current;
  const factAccessRules = stagedChanges.access.staged
    ? stagedChanges.access.saved
    : accessRules;
  const factData = {
    title: courseTitle,
    hasThumbnail: Boolean(thumbnailMediaId || thumbnail),
    hasDescription: Boolean(courseDescription.trim()),
    sections: totalSections,
    lessons: totalLessons,
    access: (() => {
      const validity = accessRulesValidity(factAccessRules);
      if (!validity) return null;
      return validity.durationType === "lifetime"
        ? { lifetime: true as const }
        : { lifetime: false as const, days: validity.durationDays ?? 0 };
    })(),
    price: {
      linkedOnly: factPricing.linkedOnly,
      sellingPrice: factPricing.sellingPrice,
      currency: factPricing.currency,
    },
    certificate: extras.enableCertificate,
    isPublished,
    validation: serverValidation,
  };
  // The include lines' video words: the Extras editor and its panel.
  const includeVideoWords = videoIncludeWords({
    duration: computedDuration,
    lessons: totalLessons,
    sections: totalSections,
  });
  const includeAccessTitle = accessIncludeTitle(
    accessRulesValidity(accessRules),
  );

  // Whether the course card's row (below 1024 px) starts open: while the
  // course has no thumbnail. Undefined until the course is read (a new
  // course has none). Its summary says a thumbnail is needed while none
  // is set.
  const courseKnown = Boolean(editorData) || !currentCourseId;
  const hasCardThumbnail = Boolean(
    thumbnail || thumbnailMediaId || editorData?.course?.thumbnailMediaId,
  );
  const cardRowStartsOpen = courseKnown ? !hasCardThumbnail : undefined;
  const cardRowSummary =
    courseKnown && !hasCardThumbnail ? "Thumbnail needed" : undefined;

  const renderPart = (panelStep: CourseWizardStepId) =>
    panelStep === "basics" ? (
      <BasicsStepPanel
        isEditing={isEditing}
        showTitleTooltip={showTitleTooltip}
        isDownstreamUnlocked={isDownstreamUnlocked}
        isInitialCourseCreationPending={isInitialCourseCreationPending}
        titleInputRef={titleInputRef}
        setShowTitleTooltip={setShowTitleTooltip}
        getBasicsFieldDisplayStatus={getBasicsFieldDisplayStatus}
        basicsConflictHeld={basicsConflictHeld}
        currentCourseId={currentCourseId}
        courseTitle={courseTitle}
        setCourseTitle={setCourseTitle}
        clearBasicsFieldStatus={clearBasicsFieldStatus}
        currentCourseIdRef={currentCourseIdRef}
        cancelTitleCreationDebounce={cancelTitleCreationDebounce}
        titleCreationDebounceTimerRef={titleCreationDebounceTimerRef}
        persistBasicsField={persistBasicsField}
        createCourseMutation={createCourseMutation}
        shortDescription={shortDescription}
        setShortDescription={setShortDescription}
        courseDescription={courseDescription}
        setCourseDescription={setCourseDescription}
        instructorAlias={instructorAlias}
        setInstructorAlias={setInstructorAlias}
        showInstructorName={showInstructorName}
        isBasicsControlSaving={isBasicsControlSaving}
        handleShowInstructorNameChange={handleShowInstructorNameChange}
        thumbnailInputRef={thumbnailInputRef}
        isBasicsSaving={isBasicsSaving}
        isThumbnailBusy={isThumbnailBusy}
        handleThumbnailFileSelect={handleThumbnailFileSelect}
        thumbnail={thumbnail}
        handleRemoveTrailer={handleRemoveTrailer}
        removeLater={removeBasicsLater}
        bannerUpload={
          <CourseBannerUpload
            // Another course's row starts anew.
            key={`banner-${currentCourseId}`}
            courseId={currentCourseId}
            disabled={!isDownstreamUnlocked || isBasicsSaving}
            serverMediaId={editorData?.course.bannerMediaId}
            serverUrl={editorData?.course.bannerUrl}
            flushBasicsPersistence={flushBasicsPersistence}
            saveMediaId={(save) => savePictureMediaId("bannerMediaId", save)}
            removeLater={removeBasicsLater}
          />
        }
        coverArtUpload={
          <CourseCoverArtUpload
            key={`cover-art-${currentCourseId}`}
            courseId={currentCourseId}
            disabled={!isDownstreamUnlocked || isBasicsSaving}
            serverMediaId={editorData?.course.coverArtMediaId}
            serverUrl={editorData?.course.coverArtUrl}
            flushBasicsPersistence={flushBasicsPersistence}
            saveMediaId={(save) => savePictureMediaId("coverArtMediaId", save)}
            removeLater={removeBasicsLater}
          />
        }
        LessonVideoUpload={LessonVideoUpload}
        editorData={editorData}
        handleTrailerMediaAttached={handleTrailerMediaAttached}
        refetchEditor={refetchEditor}
      />
    ) : panelStep === "curriculum" ? (
      <CurriculumStepPanel
        editingLessonTarget={editingLessonTarget}
        sections={sections}
        editorData={editorData}
        courseTitle={courseTitle}
        savingLessonId={savingLessonId}
        setEditingLessonTarget={setEditingLessonTarget}
        handleCancelLessonDraft={handleCancelLessonDraft}
        handleUpdateLesson={handleUpdateLesson}
        persistLesson={persistLesson}
        setToastMessage={setToastMessage}
        handleDeleteLesson={handleDeleteLesson}
        currentCourseId={currentCourseId}
        handleLessonMediaAttached={handleLessonMediaAttached}
        handleLessonContentRemoved={handleLessonContentRemoved}
        handleLessonProcessingComplete={handleLessonProcessingComplete}
        handleCreateLessonResource={handleCreateLessonResource}
        handleLessonResourceAdded={handleLessonResourceAdded}
        handleDeleteLessonResource={handleDeleteLessonResource}
        handleLessonResourceRemoved={handleLessonResourceRemoved}
        isReorderingSections={isReorderingSections}
        reorderSectionsMutation={reorderSectionsMutation}
        isCreatingSection={isCreatingSection}
        createSectionMutation={createSectionMutation}
        createCourseMutation={createCourseMutation}
        handleAddSection={handleAddSection}
        deletingSectionId={deletingSectionId}
        draggedSectionIndex={draggedSectionIndex}
        dragEnabledSectionId={dragEnabledSectionId}
        updatingSectionId={updatingSectionId}
        handleSectionDragStart={handleSectionDragStart}
        handleSectionDragOver={handleSectionDragOver}
        handleSectionDragEnd={handleSectionDragEnd}
        sectionHeaderElementsRef={sectionHeaderElementsRef}
        lessonElementsRef={lessonElementsRef}
        handleToggleSectionExpand={handleToggleSectionExpand}
        setDragEnabledSectionId={setDragEnabledSectionId}
        handleSaveSectionTitle={handleSaveSectionTitle}
        handleStartEditSectionTitle={handleStartEditSectionTitle}
        reorderingLessonsSectionId={reorderingLessonsSectionId}
        getCurriculumItemDisplayStatus={getCurriculumItemDisplayStatus}
        handleDeleteSection={handleDeleteSection}
        getCurriculumLessonKey={getCurriculumLessonKey}
        pinnedVirtualizedLessonIds={pinnedVirtualizedLessonIds}
        draggedLessonState={draggedLessonState}
        lessonDropTarget={lessonDropTarget}
        dragEnabledLessonId={dragEnabledLessonId}
        deletingLessonId={deletingLessonId}
        reorderLessonsMutation={reorderLessonsMutation}
        createLessonResourceMutation={createLessonResourceMutation}
        deleteLessonResourceMutation={deleteLessonResourceMutation}
        mountedLessonEditorIds={mountedLessonEditorIds}
        requestedSectionId={requestedSectionId}
        requestedLessonId={requestedLessonId}
        rememberLessonEditor={rememberLessonEditor}
        handleToggleLessonExpand={handleToggleLessonExpand}
        navigateToCurriculumFocus={navigateToCurriculumFocus}
        issueMarks={curriculumIssueMarks}
        handleLessonDragStart={handleLessonDragStart}
        handleLessonDragOver={handleLessonDragOver}
        handleLessonDragOverSection={handleLessonDragOverSection}
        handleLessonDragEnd={handleLessonDragEnd}
        setDragEnabledLessonId={setDragEnabledLessonId}
        handleLessonTitleBlur={handleLessonTitleBlur}
        handleCancelEditLessonTitle={handleCancelEditLessonTitle}
        handleStartEditLessonTitle={handleStartEditLessonTitle}
        handleCancelLessonDescriptionEdit={handleCancelLessonDescriptionEdit}
        handleLessonFieldBlur={handleLessonFieldBlur}
        handleLessonDiscreteChange={handleLessonDiscreteChange}
        LessonVideoUpload={LessonVideoUpload}
        creatingLessonSectionId={creatingLessonSectionId}
        createLessonMutation={createLessonMutation}
        handleAddLesson={handleAddLesson}
      />
    ) : panelStep === "access-rules" ? (
      <AccessRulesStepPanel
        getAccessControlDisplayStatus={getAccessControlDisplayStatus}
        isAccessRulesSaving={isAccessRulesSaving}
        savingAccessControls={savingAccessControls}
        accessRules={accessRules}
        saleNote={pricingSaleNote(stagedChanges.pricing.saved)}
        handleDurationModeChange={handleDurationModeChange}
        handleFixedDurationValueChange={handleFixedDurationValueChange}
        flushFixedDurationPersistence={flushFixedDurationPersistence}
        handleFixedDurationUnitChange={handleFixedDurationUnitChange}
        handleToggleQA={handleToggleQA}
        handleToggleComments={handleToggleComments}
        handleToggleNotes={handleToggleNotes}
        stagedBar={
          <StagedChangeBar
            shown={stagedChanges.access.staged}
            message={accessChangeMessage(
              stagedChanges.access.saved,
              accessRules,
            )}
            saveLabel="Save access"
            onSave={() => void stagedChanges.access.save()}
            onUndo={stagedChanges.access.undo}
            saving={stagedChanges.access.saving}
            offReason={
              accessRulesValidity(accessRules)
                ? undefined
                : "Choose how long access lasts."
            }
            error={stagedChanges.access.error}
            className="mb-4"
          />
        }
      >
        <PluginCourseEditorSections
          step="access-rules"
          courseId={currentCourseId}
          courseSlug={editorData?.course.slug}
          notify={(message) => setToastMessage({ message, type: "info" })}
        />
      </AccessRulesStepPanel>
    ) : panelStep === "pricing" ? (
      <PricingStepPanel
        readsSellRows={readsSellRows}
        pricingValidationError={pricingValidationError}
        getPricingControlDisplayStatus={getPricingControlDisplayStatus}
        pricing={pricing}
        isPricingDirty={isPricingDirty}
        handleCurrencyChange={handleCurrencyChange}
        currencyOptions={currencyOptions}
        isSavingPricing={isSavingPricing}
        isPricingControlSaving={isPricingControlSaving}
        handleSellingPriceChange={handleSellingPriceChange}
        flushPricingPersistence={flushPricingPersistence}
        handleOriginalPriceChange={handleOriginalPriceChange}
        handleInternationalPriceChange={handleInternationalPriceChange}
        handleInternationalAutoChange={handleInternationalAutoChange}
        handleShowDiscountBadgeChange={handleShowDiscountBadgeChange}
        handleLinkedOnlyChange={handleLinkedOnlyChange}
        handleEmiPartsChange={handleEmiPartsChange}
        currentCourseId={currentCourseId}
        navigateToStep={navigateToStep}
        stagedBar={
          <StagedChangeBar
            shown={stagedChanges.pricing.staged}
            message={pricingChangeMessage(stagedChanges.pricing.saved, pricing)}
            saveLabel="Save price"
            onSave={() => void stagedChanges.pricing.save()}
            onUndo={stagedChanges.pricing.undo}
            saving={stagedChanges.pricing.saving}
            offReason={validatePricing(pricing).error ?? undefined}
            error={stagedChanges.pricing.error}
            className="mb-5"
          />
        }
      />
    ) : panelStep === "extras" ? (
      <ExtrasStepPanel
        courseId={currentCourseId}
        getExtrasControlDisplayStatus={getExtrasControlDisplayStatus}
        extras={extras}
        isSavingCertificate={isSavingCertificate}
        handleToggleCertificate={handleToggleCertificate}
        handleCertificateTemplateChange={handleCertificateTemplateChange}
        handleToggleAutoEmailCertificate={handleToggleAutoEmailCertificate}
        videoWords={includeVideoWords}
        accessTitle={includeAccessTitle}
        isReorderingIncludes={isReorderingIncludes}
        reorderIncludesMutation={reorderIncludesMutation}
        extrasControlStatus={extrasControlStatus}
        manualIncludesDraft={manualIncludesDraft}
        isExtrasSaving={isExtrasSaving}
        deletingIncludeIds={deletingIncludeIds}
        savingIncludeIds={savingIncludeIds}
        dragEnabledInclusionId={dragEnabledInclusionId}
        handleInclusionDragStart={handleInclusionDragStart}
        handleInclusionDragOver={handleInclusionDragOver}
        handleInclusionDragEnd={handleInclusionDragEnd}
        setDragEnabledInclusionId={setDragEnabledInclusionId}
        handleManualInclusionBlur={handleManualInclusionBlur}
        handleUpdateManualInclusionText={handleUpdateManualInclusionText}
        handleUpdateManualInclusionDetail={handleUpdateManualInclusionDetail}
        handleSetInclusionStyle={handleSetInclusionStyle}
        handleDeleteManualInclusion={handleDeleteManualInclusion}
        failedRestoreInclude={failedRestoreInclude}
        isRetryingRestoreInclude={isRetryingRestoreInclude}
        handleRetryRestoreInclude={handleRetryRestoreInclude}
        handleDismissFailedRestoreInclude={handleDismissFailedRestoreInclude}
        handleAddManualInclusion={handleAddManualInclusion}
      >
        <CourseNotificationsCard
          key={currentCourseId ?? "new"}
          courseId={currentCourseId}
          isPublished={isPublished}
          quizNotificationsEnabled={
            editorData?.settings?.quizNotificationsEnabled ?? false
          }
          quizzesPublished={editorData?.settings?.quizzesPublished !== false}
          onToast={(message, type) => setToastMessage({ message, type })}
        />
        <PluginCourseEditorSections
          step="extras"
          courseId={currentCourseId}
          courseSlug={editorData?.course.slug}
          notify={(message) => setToastMessage({ message, type: "info" })}
        />
      </ExtrasStepPanel>
    ) : (
      <PublishStepPanel
        isPublished={isPublished}
        serverValidation={serverValidation}
        validationCheckedAt={validationCheckedAt}
        factData={factData}
        actionLoading={actionLoading}
        isValidating={isValidating}
        onPublish={() => void openPublishDialog()}
        onUnpublish={() => setIsUnpublishModalOpen(true)}
        onCheckAgain={() => void handleValidateCourseAction()}
        onOpenPart={(step) => void openPartToFix(step)}
        onGoToIssue={revealCurriculumItem}
        publishValidationError={publishValidationError}
      />
    );

  // The list of parts: each with its fact, or the reason it is locked.
  const lockReason = (stepId: CourseWizardStepId): string | undefined =>
    permissionsKnown && !isStepAllowed(stepId)
      ? "Your role cannot change this part."
      : !isInitialLoadingCourse && !isDownstreamUnlocked && stepId !== "basics"
        ? "Add a title first"
        : undefined;
  const railItems: RailItem<CourseWizardStepId>[] = COURSE_PARTS.map((part) => {
    const locked = lockReason(part.id);
    const said = locked
      ? { fact: locked, warn: false }
      : isInitialLoadingCourse
        ? { fact: undefined, warn: false }
        : partFact(part.id, factData);
    return {
      id: part.id,
      label: part.label,
      tile: { colour: part.colour, icon: part.icon },
      fact: said.fact,
      warn: said.warn,
      // The lock reason is the spec's sentence: shown in full, on two lines.
      factTwoLines: Boolean(locked),
      hint:
        part.id === "curriculum" && said.warn && curriculumIssues.length > 0
          ? issuesHoverText(curriculumIssues, sections)
          : undefined,
      locked,
      // A money change waiting for its Save.
      unsaved:
        (part.id === "pricing" && stagedChanges.pricing.staged) ||
        (part.id === "access-rules" && stagedChanges.access.staged),
    };
  });
  const activeRow = railItems.find((item) => item.id === activeStep);

  // "Next: <part>" on a draft: the next part this person may change.
  const nextPartOf = (stepId: CourseWizardStepId) => {
    const at = COURSE_PARTS.findIndex((part) => part.id === stepId);
    return COURSE_PARTS.slice(at + 1).find(
      (part) => !permissionsKnown || isStepAllowed(part.id),
    );
  };

  return (
    <div
      className="relative flex w-full flex-1 flex-col min-h-full p-0 text-[--text] box-border"
      data-course-wizard
    >
      <CourseEditorStatusBarSpace />
      {thumbnailAdjustDialog}
      <CourseStaticPageRefreshNotice
        courseId={followsPageRefresh ? currentCourseId : null}
      />
      {formsHydrated ? (
        <KeptWorkNotice
          lessonLink={(lessonId) => {
            const lessons = sections.flatMap((section) => section.lessons);
            const index = lessons.findIndex((lesson) => lesson.id === lessonId);
            if (index < 0 || !currentCourseId) return null;
            return {
              name: `Lesson ${index + 1} '${lessons[index]!.title}'`,
              href: getLessonEditPath(currentCourseId, lessonId),
            };
          }}
        />
      ) : null}
      <KeptCurriculum
        sections={sections}
        hydrated={formsHydrated}
        onLessonChange={handleUpdateLesson}
        onEditSectionTitle={handleStartEditSectionTitle}
      />
      <KeptIncludes
        items={manualIncludesDraft}
        saved={serverIncludes}
        hydrated={formsHydrated}
        onText={handleUpdateManualInclusionText}
        onDetail={handleUpdateManualInclusionDetail}
      />
      <CourseSaveReporterContext.Provider value={reportSave}>
        <CourseEditFrame
          mode={isEditing ? "edit" : "create"}
          title={currentCourseId ? serverBasics.title || null : null}
          isPublished={currentCourseId ? isPublished : null}
          active={activeStep}
          onSelect={(step) => {
            if (isInitialLoadingCourse) {
              // Still loading: nothing to save yet, so the part changes at
              // once. Marked as a page move, so the address still naming the
              // old part does not pull the page back to it.
              if (step === activeStep) return;
              pendingWizardNavigationRef.current = step;
              setActiveStep(step);
            } else void navigateToStep(step);
          }}
          rail={railItems}
          revealPanel={cardReveal}
          courseKey={currentCourseId}
          saveState={<CourseSaveState state={topBarSaveState} />}
          saveAction={<CourseSaveRetry state={topBarSaveState} />}
          onPreview={() => void handlePreviewAction()}
          previewOffReason={currentCourseId ? undefined : "Add a title first"}
          header={{
            facts: activeRow?.fact ? (
              activeStep === "curriculum" &&
              !editingLessonTarget &&
              activeRow.warn &&
              curriculumIssues.length > 0 ? (
                <CurriculumIssuesButton
                  issues={curriculumIssues}
                  sections={sections}
                  label={activeRow.fact}
                  onGo={revealCurriculumItem}
                />
              ) : activeRow.warn ? (
                <StatusWord tone="changes">{activeRow.fact}</StatusWord>
              ) : (
                <span>{activeRow.fact}</span>
              )
            ) : null,
            actions:
              activeStep === "curriculum" && !editingLessonTarget ? (
                <AddSectionButton
                  place="header"
                  creatorId={editorData?.course.creatorId}
                  creating={
                    isCreatingSection ||
                    createSectionMutation.isPending ||
                    createCourseMutation.isPending
                  }
                  busy={
                    isReorderingSections || reorderSectionsMutation.isPending
                  }
                  onAdd={() => void handleAddSection()}
                />
              ) : undefined,
          }}
          panel={
            activeStep === "basics"
              ? {
                  ...COURSE_CARD_PANEL,
                  // Below 1024 px the card is a row at the end of Basics:
                  // open at first while the course has no thumbnail (it is
                  // added there), closed once it has one. Unknown until the
                  // course is read.
                  row: {
                    startsOpen: cardRowStartsOpen,
                    summary: cardRowSummary,
                  },
                  node: (
                    <CourseCardPanel
                      title={courseTitle}
                      shortDescription={shortDescription}
                      description={courseDescription}
                      thumbnail={thumbnail}
                      instructorAlias={instructorAlias}
                      showInstructorName={showInstructorName}
                      pricing={pricing}
                      sections={totalSections}
                      lessons={totalLessons}
                      duration={computedDuration}
                      DiscussionMarkdown={DiscussionMarkdown}
                      thumbnailActions={{
                        disabled: !isDownstreamUnlocked || isBasicsSaving,
                        busy: isThumbnailBusy,
                        percent: thumbnailUploadPercent,
                        onCancel: cancelThumbnailUpload,
                        onRetry: retryThumbnailUpload,
                        error: thumbnailUploadError,
                        onPick: triggerThumbnailUpload,
                        onDropFile: pickThumbnailFile,
                        // A published course keeps its thumbnail: it can
                        // only be changed there.
                        onRemove:
                          thumbnail && !isPublished
                            ? removeThumbnail
                            : undefined,
                        required: thumbnailBlockMessage,
                      }}
                    />
                  ),
                }
              : activeStep === "access-rules"
                ? {
                    ...ACCESS_RULES_PANEL,
                    node: (
                      <AccessRulesPanel
                        linkedOnly={factPricing.linkedOnly}
                        accessRules={
                          // A length waiting for "Save access" is not live:
                          // the panel says what learners get now.
                          stagedChanges.access.staged
                            ? {
                                ...accessRules,
                                durationMode:
                                  stagedChanges.access.saved.durationMode,
                                fixedDurationValue:
                                  stagedChanges.access.saved.fixedDurationValue,
                                fixedDurationUnit:
                                  stagedChanges.access.saved.fixedDurationUnit,
                              }
                            : accessRules
                        }
                      />
                    ),
                  }
                : activeStep === "extras"
                  ? {
                      ...INCLUDES_PANEL,
                      node: (
                        <IncludesPanel
                          items={manualIncludesDraft}
                          videoWords={includeVideoWords}
                          accessTitle={includeAccessTitle}
                        />
                      ),
                    }
                  : activeStep === "pricing"
                    ? {
                        ...BUYER_PRICE_PANEL,
                        node: (
                          <BuyerPricePanel
                            readsSellRows={readsSellRows}
                            courseId={currentCourseId}
                            title={courseTitle}
                            thumbnail={thumbnail}
                            pricing={pricing}
                            saved={stagedChanges.pricing.saved}
                            unsaved={isPricingDirty}
                            isPublished={isPublished}
                          />
                        ),
                      }
                    : undefined
          }
        >
          {isInitialLoadingCourse ? (
            <CourseWizardSkeleton activeStep={activeStep} />
          ) : (
            <Suspense
              fallback={<CourseWizardSkeleton activeStep={activeStep} />}
            >
              {COURSE_PARTS.map(({ id: step }) => {
                if (!mountedTabs.has(step)) return null;
                const next = nextPartOf(step);
                return (
                  <CoursePartPane key={step} shown={step === activeStep}>
                    {renderPart(step)}
                    {next && !isPublished ? (
                      <NextPartButton
                        nextLabel={next.label}
                        onNext={() => void navigateToStep(next.id)}
                        offReason={
                          !isDownstreamUnlocked
                            ? "Add a title first"
                            : undefined
                        }
                        busy={actionLoading !== null}
                      />
                    ) : null}
                  </CoursePartPane>
                );
              })}
            </Suspense>
          )}
        </CourseEditFrame>
      </CourseSaveReporterContext.Provider>
      {/* The bottom dock: the Undo message above, the leave question below,
          so neither covers the other. At phone width it sits above the
          app's bottom bar. Its live region is always there, so the Undo
          message is read out when it appears. */}
      <div className="le-scale-text pointer-events-none fixed inset-x-3 bottom-4 z-150 mx-auto flex max-w-xl flex-col items-center max-[640px]:bottom-[calc(58px+12px+var(--app-viewport-safe-area-bottom,0px))]">
        <div role="status" className="flex w-full flex-col items-center">
          <AnimatePresence>
            {pendingRemoval ? (
              <UndoToast
                key={pendingRemoval.key}
                text={`${pendingRemoval.label} removed`}
                onUndo={() => delayedRemoval.undo(pendingRemoval.key)}
              />
            ) : null}
          </AnimatePresence>
        </div>
        <UploadTray leaveQuestion={false} />
        <StagedChangesLeaveGuard
          waiting={stagedChanges.count}
          uploading={uploadsSending}
        />
      </div>

      {/* Floating Action Feedback Toast */}
      {toastMessage && (
        <ToastNotification
          message={toastMessage.message}
          type={toastMessage.type}
          onDismiss={() => setToastMessage(null)}
        />
      )}
      {/* Reusable Delete Confirmation Modal */}
      <ConfirmDeleteModal
        isOpen={deleteModalState.isOpen}
        title={deleteModalState.title}
        message={deleteModalState.message}
        onConfirm={deleteModalState.onConfirm}
        onClose={() =>
          setDeleteModalState((prev) => ({ ...prev, isOpen: false }))
        }
      />

      {/* Realistic Student-Facing Course Overview Full Preview Modal */}
      {isPreviewModalOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <CoursePreviewModal
            setIsPreviewModalOpen={setIsPreviewModalOpen}
            hasUnsavedChanges={hasUnsavedChanges}
            currentCourseId={currentCourseId}
            activePreviewData={activePreviewData}
            serverCategories={serverCategories}
            isPreviewLoading={isPreviewLoading}
            isPreviewError={isPreviewError}
            refetchPreview={refetchPreview}
          />,
          document.body,
        )}

      {/* Manage Categories Modal */}
      {isAddCategoryModalOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <CourseCategoriesModal
            handleCloseAddCategoryModal={handleCloseAddCategoryModal}
            handleCreateCategory={handleCreateCategory}
            newCategoryName={newCategoryName}
            setNewCategoryName={setNewCategoryName}
            addCategoryError={addCategoryError}
            setAddCategoryError={setAddCategoryError}
            createCategoryMutation={createCategoryMutation}
            serverCategories={serverCategories}
            isLoadingCategories={isLoadingCategories}
            setCategoryToDelete={setCategoryToDelete}
            deleteCategoryMutation={deleteCategoryMutation}
          />,
          document.body,
        )}

      {/* Delete Category Confirmation Modal */}
      <ConfirmDeleteModal
        isOpen={Boolean(categoryToDelete)}
        title="Delete Category"
        message={`Are you sure you want to delete the category "${categoryToDelete?.name}"? This action will remove it from available course categories.`}
        confirmLabel="Delete"
        onConfirm={handleConfirmDeleteCategory}
        onClose={() => setCategoryToDelete(null)}
      />

      <PublishNotifyDialog
        open={isPublishDialogOpen}
        onCancel={() => setIsPublishDialogOpen(false)}
        onPublish={(notifyLearners) => {
          setIsPublishDialogOpen(false);
          void handleFinalPublishCourse(notifyLearners);
        }}
      />

      {/* Unpublish Course Confirmation Modal */}
      <ConfirmDeleteModal
        isOpen={isUnpublishModalOpen}
        title="Unpublish Course"
        message="Are you sure you want to unpublish this course? It will return to Draft state and be hidden from the catalogue. Enrolled students will also lose access to it until you publish it again. Course content, curriculum, and settings are kept."
        confirmLabel="Unpublish"
        cancelLabel="Keep Published"
        onConfirm={handleConfirmUnpublishCourse}
        onClose={() => setIsUnpublishModalOpen(false)}
      />
    </div>
  );
}
