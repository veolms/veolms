import {
  COURSE_COVER_ART,
  LESSON_DOCUMENT_MAX_BYTES,
  type NoteQuiz,
  type NoteQuizCheckRequest,
  type NoteQuizCheckResponse,
  type Permission,
} from "@veolms/contracts";
import crypto from "node:crypto";
import type { FastifyBaseLogger } from "fastify";
import type { Kysely } from "kysely";
import type { Database, DatabaseExecutor } from "@veolms/database";
import type {
  CreateCourseRequest,
  UpdateCourseBasicsRequest,
  CourseBasicsResponse,
  CourseCreatedResponse,
  CourseListQuery,
  CourseListResponse,
  CourseOverviewResponse,
  CourseSummary,
  LessonDescriptionResponse,
  LearnerLessonNote,
  LessonMediaLinkResponse,
  CoursePricingSummary,
  CoursePublicCurriculum,
  ManagedCourseSummary,
} from "@veolms/contracts";
import { config } from "../../../config.ts";
import {
  courseMediaById,
  getCourseContent,
  catalogPages,
  publishedAccessFacts,
  publishedCourseOptions,
  type CourseContentKey,
  type CourseContentSources,
} from "./course-content.ts";
import { cacheTags } from "@veolms/api-core";
import {
  getCachedPublicCourseContent,
  type PublicCourseContent,
} from "../shared/course-content-cache.ts";
import { AppError } from "../../../lib/errors.ts";
import { checkNoteQuestion, loadNoteQuiz } from "../../quizzes/index.ts";
import type { AppServices } from "../../../services/index.ts";
import {
  slugify,
  assertOptimisticUpdate,
  canManageCourse,
  mayManageCourse,
  getCourseAndVerifyOwner as verifyCourseOwner,
} from "../shared/courses.utils.ts";
import {
  ADMIN_ROLE,
  createAuthService,
  type AuthService,
} from "../../auth/index.ts";
import { hasAcademyPermission } from "../../authorization/index.ts";
import * as courseRepo from "./course.repository.ts";
import {
  decodePublishedCourseCursor,
  encodePublishedCourseCursor,
} from "./published-course-cursor.ts";
import {
  presentInternationalPrice,
  type StoredInternationalPrice,
} from "../shared/international-price.ts";
import {
  createCategoryService,
  type CategoryService,
} from "../category/category.service.ts";
import {
  createCurriculumService,
  type CurriculumService,
} from "../curriculum/curriculum.service.ts";
import {
  createConfigurationService,
  type ConfigurationService,
} from "../configuration/configuration.service.ts";
import {
  createIncludesService,
  type IncludesService,
} from "../includes/includes.service.ts";
import {
  createAccessService,
  isOpenFreeCourse,
  isRestrictedFreeCourse,
  scopeOpensSection,
  type CourseAccessScope,
} from "../../access/index.ts";
import { resolveCoursePricing } from "../../commerce/index.ts";
import {
  createMediaService,
  inlineLinkOptions,
  type MediaService,
} from "../../media/index.ts";

/** How long an audio or image lesson's file address works. */
const LESSON_MEDIA_LINK_SECONDS = 15 * 60;
/**
 * How long an audio lesson's file address works: the browser goes on
 * asking for parts of the file while it is listened to (and after a
 * pause), so it must outlast a long lesson, not only its start.
 */
const LESSON_AUDIO_LINK_SECONDS = 3 * 60 * 60;
/** A reading's file as text (Markdown or plain): never more than this. */
const LESSON_TEXT_DOCUMENT_MAX_BYTES = 2 * 1024 * 1024;
/**
 * The files a reading lesson can be read from, and the largest of each. A
 * PDF's limit (`LESSON_DOCUMENT_MAX_BYTES`) is the one the editor checks
 * an upload against; the reader draws it page by page.
 */
const LESSON_DOCUMENT_TYPES: ReadonlyMap<string, number> = new Map([
  ["application/pdf", LESSON_DOCUMENT_MAX_BYTES],
  ["text/markdown", LESSON_TEXT_DOCUMENT_MAX_BYTES],
  ["text/plain", LESSON_TEXT_DOCUMENT_MAX_BYTES],
]);
import { resolveAliasedBasicsUpdate } from "./basics-aliased-field.ts";
import { ALLOWED_THUMBNAIL_MIME_TYPES } from "../shared/picture-asset.ts";
import { resolveBasicsCategoryUpdate } from "./basics-category.ts";
import { resolveDetailsLevelUpdate } from "./details-level.ts";
import {
  createLinksService,
  type LinksService,
} from "../links/links.service.ts";
import {
  isLessonListedInOverview,
  resolveOverviewVisibility,
  type OverviewViewer,
} from "./overview-visibility.ts";
import {
  createLessonContentAccess,
  findFirstPublishedLessonId,
  isLessonDescriptionPublic,
  viewerIsCourseStaff,
} from "./lesson-content-access.ts";
import {
  getLessonDurationSeconds,
  presentAccessRule,
  presentCourse,
  presentCurriculum,
  presentPricing,
  presentSettings,
  type CourseThumbnailUrls,
} from "../shared/courses.presenters.ts";

const accessService = createAccessService();

/**
 * Resource rows for a viewer who may not download them. Each keeps its place
 * in its lesson and loses its name: a resource's title starts out as the
 * name of the uploaded file, so the title says as much as the file name.
 */
function redactLockedResources<
  Resource extends { lesson_id: string; title: string },
>(resources: readonly Resource[]): Resource[] {
  const countByLesson = new Map<string, number>();
  return resources.map((resource) => {
    const position = (countByLesson.get(resource.lesson_id) ?? 0) + 1;
    countByLesson.set(resource.lesson_id, position);
    return { ...resource, title: `Resource ${position}` };
  });
}

type PublishedCourseSummaryRow = Awaited<
  ReturnType<typeof courseRepo.listPublishedCourses>
>[number];
type PublicCourseSummaryRow = Omit<
  PublishedCourseSummaryRow,
  "created_at" | "created_at_cursor"
>;

type PublicThumbnailVariant = CourseThumbnailUrls["thumbnailSrcSet"][number];

const NO_THUMBNAIL: CourseThumbnailUrls = {
  thumbnailUrl: null,
  thumbnailSrcSet: [],
};

/** `srcset` entries as the learner-facing schemas carry them. */
function toSrcSet(variants: readonly PublicThumbnailVariant[]) {
  return variants.map(({ url, width }) => ({ url, width }));
}

/** What a viewer's access to a course is decided and priced from. */
export interface CourseAccessFacts {
  id: string;
  slug: string;
  status: string;
  creatorId: string | null;
  /**
   * `course_pricing.pricing_type` as stored: playback and lesson text read
   * whether a course is open from it, not from the price checkout charges.
   */
  storedPricingType: string | null;
  accessType: string | null;
  pricing: CoursePricingSummary;
  canSelfEnroll: boolean;
}

interface StoredPricingFacts extends StoredInternationalPrice {
  pricing_type: string | null;
  price: number | string | null;
  currency: string | null;
  sale_price: number | string | null;
  show_discount_badge: boolean | null;
}

/** A course's price as every learner-facing answer presents it. */
function presentPricingSummary(row: StoredPricingFacts): CoursePricingSummary {
  return row.pricing_type
    ? {
        pricingType: row.pricing_type as "free" | "paid",
        price: Number(row.price ?? 0),
        currency: row.currency ?? "INR",
        salePrice:
          row.sale_price !== null && row.sale_price !== undefined
            ? Number(row.sale_price)
            : null,
        showDiscountBadge: row.show_discount_badge === true,
        international: presentInternationalPrice(row),
      }
    : {
        pricingType: "free",
        price: 0,
        currency: "INR",
        salePrice: null,
        showDiscountBadge: false,
        international: null,
      };
}

/** Every published course with the price in force, from the shared cache. */
export async function listPublishedCoursePrices(
  database: Kysely<Database>,
): Promise<Array<{ id: string; pricing: CoursePricingSummary }>> {
  const rows = await fetchPublishedAccessFacts(database);
  return rows.map((row) => ({
    id: row.id,
    pricing: presentPricingSummary(row),
  }));
}

const fetchPublishedAccessFacts = (database: Kysely<Database>) =>
  publishedAccessFacts.fetch(
    "published",
    () => courseRepo.listCourseAccessFacts(database, { published: true }),
    { tags: [cacheTags.catalog, cacheTags.site] },
  );

/**
 * The same rule, on the same stored values, as the course overview's
 * `canSelfEnroll`, so a card, the page it opens and the access answers
 * agree. Whether the course is free is read as checkout reads it: a priced
 * course that sells for nothing is a free one.
 */
function courseOffersSelfEnrollment(
  row: { pricing_type: string | null; access_type: string | null },
  pricing: CoursePricingSummary,
): boolean {
  return !isRestrictedFreeCourse({
    pricing_type: resolveCoursePricing(
      row.pricing_type
        ? {
            pricing_type: row.pricing_type,
            price: pricing.price,
            sale_price: pricing.salePrice,
          }
        : null,
    ).pricingType,
    access_type: row.access_type,
  });
}

/**
 * A short fingerprint of a course's public curriculum. Delivery URLs are
 * read without their query, whose signature and expiry change with every
 * answer while the image stays the same.
 */
function fingerprintPublicCurriculum(curriculum: unknown): string {
  const stable = JSON.stringify(curriculum, (key, value: unknown) =>
    (key === "thumbnailUrl" || key === "url") && typeof value === "string"
      ? value.split("?")[0]
      : value,
  );
  return crypto.createHash("sha256").update(stable).digest("hex").slice(0, 16);
}

export const COURSE_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

/**
 * A course's length is the sum of its lesson media; one with no timed media
 * falls back to the instructor's estimate (stored in minutes).
 */
