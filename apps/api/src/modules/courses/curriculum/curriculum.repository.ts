import { sql, type Kysely } from "kysely";
import type {
  Database,
  DatabaseExecutor,
  LessonContentType,
} from "@veolms/database";

// --- Sections ---

export async function findMaxSectionPosition(
  database: Kysely<Database>,
  courseId: string,
) {
  return await database
    .selectFrom("course_sections")
    .select((eb) => eb.fn.max("position").as("max"))
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

export async function insertSection(
  database: Kysely<Database>,
  values: {
    id: string;
    course_id: string;
    title: string;
    position: number;
    created_at: Date;
    updated_at: Date;
  },
) {
  await database.insertInto("course_sections").values(values).execute();
}

export async function findSectionById(
  database: Kysely<Database>,
  sectionId: string,
  courseId: string,
) {
  return await database
    .selectFrom("course_sections")
    .selectAll()
    .where("id", "=", sectionId)
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

export async function updateSection(
  database: Kysely<Database>,
  sectionId: string,
  courseId: string,
  values: { title?: string; updated_at: Date },
) {
  await database
    .updateTable("course_sections")
    .set(values)
    .where("id", "=", sectionId)
    .where("course_id", "=", courseId)
    .execute();
}

/**
 * Deletes a live section. Returns false when it was already deleted (by a
 * delete that finished a moment ago): that delete's time and what it took
 * with it stay as they are, so a restore finds them.
 */
export async function softDeleteSection(
  database: Kysely<Database>,
  sectionId: string,
  courseId: string,
  now: Date,
): Promise<boolean> {
  const result = await database
    .updateTable("course_sections")
    .set({ deleted_at: now, updated_at: now })
    .where("id", "=", sectionId)
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}

/** A section, deleted or not: Restore must find what a delete hid. */
/**
 * `lock`: take the row for this transaction and read it as committed under
 * that lock, so a restore never works from a delete time that a newer delete
 * has replaced.
 */
export async function findSectionIncludingDeleted(
  database: Kysely<Database>,
  sectionId: string,
  courseId: string,
  lock = false,
) {
  return await database
    .selectFrom("course_sections")
    .selectAll()
    .where("id", "=", sectionId)
    .where("course_id", "=", courseId)
    .$if(lock, (query) => query.forUpdate())
    .executeTakeFirst();
}

/**
 * What a restore checks about its parents, taken so that a delete of the
 * parent started meanwhile waits for the restore (or, if it got there first,
 * is seen by it). Always taken from the top down (course, section, lesson):
 * a delete takes the same rows in that order. Each returns whether the parent
 * is still there and not deleted; the lock is held until the transaction ends.
 */
export async function lockLiveCourse(
  database: Kysely<Database>,
  courseId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("courses")
    .select("id")
    .where("id", "=", courseId)
    .where("deleted_at", "is", null)
    .forShare()
    .executeTakeFirst();
  return Boolean(row);
}

/** See `lockLiveCourse`. */
export async function lockLiveSection(
  database: Kysely<Database>,
  sectionId: string,
  courseId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("course_sections")
    .select("id")
    .where("id", "=", sectionId)
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .forShare()
    .executeTakeFirst();
  return Boolean(row);
}

/** See `lockLiveCourse`. */
export async function lockLiveLesson(
  database: Kysely<Database>,
  lessonId: string,
  courseId: string,
): Promise<boolean> {
  const row = await database
    .selectFrom("course_lessons")
    .select("id")
    .where("id", "=", lessonId)
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .forShare()
    .executeTakeFirst();
  return Boolean(row);
}

/**
 * A restore keeps the place the item had, unless a live item took it since
 * (new ones go after the last live one, so a deleted item's place can be
 * handed out again): then it goes to the end. `restoreSection`,
 * `restoreLesson` and `restoreResource` all follow this rule.
 */
export async function restoreSection(
  database: Kysely<Database>,
  sectionId: string,
  courseId: string,
  now: Date,
) {
  await sql`
    update course_sections s set deleted_at = null, updated_at = ${now},
      position = case
        when exists (select 1 from course_sections o
          where o.course_id = s.course_id and o.deleted_at is null
            and o.id <> s.id and o.position = s.position)
        then (select coalesce(max(o.position), -1) + 1 from course_sections o
          where o.course_id = s.course_id and o.deleted_at is null
            and o.id <> s.id)
        else s.position end
    where s.id = ${sectionId} and s.course_id = ${courseId}`.execute(database);
}

export async function findSectionsByCourseId(
  database: Kysely<Database>,
  courseId: string,
) {
  return await database
    .selectFrom("course_sections")
    .selectAll()
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .orderBy("position", "asc")
    .execute();
}

export async function updateSectionPosition(
  database: Kysely<Database>,
  sectionId: string,
  courseId: string,
  position: number,
  now: Date,
) {
  await database
    .updateTable("course_sections")
    .set({ position, updated_at: now })
    .where("id", "=", sectionId)
    .where("course_id", "=", courseId)
    .execute();
}

// --- Lessons ---

export async function findMaxLessonPosition(
  database: Kysely<Database>,
  sectionId: string,
) {
  return await database
    .selectFrom("course_lessons")
    .select((eb) => eb.fn.max("position").as("max"))
    .where("section_id", "=", sectionId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

export async function insertLesson(
  database: Kysely<Database>,
  values: {
    id: string;
    course_id: string;
    section_id: string;
    title: string;
    description: string | null;
    content_type: LessonContentType;
    position: number;
    is_preview: boolean;
    is_published: boolean;
    created_at: Date;
    updated_at: Date;
  },
) {
  await database.insertInto("course_lessons").values(values).execute();
}

export async function findLessonById(
  database: Kysely<Database>,
  lessonId: string,
  courseId: string,
) {
  return await database
    .selectFrom("course_lessons")
    .selectAll()
    .where("id", "=", lessonId)
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

export async function updateLesson(
  database: Kysely<Database>,
  lessonId: string,
  courseId: string,
  values: {
    title?: string;
    description?: string | null;
    content_type?: LessonContentType;
    content_media_id?: string | null;
    thumbnail_media_id?: string | null;
    is_preview?: boolean;
    is_published?: boolean;
    updated_at: Date;
  },
) {
  await database
    .updateTable("course_lessons")
    .set(values)
    .where("id", "=", lessonId)
    .where("course_id", "=", courseId)
    .execute();
}

/**
 * Counts one more save of the lesson's details and returns the new count.
 * With `expectedVersion`, the save is made only while the lesson still holds
 * that count: null means it moved on (or the lesson is gone).
 */
export async function bumpDetailsVersion(
  database: Kysely<Database>,
  lessonId: string,
  courseId: string,
  expectedVersion: number | undefined,
): Promise<number | null> {
  const row = await database
    .updateTable("course_lessons")
    .set((eb) => ({ details_version: eb("details_version", "+", 1) }))
    .where("id", "=", lessonId)
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .$if(expectedVersion !== undefined, (qb) =>
      qb.where("details_version", "=", expectedVersion!),
    )
    .returning("details_version")
    .executeTakeFirst();
  return row?.details_version ?? null;
}

/**
 * Points a video lesson at `mediaId`, but only while it still holds
 * `expectedMediaId` (null: no video): a change the author made meanwhile is
 * never overwritten. Returns whether the lesson was updated.
 */
export async function swapLessonMediaIfUnchanged(
  database: Kysely<Database>,
  lessonId: string,
  courseId: string,
  expectedMediaId: string | null,
  mediaId: string,
  now: Date,
): Promise<boolean> {
  const result = await database
    .updateTable("course_lessons")
    .set({ content_media_id: mediaId, updated_at: now })
    .where("id", "=", lessonId)
    .where("course_id", "=", courseId)
    .where("content_type", "=", "video")
    .where("deleted_at", "is", null)
    .where((eb) =>
      expectedMediaId === null
        ? eb("content_media_id", "is", null)
        : eb("content_media_id", "=", expectedMediaId),
    )
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}

/** As `softDeleteSection`, for a lesson. */
export async function softDeleteLesson(
  database: Kysely<Database>,
  lessonId: string,
  courseId: string,
  now: Date,
): Promise<boolean> {
  const result = await database
    .updateTable("course_lessons")
    .set({ deleted_at: now, updated_at: now })
    .where("id", "=", lessonId)
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}

export async function findLessonsBySectionId(
  database: Kysely<Database>,
  sectionId: string,
) {
  return await database
    .selectFrom("course_lessons")
    .select("id")
    .where("section_id", "=", sectionId)
    .where("deleted_at", "is", null)
    .execute();
}

export async function softDeleteLessonsBySectionId(
  database: Kysely<Database>,
  sectionId: string,
  now: Date,
) {
  await database
    .updateTable("course_lessons")
    .set({ deleted_at: now, updated_at: now })
    .where("section_id", "=", sectionId)
    .where("deleted_at", "is", null)
    .execute();
}

/** The lessons of a section that were deleted at exactly `deletedAt`. */
export async function findLessonIdsDeletedAt(
  database: Kysely<Database>,
  sectionId: string,
  deletedAt: Date,
) {
  const rows = await database
    .selectFrom("course_lessons")
    .select("id")
    .where("section_id", "=", sectionId)
    .where("deleted_at", "=", deletedAt)
    .execute();
  return rows.map((row) => row.id);
}

export async function restoreLessonsDeletedAt(
  database: Kysely<Database>,
  sectionId: string,
  deletedAt: Date,
  now: Date,
) {
  await database
    .updateTable("course_lessons")
    .set({ deleted_at: null, updated_at: now })
    .where("section_id", "=", sectionId)
    .where("deleted_at", "=", deletedAt)
    .execute();
}

/** A lesson, deleted or not: Restore must find what a delete hid. */
export async function findLessonIncludingDeleted(
  database: Kysely<Database>,
  lessonId: string,
  courseId: string,
  lock = false,
) {
  return await database
    .selectFrom("course_lessons")
    .selectAll()
    .where("id", "=", lessonId)
    .where("course_id", "=", courseId)
    .$if(lock, (query) => query.forUpdate())
    .executeTakeFirst();
}

/** See `restoreSection`. */
export async function restoreLesson(
  database: Kysely<Database>,
  lessonId: string,
  courseId: string,
  now: Date,
) {
  await sql`
    update course_lessons l set deleted_at = null, updated_at = ${now},
      position = case
        when exists (select 1 from course_lessons o
          where o.section_id = l.section_id and o.deleted_at is null
            and o.id <> l.id and o.position = l.position)
        then (select coalesce(max(o.position), -1) + 1 from course_lessons o
          where o.section_id = l.section_id and o.deleted_at is null
            and o.id <> l.id)
        else l.position end
    where l.id = ${lessonId} and l.course_id = ${courseId}`.execute(database);
}

export async function findLessonsByCourseId(
  database: Kysely<Database>,
  courseId: string,
) {
  return await database
    .selectFrom("course_lessons")
    .selectAll()
    .where("course_id", "=", courseId)
    .where("deleted_at", "is", null)
    .orderBy("position", "asc")
    .execute();
}

/**
 * A course's live lessons in the order learners meet them (section position,
 * then lesson position, then id as a stable tie-break), with just what a
 * lesson list shows. Lessons of deleted sections are left out.
 */
export async function listOrderedLessonsByCourseId(
  database: DatabaseExecutor,
  courseId: string,
) {
  return await database
    .selectFrom("course_lessons")
    .innerJoin(
      "course_sections",
      "course_sections.id",
      "course_lessons.section_id",
    )
    .select([
      "course_lessons.id",
      "course_lessons.title",
      "course_lessons.content_type",
      "course_lessons.is_published",
      "course_sections.title as section_title",
    ])
    .where("course_lessons.course_id", "=", courseId)
    .where("course_lessons.deleted_at", "is", null)
    .where("course_sections.deleted_at", "is", null)
    .orderBy("course_sections.position", "asc")
    .orderBy("course_lessons.position", "asc")
    .orderBy("course_lessons.id", "asc")
    .execute();
}

/**
 * One live lesson's description, whether the lesson is published, and
 * whether it is a preview. A lesson whose section has been deleted is not
 * found, as it is in no list.
 */
export async function findLiveLessonDescription(
  database: DatabaseExecutor,
  lessonId: string,
  courseId: string,
) {
  return await database
    .selectFrom("course_lessons")
    .innerJoin(
      "course_sections",
      "course_sections.id",
      "course_lessons.section_id",
    )
    .select([
      "course_lessons.id",
      "course_lessons.section_id",
      "course_lessons.description",
      "course_lessons.is_published",
      "course_lessons.is_preview",
      "course_lessons.content_type",
      "course_lessons.content_media_id",
    ])
    .where("course_lessons.id", "=", lessonId)
    .where("course_lessons.course_id", "=", courseId)
    .where("course_lessons.deleted_at", "is", null)
    .where("course_sections.course_id", "=", courseId)
    .where("course_sections.deleted_at", "is", null)
    .executeTakeFirst();
}

export async function findLessonsBySection(
  database: Kysely<Database>,
  sectionId: string,
) {
  return await database
    .selectFrom("course_lessons")
    .selectAll()
    .where("section_id", "=", sectionId)
    .where("deleted_at", "is", null)
    .orderBy("position", "asc")
    .execute();
}

export async function updateLessonPosition(
  database: Kysely<Database>,
  lessonId: string,
  sectionId: string,
  position: number,
  now: Date,
) {
  await database
    .updateTable("course_lessons")
    .set({ position, updated_at: now })
    .where("id", "=", lessonId)
    .where("section_id", "=", sectionId)
    .execute();
}

/** Live lessons of the course among `lessonIds`, with the section each is in. */
export async function findCourseLessonSections(
  database: Kysely<Database>,
  courseId: string,
  lessonIds: readonly string[],
) {
  if (lessonIds.length === 0) return [];
  return await database
    .selectFrom("course_lessons")
    .select(["id", "section_id"])
    .where("course_id", "=", courseId)
    .where("id", "in", lessonIds)
    .where("deleted_at", "is", null)
    .execute();
}

/** Puts a lesson of the course into `sectionId` at `position`. */
export async function moveLessonToSection(
  database: Kysely<Database>,
  lessonId: string,
  courseId: string,
  sectionId: string,
  position: number,
  now: Date,
) {
  await database
    .updateTable("course_lessons")
    .set({ section_id: sectionId, position, updated_at: now })
    .where("id", "=", lessonId)
    .where("course_id", "=", courseId)
    .execute();
}

// --- Resources ---

export async function findMaxResourcePosition(
  database: Kysely<Database>,
  lessonId: string,
) {
  return await database
    .selectFrom("lesson_resources")
    .select((eb) => eb.fn.max("position").as("max"))
    .where("lesson_id", "=", lessonId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

export async function insertResource(
  database: Kysely<Database>,
  values: {
    id: string;
    lesson_id: string;
    media_asset_id: string;
    title: string;
    description: string | null;
    position: number;
    created_at: Date;
  },
) {
  await database.insertInto("lesson_resources").values(values).execute();
}

export async function findResourceById(
  database: Kysely<Database>,
  resourceId: string,
  courseId: string,
) {
  return await database
    .selectFrom("lesson_resources")
    .innerJoin(
      "course_lessons",
      "course_lessons.id",
      "lesson_resources.lesson_id",
    )
    .select([
      "lesson_resources.id",
      "lesson_resources.lesson_id",
      "lesson_resources.media_asset_id",
      "lesson_resources.title",
      "lesson_resources.description",
      "lesson_resources.position",
      "lesson_resources.created_at",
    ])
    .where("lesson_resources.id", "=", resourceId)
    .where("course_lessons.course_id", "=", courseId)
    .where("lesson_resources.deleted_at", "is", null)
    .executeTakeFirst();
}

/** As `softDeleteSection`, for a file of a lesson. */
export async function softDeleteResource(
  database: Kysely<Database>,
  resourceId: string,
  lessonId: string,
  now: Date,
): Promise<boolean> {
  const result = await database
    .updateTable("lesson_resources")
    .set({ deleted_at: now })
    .where("id", "=", resourceId)
    .where("lesson_id", "=", lessonId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
  return Number(result.numUpdatedRows) > 0;
}

export async function softDeleteResourcesByLessonId(
  database: Kysely<Database>,
  lessonId: string,
  now: Date,
) {
  await database
    .updateTable("lesson_resources")
    .set({ deleted_at: now })
    .where("lesson_id", "=", lessonId)
    .where("deleted_at", "is", null)
    .execute();
}

export async function softDeleteResourcesByLessonIds(
  database: Kysely<Database>,
  lessonIds: string[],
  now: Date,
) {
  if (lessonIds.length === 0) {
    return;
  }
  await database
    .updateTable("lesson_resources")
    .set({ deleted_at: now })
    .where("lesson_id", "in", lessonIds)
    .where("deleted_at", "is", null)
    .execute();
}

/** Brings back the resources of these lessons deleted at exactly `deletedAt`. */
export async function restoreResourcesDeletedAt(
  database: Kysely<Database>,
  lessonIds: string[],
  deletedAt: Date,
) {
  if (lessonIds.length === 0) {
    return;
  }
  await database
    .updateTable("lesson_resources")
    .set({ deleted_at: null })
    .where("lesson_id", "in", lessonIds)
    .where("deleted_at", "=", deletedAt)
    .execute();
}

/** A resource with its lesson's state, deleted or not. */
export async function findResourceIncludingDeleted(
  database: Kysely<Database>,
  resourceId: string,
  courseId: string,
) {
  return await database
    .selectFrom("lesson_resources")
    .innerJoin(
      "course_lessons",
      "course_lessons.id",
      "lesson_resources.lesson_id",
    )
    .select([
      "lesson_resources.id",
      "lesson_resources.lesson_id",
      "lesson_resources.deleted_at",
      "course_lessons.deleted_at as lesson_deleted_at",
    ])
    .where("lesson_resources.id", "=", resourceId)
    .where("course_lessons.course_id", "=", courseId)
    .executeTakeFirst();
}

/** See `restoreSection`. */
export async function restoreResource(
  database: Kysely<Database>,
  resourceId: string,
) {
  await sql`
    update lesson_resources r set deleted_at = null,
      position = case
        when exists (select 1 from lesson_resources o
          where o.lesson_id = r.lesson_id and o.deleted_at is null
            and o.id <> r.id and o.position = r.position)
        then (select coalesce(max(o.position), -1) + 1 from lesson_resources o
          where o.lesson_id = r.lesson_id and o.deleted_at is null
            and o.id <> r.id)
        else r.position end
    where r.id = ${resourceId}`.execute(database);
}

export async function findResourceByLessonId(
  database: Kysely<Database>,
  resourceId: string,
  lessonId: string,
) {
  return await database
    .selectFrom("lesson_resources")
    .select(["id", "lesson_id", "media_asset_id", "title"])
    .where("id", "=", resourceId)
    .where("lesson_id", "=", lessonId)
    .where("deleted_at", "is", null)
    .executeTakeFirst();
}

/**
 * Which of the given ids appear anywhere in course, lesson or lesson-resource
 * text. Used before removing stored files, to be sure no description links
 * to one. One pass over the text for the whole set of ids; `ids` must be
 * lower-case UUIDs.
 */
export async function findIdsMentionedInCourseContent(
  database: Kysely<Database>,
  ids: readonly string[],
): Promise<string[]> {
  if (ids.length === 0) return [];

  const result = await sql<{ id: string }>`
    select distinct lower(found[1]) as id
    from (
      select description as body from course_lessons
      union all
      select description from lesson_resources
      union all
      select description from courses
      union all
      select short_description from courses
    ) as texts
    cross join lateral regexp_matches(
      texts.body,
      '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})',
      'g'
    ) as found
    where lower(found[1]) = any(${[...ids]}::text[])
  `.execute(database);

  return result.rows.map((row) => row.id);
}

/**
 * Every live resource of a course's live lessons, in display order. Reading
 * by course lets a caller fetch resources alongside the lessons instead of
 * waiting for the lesson ids first.
 */

export async function listResourcesByCourseId(
  database: Kysely<Database>,
  courseId: string,
) {
  return await database
    .selectFrom("lesson_resources")
    .innerJoin(
      "course_lessons",
      "course_lessons.id",
      "lesson_resources.lesson_id",
    )
    .select([
      "lesson_resources.id",
      "lesson_resources.lesson_id",
      "lesson_resources.media_asset_id",
      "lesson_resources.title",
    ])
    .where("course_lessons.course_id", "=", courseId)
    .where("course_lessons.deleted_at", "is", null)
    .where("lesson_resources.deleted_at", "is", null)
    .orderBy("lesson_resources.position", "asc")
    .execute();
}
