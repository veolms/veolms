import type { Selectable } from "kysely";
import type { Database } from "@veolms/database";
import type {
  Course,
  CourseAccessRule,
  CoursePricing,
  CourseSection,
  CourseSettings,
  LessonContent,
} from "@veolms/contracts";
import type { LessonContentRow } from "../curriculum/lesson-contents.repository.ts";
import {
  presentInternationalPrice,
  type StoredInternationalPrice,
} from "./international-price.ts";

/**
 * The single place course rows become API objects. A response schema strips
 * (or, when strict, rejects) keys it does not name, so each presenter lists
 * exactly the keys of its contract schema and nothing else.
 */

export interface CourseThumbnailUrls {
  thumbnailUrl: string | null;
  thumbnailSrcSet: { url: string; width: number; height: number }[];
}

type CourseRow = Pick<
  Selectable<Database["courses"]>,
  | "id"
  | "slug"
  | "title"
  | "short_description"
  | "description"
  | "difficulty"
  | "status"
  | "creator_id"
  | "category_id"
  | "thumbnail_media_id"
  | "trailer_media_id"
  | "instructor_alias"
  | "version"
  | "created_at"
  | "updated_at"
  | "published_at"
> &
  // List queries read neither; the editor and single-course reads do.
  Partial<
    Pick<
      Selectable<Database["courses"]>,
      "banner_media_id" | "cover_art_media_id"
    >
  >;

/** The full authoring view of a course (`courseSchema`). */
export function presentCourse(
  course: CourseRow,
  extras: {
    thumbnail?: CourseThumbnailUrls;
    banner?: CourseThumbnailUrls;
    coverArtUrl?: string | null;
    totalDurationSeconds?: number;
  } = {},
): Course {
  return {
    id: course.id,
    slug: course.slug,
    title: course.title,
    shortDescription: course.short_description,
    description: course.description,
    difficulty: course.difficulty,
    status: course.status,
    creatorId: course.creator_id,
    categoryId: course.category_id,
    thumbnailMediaId: course.thumbnail_media_id,
    trailerMediaId: course.trailer_media_id,
    ...(extras.thumbnail
      ? {
          thumbnailUrl: extras.thumbnail.thumbnailUrl,
          thumbnailSrcSet: extras.thumbnail.thumbnailSrcSet,
        }
      : {}),
    ...(course.banner_media_id !== undefined
      ? { bannerMediaId: course.banner_media_id }
      : {}),
    ...(extras.banner
      ? {
          bannerUrl: extras.banner.thumbnailUrl,
          bannerSrcSet: extras.banner.thumbnailSrcSet,
        }
      : {}),
    ...(course.cover_art_media_id !== undefined
      ? { coverArtMediaId: course.cover_art_media_id }
      : {}),
    ...(extras.coverArtUrl !== undefined
      ? { coverArtUrl: extras.coverArtUrl }
      : {}),
    instructorAlias: course.instructor_alias,
    version: course.version,
    createdAt: course.created_at.toISOString(),
    updatedAt: course.updated_at.toISOString(),
    publishedAt: course.published_at?.toISOString() ?? null,
    ...(extras.totalDurationSeconds !== undefined
      ? { totalDurationSeconds: extras.totalDurationSeconds }
      : {}),
  };
}

type SectionRow = Pick<
  Selectable<Database["course_sections"]>,
  "id" | "title" | "position"
>;

type LessonRow = Pick<
  Selectable<Database["course_lessons"]>,
  | "id"
  | "section_id"
  | "title"
  | "description"
  | "content_type"
  | "content_media_id"
  | "position"
  | "is_preview"
  | "is_published"
> &
  // Optional: editor-only details_version; thumbnail_media_id absent on older cached rows.
  Partial<
    Pick<
      Selectable<Database["course_lessons"]>,
      "details_version" | "thumbnail_media_id"
    >
  >;

type ResourceRow = Pick<
  Selectable<Database["lesson_resources"]>,
  "id" | "lesson_id" | "media_asset_id" | "title"
>;

