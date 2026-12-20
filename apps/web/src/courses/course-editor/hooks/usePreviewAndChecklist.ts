import { useMemo } from "react";
import type { CourseEditorDataResponse } from "@veolms/contracts";
import { resolveCourseDurationSeconds } from "../../courseAdapter";
import type { CurriculumSectionItem } from "../curriculumItems";
import type { AccessRulesFormState } from "../accessRulesState";
import type { PricingFormState } from "../pricingState";
import { buildLocalPreviewData } from "../localPreview";
import type { ExtrasState } from "../editorLocalTypes";
import type { IncludeDraftItem } from "../editorLocalTypes";

export interface UsePreviewAndChecklistArgs {
  courseTitle: string;
  shortDescription: string;
  courseDescription: string;
  categoryId: string;
  difficultyLevel: "" | "beginner" | "intermediate" | "advanced";
  language: string;
  instructorAlias: string;
  showInstructorName: boolean;
  currentCourseId: string | null;
  courseVersion: number;
  thumbnailMediaId: string | null | undefined;
  // The address the Basics part shows for the chosen picture.
  thumbnail: string | null | undefined;
  isPreviewModalOpen: boolean;
  editorData: CourseEditorDataResponse | undefined;
  previewData:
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
      }
    | undefined;
  sections: CurriculumSectionItem[];
  accessRulesDraft: AccessRulesFormState;
  pricingDraft: PricingFormState;
  isPublished: boolean;
  manualIncludesDraft: IncludeDraftItem[];
  extras: ExtrasState;
}

export interface UsePreviewAndChecklistResult {
  activePreviewData:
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
      }
    | undefined;
}

export function usePreviewAndChecklist({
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
}: UsePreviewAndChecklistArgs): UsePreviewAndChecklistResult {
  const editorCourseSlug = editorData?.course?.slug;
  const editorCourseStatus = editorData?.course?.status;
  const editorCourseCreatorId = editorData?.course?.creatorId;
  const editorCourseThumbnailMediaId = editorData?.course?.thumbnailMediaId;
  const editorCourseThumbnailUrl = editorData?.course?.thumbnailUrl;
  const editorCourseThumbnailSrcSet = editorData?.course?.thumbnailSrcSet;
  const editorCourseBannerMediaId = editorData?.course?.bannerMediaId;
  const editorCourseBannerUrl = editorData?.course?.bannerUrl;
  const editorCourseBannerSrcSet = editorData?.course?.bannerSrcSet;
  const editorCourseTrailerMediaId = editorData?.course?.trailerMediaId;
  const editorCourseCreatedAt = editorData?.course?.createdAt;
  const editorCourseUpdatedAt = editorData?.course?.updatedAt;
  const editorCoursePublishedAt = editorData?.course?.publishedAt;
  const editorCourseTotalDurationSeconds =
    editorData?.course?.totalDurationSeconds;
  const editorAccessRulesId = editorData?.accessRules?.id;
  const editorPricingId = editorData?.pricing?.id;
  const editorSettingsId = editorData?.settings?.id;
  const editorEstimatedDuration = editorData?.settings?.estimatedDuration;

  const localPreviewData = useMemo<CourseEditorDataResponse | null>(() => {
    if (!isPreviewModalOpen) return null;

    return buildLocalPreviewData({
      currentCourseId,
      courseTitle,
      shortDescription,
      courseDescription,
      categoryId,
      difficultyLevel,
      language,
      instructorAlias,
      showInstructorName,
      courseVersion,
      isPublished,
      thumbnailMediaId,
      thumbnailUrl: thumbnail,
      trailerMediaId: editorCourseTrailerMediaId || null,
      sections,
      pricingDraft,
      accessRulesDraft,
      enableCertificate: extras.enableCertificate,
      manualIncludesDraft,
      editorDefaults: {
        course: {
          slug: editorCourseSlug,
          status: editorCourseStatus,
          creatorId: editorCourseCreatorId,
          thumbnailMediaId: editorCourseThumbnailMediaId,
          thumbnailUrl: editorCourseThumbnailUrl,
          thumbnailSrcSet: editorCourseThumbnailSrcSet,
          bannerMediaId: editorCourseBannerMediaId,
          bannerUrl: editorCourseBannerUrl,
          bannerSrcSet: editorCourseBannerSrcSet,
          trailerMediaId: editorCourseTrailerMediaId,
          createdAt: editorCourseCreatedAt,
          updatedAt: editorCourseUpdatedAt,
          publishedAt: editorCoursePublishedAt,
          totalDurationSeconds: editorCourseTotalDurationSeconds,
        },
        accessRules: { id: editorAccessRulesId },
        pricing: { id: editorPricingId },
        settings: {
          id: editorSettingsId,
          estimatedDuration: editorEstimatedDuration,
        },
      },
      totalDurationSeconds: resolveCourseDurationSeconds(
        editorCourseTotalDurationSeconds,
        editorEstimatedDuration,
      ),
    });
  }, [
    isPreviewModalOpen,
    currentCourseId,
    courseTitle,
    shortDescription,
    courseDescription,
    difficultyLevel,
    categoryId,
    instructorAlias,
    showInstructorName,
    language,
    courseVersion,
    isPublished,
    thumbnailMediaId,
    thumbnail,
    editorCourseSlug,
    editorCourseStatus,
    editorCourseCreatorId,
    editorCourseThumbnailMediaId,
    editorCourseThumbnailUrl,
    editorCourseThumbnailSrcSet,
    editorCourseBannerMediaId,
    editorCourseBannerUrl,
    editorCourseBannerSrcSet,
    editorCourseTrailerMediaId,
    editorCourseCreatedAt,
    editorCourseUpdatedAt,
    editorCoursePublishedAt,
    editorCourseTotalDurationSeconds,
    editorAccessRulesId,
    editorPricingId,
    editorSettingsId,
    editorEstimatedDuration,
    sections,
    accessRulesDraft,
    pricingDraft,
    extras.enableCertificate,
    manualIncludesDraft,
  ]);

  // Explicit non-reconciliation: when local preview data is available from wizard state,
  // it renders immediately. previewData remains fetched in the background without overwriting.
  const activePreviewData = localPreviewData || previewData;

  return {
    activePreviewData,
  };
}
