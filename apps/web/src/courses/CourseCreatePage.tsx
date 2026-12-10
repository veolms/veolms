import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  accessIncludeTitle,
  videoIncludeWords,
} from "./overview/coursePurchasePerks";
import {
  accessRulesValidity,
  isAccessRuleConfigEqual,
} from "./course-editor/accessRulesState";
import { pricingSaleNote, validatePricing } from "./course-editor/pricingState";
import "../styles/features/course-wizard.css";
import { createPortal } from "react-dom";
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
  useCourseEditor,
  useCoursePreview,
  useCourseValidation,
  useCreateCourse,
  useUpdateCourseBasics,
} from "../services/courses";
import { CourseBannerUpload } from "./course-editor/CourseBannerUpload";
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
  CourseCardPanel,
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
import { CourseSaveState } from "./course-edit/CourseSaveState";
import {
  CourseSaveReporterContext,
  useCourseSaveReports,
  useCourseSaveState,
  type PartSave,
} from "./course-edit/useCourseSaveState";
import { NextPartButton } from "./course-edit/NextPartButton";
import { useStagedCourseChanges } from "./course-edit/useStagedCourseChanges";
import { StagedChangeBar } from "./course-edit/StagedChangeBar";
import { StagedChangesLeaveGuard } from "./course-edit/StagedChangesLeaveGuard";
import {
  accessChangeMessage,
  pricingChangeMessage,
} from "./course-edit/stagedChangeMessages";
import { partFact } from "./course-edit/CoursePartFacts";
import { COURSE_PARTS } from "./course-edit/courseParts";
import type { RailItem } from "./lesson-edit/LessonEditSideList";
import { CoursePreviewModal } from "./course-editor/CoursePreviewModal";
import { CourseCategoriesModal } from "./course-editor/CourseCategoriesModal";
import { CourseNotificationsCard } from "./course-editor/CourseNotificationsCard";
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
import { useDelayedRemoval } from "./course-edit/useDelayedRemoval";
import { UndoToast } from "./course-edit/UndoToast";
import { AnimatePresence } from "motion/react";
import { useCapabilities } from "../services/authorization/authorization.queries";
import { useAuthStore } from "../store/auth.store";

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