type MediaRow = Pick<
  Selectable<Database["media_assets"]>,
  | "id"
  | "duration_seconds"
  | "original_filename"
  | "mime_type"
  | "size_bytes"
  | "status"
>;

/** Seconds of video a lesson plays; zero when it has no timed media. */
export function getLessonDurationSeconds(
  lesson: Pick<LessonRow, "content_media_id">,
  mediaById: ReadonlyMap<string, Pick<MediaRow, "duration_seconds">>,
): number {
  if (!lesson.content_media_id) return 0;
  return mediaById.get(lesson.content_media_id)?.duration_seconds ?? 0;
}

/**
 * Sections with their lessons and each lesson's resources, in the order the
 * rows were given (repositories return them ordered by position).
 */
export function presentCurriculum({
  sections,
  lessons,
  resources,
  mediaById,
  omitResourceMedia = false,
  withheldResourceIds,
  omitLessonDescriptions = false,
  withheldDescriptionLessonIds,
  contents,
  lessonIdsWithNotes,
}: {
  sections: readonly SectionRow[];
  lessons: readonly LessonRow[];
  resources: readonly ResourceRow[];
  mediaById: ReadonlyMap<string, MediaRow>;
  /** Leaves every resource's file details out, whatever `mediaById` holds. */
  omitResourceMedia?: boolean;
  /** Leaves these resources' file details out: the viewer may not download them. */
  withheldResourceIds?: ReadonlySet<string>;
  /**
   * Sends every lesson's description as null. The key stays: a web build
   * that still reads it from here must go on parsing the response.
   */
  omitLessonDescriptions?: boolean;
  /**
   * Lessons whose description is sent as null because the viewer may not
   * read them: see `createLessonContentAccess`.
   */
  withheldDescriptionLessonIds?: ReadonlySet<string>;
  /**
   * Every kind's content of the lessons, for the editor. Left out, the
   * lessons carry no `contents` (a learner is shown only the selected kind).
   */
  contents?: readonly LessonContentRow[];
  /** Lessons with published notes; every other lesson has `hasNotes: false`. */
  lessonIdsWithNotes?: ReadonlySet<string>;
}): CourseSection[] {
  const contentsByLesson = contents
    ? Map.groupBy(contents, (row) => row.lesson_id)
    : null;
  const lessonsBySection = Map.groupBy(lessons, (row) => row.section_id);
  const resourcesByLesson = Map.groupBy(resources, (row) => row.lesson_id);
  return sections.map((section) => ({
    id: section.id,
    title: section.title,
    position: section.position,
    lessons: (lessonsBySection.get(section.id) ?? []).map((lesson) => ({
      id: lesson.id,
      title: lesson.title,
      description:
        omitLessonDescriptions || withheldDescriptionLessonIds?.has(lesson.id)
          ? null
          : lesson.description,
      contentType: lesson.content_type,
      contentMediaId: lesson.content_media_id,
      thumbnailMediaId: lesson.thumbnail_media_id ?? null,
      durationSeconds: getLessonDurationSeconds(lesson, mediaById),
      position: lesson.position,
      isPreview: lesson.is_preview,
      isPublished: lesson.is_published,
      hasNotes: lessonIdsWithNotes?.has(lesson.id) ?? false,
      detailsVersion: lesson.details_version,
      resources: (resourcesByLesson.get(lesson.id) ?? []).map((resource) => {
        const media =
          omitResourceMedia || withheldResourceIds?.has(resource.id)
            ? undefined
            : mediaById.get(resource.media_asset_id);
        return {
          id: resource.id,
          mediaAssetId: resource.media_asset_id,
          title: resource.title,
          mediaAsset: media
            ? {
                originalFilename: media.original_filename,
                mimeType: media.mime_type,
                sizeBytes: Number(media.size_bytes),
                status: media.status,
              }
            : undefined,
        };
      }),
      ...(contentsByLesson
        ? {
            contents: presentLessonContents(
              lesson,
              contentsByLesson.get(lesson.id) ?? [],
              mediaById,
            ),
          }
        : {}),
    })),
  }));
}

