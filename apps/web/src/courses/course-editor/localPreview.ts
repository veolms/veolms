import type { CourseEditorDataResponse } from "@veolms/contracts";
import type { AccessType, AccessRulesFormState } from "./accessRulesState";
import { type PricingFormState, buildPricingPayload } from "./pricingState";
import type { IncludeDraftItem } from "./editorLocalTypes";

export interface BuildLocalPreviewParams {
  currentCourseId: string | null;
  courseTitle: string;
  shortDescription: string;
  courseDescription: string;
  categoryId: string;
  difficultyLevel: "beginner" | "intermediate" | "advanced" | "";
  language: string;
  instructorAlias: string;
  showInstructorName: boolean;
  courseVersion: number;
  isPublished: boolean;
  thumbnailMediaId?: string | null;
  // The address of the picture chosen in this window, used when it is not
  // the saved one yet (a new upload shows from here before the server has it).
  thumbnailUrl?: string | null;
  trailerMediaId?: string | null;
  sections: Array<{
    id: string;
    title: string;
    lessons: Array<{
      id: string;
      title: string;
      description?: string | null;
      contentType: "video" | "document" | "quiz" | "audio" | "image";
      contentMediaId?: string | null;
      durationSeconds?: number;
      isPreview?: boolean;
      isPublished?: boolean;
      resources?: Array<{
        id: string;
        name: string;
        mediaAssetId?: string;
      }>;
    }>;
  }>;
  pricingDraft: PricingFormState;
  accessRulesDraft: AccessRulesFormState;
  enableCertificate: boolean;
  manualIncludesDraft: IncludeDraftItem[];
  editorDefaults?: {
    course?: {
      slug?: string;
      status?: "draft" | "published" | "archived";
      creatorId?: string | null;
      thumbnailMediaId?: string | null;
      thumbnailUrl?: string | null;
      thumbnailSrcSet?: CourseEditorDataResponse["course"]["thumbnailSrcSet"];
      bannerMediaId?: string | null;
      bannerUrl?: string | null;
      bannerSrcSet?: CourseEditorDataResponse["course"]["bannerSrcSet"];
      trailerMediaId?: string | null;
      createdAt?: string;
      updatedAt?: string;
      publishedAt?: string | null;
      totalDurationSeconds?: number;
    } | null;
    accessRules?: { id?: string } | null;
    pricing?: { id?: string } | null;
    settings?: { id?: string; estimatedDuration?: number | null } | null;
  } | null;
  totalDurationSeconds?: number;
  now?: string;
}

