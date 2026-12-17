import type { CourseIncludeKind } from "@veolms/contracts";
// Publish interfaces
export type CourseVisibility = "public" | "private" | "unlisted";

export type ScheduleOption = "now" | "later";

export interface PublishState {
  visibility: CourseVisibility;
  scheduleOption: ScheduleOption;
  scheduleDate: string;
  scheduleTime: string;
}

// Extras interfaces
/**
 * A "This course includes" line as the editor holds it: the stored line's
 * fields, plus whether it is still being created.
 */
export interface IncludeDraftItem {
  id: string;
  text: string;
  detail?: string | null;
  icon?: string | null;
  color?: string | null;
  kind?: CourseIncludeKind;
  isPendingCreation?: boolean;
}

export interface ExtrasInclusionItem {
  id: string;
  text: string;
}

export type CertificateIssuanceType = "completion" | "percentage" | "custom";

export interface ExtrasState {
  inclusions: ExtrasInclusionItem[];
  enableCertificate: boolean;
  certificateTemplate: string;
  issuanceType: CertificateIssuanceType;
  minCompletionPercentage: number;
  customRuleText: string;
  autoEmailCertificate: boolean;
}

/**
 * What a lesson save did: true (all sent), false (failed), "held" (nothing
 * sent: only fields kept from earlier wait for Keep or Discard) or
 * "partly-held" (the rest was sent, kept fields wait). Both held words are
 * truthy, so a caller that only asks "did it go?" needs no change.
 */
export type PersistLessonResult = boolean | "held" | "partly-held";

/** The toast a card Save shows for a save that did not fail. */
export const lessonSaveToast = (
  result: Exclude<PersistLessonResult, false>,
): { message: string; type: "success" | "info" } =>
  result === true
    ? { message: "Lesson changes saved successfully.", type: "success" }
    : {
        message:
          result === "held"
            ? "Your kept changes wait for Keep or Discard at the top of the page. Answer that first, then try again."
            : "Your other changes were saved. Your kept changes wait for Keep or Discard at the top of the page. Answer that first, then try again.",
        type: "info",
      };

export interface PersistLessonOptions {
  collapseOnSuccess?: boolean;
  showCleanToast?: boolean;
  explicitCourseId?: string | null;
}