/**
 * Every kind's content of a lesson. A lesson's file attached before kinds
 * existed (or by an import) is on the lesson only: it is listed as its
 * selected kind's, as the API keeps it when the kind is switched away from.
 */
function presentLessonContents(
  lesson: Pick<LessonRow, "id" | "content_type" | "content_media_id">,
  rows: readonly LessonContentRow[],
  mediaById: ReadonlyMap<string, MediaRow>,
): LessonContent[] {
  const contents = rows.map(presentLessonContent);
  if (
    lesson.content_type === "quiz" ||
    !lesson.content_media_id ||
    rows.some((row) => row.content_type === lesson.content_type)
  ) {
    return contents;
  }
  const media = mediaById.get(lesson.content_media_id);
  return [
    ...contents,
    presentLessonContent({
      lesson_id: lesson.id,
      content_type: lesson.content_type,
      media_id: lesson.content_media_id,
      body: null,
      original_filename: media?.original_filename ?? null,
      mime_type: media?.mime_type ?? null,
      size_bytes: media?.size_bytes ?? null,
      status: media?.status ?? null,
      duration_seconds: media?.duration_seconds ?? null,
    }),
  ];
}

/** One kind's content of a lesson, as the editor shows it. */
export function presentLessonContent(row: LessonContentRow): LessonContent {
  return {
    contentType: row.content_type,
    mediaId: row.media_id,
    body: row.body,
    media:
      row.media_id && row.original_filename !== null
        ? {
            originalFilename: row.original_filename,
            mimeType: row.mime_type ?? "application/octet-stream",
            sizeBytes: Number(row.size_bytes ?? 0),
            status: (row.status ?? "failed") as NonNullable<
              LessonContent["media"]
            >["status"],
            durationSeconds:
              row.duration_seconds === null ||
              row.duration_seconds === undefined
                ? null
                : Number(row.duration_seconds),
          }
        : null,
  };
}

export function presentAccessRule(
  rule: Pick<
    Selectable<Database["course_access_rules"]>,
    "id" | "access_type" | "duration_type" | "duration_days"
  >,
): CourseAccessRule {
  return {
    id: rule.id,
    accessType: rule.access_type,
    durationType: rule.duration_type,
    durationDays: rule.duration_days,
  };
}

export function presentPricing(
  pricing: Pick<
    Selectable<Database["course_pricing"]>,
    "id" | "pricing_type" | "price" | "currency" | "sale_price"
  > & {
    // Absent until the migration that adds the column has run.
    show_discount_badge?: boolean | null;
    linked_only?: boolean | null;
    emi_parts?: number | null;
  } & StoredInternationalPrice & {
      international_price_auto?: boolean | null;
    },
): CoursePricing {
  return {
    id: pricing.id,
    pricingType: pricing.pricing_type,
    price: pricing.price,
    currency: pricing.currency,
    salePrice: pricing.sale_price,
    showDiscountBadge: pricing.show_discount_badge === true,
    linkedOnly: pricing.linked_only === true,
    emiParts: (pricing.emi_parts ?? 3) as CoursePricing["emiParts"],
    international: presentInternationalPrice(pricing),
    internationalAuto: pricing.international_price_auto !== false,
  };
}

export function presentSettings(
  settings: Pick<
    Selectable<Database["course_settings"]>,
    | "id"
    | "allow_qa"
    | "allow_comments"
    | "allow_downloads"
    | "allow_notes"
    | "certificate_enabled"
    | "quiz_notifications_enabled"
    | "quizzes_published"
    | "show_instructor_name"
    | "language"
    | "estimated_duration"
  >,
): CourseSettings {
  return {
    id: settings.id,
    allowQa: settings.allow_qa,
    allowComments: settings.allow_comments,
    allowDownloads: settings.allow_downloads,
    allowNotes: settings.allow_notes,
    certificateEnabled: settings.certificate_enabled,
    quizNotificationsEnabled: settings.quiz_notifications_enabled,
    quizzesPublished: settings.quizzes_published,
    showInstructorName: settings.show_instructor_name,
    language: settings.language,
    estimatedDuration: settings.estimated_duration,
  };
}
