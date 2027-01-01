import type { Dispatch, ReactNode, SetStateAction } from "react";
import { CircleNotchIcon as CircleNotch } from "@phosphor-icons/react/CircleNotch";
import { ListChecksIcon as ListChecks } from "@phosphor-icons/react/ListChecks";
import type { UseMutationResult } from "@tanstack/react-query";
import {
  MAX_COURSE_INCLUDES,
  type CourseIncludeIcon,
  type CourseIncludePreset,
  type ReorderCourseIncludesRequest,
} from "@veolms/contracts";
import { CourseIncludesEditor } from "./CourseIncludesEditor";
import { FieldSaveFailedMark } from "./statusIndicators";
import type { ApiError } from "../../lib/api-error";
import type { ExtrasState } from "./editorLocalTypes";
import type { IncludeDraftItem } from "./editorLocalTypes";
import { CourseEditSection } from "../course-edit/CourseEditSection";
import { CertificatesSection } from "../course-edit/extras/CertificatesSection";
import { ForensicWatermarkSection } from "../course-edit/extras/ForensicWatermarkSection";

export interface ExtrasStepPanelProps {
  getExtrasControlDisplayStatus: (
    controlKey: string,
  ) => "saving" | "saved" | "failed" | null;
  extras: ExtrasState;
  isSavingCertificate: boolean;
  handleToggleCertificate: () => Promise<void>;
  handleCertificateTemplateChange: (template: string) => void;
  handleToggleAutoEmailCertificate: () => void;
  /** The video line's words, from the curriculum (`videoIncludeWords`). */
  videoWords: { title: string; detail: string };
  /** The access line's title, from the Access rules step (see `accessIncludeTitle`). */
  accessTitle: string | null;
  isReorderingIncludes: boolean;
  reorderIncludesMutation: UseMutationResult<
    { success: boolean },
    ApiError,
    { courseId: string; payload: ReorderCourseIncludesRequest },
    unknown
  >;
  extrasControlStatus: Record<string, "saved" | "failed" | null>;
  manualIncludesDraft: IncludeDraftItem[];
  isExtrasSaving: boolean;
  deletingIncludeIds: Set<string>;
  savingIncludeIds: Set<string>;
  dragEnabledInclusionId: string | null;
  handleInclusionDragStart: (
    e: React.DragEvent,
    index: number,
    text: string,
  ) => void;
  handleInclusionDragOver: (e: React.DragEvent, index: number) => void;
  handleInclusionDragEnd: () => Promise<void>;
  setDragEnabledInclusionId: Dispatch<SetStateAction<string | null>>;
  handleManualInclusionBlur: (id: string) => Promise<void>;
  handleUpdateManualInclusionText: (id: string, text: string) => void;
  handleUpdateManualInclusionDetail: (id: string, detail: string) => void;
  handleSetInclusionStyle: (
    id: string,
    style: { icon?: CourseIncludeIcon; color?: string },
  ) => Promise<void>;
  handleDeleteManualInclusion: (
    id: string,
    focusAfterUndo?: () => void,
  ) => void;
  failedRestoreInclude: { label: string } | null;
  isRetryingRestoreInclude: boolean;
  handleRetryRestoreInclude: () => Promise<void>;
  handleDismissFailedRestoreInclude: () => void;
  handleAddManualInclusion: (
    preset?: Partial<CourseIncludePreset>,
  ) => Promise<void>;
  /** The course being edited; none before its first save. */
  courseId?: string | null;
  /**
   * "Quizzes and notifications", then the sections plugins added to this
   * step (PluginCourseEditorSections), bare as they bring their own cards.
   */
  children?: ReactNode;
}

/**
 * The Extras part (spec §9): "Certificates" (only the switch while off),
 * "Forensic watermark" (once the course exists), "This course includes" (its lines, edited as learners see them), then
 * "Quizzes and notifications" and plugin sections, passed in as children.
 */
export function ExtrasStepPanel({
  getExtrasControlDisplayStatus,
  extras,
  isSavingCertificate,
  handleToggleCertificate,
  videoWords,
  accessTitle,
  isReorderingIncludes,
  reorderIncludesMutation,
  extrasControlStatus,
  manualIncludesDraft,
  isExtrasSaving,
  deletingIncludeIds,
  savingIncludeIds,
  dragEnabledInclusionId,
  handleInclusionDragStart,
  handleInclusionDragOver,
  handleInclusionDragEnd,
  setDragEnabledInclusionId,
  handleManualInclusionBlur,
  handleUpdateManualInclusionText,
  handleUpdateManualInclusionDetail,
  handleSetInclusionStyle,
  handleDeleteManualInclusion,
  handleAddManualInclusion,
  failedRestoreInclude,
  isRetryingRestoreInclude,
  handleRetryRestoreInclude,
  handleDismissFailedRestoreInclude,
  courseId,
  children,
}: ExtrasStepPanelProps) {
  const orderSaving = isReorderingIncludes || reorderIncludesMutation.isPending;
  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <CertificatesSection
        courseId={courseId}
        enabled={extras.enableCertificate}
        saving={isSavingCertificate}
        onToggle={() => void handleToggleCertificate()}
        failedMark={
          <FieldSaveFailedMark
            status={getExtrasControlDisplayStatus("enableCertificate")}
            testId="extras-field-status-enableCertificate"
          />
        }
      />

      {courseId ? <ForensicWatermarkSection courseId={courseId} /> : null}

      <CourseEditSection
        colour="green"
        icon={ListChecks}
        title="This course includes"
        purpose="Short lines learners see on the course page"
        trailing={
          orderSaving ? (
            <span className="inline-flex items-center gap-1 text-[calc(0.75rem*var(--le-scale,1))] font-semibold whitespace-nowrap text-(--accent-ink,var(--accent))">
              <CircleNotch
                size={12}
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
              />
              Saving order…
            </span>
          ) : (
            <>
              <FieldSaveFailedMark
                status={extrasControlStatus["inclusions"] ?? null}
                testId="extras-field-status-inclusions"
              />
              <span className="text-[calc(0.8125rem*var(--le-scale,1))] font-semibold whitespace-nowrap text-(--le-text-3)">
                {manualIncludesDraft.length} of {MAX_COURSE_INCLUDES}
              </span>
            </>
          )
        }
      >
        <CourseIncludesEditor
          items={manualIncludesDraft}
          videoWords={videoWords}
          accessTitle={accessTitle}
          busy={orderSaving || isExtrasSaving}
          isSaving={(id) => savingIncludeIds.has(id)}
          isDeleting={(id) => deletingIncludeIds.has(id)}
          dragEnabledId={dragEnabledInclusionId}
          setDragEnabledId={setDragEnabledInclusionId}
          onAdd={(preset) => void handleAddManualInclusion(preset)}
          onTextChange={handleUpdateManualInclusionText}
          onDetailChange={handleUpdateManualInclusionDetail}
          onCommit={(id) => void handleManualInclusionBlur(id)}
          onStyle={(id, style) => void handleSetInclusionStyle(id, style)}
          onDelete={handleDeleteManualInclusion}
          failedRestore={
            failedRestoreInclude
              ? {
                  label: failedRestoreInclude.label,
                  retrying: isRetryingRestoreInclude,
                  onRetry: () => void handleRetryRestoreInclude(),
                  onDismiss: handleDismissFailedRestoreInclude,
                }
              : null
          }
          onDragStart={handleInclusionDragStart}
          onDragOver={handleInclusionDragOver}
          onDragEnd={() => void handleInclusionDragEnd()}
        />
      </CourseEditSection>
      {children}
    </div>
  );
}