export function CourseCreatePage({
  courseId: propCourseId,
  editCourseId: propEditCourseId,
  onNavigatePage,
}: CourseCreatePageProps) {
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
    uploadThumbnailFile,
    handleThumbnailFileSelect,
    thumbnailUploadPercent,
    cancelThumbnailUpload,
    retryThumbnailUpload,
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
    saveThumbnailMediaId: async (courseId, thumbnailMediaId) => {
      const updated = await updateBasicsMutation.mutateAsync({
        id: courseId,
        payload: { thumbnailMediaId, version: courseVersionRef.current },
      });
      setCourseVersion(updated.version);
      courseVersionRef.current = updated.version;
    },
  });

  async function saveBannerMediaId(
    bannerMediaId: string | null,
  ): Promise<number> {
    const targetCourseId = currentCourseIdRef.current || currentCourseId;
    if (!targetCourseId) {
      throw new Error("Save the course title before adding a banner.");
    }
    // A removal still in its Undo wait goes first, so it cannot clear the
    // new banner after it is saved.
    if (bannerMediaId !== null) await delayedRemoval.flush();
    const updated = await updateBasicsMutation.mutateAsync({
      id: targetCourseId,
      payload: { bannerMediaId, version: courseVersionRef.current },
    });
    setCourseVersion(updated.version);
    courseVersionRef.current = updated.version;
    return updated.version;
  }

  const triggerThumbnailUpload = () => {
    thumbnailInputRef.current?.click();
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
  } = useBasicsSaveStatus({
    setVideoTrailer,
    videoTrailerInputRef,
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
      setToastMessage(`Category "${created.name}" created successfully.`);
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
      setToastMessage(`Category "${targetName}" deleted successfully.`);
    } catch {
      setToastMessage(`Failed to delete category "${targetName}".`);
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
    setExpandedValidationArea,
    isUnpublishModalOpen,
    setIsUnpublishModalOpen,
  } = usePricingState({
    isSavingPricing,
  });

  // On a published course the price and the access length wait for their
  // own Save; nothing else sends them.
  const stagedChanges = useStagedCourseChanges({
    isPublished,
    pricing: { dirty: isPricingDirty, saved: serverPricingRef.current },
    access: {
      dirty: !isAccessRuleConfigEqual(accessRulesDraft, serverAccessRules),
      saved: serverAccessRules,
    },
  });

  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const {
    publishValidationError,
    setPublishValidationError,
    setPublishSaveFailed,
    triggerPublishSavedBriefly,
    publishOverallStatus,
  } = usePublishStatus({
    isPreviewModalOpen,
    setIsPreviewModalOpen,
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

  const {
    dragEnabledInclusionId,
    setDragEnabledInclusionId,
    handleAddManualInclusion,
    handleUpdateManualInclusionText,
    handleUpdateManualInclusionDetail,
    handleSetInclusionStyle,
    handleManualInclusionBlur,
    handleDeleteManualInclusion,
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
    isPreviewModalOpen,
    editorData,
    previewData,
    isValidating,
    serverValidation,
    sections,
    accessRulesDraft,
    accessRules,
    pricingDraft,
    pricing,
    isPublished,
    setExpandedValidationArea,
    manualIncludesDraft,
    extras,
    totalSections,
    totalLessons,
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

    const isMetaDirty = !isBasicsMetaEqual(
      basicsDraftRef.current,
      serverBasicsRef.current,
    );
    if (isMetaDirty) {
      if (!basicsDraftRef.current.title.trim()) {
        setCourseTitle(serverBasicsRef.current.title);
        setToastMessage("Course title cannot be empty.");
        return false;
      }
      const version = ++basicsVersionRef.current;
      markBasicsControlSaving("title", true);
      inFlightBasicsControlsRef.current.title =
        (inFlightBasicsControlsRef.current.title || 0) + 1;
      const previousSnapshot = { ...serverBasicsRef.current };
      try {
        await executeSerializedBasicsMetaMutation(
          "title",
          version,
          previousSnapshot,
        );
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
  useEffect(() => {
    if (activeStepAllowed || !firstAllowedStep) return;
    void navigateToStep(firstAllowedStep);
    // navigateToStep is rebuilt each render; the step decides.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStepAllowed, firstAllowedStep]);

  // Each part's save state, as the old footer showed it.
  const stepSaveStatus: Record<
    CourseWizardStepId,
    "saving" | "saved" | "failed" | null
  > = {
    basics: basicsOverallStatus,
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
  const { reports: reportedSaves, reportSave } = useCourseSaveReports();
  const courseSaveState = useCourseSaveState({
    courseExists: Boolean(currentCourseId),
    parts: [
      partSave(
        "basics",
        isBasicsDirty,
        () => BASICS_FIELD_KEYS.forEach(clearBasicsFieldStatus),
        setBasicsSaveFailed,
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
      isPricingDirty &&
      !stagedChanges.pricing.staged &&
      !validatePricing(pricing).isValid
        ? { status: "failed" }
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
                  Edit Course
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
  // the Publish checklist).
  const factData = {
    title: courseTitle,
    hasThumbnail: Boolean(thumbnailMediaId || thumbnail),
    hasDescription: Boolean(courseDescription.trim()),
    sections: totalSections,
    lessons: totalLessons,
    access: (() => {
      const validity = accessRulesValidity(accessRules);
      if (!validity) return null;
      return validity.durationType === "lifetime"
        ? { lifetime: true as const }
        : { lifetime: false as const, days: validity.durationDays ?? 0 };
    })(),
    price: {
      linkedOnly: pricing.linkedOnly,
      sellingPrice: pricing.sellingPrice,
      currency: pricing.currency,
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
        triggerThumbnailUpload={triggerThumbnailUpload}
        uploadThumbnailFile={uploadThumbnailFile}
        thumbnailUploadPercent={thumbnailUploadPercent}
        cancelThumbnailUpload={cancelThumbnailUpload}
        retryThumbnailUpload={retryThumbnailUpload}
        thumbnailUploadError={thumbnailUploadError}
        handleRemoveTrailer={handleRemoveTrailer}
        removeLater={delayedRemoval.remove}
        bannerUpload={
          <CourseBannerUpload
            courseId={currentCourseId}
            disabled={!isDownstreamUnlocked || isBasicsSaving}
            serverBannerMediaId={editorData?.course.bannerMediaId}
            serverBannerUrl={editorData?.course.bannerUrl}
            flushBasicsPersistence={flushBasicsPersistence}
            saveBannerMediaId={saveBannerMediaId}
            removeLater={delayedRemoval.remove}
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
          notify={setToastMessage}
        />
      </AccessRulesStepPanel>
    ) : panelStep === "pricing" ? (
      <PricingStepPanel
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
        currentCourseId={currentCourseId}
        navigateToStep={navigateToStep}
        onNavigatePage={onNavigatePage}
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
          onToast={setToastMessage}
        />
        <PluginCourseEditorSections
          step="extras"
          courseId={currentCourseId}
          courseSlug={editorData?.course.slug}
          notify={setToastMessage}
        />
      </ExtrasStepPanel>
    ) : (
      <PublishStepPanel
        isPublished={isPublished}
        serverValidation={serverValidation}
        factData={factData}
        actionLoading={actionLoading}
        isValidating={isValidating}
        onPublish={() => void openPublishDialog()}
        onUnpublish={() => setIsUnpublishModalOpen(true)}
        onCheckAgain={() => void handleValidateCourseAction()}
        onOpenPart={(step) => void navigateToStep(step)}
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
      <CourseStaticPageRefreshNotice
        courseId={followsPageRefresh ? currentCourseId : null}
      />
      <StagedChangesLeaveGuard waiting={stagedChanges.count} />
      <CourseSaveReporterContext.Provider value={reportSave}>
        <CourseEditFrame
          mode={isEditing ? "edit" : "create"}
          title={currentCourseId ? serverBasics.title || null : null}
          isPublished={currentCourseId ? isPublished : null}
          active={activeStep}
          onSelect={(step) => {
            if (isInitialLoadingCourse) setActiveStep(step);
            else void navigateToStep(step);
          }}
          rail={railItems}
          saveState={<CourseSaveState state={courseSaveState} />}
          onPreview={() => void handlePreviewAction()}
          previewOffReason={currentCourseId ? undefined : "Add a title first"}
          header={{
            facts: activeRow?.fact ? (
              <span
                className={
                  activeRow.warn ? "text-(--status-changes)" : undefined
                }
              >
                {activeRow.fact}
              </span>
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
                    />
                  ),
                }
              : activeStep === "access-rules"
                ? {
                    ...ACCESS_RULES_PANEL,
                    node: <AccessRulesPanel accessRules={accessRules} />,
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
      <AnimatePresence>
        {pendingRemoval ? (
          <UndoToast
            key={pendingRemoval.key}
            text={`${pendingRemoval.label} removed`}
            onUndo={() => delayedRemoval.undo(pendingRemoval.key)}
          />
        ) : null}
      </AnimatePresence>

      {/* Floating Action Feedback Toast */}
      {toastMessage && (
        <ToastNotification
          message={toastMessage}
          type="success"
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
