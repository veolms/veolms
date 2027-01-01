import { sql, type Kysely } from "kysely";
import type { Database, DatabaseExecutor } from "@veolms/database";
import { hasDiscountBadgeColumn } from "../shared/discount-badge-column.ts";
import { fuzzyMatchesAny } from "../../../lib/fuzzy-search.ts";

/**
 * The discount badge flag of a listed course. Before the migration that adds
 * the column has run, every course reads as "badge off".
 */
function discountBadgeColumn(columnExists: boolean) {
  return columnExists
    ? sql<boolean | null>`course_pricing.show_discount_badge`.as(
        "show_discount_badge",
      )
    : sql<boolean | null>`false`.as("show_discount_badge");
}

export async function insertCourse(
  database: Kysely<Database>,
  values: {
    id: string;
    slug: string;
    title: string;
    short_description?: string | null;
    description?: string | null;
    status: "draft";
    creator_id: string;
    category_id?: string | null;
    difficulty?: "beginner" | "intermediate" | "advanced" | null;
    thumbnail_media_id?: string | null;
    trailer_media_id?: string | null;
    instructor_alias?: string | null;
    version: number;
    created_at: Date;
    updated_at: Date;
  },
) {
  await database.insertInto("courses").values(values).execute();
}

export async function findCourseById(
  // Accepts a transaction too (not just Kysely<Database>) so cross-module
  // callers — e.g. commerce's pricing/cart/bundle services, whose own
  // `Executor` type is Kysely<Database> | Transaction<Database> — can call
  // this from inside their own transaction without an `as any` cast.
  database: DatabaseExecutor,
  courseId: string,
) {
  return await database
    .selectFrom("courses")
    .selectAll()
    .where("id", "=", courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

/**
 * Batched sibling of findCourseById — same filters (no status filter; the
 * caller checks `status` itself), but one `WHERE id IN (...)` query instead
 * of N sequential ones. Used by pricing.service.ts's calculatePricing, which
 * runs on every GET /cart, checkout preview, and order-creation call.
 */
export async function findCoursesByIds(
  database: DatabaseExecutor,
  courseIds: string[],
) {
  if (courseIds.length === 0) return [];
  return await database
    .selectFrom("courses")
    .selectAll()
    .where("id", "in", courseIds)
    .where("deleted_at", "is", null)
    .execute();
}

export async function findCourseBySlug(
  database: Kysely<Database>,
  slug: string,
) {
  return await database
    .selectFrom("courses")
    .selectAll()
    .where("slug", "=", slug)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

const COURSE_UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The facts an access decision needs about a course — who owns it, whether
 * it is published, and how it is offered — in one query, addressed by id or
 * slug. Callers apply the access rules themselves.
 */
export async function findCourseAccessByIdOrSlug(
  database: DatabaseExecutor,
  courseIdOrSlug: string,
) {
  return await database
    .selectFrom("courses")
    .leftJoin(
      "course_access_rules",
      "course_access_rules.course_id",
      "courses.id",
    )
    .leftJoin("course_pricing", "course_pricing.course_id", "courses.id")
    .select([
      "courses.id",
      "courses.slug",
      "courses.creator_id",
      "courses.status",
      "course_access_rules.access_type",
      "course_pricing.pricing_type",
    ])
    .where(
      COURSE_UUID_PATTERN.test(courseIdOrSlug) ? "courses.id" : "courses.slug",
      "=",
      courseIdOrSlug,
    )
    .where("courses.deleted_at", "is", null)
    .executeTakeFirst();
}

/**
 * What the course certificate needs to know about a course addressed by id
 * or slug: title, owner, status, how it is entered, and whether it gives a
 * certificate. One query; a course in the bin is not found.
 */
export async function findCourseCertificateFacts(
  database: DatabaseExecutor,
  courseIdOrSlug: string,
) {
  return await database
    .selectFrom("courses")
    .leftJoin(
      "course_access_rules",
      "course_access_rules.course_id",
      "courses.id",
    )
    .leftJoin("course_pricing", "course_pricing.course_id", "courses.id")
    .leftJoin("course_settings", "course_settings.course_id", "courses.id")
    .select([
      "courses.id",
      "courses.slug",
      "courses.title",
      "courses.creator_id",
      "courses.status",
      "course_access_rules.access_type",
      "course_pricing.pricing_type",
      "course_settings.certificate_enabled",
      "course_settings.estimated_duration",
      (eb) =>
        eb
          .selectFrom("course_lessons")
          .leftJoin(
            "media_assets as lesson_media",
            "lesson_media.id",
            "course_lessons.content_media_id",
          )
          .select((sub) =>
            sub.fn
              .coalesce(
                sub.fn.sum("lesson_media.duration_seconds"),
                sql<number>`0`,
              )
              .as("sum"),
          )
          .whereRef("course_lessons.course_id", "=", "courses.id")
          .where("course_lessons.is_published", "=", true)
          .where("course_lessons.deleted_at", "is", null)
          .as("lesson_duration_seconds"),
    ])
    .where(
      COURSE_UUID_PATTERN.test(courseIdOrSlug) ? "courses.id" : "courses.slug",
      "=",
      courseIdOrSlug,
    )
    .where("courses.deleted_at", "is", null)
    .executeTakeFirst();
}

/**
 * Id and slug of the published courses among those named, each by its id or
 * its slug. Drafts, archived courses, unlisted ones and courses in the bin
 * are left out.
 */
export async function findPublishedCourseRefs(
  database: DatabaseExecutor,
  courseIdsOrSlugs: readonly string[],
) {
  const courseIds = courseIdsOrSlugs.filter((value) =>
    COURSE_UUID_PATTERN.test(value),
  );
  const slugs = courseIdsOrSlugs.filter(
    (value) => !COURSE_UUID_PATTERN.test(value),
  );
  if (courseIds.length === 0 && slugs.length === 0) return [];

  return await database
    .selectFrom("courses")
    .select(["id", "slug"])
    .where("status", "=", "published")
    .where("deleted_at", "is", null)
    .where("unlisted", "=", false)
    .where((eb) =>
      eb.or([
        ...(courseIds.length > 0 ? [eb("id", "in", courseIds)] : []),
        ...(slugs.length > 0 ? [eb("slug", "in", slugs)] : []),
      ]),
    )
    .execute();
}

/**
 * Looks up a slug reservation, including courses in the recovery bin. The
 * database keeps slugs globally unique so a course can be restored with its
 * original public URL during the retention window.
 */
export async function findCourseBySlugIncludingDeleted(
  database: Kysely<Database>,
  slug: string,
) {
  return await database
    .selectFrom("courses")
    .select(["id"])
    .where("slug", "=", slug)
    .executeTakeFirst();
}

/**
 * What deciding a viewer's access and showing the price need, for courses
 * by id, or for every published course when no ids are given. No counts, no
 * thumbnails: it is asked on every page that shows a price.
 */
export async function listCourseAccessFacts(
  database: Kysely<Database>,
  filter: { courseIds: readonly string[] } | { published: true },
) {
  const showDiscountBadge = await hasDiscountBadgeColumn(database);
  let query = database
    .selectFrom("courses")
    .leftJoin("course_pricing", "course_pricing.course_id", "courses.id")
    .leftJoin(
      "course_access_rules",
      "course_access_rules.course_id",
      "courses.id",
    )
    .select([
      "courses.id",
      "courses.slug",
      "courses.status",
      "courses.creator_id",
      "course_access_rules.access_type",
      "course_pricing.pricing_type",
      "course_pricing.price",
      "course_pricing.currency",
      "course_pricing.sale_price",
      "course_pricing.international_currency",
      "course_pricing.international_price_minor",
      "course_pricing.international_sale_price_minor",
      discountBadgeColumn(showDiscountBadge),
    ])
    .where("courses.deleted_at", "is", null);
  if ("courseIds" in filter) {
    if (filter.courseIds.length === 0) return [];
    query = query.where("courses.id", "in", [...filter.courseIds]);
  } else {
    query = query
      .where("courses.status", "=", "published")
      .where("courses.unlisted", "=", false);
  }
  return await query
    .orderBy("courses.created_at", "asc")
    .orderBy("courses.id", "asc")
    .execute();
}

/**
 * Where a course stands in the admin's order, with the courses not placed
 * after every placed one: one value a keyset cursor can compare.
 */
export const UNPLACED_SORT_POSITION = 2_147_483_647;
const placedPosition = sql<number>`coalesce(courses.sort_position, ${sql.lit(UNPLACED_SORT_POSITION)})`;

export async function listPublishedCourses(
  database: Kysely<Database>,
  filters?: {
    creatorId?: string;
    limit?: number;
    cursor?: { value: string; id: string; position?: number };
    search?: string;
    sort?: "latest" | "title";
  },
) {
  const showDiscountBadge = await hasDiscountBadgeColumn(database);
  let query = database
    .selectFrom("courses")
    .leftJoin(
      "media_assets as thumbnail_media",
      "thumbnail_media.id",
      "courses.thumbnail_media_id",
    )
    .leftJoin("course_pricing", "course_pricing.course_id", "courses.id")
    .leftJoin("course_settings", "course_settings.course_id", "courses.id")
    // One row per course at most (`course_id` is unique), so the join adds
    // no rows; it is what `canSelfEnroll` is worked out from.
    .leftJoin(
      "course_access_rules",
      "course_access_rules.course_id",
      "courses.id",
    )
    .select((eb) => [
      "courses.id",
      "courses.created_at",
      sql<string>`courses.created_at::text`.as("created_at_cursor"),
      "courses.sort_position",
      "courses.slug",
      "courses.title",
      "courses.short_description",
      "courses.thumbnail_media_id",
      "thumbnail_media.metadata as thumbnail_metadata",
      "thumbnail_media.storage_key as thumbnail_storage_key",
      "course_access_rules.access_type",
      "course_pricing.pricing_type",
      "course_pricing.price",
      "course_pricing.currency",
      "course_pricing.sale_price",
      "course_pricing.international_currency",
      "course_pricing.international_price_minor",
      "course_pricing.international_sale_price_minor",
      "course_pricing.linked_only",
      discountBadgeColumn(showDiscountBadge),
      "course_settings.certificate_enabled",
      "course_settings.estimated_duration",
      // Learners only see sections that have a published lesson, so that is
      // what the catalogue counts too.
      eb
        .selectFrom("course_sections")
        .select((sub) => sub.fn.count("course_sections.id").as("count"))
        .whereRef("course_sections.course_id", "=", "courses.id")
        .where("course_sections.deleted_at", "is", null)
        .where((sub) =>
          sub.exists(
            sub
              .selectFrom("course_lessons")
              .select("course_lessons.id")
              .whereRef("course_lessons.section_id", "=", "course_sections.id")
              .where("course_lessons.is_published", "=", true)
              .where("course_lessons.deleted_at", "is", null),
          ),
        )
        .as("total_sections"),
      eb
        .selectFrom("course_lessons")
        .select((sub) => sub.fn.count("id").as("count"))
        .whereRef("course_lessons.course_id", "=", "courses.id")
        .where("course_lessons.is_published", "=", true)
        .where("course_lessons.deleted_at", "is", null)
        .as("total_lessons"),
      eb
        .selectFrom("course_lessons")
        .leftJoin(
          "media_assets as lesson_media",
          "lesson_media.id",
          "course_lessons.content_media_id",
        )
        .select((sub) =>
          sub.fn
            .coalesce(
              sub.fn.sum("lesson_media.duration_seconds"),
              sql<number>`0`,
            )
            .as("sum"),
        )
        .whereRef("course_lessons.course_id", "=", "courses.id")
        .where("course_lessons.is_published", "=", true)
        .where("course_lessons.deleted_at", "is", null)
        .as("lesson_duration_seconds"),
    ])
    .where("courses.status", "=", "published")
    // Bought from its own link only, never listed.
    .where("courses.unlisted", "=", false)
    .where("courses.deleted_at", "is", null);

  if (filters?.creatorId) {
    query = query.where("courses.creator_id", "=", filters.creatorId);
  }

  if (filters?.search) {
    const escapedSearch = filters.search.replace(/[\\%_]/gu, "\\$&");
    const searchPattern = `%${escapedSearch}%`;
    query = query.where((eb) =>
      eb.or([
        eb("courses.title", "ilike", searchPattern),
        eb("courses.short_description", "ilike", searchPattern),
        eb("courses.description", "ilike", searchPattern),
        fuzzyMatchesAny(filters.search!, [
          sql.ref("courses.title"),
          sql.ref("courses.short_description"),
        ]),
      ]),
    );
  }

  if (filters?.cursor) {
    if (filters.sort === "title") {
      query = query.where(
        sql<boolean>`(courses.title, courses.id) > (${filters.cursor.value}, ${filters.cursor.id}::uuid)`,
      );
    } else {
      const position = filters.cursor.position ?? UNPLACED_SORT_POSITION;
      query = query.where(
        sql<boolean>`(${placedPosition}, courses.created_at, courses.id) > (${position}::integer, ${filters.cursor.value}::timestamptz, ${filters.cursor.id}::uuid)`,
      );
    }
  }

  if (filters?.sort === "title") {
    query = query.orderBy("courses.title", "asc");
    query = query.orderBy("courses.id", "asc");
  } else {
    query = query.orderBy(placedPosition, "asc");
    query = query.orderBy("courses.created_at", "asc");
    query = query.orderBy("courses.id", "asc");
  }
  if (filters?.limit) query = query.limit(filters.limit + 1);

  return await query.execute();
}

export async function listHomeDiscoveryCourses(
  database: Kysely<Database>,
  options: {
    limit: number;
    order: "popular" | "recent";
    freeOnly?: boolean;
    /** Restrict the result to these courses (still published only). */
    courseIds?: readonly string[];
  },
) {
  if (options.courseIds && options.courseIds.length === 0) return [];
  const showDiscountBadge = await hasDiscountBadgeColumn(database);

  const enrollmentCounts = database
    .selectFrom("enrollments")
    .select(["course_id", sql<number>`count(*)::int`.as("enrollment_count")])
    .groupBy("course_id")
    .as("enrollment_counts");

  let query = database
    .selectFrom("courses")
    .leftJoin(
      "media_assets as thumbnail_media",
      "thumbnail_media.id",
      "courses.thumbnail_media_id",
    )
    .leftJoin("course_pricing", "course_pricing.course_id", "courses.id")
    .leftJoin("course_settings", "course_settings.course_id", "courses.id")
    // As in the catalogue query: at most one row per course.
    .leftJoin(
      "course_access_rules",
      "course_access_rules.course_id",
      "courses.id",
    )
    .leftJoin(enrollmentCounts, "enrollment_counts.course_id", "courses.id")
    .select((eb) => [
      "courses.id",
      "courses.sort_position",
      "courses.slug",
      "courses.title",
      "courses.short_description",
      "courses.thumbnail_media_id",
      "thumbnail_media.metadata as thumbnail_metadata",
      "thumbnail_media.storage_key as thumbnail_storage_key",
      "course_access_rules.access_type",
      "course_pricing.pricing_type",
      "course_pricing.price",
      "course_pricing.currency",
      "course_pricing.sale_price",
      "course_pricing.international_currency",
      "course_pricing.international_price_minor",
      "course_pricing.international_sale_price_minor",
      "course_pricing.linked_only",
      discountBadgeColumn(showDiscountBadge),
      "course_settings.certificate_enabled",
      "course_settings.estimated_duration",
      // Same section count as the catalogue: only sections a learner sees.
      eb
        .selectFrom("course_sections")
        .select((sub) => sub.fn.count("course_sections.id").as("count"))
        .whereRef("course_sections.course_id", "=", "courses.id")
        .where("course_sections.deleted_at", "is", null)
        .where((sub) =>
          sub.exists(
            sub
              .selectFrom("course_lessons")
              .select("course_lessons.id")
              .whereRef("course_lessons.section_id", "=", "course_sections.id")
              .where("course_lessons.is_published", "=", true)
              .where("course_lessons.deleted_at", "is", null),
          ),
        )
        .as("total_sections"),
      eb
        .selectFrom("course_lessons")
        .select((sub) => sub.fn.count("id").as("count"))
        .whereRef("course_lessons.course_id", "=", "courses.id")
        .where("course_lessons.is_published", "=", true)
        .where("course_lessons.deleted_at", "is", null)
        .as("total_lessons"),
      eb
        .selectFrom("course_lessons")
        .leftJoin(
          "media_assets as lesson_media",
          "lesson_media.id",
          "course_lessons.content_media_id",
        )
        .select((sub) =>
          sub.fn
            .coalesce(
              sub.fn.sum("lesson_media.duration_seconds"),
              sql<number>`0`,
            )
            .as("sum"),
        )
        .whereRef("course_lessons.course_id", "=", "courses.id")
        .where("course_lessons.is_published", "=", true)
        .where("course_lessons.deleted_at", "is", null)
        .as("lesson_duration_seconds"),
    ])
    .where("courses.status", "=", "published")
    .where("courses.unlisted", "=", false)
    .where("courses.deleted_at", "is", null);

  if (options.freeOnly) {
    // A linked-only course costs nothing but is had only with the course
    // it comes with, so it is not one anyone can start for free.
    query = query
      .where(
        sql<boolean>`coalesce(course_pricing.pricing_type, 'free') = 'free'`,
      )
      .where(sql<boolean>`coalesce(course_pricing.linked_only, false) = false`);
  }

  if (options.courseIds) {
    query = query.where("courses.id", "in", [...options.courseIds]);
  }

  // The admin's order first; their own order for courses not placed.
  query = query.orderBy(placedPosition, "asc");
  if (options.order === "popular") {
    query = query
      .orderBy(
        sql<number>`coalesce(enrollment_counts.enrollment_count, 0)`,
        "desc",
      )
      .orderBy(
        sql<Date>`coalesce(courses.published_at, courses.created_at)`,
        "desc",
      )
      .orderBy("courses.id", "desc");
  } else {
    query = query
      .orderBy(
        sql<Date>`coalesce(courses.published_at, courses.created_at)`,
        "desc",
      )
      .orderBy("courses.id", "desc");
  }

  return await query.limit(options.limit).execute();
}

export async function listPublishedCourseOptions(database: Kysely<Database>) {
  return await database
    .selectFrom("courses")
    .select(["id", "title"])
    .where("status", "=", "published")
    .where("deleted_at", "is", null)
    .where("unlisted", "=", false)
    .orderBy("sort_position", (order) => order.asc().nullsLast())
    .orderBy("created_at", "asc")
    .orderBy("id", "asc")
    .execute();
}

export async function findPublishedCourseBySlug(
  database: Kysely<Database>,
  slug: string,
) {
  const row = await database
    .selectFrom("courses")
    .select(["id", "slug", "title", "short_description", "description"])
    .where("slug", "=", slug)
    .where("status", "=", "published")
    .where("deleted_at", "is", null)
    .executeTakeFirst();

  if (!row) {
    return undefined;
  }

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    shortDescription: row.short_description ?? "",
    description: row.description ?? "",
  };
}

/**
 * Courses for the authoring/management list: every course when no creator is
 * given (administrators), otherwise that creator's own. The thumbnail's media
 * row is joined so the list needs no further query per course.
 */
export async function listManagedCourses(
  database: Kysely<Database>,
  creatorId?: string,
) {
  let query = database
    .selectFrom("courses")
    .leftJoin("course_settings", "course_settings.course_id", "courses.id")
    .leftJoin(
      "media_assets as thumbnail_media",
      "thumbnail_media.id",
      "courses.thumbnail_media_id",
    )
    .select((eb) => [
      "courses.id",
      "courses.slug",
      "courses.title",
      // A card shows the short description and falls back to the opening of
      // the full one; the list never needs the rest of it.
      sql<
        string | null
      >`coalesce(nullif(courses.short_description, ''), left(courses.description, 500))`.as(
        "short_description",
      ),
      "courses.difficulty",
      "courses.status",
      "courses.creator_id",
      "courses.thumbnail_media_id",
      "thumbnail_media.metadata as thumbnail_metadata",
      "thumbnail_media.storage_key as thumbnail_storage_key",
      "thumbnail_media.owner_id as thumbnail_owner_id",
      "courses.created_at",
      "courses.updated_at",
      "courses.sort_position",
      "course_settings.estimated_duration",
      eb
        .selectFrom("course_sections")
        .select((sub) => sub.fn.count("id").as("count"))
        .whereRef("course_sections.course_id", "=", "courses.id")
        .where("course_sections.deleted_at", "is", null)
        .as("total_sections"),
      eb
        .selectFrom("course_lessons")
        .select((sub) => sub.fn.count("id").as("count"))
        .whereRef("course_lessons.course_id", "=", "courses.id")
        .where("course_lessons.deleted_at", "is", null)
        .as("total_lessons"),
      eb
        .selectFrom("course_lessons")
        .leftJoin(
          "media_assets as lesson_media",
          "lesson_media.id",
          "course_lessons.content_media_id",
        )
        .select((sub) =>
          sub.fn
            .coalesce(
              sub.fn.sum("lesson_media.duration_seconds"),
              sql<number>`0`,
            )
            .as("sum"),
        )
        .whereRef("course_lessons.course_id", "=", "courses.id")
        .where("course_lessons.deleted_at", "is", null)
        .as("lesson_duration_seconds"),
    ])
    .where("courses.deleted_at", "is", null)
    // Managed from the course it unlocks ("Partial access"), not listed.
    .where("courses.unlisted", "=", false);

  if (creatorId) {
    query = query.where("courses.creator_id", "=", creatorId);
  }

  return await query
    .orderBy("courses.sort_position", (order) => order.asc().nullsLast())
    .orderBy("courses.updated_at", "desc")
    .orderBy("courses.created_at", "desc")
    .execute();
}

export async function listAllCourseScope(database: Kysely<Database>) {
  return await database
    .selectFrom("courses")
    .select(["id", "title", "status", "created_at", "published_at"])
    .where("deleted_at", "is", null)
    .orderBy("updated_at", "desc")
    .orderBy("created_at", "desc")
    .execute();
}

export async function listAvailableCoursesByCreator(
  database: Kysely<Database>,
  creatorId: string,
) {
  return await database
    .selectFrom("courses")
    .selectAll()
    .where("creator_id", "=", creatorId)
    .where("status", "=", "published")
    .where("deleted_at", "is", null)
    .where("unlisted", "=", false)
    .orderBy("sort_position", (order) => order.asc().nullsLast())
    .orderBy("created_at", "desc")
    .execute();
}

/** Ids of every non-deleted course a user created, whatever its status. */
export async function listCourseIdsByCreator(
  database: Kysely<Database>,
  creatorId: string,
) {
  const rows = await database
    .selectFrom("courses")
    .select("id")
    .where("creator_id", "=", creatorId)
    .where("deleted_at", "is", null)
    .execute();
  return rows.map((row) => row.id);
}

export async function listAvailableCourseScopeByCreator(
  database: Kysely<Database>,
  creatorId: string,
) {
  return await database
    .selectFrom("courses")
    .select(["id", "title", "status", "created_at", "published_at"])
    .where("creator_id", "=", creatorId)
    .where("status", "=", "published")
    .where("deleted_at", "is", null)
    .orderBy("created_at", "desc")
    .execute();
}

export async function updateCourse(
  database: Kysely<Database>,
  courseId: string,
  version: number,
  updates: {
    title?: string;
    short_description?: string | null;
    description?: string | null;
    category_id?: string | null;
    difficulty?: "beginner" | "intermediate" | "advanced" | null;
    thumbnail_media_id?: string | null;
    trailer_media_id?: string | null;
    banner_media_id?: string | null;
    cover_art_media_id?: string | null;
    instructor_alias?: string | null;
    status?: "draft" | "published" | "archived";
    published_at?: Date | null;
    version: number;
    updated_at: Date;
  },
) {
  return await database
    .updateTable("courses")
    .set(updates)
    .where("id", "=", courseId)
    .where("version", "=", version)
    .executeTakeFirst();
}

export async function softDeleteCourse(
  database: Kysely<Database>,
  courseId: string,
  now: Date,
) {
  return await database
    .updateTable("courses")
    .set({
      deleted_at: now,
      updated_at: now,
      version: sql<number>`version + 1`,
    })
    .where("id", "=", courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

/**
 * `expectedVersion`, when given, makes the write conditional on the course
 * still being at that version (no row is updated otherwise).
 */
export async function updateCourseDirect(
  database: Kysely<Database>,
  courseId: string,
  updates: Record<string, unknown>,
  expectedVersion?: number,
) {
  return await database
    .updateTable("courses")
    .set({
      ...updates,
      version: sql<number>`version + 1`,
      updated_at: new Date(),
    })
    .where("id", "=", courseId)
    .where("deleted_at", "is", null)
    .$if(expectedVersion !== undefined, (query) =>
      query.where("version", "=", expectedVersion!),
    )
    .executeTakeFirst();
}