function resolveTotalDurationSeconds(
  lessonDurationSeconds: number,
  estimatedDurationMinutes: number | null | undefined,
): number {
  if (lessonDurationSeconds > 0) return lessonDurationSeconds;
  return estimatedDurationMinutes && estimatedDurationMinutes > 0
    ? estimatedDurationMinutes * 60
    : 0;
}

const FALLBACK_THUMBNAIL_WIDTHS = [160, 240, 320, 480, 640, 960, 1280] as const;

function resolveFallbackThumbnailVariants(
  services: AppServices,
  thumbnailMediaId?: string | null,
  thumbnailStorageKey?: string | null,
): PublicThumbnailVariant[] {
  if (!thumbnailMediaId) return [];

  const thumbnailPrefix = resolveThumbnailPrefix(
    thumbnailMediaId,
    thumbnailStorageKey,
  );

  return FALLBACK_THUMBNAIL_WIDTHS.flatMap((width) => {
    const url = services.storage.getPublicObjectUrl(
      `${thumbnailPrefix}/${width}.webp`,
    );
    return url ? [{ url, width, height: Math.round((width * 9) / 16) }] : [];
  });
}

function resolveThumbnailPrefix(
  thumbnailMediaId: string,
  thumbnailStorageKey?: string | null,
): string {
  const normalizedKey = thumbnailStorageKey?.replace(/^\/+/, "") ?? "";
  const visibilityPrefix = normalizedKey.startsWith("protected/")
    ? "protected/"
    : "public/";
  return `${visibilityPrefix}thumbnails/${thumbnailMediaId}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getPersistedThumbnailKey(
  metadata: unknown,
  variant: "full" | number,
): string | null {
  if (!isRecord(metadata)) return null;

  if (variant === "full") {
    const full = metadata.full;
    if (!isRecord(full) || typeof full.key !== "string") return null;
    return full.key.trim() || null;
  }

  if (!Array.isArray(metadata.variants)) return null;
  const matchingVariant = metadata.variants.find(
    (item) => isRecord(item) && item.width === variant,
  );
  if (!isRecord(matchingVariant) || typeof matchingVariant.key !== "string") {
    return null;
  }
  return matchingVariant.key.trim() || null;
}

function resolvePublicThumbnailUrls(
  services: AppServices,
  metadata: unknown,
  thumbnailMediaId?: string | null,
  thumbnailStorageKey?: string | null,
): {
  thumbnailUrl: string | null;
  thumbnailSrcSet: PublicThumbnailVariant[];
} {
  const thumbnailPrefix = thumbnailMediaId
    ? resolveThumbnailPrefix(thumbnailMediaId, thumbnailStorageKey)
    : null;
  const fallbackUrl = thumbnailMediaId
    ? services.storage.getPublicObjectUrl(`${thumbnailPrefix}/full.webp`)
    : null;
  const persistedFullKey = getPersistedThumbnailKey(metadata, "full");
  const thumbnailUrl = persistedFullKey
    ? (services.storage.getPublicObjectUrl(persistedFullKey) ?? fallbackUrl)
    : fallbackUrl;
  const fallbackVariants = resolveFallbackThumbnailVariants(
    services,
    thumbnailMediaId,
    thumbnailStorageKey,
  );

  if (
    typeof metadata !== "object" ||
    metadata === null ||
    Array.isArray(metadata)
  ) {
    return { thumbnailUrl, thumbnailSrcSet: fallbackVariants };
  }

  const record = metadata as Record<string, unknown>;
  const variants = Array.isArray(record.variants)
    ? record.variants.flatMap((variant): PublicThumbnailVariant[] => {
        if (
          typeof variant !== "object" ||
          variant === null ||
          Array.isArray(variant)
        ) {
          return [];
        }
        const item = variant as Record<string, unknown>;
        // Sizes go out through schemas that require positive integers; a
        // malformed variant is skipped rather than failing the whole list.
        if (!isPositiveInteger(item.width) || !isPositiveInteger(item.height)) {
          return [];
        }
        const persistedKey = getPersistedThumbnailKey(metadata, item.width);
        const derivedKey = thumbnailPrefix
          ? `${thumbnailPrefix}/${item.width}.webp`
          : null;
        const key = persistedKey ?? derivedKey;
        const url = key ? services.storage.getPublicObjectUrl(key) : null;
        return url ? [{ url, width: item.width, height: item.height }] : [];
      })
    : [];

  return {
    thumbnailUrl,
    thumbnailSrcSet: variants.length > 0 ? variants : fallbackVariants,
  };
}
import {
  createCourseDeletionService,
  type CourseDeletionService,
} from "../lifecycle/course-deletion.service.ts";

import {
  createLessonNotesService,
  type LessonNotesService,
} from "../notes/lesson-notes.service.ts";

export interface CourseServiceOptions {
  database: Kysely<Database>;
  services: AppServices;
  authService?: AuthService;
  categoryService?: CategoryService;
  curriculumService?: CurriculumService;
  configurationService?: ConfigurationService;
  includesService?: IncludesService;
  mediaService?: MediaService;
  deletionService?: CourseDeletionService;
  linksService?: LinksService;
  lessonNotesService?: LessonNotesService;
  /** See `COURSE_OVERVIEW_LESSON_DESCRIPTIONS`. */
  overviewLessonDescriptions?: boolean;
}

export function createCourseService({
  database,
  services,
  authService = createAuthService({ database }),
  categoryService = createCategoryService({ database }),
  curriculumService = createCurriculumService({ database, services }),
  configurationService = createConfigurationService({ database }),
  includesService = createIncludesService({ database }),
  mediaService = createMediaService({ database, services }),
  linksService = createLinksService({ database }),
  deletionService = createCourseDeletionService({
    database,
    storage: services.storage,
  }),
  lessonNotesService = createLessonNotesService({
    database,
    services,
    lessons: curriculumService,
  }),
  overviewLessonDescriptions = config.COURSE_OVERVIEW_LESSON_DESCRIPTIONS,
}: CourseServiceOptions) {
  const contentSources: CourseContentSources = {
    categoryService,
    curriculumService,
    configurationService,
    includesService,
    mediaService,
    authService,
    lessonNotesService,
  };

  async function toPublicCourseSummary(row: PublicCourseSummaryRow) {
    const totalDurationSeconds = resolveTotalDurationSeconds(
      Number(row.lesson_duration_seconds ?? 0),
      row.estimated_duration,
    );

    const pricing = presentPricingSummary(row);

    const { thumbnailUrl, thumbnailSrcSet } = resolvePublicThumbnailUrls(
      services,
      row.thumbnail_metadata,
      row.thumbnail_media_id,
      row.thumbnail_storage_key,
    );

    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      shortDescription: row.short_description ?? "",
      thumbnailUrl,
      thumbnailSrcSet: toSrcSet(thumbnailSrcSet),
      totalSections: Number(row.total_sections ?? 0),
      totalLessons: Number(row.total_lessons ?? 0),
      totalDurationSeconds,
      pricing,
      certificateEnabled: Boolean(row.certificate_enabled ?? false),
      canSelfEnroll: courseOffersSelfEnrollment(row, pricing),
      // A linked-only course is shown as free with the courses that give
      // it; few courses are, so they are looked up one by one.
      ...(row.linked_only === true
        ? { includedWith: await linksService.listCoursesIncluding(row.id) }
        : {}),
    } satisfies CourseSummary;
  }

  /**
   * The published courses linked to a course, in link order, as the
   * catalogue's summaries.
   */
  async function listIncludedCourseSummaries(courseId: string) {
    const ids = await linksService.listPublishedLinkedCourseIds(courseId);
    if (ids.length === 0) return [];
    const rows = await courseRepo.listHomeDiscoveryCourses(database, {
      limit: ids.length,
      order: "recent",
      courseIds: ids,
    });
    const summaries = await Promise.all(rows.map(toPublicCourseSummary));
    const order = new Map(ids.map((id, index) => [id, index]));
    return summaries
      .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
      .map((summary) => ({
        id: summary.id,
        slug: summary.slug,
        title: summary.title,
        thumbnailUrl: summary.thumbnailUrl,
        thumbnailSrcSet: summary.thumbnailSrcSet,
        worth:
          !summary.includedWith && summary.pricing.pricingType === "paid"
            ? {
                amount: summary.pricing.salePrice ?? summary.pricing.price,
                currency: summary.pricing.currency,
                international: summary.pricing.international
                  ? {
                      amountMinor: summary.pricing.international.salePriceMinor,
                      currency: summary.pricing.international.currency,
                    }
                  : null,
              }
            : null,
      }));
  }

  /**
   * Verifies course existence and owner permissions.
   */
  /** Refuses a category id that names no category. */
  async function assertCategoryExists(
    categoryId: string | null | undefined,
  ): Promise<void> {
    if (!categoryId) return;
    if (await categoryService.findCategoryById(categoryId)) return;
    throw new AppError(
      400,
      "INVALID_CATEGORY",
      "Selected category does not exist.",
    );
  }

  /**
   * The viewer, with whether they may preview every course: drafts and
   * lessons open to reviewers and editors as they do to the creator.
   */
  async function withPreviewReach<Viewer extends OverviewViewer>(
    user: Viewer | undefined,
  ): Promise<(Viewer & { previewsEveryCourse: boolean }) | undefined> {
    if (!user) return undefined;
    return {
      ...user,
      previewsEveryCourse: await hasAcademyPermission(
        database,
        user.id,
        "course.preview",
      ),
    };
  }

  /** Admin, or course.read through a role that reaches every course. */
  async function seesEveryCourse(
    userId: string,
    userRoles?: readonly string[],
  ): Promise<boolean> {
    if (userRoles?.includes(ADMIN_ROLE)) return true;
    return await hasAcademyPermission(database, userId, "course.read");
  }

  function getCourseAndVerifyOwner(
    courseId: string,
    creatorId: string,
    userRoles: readonly string[] | undefined,
    permission: Permission,
  ) {
    return verifyCourseOwner(
      database,
      courseId,
      creatorId,
      userRoles,
      permission,
    );
  }

  /**
   * Thumbnail URLs for a media row the caller has already loaded. A
   * thumbnail under a public CDN prefix needs no further query; one stored
   * under a protected prefix is served through a signed delivery URL.
   */
  async function resolveThumbnailFromMedia(
    media: { id: string; metadata: unknown; storage_key: string },
    requestingUserId?: string,
    userRoles?: readonly string[],
  ): Promise<CourseThumbnailUrls> {
    const publicUrls = resolvePublicThumbnailUrls(
      services,
      media.metadata,
      media.id,
      media.storage_key,
    );
    if (
      publicUrls.thumbnailUrl &&
      services.storage.isCdnPublicKey(media.storage_key)
    ) {
      return publicUrls;
    }

    try {
      const directUrl = await mediaService.getMediaDelivery(
        media.id,
        requestingUserId,
        userRoles,
      );
      return { thumbnailUrl: directUrl.url, thumbnailSrcSet: [] };
    } catch (error) {
      // Keep an orphaned media reference from breaking an otherwise valid
      // course response. Access and CDN configuration failures still
      // propagate so the caller never silently receives a proxy URL.
      if (error instanceof AppError && error.statusCode === 404) {
        return NO_THUMBNAIL;
      }
      throw error;
    }
  }

  async function resolveCourseThumbnailUrls(
    thumbnailMediaId: string | null | undefined,
    requestingUserId?: string,
    userRoles?: readonly string[],
  ): Promise<CourseThumbnailUrls> {
    if (!thumbnailMediaId) return NO_THUMBNAIL;

    const media = await mediaService.getMediaAsset(
      thumbnailMediaId,
      requestingUserId,
      userRoles,
    );
    if (!media) return NO_THUMBNAIL;

    return await resolveThumbnailFromMedia(media, requestingUserId, userRoles);
  }

  /**
   * The address of a course's cover art, in the one size the apps are given.
   * Null when there is none, or when it is not public: the phone fetches it
   * outside the page, without the viewer's session. Whoever uploaded it, it
   * is the same for every viewer: it was checked when it was saved.
   */
  async function resolveCoverArtUrl(
    coverArtMediaId: string | null | undefined,
  ): Promise<string | null> {
    if (!coverArtMediaId) return null;
    const media = await mediaService.getMediaAsset(coverArtMediaId);
    if (!media || !services.storage.isCdnPublicKey(media.storage_key)) {
      return null;
    }
    return services.storage.getPublicObjectUrl(
      `${resolveThumbnailPrefix(media.id, media.storage_key)}/${COURSE_COVER_ART.width}.webp`,
    );
  }

  /** Refuses a picture the phone's media controls could not show well. */
  async function assertCoverArt(
    coverArtMediaId: string,
    userId: string,
    userRoles?: readonly string[],
  ): Promise<void> {
    const refuse = (message: string) =>
      new AppError(400, "INVALID_COVER_ART", message);
    const media = await mediaService.getMediaAsset(
      coverArtMediaId,
      userId,
      userRoles,
    );
    if (
      !media ||
      media.type !== "image" ||
      !(COURSE_COVER_ART.mimeTypes as readonly string[]).includes(
        media.mime_type,
      )
    ) {
      throw refuse("This picture must be a JPG, PNG or WebP image.");
    }
    // An upload that is given up takes its row, and so the course's picture.
    if (media.status !== "ready" && media.status !== "uploaded") {
      throw refuse("This picture has not finished uploading.");
    }
    if (!services.storage.isCdnPublicKey(media.storage_key)) {
      throw refuse("This picture must be uploaded as a public image.");
    }
    const size = await mediaService.readPictureSize(media);
    if (!size) throw refuse("This picture could not be read.");
    if (size.width !== size.height) {
      throw refuse("This picture must be square.");
    }
    if (size.width < COURSE_COVER_ART.minSide) {
      throw refuse(
        `This picture must be at least ${COURSE_COVER_ART.minSide} x ${COURSE_COVER_ART.minSide} pixels.`,
      );
    }
  }

  /**
   * One read for every media row a curriculum shows: lesson videos (for
   * their duration) and resource files (for their name, type and size).
   */
  async function loadCurriculumMedia(
    lessons: readonly { content_media_id: string | null }[],
    resources: readonly { media_asset_id: string }[],
    ownerId?: string,
    userRoles?: readonly string[],
  ) {
    const mediaIds = new Set<string>();
    for (const lesson of lessons) {
      if (lesson.content_media_id) mediaIds.add(lesson.content_media_id);
    }
    for (const resource of resources) mediaIds.add(resource.media_asset_id);

    const assets = await mediaService.getMediaAssets(
      Array.from(mediaIds),
      ownerId,
      userRoles,
    );
    return new Map(assets.map((media) => [media.id, media]));
  }

  /**
   * Lists published courses with optional filtering.
   */
  async function listPublishedCourses(
    filters?: CourseListQuery,
  ): Promise<CourseListResponse> {
    const sort = filters?.sort ?? "latest";
    const cursor = filters?.cursor
      ? decodePublishedCourseCursor(filters.cursor, sort)
      : undefined;
    // The contract leaves `limit` optional; an omitted limit used to return
    // the ENTIRE catalog (plus per-row correlated subqueries) on a public,
    // unauthenticated endpoint. Default to the contract's maximum instead —
    // callers that want more pages follow nextCursor.
    const pageLimit = filters?.limit ?? 60;
    if (filters?.search) {
      return await buildCataloguePage(filters, sort, cursor, pageLimit);
    }
    return await catalogPages.fetch(
      JSON.stringify([
        sort,
        pageLimit,
        filters?.cursor ?? null,
        filters?.creatorId ?? null,
      ]),
      () => buildCataloguePage(filters, sort, cursor, pageLimit),
      { tags: [cacheTags.catalog, cacheTags.site] },
    );
  }

  async function buildCataloguePage(
    filters: CourseListQuery | undefined,
    sort: "latest" | "title",
    cursor: ReturnType<typeof decodePublishedCourseCursor> | undefined,
    pageLimit: number,
  ): Promise<CourseListResponse> {
    const rows = await courseRepo.listPublishedCourses(database, {
      creatorId: filters?.creatorId,
      limit: pageLimit,
      cursor,
      search: filters?.search,
      sort,
    });
    const hasNextPage = rows.length > pageLimit;
    const pageRows = hasNextPage ? rows.slice(0, pageLimit) : rows;
    const courses = await Promise.all(pageRows.map(toPublicCourseSummary));
    const lastRow = pageRows.at(-1);
    return {
      courses,
      ...(hasNextPage && lastRow
        ? { nextCursor: encodePublishedCourseCursor(lastRow, sort) }
        : {}),
    };
  }

  async function listPublishedCourseOptions() {
    return {
      courses: await publishedCourseOptions.fetch(
        "options",
        () => courseRepo.listPublishedCourseOptions(database),
        { tags: [cacheTags.catalog, cacheTags.site] },
      ),
    };
  }

  async function getHomeDiscovery() {
    const limit = 8;
    const [popularRows, freeRows, recentRows] = await Promise.all([
      courseRepo.listHomeDiscoveryCourses(database, {
        limit,
        order: "popular",
      }),
      courseRepo.listHomeDiscoveryCourses(database, {
        limit,
        order: "popular",
        freeOnly: true,
      }),
      courseRepo.listHomeDiscoveryCourses(database, {
        limit,
        order: "recent",
      }),
    ]);

    const [popularCourses, freeCourses, recentCourses] = await Promise.all([
      Promise.all(popularRows.map(toPublicCourseSummary)),
      Promise.all(freeRows.map(toPublicCourseSummary)),
      Promise.all(recentRows.map(toPublicCourseSummary)),
    ]);

    return { popularCourses, freeCourses, recentCourses };
  }

  /**
   * Published courses as public summaries, for callers that curate their own
   * selection (the configurable home page). `courseIds` returns exactly those
   * courses, in the given order, skipping any that are no longer published.
   */
  async function listPublicCourseSummaries(options: {
    limit: number;
    order: "popular" | "recent";
    freeOnly?: boolean;
    courseIds?: readonly string[];
  }) {
    const rows = await courseRepo.listHomeDiscoveryCourses(database, options);
    const summaries = await Promise.all(rows.map(toPublicCourseSummary));
    if (!options.courseIds) return summaries;

    const position = new Map(options.courseIds.map((id, index) => [id, index]));
    return summaries.sort(
      (left, right) =>
        (position.get(left.id) ?? 0) - (position.get(right.id) ?? 0),
    );
  }

  /**
   * Retrieves a published course by its URL-safe slug.
   */
  async function getPublishedCourseBySlug(slug: string) {
    return await courseRepo.findPublishedCourseBySlug(database, slug);
  }

  /**
   * Lists published courses authored by a specific creator.
   */
  async function listAvailableCoursesByCreator(creatorId: string) {
    const rows = await courseRepo.listAvailableCoursesByCreator(
      database,
      creatorId,
    );
    return {
      courses: await Promise.all(
        rows.map(async (row) =>
          presentCourse(row, {
            thumbnail: await resolveCourseThumbnailUrls(
              row.thumbnail_media_id,
              creatorId,
            ),
          }),
        ),
      ),
    };
  }

  /**
   * Creates a draft course with optional basic fields.
   */
  async function createCourse(
    payload: string | CreateCourseRequest,
    creatorId: string,
  ) {
    const data: CreateCourseRequest =
      typeof payload === "string" ? { title: payload } : payload;
    const title = data.title;
    // slugify keeps only Latin letters and digits, so a title written entirely
    // in another script (Hindi, Chinese, emoji) slugified to "" — and an
    // empty slug fails the catalogue's response schema for every visitor.
    const baseSlug =
      slugify(title) || `course-${crypto.randomBytes(4).toString("hex")}`;
    let slug = baseSlug;
    let attempts = 0;

    // Check slug collision and append salt if needed
    while (await courseRepo.findCourseBySlugIncludingDeleted(database, slug)) {
      attempts++;
      slug = `${baseSlug}-${crypto.randomBytes(3).toString("hex")}`;
      if (attempts > 5) {
        slug = `${baseSlug}-${crypto.randomUUID().slice(0, 8)}`;
        break;
      }
    }

    const courseId = crypto.randomUUID();
    const now = new Date();
    const shortDescription = data.shortDescription ?? null;
    const description = data.description ?? null;
    const categoryId = data.categoryId ?? null;
    // The same refusal an edit gives. Without it an unknown id reached the
    // foreign key and came back as a generic error.
    await assertCategoryExists(categoryId);
    const difficulty = (data.difficulty ?? data.difficultyLevel ?? null) as
      "beginner" | "intermediate" | "advanced" | null;
    const thumbnailMediaId = data.thumbnailMediaId ?? null;
    const trailerMediaId = data.trailerMediaId ?? null;
    const instructorAlias = data.instructorAlias ?? null;

    if (thumbnailMediaId) {
      const thumb = await mediaService.getMediaAsset(
        thumbnailMediaId,
        creatorId,
      );
      if (
        !thumb ||
        thumb.type !== "image" ||
        !ALLOWED_THUMBNAIL_MIME_TYPES.has(thumb.mime_type)
      ) {
        throw new AppError(
          400,
          "INVALID_THUMBNAIL",
          "Thumbnail must be a valid image asset.",
        );
      }
    }

    if (trailerMediaId) {
      const trailer = await mediaService.getMediaAsset(
        trailerMediaId,
        creatorId,
      );
      if (!trailer || trailer.type !== "video") {
        throw new AppError(
          400,
          "INVALID_TRAILER",
          "Trailer must be a valid video asset.",
        );
      }
    }

    await courseRepo.insertCourse(database, {
      id: courseId,
      slug,
      title,
      short_description: shortDescription,
      description,
      creator_id: creatorId,
      category_id: categoryId,
      difficulty,
      thumbnail_media_id: thumbnailMediaId,
      trailer_media_id: trailerMediaId,
      instructor_alias: instructorAlias,
      status: "draft",
      version: 1,
      created_at: now,
      updated_at: now,
    });
    // "This course includes" starts empty: the editor picks its lines.

    return {
      id: courseId,
      slug,
      title,
      instructorAlias,
      version: 1,
    } satisfies CourseCreatedResponse;
  }

  /**
   * Lists all courses for the authoring/management view.
   */
  async function listMyCourses(
    creatorId: string,
    userRoles?: readonly string[],
  ) {
    // Admins, and team roles that see every course (a course manager, a
    // content editor), list every course; an instructor lists only the
    // courses they created.
    const isAdmin = await seesEveryCourse(creatorId, userRoles);
    const rows = await courseRepo.listManagedCourses(
      database,
      isAdmin ? undefined : creatorId,
    );
    const courses = await Promise.all(
      rows.map(async (c) => {
        // The thumbnail's media row came with the course, so the usual case
        // costs no query. Only an administrator, or the user the course's
        // media belongs to, is shown it — the same rule as a media lookup.
        const mediaOwnerId = c.creator_id ?? creatorId;
        const thumbnail =
          c.thumbnail_media_id &&
          c.thumbnail_storage_key !== null &&
          (isAdmin || c.thumbnail_owner_id === mediaOwnerId)
            ? await resolveThumbnailFromMedia(
                {
                  id: c.thumbnail_media_id,
                  metadata: c.thumbnail_metadata,
                  storage_key: c.thumbnail_storage_key,
                },
                mediaOwnerId,
                userRoles,
              )
            : NO_THUMBNAIL;

        return {
          id: c.id,
          slug: c.slug,
          title: c.title,
          shortDescription: c.short_description,
          difficulty: c.difficulty,
          status: c.status,
          creatorId: c.creator_id,
          thumbnailMediaId: c.thumbnail_media_id,
          thumbnailUrl: thumbnail.thumbnailUrl,
          thumbnailSrcSet: thumbnail.thumbnailSrcSet,
          createdAt: c.created_at.toISOString(),
          updatedAt: c.updated_at.toISOString(),
          totalSections: Number(c.total_sections ?? 0),
          totalLessons: Number(c.total_lessons ?? 0),
          totalDurationSeconds: resolveTotalDurationSeconds(
            Number(c.lesson_duration_seconds ?? 0),
            c.estimated_duration,
          ),
          sortPosition: c.sort_position,
        } satisfies ManagedCourseSummary;
      }),
    );
    return { courses };
  }

  /** Ids of every non-deleted course the user created. */
  async function listOwnedCourseIds(creatorId: string): Promise<string[]> {
    return await courseRepo.listCourseIdsByCreator(database, creatorId);
  }

  /**
   * Lists only the course identity and status needed by analytics scope
   * resolution, using the same visibility split as the course-management
   * list. This intentionally avoids course media and metadata hydration.
   */
  async function listMyCourseScope(
    creatorId: string,
    userRoles?: readonly string[],
  ) {
    const rows = (await seesEveryCourse(creatorId, userRoles))
      ? await courseRepo.listAllCourseScope(database)
      : await courseRepo.listAvailableCourseScopeByCreator(database, creatorId);

    return {
      courses: rows.map((course) => ({
        id: course.id,
        status: course.status,
      })),
    };
  }

  /**
   * Lightweight course summaries for analytics scope resolution.
   *
   * The analytics endpoints only need id/title/status/dates, but previously
   * resolved their scope through listMyCourses /
   * listAvailableCoursesByCreator, which run the full media-URL hydration —
   * up to ~5 extra queries PER COURSE (thumbnail + trailer delivery lookups)
   * for URLs the analytics response never uses. This stays a single query.
   */
  async function listMyCourseSummaries(
    creatorId: string,
    userRoles?: readonly string[],
    /** Every course in the academy, for a caller cleared for it. */
    options?: { everyCourse?: boolean },
  ) {
    const rows =
      options?.everyCourse || (await seesEveryCourse(creatorId, userRoles))
        ? await courseRepo.listAllCourseScope(database)
        : await courseRepo.listAvailableCourseScopeByCreator(
            database,
            creatorId,
          );

    return {
      courses: rows.map((course) => ({
        id: course.id,
        title: course.title,
        status: course.status as "draft" | "published" | "archived",
        createdAt: course.created_at.toISOString(),
        publishedAt: course.published_at?.toISOString() ?? null,
      })),
    };
  }

  /**
   * Updates basic course metadata with optimistic concurrency validation.
   */
  async function updateCourseBasics(
    courseId: string,
    creatorId: string,
    payload: UpdateCourseBasicsRequest,
    logger: FastifyBaseLogger,
    userRoles?: readonly string[],
  ) {
    const { version, ...updates } = payload;
    const course = await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "course.details.update",
    );

    if (course.version !== version) {
      throw new AppError(
        409,
        "OPTIMISTIC_LOCK_CONFLICT",
        "Course has been updated by another action. Please reload.",
      );
    }

    if (
      course.status === "published" &&
      updates.description !== undefined &&
      (!updates.description || updates.description.trim().length === 0)
    ) {
      throw new AppError(
        400,
        "INVALID_DESCRIPTION",
        "Published courses must keep a non-empty description.",
      );
    }

    // One value is checked here, written below and reported back: `category`
    // is an accepted alias, and checking `categoryId` alone let an unknown
    // or a removed category through under the other name. `null` removes
    // the category (publishing does not require one, so a published course
    // may lose it too); `undefined` leaves it alone.
    const categoryUpdate = resolveBasicsCategoryUpdate(updates);
    await assertCategoryExists(categoryUpdate);
    // The level by the same rule (`difficultyLevel` is its alias): `null`
    // removes it, which `difficulty ?? difficultyLevel` skipped while the
    // response said it was gone. Publishing does not require a level.
    const difficultyUpdate = resolveAliasedBasicsUpdate(
      updates.difficulty,
      updates.difficultyLevel,
    );

    if (updates.thumbnailMediaId) {
      const thumb = await mediaService.getMediaAsset(
        updates.thumbnailMediaId,
        creatorId,
        userRoles,
      );
      if (
        !thumb ||
        thumb.type !== "image" ||
        !ALLOWED_THUMBNAIL_MIME_TYPES.has(thumb.mime_type)
      ) {
        throw new AppError(
          400,
          "INVALID_THUMBNAIL",
          "Thumbnail must be a valid image asset.",
        );
      }
    }

    if (updates.bannerMediaId) {
      const banner = await mediaService.getMediaAsset(
        updates.bannerMediaId,
        creatorId,
        userRoles,
      );
      if (
        !banner ||
        banner.type !== "image" ||
        !ALLOWED_THUMBNAIL_MIME_TYPES.has(banner.mime_type)
      ) {
        throw new AppError(
          400,
          "INVALID_BANNER",
          "Banner must be a valid image asset.",
        );
      }
    }

    if (updates.coverArtMediaId) {
      await assertCoverArt(updates.coverArtMediaId, creatorId, userRoles);
    }

    if (updates.trailerMediaId) {
      const trailer = await mediaService.getMediaAsset(
        updates.trailerMediaId,
        creatorId,
        userRoles,
      );
      if (!trailer || trailer.type !== "video") {
        throw new AppError(
          400,
          "INVALID_TRAILER",
          "Trailer must be a valid video asset.",
        );
      }
    }

    const now = new Date();
    const newVersion = version + 1;

    const updateResult = await courseRepo.updateCourse(
      database,
      courseId,
      version,
      {
        title: updates.title,
        short_description: updates.shortDescription,
        description: updates.description,
        category_id: categoryUpdate,
        difficulty: difficultyUpdate,
        thumbnail_media_id: updates.thumbnailMediaId,
        trailer_media_id: updates.trailerMediaId,
        banner_media_id: updates.bannerMediaId,
        cover_art_media_id: updates.coverArtMediaId,
        instructor_alias: updates.instructorAlias,
        version: newVersion,
        updated_at: now,
      },
    );
    assertOptimisticUpdate(updateResult);

    let transcodeJobInfo: {
      should202: boolean;
      jobId: string | null;
    } | null = null;
    if (updates.trailerMediaId) {
      transcodeJobInfo = await mediaService.queueTranscodeJob(
        updates.trailerMediaId,
        creatorId,
        logger,
        userRoles,
      );
    }

    if (transcodeJobInfo && transcodeJobInfo.should202) {
      return { accepted: true as const, version: newVersion };
    }

    return {
      accepted: false as const,
      course: {
        id: course.id,
        slug: course.slug,
        title: updates.title ?? course.title,
        shortDescription:
          updates.shortDescription !== undefined
            ? updates.shortDescription
            : course.short_description,
        description:
          updates.description !== undefined
            ? updates.description
            : course.description,
        difficulty:
          difficultyUpdate !== undefined ? difficultyUpdate : course.difficulty,
        categoryId:
          categoryUpdate !== undefined ? categoryUpdate : course.category_id,
        instructorAlias:
          updates.instructorAlias !== undefined
            ? updates.instructorAlias
            : (course.instructor_alias ?? null),
        version: newVersion,
      } satisfies CourseBasicsResponse,
    };
  }

  /**
   * Assembles the full editor payload for authoring view.
   */
  async function getCourseEditorData(
    courseId: string,
    creatorId: string,
    userRoles?: readonly string[],
  ) {
    const course = await courseRepo.findCourseById(database, courseId);
    if (!course) {
      throw new AppError(404, "COURSE_NOT_FOUND", "Course not found.");
    }
    if (
      !(await mayManageCourse(
        database,
        course,
        creatorId,
        userRoles,
        "course.read",
      ))
    ) {
      throw new AppError(403, "FORBIDDEN", "Unauthorized course access.");
    }

    // The course's media is read as its creator: an instructor sees the
    // files they attached, an administrator sees all of them.
    const mediaOwnerId = course.creator_id ?? creatorId;
    const [
      sections,
      lessons,
      resources,
      accessRules,
      pricing,
      settings,
      includes,
      thumbnail,
      banner,
      coverArtUrl,
    ] = await Promise.all([
      curriculumService.findSectionsByCourseId(courseId),
      curriculumService.findLessonsByCourseId(courseId),
      curriculumService.listResourcesByCourseId(courseId),
      configurationService.findAccessRuleByCourseId(courseId),
      configurationService.findPricingByCourseId(courseId),
      configurationService.findSettingsByCourseId(courseId),
      includesService.listIncludesForAuthorizedCourse(courseId),
      resolveCourseThumbnailUrls(
        course.thumbnail_media_id,
        mediaOwnerId,
        userRoles,
      ),
      resolveCourseThumbnailUrls(
        course.banner_media_id,
        mediaOwnerId,
        userRoles,
      ),
      resolveCoverArtUrl(course.cover_art_media_id),
    ]);
    const mediaById = await loadCurriculumMedia(
      lessons,
      resources,
      mediaOwnerId,
      userRoles,
    );
    const totalDurationSeconds = lessons.reduce(
      (total, lesson) => total + getLessonDurationSeconds(lesson, mediaById),
      0,
    );

    return {
      course: presentCourse(course, {
        thumbnail,
        banner,
        coverArtUrl,
        totalDurationSeconds,
      }),
      sections: presentCurriculum({
        sections,
        lessons,
        resources,
        mediaById,
        contents: await curriculumService.listLessonContents(
          lessons.map((lesson) => lesson.id),
        ),
        lessonIdsWithNotes: new Set(
          await lessonNotesService.listLessonIdsWithPublishedNotes(
            lessons.map((lesson) => lesson.id),
          ),
        ),
      }),
      accessRules: accessRules ? presentAccessRule(accessRules) : null,
      pricing: pricing ? presentPricing(pricing) : null,
      settings: settings ? presentSettings(settings) : null,
      includes,
    };
  }

  /**
   * What a signed-in viewer who does not manage the course has of it: all of
   * it when the course is free and unrestricted, otherwise what their grant
   * opens (`getAccessScope`), null for nothing.
   */
  async function viewerCourseScope(
    userId: string,
    courseId: string,
    pricingType: string | null | undefined,
    accessType: string | null | undefined,
  ): Promise<CourseAccessScope | null> {
    const isOpen = isOpenFreeCourse({
      pricing_type: pricingType,
      access_type: accessType,
    });
    if (isOpen) return { sectionIds: null };
    return accessService.getAccessScope(database, userId, courseId);
  }

  /**
   * Public course overview data for learners. A signed-out visitor's is the
   * same for everyone, so it comes from the shared course content cache.
   */
  async function getCourseOverviewData(
    courseIdOrSlug: string,
    user?: Parameters<typeof buildCourseOverviewData>[1],
  ): Promise<CourseOverviewResponse> {
    if (user) return await buildCourseOverviewData(courseIdOrSlug, user);
    return (await getPublicCourseContent(courseIdOrSlug)).overview;
  }

  /**
   * The course's trailer, for whoever may see the course's overview: a
   * published course's trailer plays for everyone, a draft's for those who
   * manage it (the course editor's preview).
   */
  async function resolveCourseTrailer(
    courseIdOrSlug: string,
    user?: { id: string; roles?: string[] },
  ) {
    const course = COURSE_UUID_PATTERN.test(courseIdOrSlug)
      ? await courseRepo.findCourseById(database, courseIdOrSlug)
      : await courseRepo.findCourseBySlug(database, courseIdOrSlug);
    if (!course) {
      throw new AppError(404, "COURSE_NOT_FOUND", "Course not found.");
    }

    const visibility = resolveOverviewVisibility(
      course,
      await withPreviewReach(user),
    );
    if (
      !visibility.mayOpen &&
      !(await accessService.isCourseOpenToLearner(database, user?.id, course))
    ) {
      throw new AppError(404, "COURSE_NOT_FOUND", "Course not published.");
    }

    const media = course.trailer_media_id
      ? await mediaService.getMediaAsset(
          course.trailer_media_id,
          course.creator_id ?? user?.id,
          user?.roles,
        )
      : undefined;
    if (!media || media.type !== "video") {
      throw new AppError(
        404,
        "TRAILER_NOT_FOUND",
        "This course has no trailer.",
      );
    }

    return {
      course,
      media: {
        id: media.id,
        type: media.type,
        status: media.status,
        storageKey: media.storage_key,
        durationSeconds: media.duration_seconds,
      },
    };
  }

  async function getCourseTrailerPlayback(
    courseIdOrSlug: string,
    user?: { id: string; roles?: string[] },
  ) {
    const { course, media } = await resolveCourseTrailer(courseIdOrSlug, user);
    return await mediaService.getVideoAssetPlayback(media, {
      mediaKey: `course-trailer-${media.id}`,
      title: course.title,
    });
  }

  async function getCourseTrailerPlaybackToken(
    courseIdOrSlug: string,
    user?: { id: string; roles?: string[] },
  ) {
    const { media } = await resolveCourseTrailer(courseIdOrSlug, user);
    return await mediaService.getVideoAssetPlaybackToken(media);
  }

  /**
   * Assembles public course overview data for learners.
   */
  async function buildCourseOverviewData(
    courseIdOrSlug: string,
    user?: {
      id: string;
      roles?: string[];
      /** Answer as for a learner: see `LEARNER_VIEW_HEADER`. */
      learnerView?: boolean;
    },
  ): Promise<CourseOverviewResponse> {
    const isUuid = COURSE_UUID_PATTERN.test(courseIdOrSlug);

    const course = isUuid
      ? await courseRepo.findCourseById(database, courseIdOrSlug)
      : await courseRepo.findCourseBySlug(database, courseIdOrSlug);

    if (!course) {
      throw new AppError(404, "COURSE_NOT_FOUND", "Course not found.");
    }

    const viewer = await withPreviewReach(user);
    const visibility = resolveOverviewVisibility(course, viewer);
    // An archived course is still shown to a learner who holds access to
    // it, as a learner sees any course; to everyone else it stays unfound.
    if (
      !visibility.mayOpen &&
      !(await accessService.isCourseOpenToLearner(database, user?.id, course))
    ) {
      throw new AppError(404, "COURSE_NOT_FOUND", "Course not published.");
    }

    const courseId = course.id;
    const viewerManagesCourse = visibility.managesCourse;

    const [content, thumbnail, banner, coverArtUrl] = await Promise.all([
      getCourseContent(contentSources, course),
      resolveCourseThumbnailUrls(
        course.thumbnail_media_id,
        course.creator_id ?? user?.id,
        user?.roles,
      ),
      resolveCourseThumbnailUrls(
        course.banner_media_id,
        course.creator_id ?? user?.id,
        user?.roles,
      ),
      resolveCoverArtUrl(course.cover_art_media_id),
    ]);
    const {
      category,
      sections: allSections,
      lessons: allLessons,
      resources: allResources,
      accessRule,
      pricing,
      settings,
      includes,
    } = content;
    // A linked-only course is had through the courses that link it: its
    // page sends a visitor to them instead of offering enrolment.
    const includedWith =
      pricing?.linked_only === true
        ? await linksService.listCoursesIncluding(courseId)
        : undefined;
    // The courses that come free with this one, as cards would show them.
    const includedCourses = await listIncludedCourseSummaries(courseId);

    // Learners get published lessons only, and only the sections that still
    // have one: an unpublished section's title is not theirs to see. Lesson
    // order is untouched, so lesson numbers stay what they were.
    const lessons = allLessons.filter((lesson) =>
      isLessonListedInOverview(lesson, visibility),
    );
    const lessonIds = new Set(lessons.map((lesson) => lesson.id));
    const sections = viewerManagesCourse
      ? allSections
      : allSections.filter((section) =>
          lessons.some((lesson) => lesson.section_id === section.id),
        );
    const resources = allResources.filter((resource) =>
      lessonIds.has(resource.lesson_id),
    );

    // What a lesson's files are called and how large they are is shown to
    // viewers who may download them, by the same rule the download applies:
    // whoever manages the course, a signed-in learner on a free unrestricted
    // course, or a learner who holds access (to the lesson's section, when
    // they hold only part of the course). Everyone else sees that a lesson
    // has resources and how many, nothing about the files.
    // Asked once, by whichever of the two rules below needs it first.
    let viewerScope: Promise<CourseAccessScope | null> | undefined;
    const accessScope = () =>
      (viewerScope ??= user
        ? viewerCourseScope(
            user.id,
            courseId,
            pricing?.pricing_type,
            accessRule?.access_type,
          )
        : Promise.resolve(null));
    const sectionByLessonId = new Map(
      lessons.map((lesson) => [lesson.id, lesson.section_id]),
    );
    // The course's creator, an admin and a reviewer download every file in
    // their Student view too (`assertResourceDownloadAccess`), as its lessons
    // play there, so the Student view names the files as well. It went by
    // `managesCourse`, which that view turns off: the files read "Resource 1"
    // while they still downloaded.
    const viewerDownloadsEveryResource = viewerIsCourseStaff(course, viewer);
    const scope =
      viewerDownloadsEveryResource ||
      user === undefined ||
      resources.length === 0
        ? null
        : await accessScope();
    const lockedResources = viewerDownloadsEveryResource
      ? []
      : resources.filter(
          (resource) =>
            !scopeOpensSection(
              scope,
              sectionByLessonId.get(resource.lesson_id),
            ),
        );
    const lockedResourceIds = new Set(
      lockedResources.map((resource) => resource.id),
    );
    // A lesson's resources all share its section, so each lesson's are
    // either all shown or all redacted, and their order is kept.
    const visibleResources = [
      ...resources.filter((resource) => !lockedResourceIds.has(resource.id)),
      ...redactLockedResources(lockedResources),
    ];

    // A reading lesson's description is the lesson, so one the viewer may
    // not open goes out without it, by the rule a video is played by. The
    // lesson page asks for it on its own and is told to sign in or to get
    // the course. Any other lesson's description is for everyone (see
    // `isLessonDescriptionPublic`).
    const lessonContentAccess = createLessonContentAccess({
      viewer,
      course,
      pricingType: pricing?.pricing_type,
      accessType: accessRule?.access_type,
      accessScope,
    });
    const firstLessonId = findFirstPublishedLessonId(sections, lessons);
    const withheldDescriptionLessonIds = new Set<string>();
    for (const lesson of lessons) {
      if (!lesson.description || isLessonDescriptionPublic(lesson)) continue;
      const access = await lessonContentAccess({
        is_preview: lesson.is_preview,
        isFirstLesson: lesson.id === firstLessonId,
        section_id: lesson.section_id,
      });
      if (access !== "open") withheldDescriptionLessonIds.add(lesson.id);
    }

    // "Show instructor name" is the instructor's choice, so it is applied
    // here rather than left to each client to honour.
    const instructorHidden =
      settings?.show_instructor_name === false && !viewerManagesCourse;

    // Learners who may download a resource see what it is first, so its file
    // details go out with the overview (`omitResourceMedia` below holds them
    // back from everyone else).
    const mediaById = courseMediaById(content);
    const creatorRow = instructorHidden ? undefined : content.creator;

    const totalDurationSeconds = resolveTotalDurationSeconds(
      lessons.reduce(
        (total, lesson) => total + getLessonDurationSeconds(lesson, mediaById),
        0,
      ),
      settings?.estimated_duration,
    );

    return {
      course: {
        id: course.id,
        slug: course.slug,
        title: course.title,
        shortDescription: course.short_description,
        description: course.description,
        difficulty: course.difficulty,
        status: course.status,
        creatorId: course.creator_id,
        thumbnailUrl: thumbnail.thumbnailUrl,
        thumbnailSrcSet: toSrcSet(thumbnail.thumbnailSrcSet),
        bannerUrl: banner.thumbnailUrl,
        bannerSrcSet: toSrcSet(banner.thumbnailSrcSet),
        // Left out when unset, so a course without one keeps the curriculum
        // version its built pages carry.
        ...(coverArtUrl ? { coverArtUrl } : {}),
        trailerMediaId: course.trailer_media_id,
        instructorAlias: instructorHidden ? null : course.instructor_alias,
      },
      category: category ? { name: category.name } : null,
      creator: creatorRow
        ? { id: creatorRow.id, displayName: creatorRow.display_name }
        : null,
      sections: presentCurriculum({
        sections,
        lessons,
        resources: visibleResources,
        mediaById,
        // The map also holds every lesson's own media, and a resource can
        // point at one of those.
        withheldResourceIds: lockedResourceIds,
        // The public curriculum (a visitor's overview) always carries them:
        // lesson pages are built from it.
        omitLessonDescriptions: !overviewLessonDescriptions && Boolean(user),
        withheldDescriptionLessonIds,
        lessonIdsWithNotes: new Set(content.notedLessonIds),
      }),
      pricing: pricing
        ? {
            pricingType: pricing.pricing_type,
            price: pricing.price,
            currency: pricing.currency,
            salePrice: pricing.sale_price,
            // Absent until the migration that adds the column has run.
            showDiscountBadge: pricing.show_discount_badge === true,
            international: presentInternationalPrice(pricing),
          }
        : null,
      settings: settings
        ? {
            allowQa: settings.allow_qa,
            allowComments: settings.allow_comments,
            allowNotes: settings.allow_notes,
            showInstructorName: settings.show_instructor_name,
            language: settings.language,
            estimatedDuration: settings.estimated_duration,
          }
        : null,
      includes: includes.map(
        ({ text, position, detail, icon, color, kind }) => ({
          text,
          position,
          detail,
          icon,
          color,
          kind,
        }),
      ),
      // Asked of the rule checkout applies before it prices the course, so
      // the page offers enrolment exactly when checkout would allow it.
      // Whether the course is free is read as checkout reads it too: a
      // priced course that sells for nothing is a free one, and a
      // restricted free course is entered by a grant from staff only.
      canSelfEnroll: !isRestrictedFreeCourse({
        pricing_type: resolveCoursePricing(pricing).pricingType,
        access_type: accessRule?.access_type,
      }),
      ...(includedWith ? { includedWith } : {}),
      ...(includedCourses.length > 0 ? { includedCourses } : {}),
      accessValidity: accessRule
        ? {
            durationType: accessRule.duration_type,
            durationDays: accessRule.duration_days ?? null,
          }
        : null,
      stats: {
        totalSections: sections.length,
        totalLessons: lessons.length,
        totalDurationSeconds,
      },
    };
  }

  /**
   * A published course as every visitor sees it: the overview a visitor who
   * is not signed in gets, without the price, which is read live from the
   * access answers instead. Being the same for whoever asks, it is what the
   * course's static pages are built from. A course that is not published
   * (a draft, an archived course) is not found.
   */
  async function getPublicCurriculum(
    courseIdOrSlug: string,
  ): Promise<CoursePublicCurriculum> {
    return (await getPublicCourseContent(courseIdOrSlug)).curriculum;
  }

  /**
   * The signed-out overview and the public curriculum built from it, from
   * the shared cache when it is fresh (see `course-content-cache.ts`).
   */
  async function getPublicCourseContent(
    courseIdOrSlug: string,
  ): Promise<PublicCourseContent> {
    return await getCachedPublicCourseContent(
      courseIdOrSlug,
      async () => {
        const overview = await buildCourseOverviewData(
          courseIdOrSlug,
          undefined,
        );
        const { pricing: _pricing, ...curriculum } = overview;
        return {
          courseId: overview.course.id,
          overview,
          curriculum: {
            ...curriculum,
            version: fingerprintPublicCurriculum(curriculum),
          },
        };
      },
      COURSE_UUID_PATTERN.test(courseIdOrSlug),
    );
  }

  /**
   * `getPublicCurriculum(courseId).version`. Null for a course with no
   * public curriculum.
   */
  async function getPublicCurriculumVersion(
    courseId: string,
  ): Promise<string | null> {
    return await getPublicCurriculum(courseId).then(
      (curriculum) => curriculum.version,
      () => null,
    );
  }

  /**
   * The facts the access answers are decided and priced from: for the
   * given courses, or for every published course.
   */
  async function listCourseAccessFacts(
    filter: { courseIds: readonly string[] } | { published: true },
  ): Promise<CourseAccessFacts[]> {
    const rows =
      "published" in filter
        ? await fetchPublishedAccessFacts(database)
        : await courseRepo.listCourseAccessFacts(database, filter);
    return rows.map((row) => {
      const pricing = presentPricingSummary(row);
      return {
        id: row.id,
        slug: row.slug,
        status: row.status,
        creatorId: row.creator_id,
        storedPricingType: row.pricing_type,
        accessType: row.access_type,
        pricing,
        canSelfEnroll: courseOffersSelfEnrollment(row, pricing),
      };
    });
  }

  /**
   * A lesson the course overview lists for this viewer, once the viewer is
   * known to be allowed its content: the course and lesson as the overview
   * sees them (anything else is not found), then the lesson's content rule,
   * unless `publicContent` says its content is for everyone. A listed lesson
   * the viewer may not open (see `createLessonContentAccess`) is refused as
   * its video is: 401 for a visitor who is not signed in, 403 for a learner
   * without the course.
   */
  async function findReadableLesson(
    courseId: string,
    lessonId: string,
    user: OverviewViewer | undefined,
    publicContent: (lesson: { content_type: string | null }) => boolean,
  ) {
    const course = await courseRepo.findCourseById(database, courseId);
    const viewer = await withPreviewReach(user);
    const visibility = course
      ? resolveOverviewVisibility(course, viewer)
      : undefined;
    if (
      !course ||
      !visibility ||
      // The overview's rule, archived courses included.
      (!visibility.mayOpen &&
        !(await accessService.isCourseOpenToLearner(
          database,
          user?.id,
          course,
        )))
    ) {
      throw new AppError(404, "COURSE_NOT_FOUND", "Course not found.");
    }

    const lesson = await curriculumService.findLiveLessonDescription(
      lessonId,
      course.id,
    );
    if (!lesson || !isLessonListedInOverview(lesson, visibility)) {
      throw new AppError(404, "LESSON_NOT_FOUND", "Lesson not found.");
    }
    if (publicContent(lesson)) return lesson;

    const [accessRule, pricing] = await Promise.all([
      configurationService.findAccessRuleByCourseId(course.id),
      configurationService.findPricingByCourseId(course.id),
    ]);
    const lessonContentAccess = createLessonContentAccess({
      viewer,
      course,
      pricingType: pricing?.pricing_type,
      accessType: accessRule?.access_type,
      accessScope: () =>
        user
          ? viewerCourseScope(
              user.id,
              course.id,
              pricing?.pricing_type,
              accessRule?.access_type,
            )
          : Promise.resolve(null),
    });
    const access = await lessonContentAccess({
      is_preview: lesson.is_preview,
      section_id: lesson.section_id,
      // Only a visitor on an open free course is let in by this, so the
      // course's lessons are read for nobody else.
      isFirstLesson:
        !user &&
        isOpenFreeCourse({
          pricing_type: pricing?.pricing_type,
          access_type: accessRule?.access_type,
        }) &&
        (await curriculumService.listOrderedLessonsByCourseId(course.id)).find(
          (ordered) => ordered.is_published,
        )?.id === lesson.id,
    });
    if (access === "login") {
      // Not `UNAUTHORIZED`: the web client reads that as a session that has
      // ended, and this visitor has none.
      throw new AppError(
        401,
        "LESSON_LOGIN_REQUIRED",
        "Sign in to read this lesson.",
      );
    }
    if (access === "access") {
      throw new AppError(
        403,
        "COURSE_ACCESS_DENIED",
        "You do not have access to this course.",
      );
    }
    return lesson;
  }

  /**
   * One lesson's description, for the viewers the overview lists that lesson
   * for and nobody else: the overview is where the lesson page used to read
   * it, so the two must agree. A video's or a quiz's description is for
   * everyone; a reading's is read by whoever may open the lesson (see
   * `findReadableLesson`).
   */
  async function getLessonDescription(
    courseId: string,
    lessonId: string,
    user?: OverviewViewer,
  ): Promise<LessonDescriptionResponse> {
    const lesson = await findReadableLesson(
      courseId,
      lessonId,
      user,
      isLessonDescriptionPublic,
    );
    // A reading's text is its document's; one written before kinds
    // existed is still its description.
    if (lesson.content_type === "document" && !lesson.content_media_id) {
      const body = (
        await curriculumService.listLessonContents([lesson.id])
      ).find((content) => content.content_type === "document")?.body;
      if (body?.trim()) return { lessonId: lesson.id, description: body };
    }
    return { lessonId: lesson.id, description: lesson.description };
  }

  /**
   * A short-lived address of an audio or image lesson's file, for whoever
   * may open the lesson (as a reading's PDF is). Learners are shown the
   * kind selected only, so only its file is given.
   */
  async function getLessonMediaLink(
    courseId: string,
    lessonId: string,
    user?: OverviewViewer,
  ): Promise<LessonMediaLinkResponse> {
    const lesson = await findReadableLesson(
      courseId,
      lessonId,
      user,
      () => false,
    );
    const notFound = () =>
      new AppError(
        404,
        "LESSON_MEDIA_NOT_FOUND",
        "This lesson has no file to play.",
      );
    if (
      (lesson.content_type !== "audio" && lesson.content_type !== "image") ||
      !lesson.content_media_id
    ) {
      throw notFound();
    }
    const media = await mediaService.getMediaAsset(lesson.content_media_id);
    if (
      !media ||
      media.type !== lesson.content_type ||
      (media.status !== "uploaded" && media.status !== "ready")
    ) {
      throw notFound();
    }
    const linkSeconds =
      lesson.content_type === "audio"
        ? LESSON_AUDIO_LINK_SECONDS
        : LESSON_MEDIA_LINK_SECONDS;
    const url = await services.storage.getPresignedGetUrl(
      media.storage_key,
      linkSeconds,
      inlineLinkOptions(media.mime_type),
    );
    return {
      url,
      mimeType: media.mime_type,
      expiresAt: new Date(Date.now() + linkSeconds * 1000).toISOString(),
    };
  }

  /**
   * A lesson's published notes, for whoever may open the lesson (the rule
   * its video and a reading's text follow: 401 to sign in, 403 without the
   * course). A draft is never given; 404 `NOTES_NOT_PUBLISHED` when the
   * lesson has no published notes.
   */
  async function getLessonNotes(
    courseId: string,
    lessonId: string,
    user?: OverviewViewer,
  ): Promise<LearnerLessonNote> {
    const lesson = await findReadableLesson(
      courseId,
      lessonId,
      user,
      () => false,
    );
    const note = await lessonNotesService.findPublishedNote(lesson.id);
    if (!note) {
      throw new AppError(
        404,
        "NOTES_NOT_PUBLISHED",
        "This lesson has no notes.",
      );
    }
    return note;
  }

  /**
   * A quiz the lesson's published notes link to, for whoever may read the
   * notes. Any other quiz is 404 `NOTE_QUIZ_NOT_FOUND`: a note cannot be
   * used to reach a quiz it does not show.
   */
  async function getLessonNoteQuiz(
    courseId: string,
    lessonId: string,
    quizId: string,
    user?: OverviewViewer,
  ): Promise<NoteQuiz> {
    await requireLinkedNoteQuiz(courseId, lessonId, quizId, user);
    return await loadNoteQuiz(
      database,
      quizId,
      user ? `${user.id}:${quizId}` : quizId,
    );
  }

  /** Checks one question of a note's quiz. Stores nothing. */
  async function checkLessonNoteQuiz(
    courseId: string,
    lessonId: string,
    quizId: string,
    body: NoteQuizCheckRequest,
    user?: OverviewViewer,
  ): Promise<NoteQuizCheckResponse> {
    await requireLinkedNoteQuiz(courseId, lessonId, quizId, user);
    return await checkNoteQuestion(database, quizId, body);
  }

  async function requireLinkedNoteQuiz(
    courseId: string,
    lessonId: string,
    quizId: string,
    user?: OverviewViewer,
  ) {
    const lesson = await findReadableLesson(
      courseId,
      lessonId,
      user,
      () => false,
    );
    const refs = await lessonNotesService.publishedLinkRefs(lesson.id);
    if (!refs.some((ref) => ref.kind === "quiz" && ref.id === quizId)) {
      throw new AppError(
        404,
        "NOTE_QUIZ_NOT_FOUND",
        "This quiz is not available.",
      );
    }
  }

  /**
   * A short-lived address of a picture in a lesson's published notes, for
   * whoever may read the notes. Only a picture those notes show is given
   * (404 `NOTE_MEDIA_NOT_FOUND` for any other id).
   */
  async function getLessonNoteMediaLink(
    courseId: string,
    lessonId: string,
    mediaId: string,
    user?: OverviewViewer,
  ): Promise<LessonMediaLinkResponse> {
    const lesson = await findReadableLesson(
      courseId,
      lessonId,
      user,
      () => false,
    );
    return await lessonNotesService.publishedMediaLink(lesson.id, mediaId);
  }

  /**
   * A reading lesson's file, for whoever may open the lesson (as its
   * description is). Read from storage here for the caller to stream, so
   * there is no link to the file to pass around. Only an uploaded PDF,
   * Markdown or plain-text file that a document lesson names, of a size
   * worth showing, is given, with its type: the page draws a PDF's pages
   * and shows a text file as a reading's text. (A Markdown file used to be
   * refused as "not a PDF", and the lesson said it couldn't load.)
   */
  async function getLessonDocument(
    courseId: string,
    lessonId: string,
    user?: OverviewViewer,
  ) {
    const lesson = await findReadableLesson(
      courseId,
      lessonId,
      user,
      () => false,
    );
    const notFound = () =>
      new AppError(
        404,
        "LESSON_DOCUMENT_NOT_FOUND",
        "This lesson has no file to read.",
      );
    if (lesson.content_type !== "document" || !lesson.content_media_id) {
      throw notFound();
    }
    const media = await mediaService.getMediaAsset(lesson.content_media_id);
    const maxBytes = media
      ? LESSON_DOCUMENT_TYPES.get(media.mime_type)
      : undefined;
    if (
      !media ||
      maxBytes === undefined ||
      media.type !== "document" ||
      (media.status !== "uploaded" && media.status !== "ready") ||
      (media.size_bytes !== null && Number(media.size_bytes) > maxBytes)
    ) {
      throw notFound();
    }
    const file = await services.storage.getObject(media.storage_key);
    if (!file) throw notFound();
    return {
      body: file.body,
      contentLength: file.contentLength,
      mimeType: media.mime_type,
    };
  }

  /**
   * Soft deletes a course after verifying ownership.
   */
  async function deleteCourse(
    courseId: string,
    creatorId: string,
    userRoles?: readonly string[],
  ) {
    return await deletionService.scheduleCourseDeletion(
      courseId,
      creatorId,
      userRoles,
    );
  }

  /** `executor`: the caller's transaction, when it is inside one. */
  async function findLessonById(
    courseId: string,
    lessonId: string,
    executor: DatabaseExecutor = database,
  ) {
    return curriculumService.findLessonById(lessonId, courseId, executor);
  }

  /** Read-only course lookup for trusted module services that already perform
   * their own actor authorization (for example platform-admin analytics). */
  async function findCourseById(
    courseId: string,
    executor: DatabaseExecutor = database,
  ) {
    return courseRepo.findCourseById(executor, courseId);
  }

  /** The same lookup by slug, for the same trusted callers. */
  async function findCourseBySlug(slug: string) {
    return courseRepo.findCourseBySlug(database, slug);
  }

  /**
   * Title, slug, status and thumbnail of each of a list of courses, whatever
   * their status: what a list that names courses needs. For module services
   * that decide for themselves which of them the viewer may be told about (a
   * learner's history is one). A course that has been deleted is left out.
   */
  async function listCourseCardsByIds(courseIds: readonly string[]) {
    const courses = await courseRepo.findCoursesByIds(database, [
      ...new Set(courseIds),
    ]);
    return await Promise.all(
      courses.map(async (course) => {
        const thumbnail = course.thumbnail_media_id
          ? await resolveCourseThumbnailUrls(
              course.thumbnail_media_id,
              course.creator_id ?? undefined,
            )
          : { thumbnailUrl: course.thumbnail_url ?? null, thumbnailSrcSet: [] };
        return {
          id: course.id,
          slug: course.slug,
          title: course.title,
          status: course.status,
          thumbnailUrl: thumbnail.thumbnailUrl,
          thumbnailSrcSet: thumbnail.thumbnailSrcSet,
        };
      }),
    );
  }

  /**
   * Id and slug of the published courses among those named (each by id or
   * slug): what a learner may be told exists. For lists that only name
   * courses, such as a wishlist.
   */
  async function listPublishedCourseRefs(courseIdsOrSlugs: readonly string[]) {
    return courseRepo.findPublishedCourseRefs(database, courseIdsOrSlugs);
  }

  /**
   * Owner, status, access type and pricing type of a course addressed by id
   * or slug, in one query, for services that decide access themselves.
   */
  async function findCourseAccessByIdOrSlug(courseIdOrSlug: string) {
    return courseRepo.findCourseAccessByIdOrSlug(database, courseIdOrSlug);
  }

  /**
   * Title, owner, status, entry rules and certificate switch of a course
   * addressed by id or slug, for the certificates module (which decides
   * for itself who may see what).
   */
  async function findCourseCertificateFacts(courseIdOrSlug: string) {
    const row = await courseRepo.findCourseCertificateFacts(
      database,
      courseIdOrSlug,
    );
    if (!row) return row;
    const { estimated_duration, lesson_duration_seconds, ...facts } = row;
    return {
      ...facts,
      /** Published lessons' video length, or the course's estimate. */
      totalDurationSeconds: resolveTotalDurationSeconds(
        Number(lesson_duration_seconds ?? 0),
        estimated_duration,
      ),
    };
  }

  async function formatCourseDto(
    c: NonNullable<Awaited<ReturnType<typeof courseRepo.findCourseById>>>,
  ) {
    const thumbnail = c.thumbnail_media_id
      ? await resolveCourseThumbnailUrls(
          c.thumbnail_media_id,
          c.creator_id ?? undefined,
        )
      : { thumbnailUrl: c.thumbnail_url ?? null, thumbnailSrcSet: [] };
    const banner = await resolveCourseThumbnailUrls(
      c.banner_media_id,
      c.creator_id ?? undefined,
    );
    const coverArtUrl = await resolveCoverArtUrl(c.cover_art_media_id);

    return presentCourse(c, { thumbnail, banner, coverArtUrl });
  }

  /**
   * The three direct-update endpoints below (thumbnail, details, archive)
   * were guarded by a route permission only, so anyone holding that
   * permission could change ANY course. They go through the same ownership
   * gate as every other course mutation.
   *
   * Thumbnail and details accept the course `version` the caller last read.
   * When it is sent, a course that has changed since is refused with the
   * same 409 as the basics form; a caller that sends none is not checked.
   */
  function assertDirectUpdateVersion(
    course: { version: number },
    expectedVersion: number | undefined,
  ) {
    if (expectedVersion !== undefined && course.version !== expectedVersion) {
      throw new AppError(
        409,
        "OPTIMISTIC_LOCK_CONFLICT",
        "Course has been updated by another action. Please reload.",
      );
    }
  }

  async function updateCourseThumbnail(
    courseId: string,
    creatorId: string,
    userRoles: readonly string[] | undefined,
    payload: {
      thumbnailUrl: string;
      thumbnailMediaId?: string | null;
      version?: number;
    },
  ) {
    const course = await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "course.thumbnail.update",
    );
    assertDirectUpdateVersion(course, payload.version);

    // Same rule as updateCourseBasics: the asset must be an image the caller
    // owns. Unchecked, any media id could be attached here — and a media
    // asset attached to a published course is served publicly, which turned
    // this endpoint into a way to expose paid lesson files.
    if (payload.thumbnailMediaId) {
      const thumb = await mediaService.getMediaAsset(
        payload.thumbnailMediaId,
        creatorId,
        userRoles,
      );
      if (
        !thumb ||
        thumb.type !== "image" ||
        !ALLOWED_THUMBNAIL_MIME_TYPES.has(thumb.mime_type)
      ) {
        throw new AppError(
          400,
          "INVALID_THUMBNAIL",
          "Thumbnail must be a valid image asset.",
        );
      }
    }

    const updateResult = await courseRepo.updateCourseDirect(
      database,
      courseId,
      {
        thumbnail_url: payload.thumbnailUrl,
        thumbnail_media_id: payload.thumbnailMediaId ?? null,
      },
      payload.version,
    );
    // A write that landed between the read above and this one.
    if (payload.version !== undefined) assertOptimisticUpdate(updateResult);

    const updated = await courseRepo.findCourseById(database, courseId);
    return await formatCourseDto(updated!);
  }

  async function updateCourseDetails(
    courseId: string,
    creatorId: string,
    userRoles: readonly string[] | undefined,
    payload: {
      title?: string;
      subtitle?: string | null;
      description?: string | null;
      language?: string;
      level?: "beginner" | "intermediate" | "advanced" | "all_levels";
      categoryId?: string | null;
      version?: number;
    },
  ) {
    const course = await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "course.details.update",
    );
    assertDirectUpdateVersion(course, payload.version);
    await assertCategoryExists(payload.categoryId);

    const updates: Record<string, unknown> = {};
    if (payload.title !== undefined) updates.title = payload.title;
    if (payload.subtitle !== undefined)
      updates.short_description = payload.subtitle;
    if (payload.description !== undefined)
      updates.description = payload.description;
    if (payload.categoryId !== undefined)
      updates.category_id = payload.categoryId;
    // "all_levels" is stored as no level (see resolveDetailsLevelUpdate).
    const difficulty = resolveDetailsLevelUpdate(payload.level);
    if (difficulty !== undefined) updates.difficulty = difficulty;

    const updateResult = await courseRepo.updateCourseDirect(
      database,
      courseId,
      updates,
      payload.version,
    );
    if (payload.version !== undefined) assertOptimisticUpdate(updateResult);
    const updated = await courseRepo.findCourseById(database, courseId);
    return await formatCourseDto(updated!);
  }

  async function archiveCourse(
    courseId: string,
    creatorId: string,
    userRoles: readonly string[] | undefined,
  ) {
    await getCourseAndVerifyOwner(
      courseId,
      creatorId,
      userRoles,
      "course.archive",
    );

    await courseRepo.updateCourseDirect(database, courseId, {
      status: "archived",
    });

    const updated = await courseRepo.findCourseById(database, courseId);
    return await formatCourseDto(updated!);
  }

  return {
    getCourseAndVerifyOwner,
    resolveCourseThumbnailUrls,
    createCourse,
    listMyCourses,
    listMyCourseScope,
    listOwnedCourseIds,
    listMyCourseSummaries,
    listPublishedCourses,
    getHomeDiscovery,
    listPublicCourseSummaries,
    listPublishedCourseOptions,
    getPublishedCourseBySlug,
    listAvailableCoursesByCreator,
    updateCourseBasics,
    updateCourseThumbnail,
    updateCourseDetails,
    archiveCourse,
    getCourseEditorData,
    getCourseOverviewData,
    getCourseTrailerPlayback,
    getCourseTrailerPlaybackToken,
    getPublicCurriculum,
    getPublicCurriculumVersion,
    /**
     * What is the same for every viewer of a course (see course-content.ts),
     * for read paths only.
     */
    getCourseContent: (course: CourseContentKey) =>
      getCourseContent(contentSources, course),
    listCourseAccessFacts,
    getLessonDescription,
    getLessonDocument,
    getLessonMediaLink,
    getLessonNotes,
    getLessonNoteQuiz,
    checkLessonNoteQuiz,
    getLessonNoteMediaLink,
    deleteCourse,
    findLessonById,
    findCourseById,
    findCourseBySlug,
    listCourseCardsByIds,
    listPublishedCourseRefs,
    findCourseAccessByIdOrSlug,
    findCourseCertificateFacts,
  };
}

export type CourseService = ReturnType<typeof createCourseService>;