export function buildLocalPreviewData({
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
  thumbnailUrl,
  trailerMediaId,
  sections,
  pricingDraft,
  accessRulesDraft,
  enableCertificate,
  manualIncludesDraft,
  editorDefaults,
  totalDurationSeconds,
  now = new Date().toISOString(),
}: BuildLocalPreviewParams): CourseEditorDataResponse | null {
  // Preserve course-title/course-ID boundary without "Untitled Course" fallback
  if (!currentCourseId || !courseTitle.trim()) {
    return null;
  }

  const totalSectionsCount = sections.length;
  const totalLessonsCount = sections.reduce(
    (acc, sec) => acc + (sec.lessons?.length ?? 0),
    0,
  );

  const isFixedDuration = accessRulesDraft.durationMode === "fixed";
  const unitMultiplier =
    accessRulesDraft.fixedDurationUnit === "Years"
      ? 365
      : accessRulesDraft.fixedDurationUnit === "Months"
        ? 30
        : accessRulesDraft.fixedDurationUnit === "Weeks"
          ? 7
          : 1;
  const durationDays = isFixedDuration
    ? (accessRulesDraft.fixedDurationValue || 30) * unitMultiplier
    : null;

  const pricingPayload = buildPricingPayload(pricingDraft);

  // The preview draws the course's pictures from their addresses, not their
  // ids. The saved picture brings its address and sizes from the server; a
  // picture chosen here but not saved yet shows from the address this window
  // has for it.
  const savedThumbnailMediaId =
    editorDefaults?.course?.thumbnailMediaId || null;
  const resolvedThumbnailMediaId =
    thumbnailMediaId !== undefined ? thumbnailMediaId : savedThumbnailMediaId;
  const showsSavedThumbnail =
    Boolean(resolvedThumbnailMediaId) &&
    resolvedThumbnailMediaId === savedThumbnailMediaId;
  const pictureFields = {
    thumbnailUrl: showsSavedThumbnail
      ? editorDefaults?.course?.thumbnailUrl || thumbnailUrl || null
      : resolvedThumbnailMediaId
        ? thumbnailUrl || null
        : null,
    thumbnailSrcSet: showsSavedThumbnail
      ? editorDefaults?.course?.thumbnailSrcSet
      : undefined,
    bannerMediaId: editorDefaults?.course?.bannerMediaId || null,
    bannerUrl: editorDefaults?.course?.bannerUrl || null,
    bannerSrcSet: editorDefaults?.course?.bannerSrcSet,
  };

  const courseData: CourseEditorDataResponse["course"] = {
    id: currentCourseId,
    slug: editorDefaults?.course?.slug || "",
    title: courseTitle.trim(),
    shortDescription: shortDescription.trim() || null,
    description: courseDescription.trim() || null,
    difficulty: difficultyLevel ? difficultyLevel : null,
    status: isPublished
      ? "published"
      : editorDefaults?.course?.status || "draft",
    creatorId: editorDefaults?.course?.creatorId || null,
    categoryId: categoryId || null,
    thumbnailMediaId: resolvedThumbnailMediaId,
    ...pictureFields,
    trailerMediaId:
      trailerMediaId ?? (editorDefaults?.course?.trailerMediaId || null),
    instructorAlias: instructorAlias.trim() || null,
    version: courseVersion,
    createdAt: editorDefaults?.course?.createdAt || now,
    updatedAt: editorDefaults?.course?.updatedAt || now,
    publishedAt: editorDefaults?.course?.publishedAt || null,
    totalSections: totalSectionsCount,
    totalLessons: totalLessonsCount,
    totalDurationSeconds:
      totalDurationSeconds ?? editorDefaults?.course?.totalDurationSeconds ?? 0,
  };

  const sectionsData: CourseEditorDataResponse["sections"] = sections.map(
    (sec, secIdx) => ({
      id: sec.id,
      title: sec.title,
      position: secIdx,
      lessons: (sec.lessons || []).map((les, lesIdx) => ({
        id: les.id,
        title: les.title,
        description: les.description || null,
        contentType: les.contentType,
        contentMediaId: les.contentMediaId ?? null,
        durationSeconds: les.durationSeconds,
        position: lesIdx,
        isPreview: Boolean(les.isPreview),
        isPublished: les.isPublished !== undefined ? les.isPublished : true,
        resources: (les.resources || []).map((res) => ({
          id: res.id,
          mediaAssetId: res.mediaAssetId || res.id,
          title: res.name,
        })),
      })),
    }),
  );

  const accessRulesData: CourseEditorDataResponse["accessRules"] = {
    id: editorDefaults?.accessRules?.id || "preview-access-rules",
    accessType: (accessRulesDraft.accessType as AccessType) || "everyone",
    durationType: isFixedDuration ? "fixed_duration" : "lifetime",
    durationDays,
  };

  const pricingData: CourseEditorDataResponse["pricing"] = {
    id: editorDefaults?.pricing?.id || "preview-pricing",
    pricingType: pricingPayload.pricingType,
    price: pricingPayload.price,
    salePrice: pricingPayload.salePrice,
    currency: pricingPayload.currency,
    showDiscountBadge: pricingPayload.showDiscountBadge,
  };

  const settingsData: CourseEditorDataResponse["settings"] = {
    id: editorDefaults?.settings?.id || "preview-settings",
    allowQa: accessRulesDraft.enableQA,
    allowComments: accessRulesDraft.enableComments,
    allowDownloads: accessRulesDraft.enableDownloads,
    allowNotes: accessRulesDraft.enableNotes,
    certificateEnabled: enableCertificate,
    showInstructorName: showInstructorName !== false,
    language: language || "en",
    estimatedDuration: editorDefaults?.settings?.estimatedDuration ?? null,
  };

  const includesData: CourseEditorDataResponse["includes"] = manualIncludesDraft
    .filter((inc) => Boolean(inc.text.trim()))
    .map((inc, index) => ({
      id: inc.id,
      text: inc.text.trim(),
      position: index,
      detail: inc.detail,
      icon: inc.icon,
      color: inc.color,
      kind: inc.kind,
    }));

  return {
    course: courseData,
    sections: sectionsData,
    accessRules: accessRulesData,
    pricing: pricingData,
    settings: settingsData,
    includes: includesData,
  };
}
